//! The sweeps ported from apps/worker. Each one does what its TS twin does (same SQL effects),
//! checked by tools/parity on identical test-database copies. Status per job: docs/jobs.md.

use crate::bull::{Job, JobError, Processor};
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};

pub mod prune;
pub mod store_credit;
pub mod media_video;
pub mod indexnow;
pub mod apps;
pub mod affiliates;
pub mod emails_stopped;
pub mod home_cards;
pub mod reviews;
pub mod cart_suggestions;
pub mod back_in_stock;
pub mod outbox_relay;
pub mod rollouts;
pub mod theme_convert;
pub mod fx_rates;
pub mod sender_email;
pub mod shopify_tokens;
pub mod import_snapshots;
pub mod member_alerts;
pub mod member_reports;
pub mod bug_reports;
pub mod whatsapp_app_sync;
pub mod inbox_chat_emails;
pub mod shipping_tracker;
pub mod seo_weekly;
pub mod automations;
pub mod marketing;
pub mod social_routines;
pub mod queue_workers;
pub mod gateways;
pub mod payment_fees;
pub mod refund_sync;
pub mod courier_charges;
pub mod unpaid_expiry;
pub mod preorder_balance;
pub mod billing_sweep;
pub mod order_push;
pub mod loyalty;
pub mod store_export;
pub mod review_summaries;
pub mod edge_purge;
pub mod storefront_warmup;

/// `siteConfig.brand.name` (packages/config/src/site.ts).
pub const BRAND_NAME: &str = "Koomerce";

pub struct Ctx {
    pub pool: deadpool_postgres::Pool,
    /// For jobs that add jobs to other queues (`Queue.add` from Rust).
    pub redis: redis::aio::MultiplexedConnection,
    /// BullMQ key prefix (`bull`); tests use their own.
    pub prefix: String,
    /// Outgoing HTTP (SES, ...), one pooled client.
    pub http: reqwest::Client,
}

impl Ctx {
    pub async fn from_env() -> anyhow::Result<Ctx> {
        let url = std::env::var("DATABASE_URL").unwrap_or_else(|_| "postgres://app:app@localhost:5432/commerce".into());
        let size = std::env::var("POOL").ok().and_then(|p| p.parse().ok()).unwrap_or(4);
        let redis_url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379".into());
        let redis = redis::Client::open(redis_url)?.get_multiplexed_async_connection().await?;
        let prefix = std::env::var("BULL_PREFIX").ok().filter(|p| !p.is_empty()).unwrap_or_else(|| "bull".into());
        Ok(Ctx { pool: crate::db::pool(&url, size)?, redis, prefix, http: reqwest::Client::new() })
    }
}

/// Every sweep this build can run, by its TS sweep name.
pub fn names() -> Vec<&'static str> {
    vec!["api-activity-prune", "store-activity-prune", "automations-prune", "pixels-prune", "retention-prune", "store-credit-expiry", "media-video-backfill", "indexnow", "search-console-sweep", "social-due-posts", "affiliate-commissions", "emails-stopped", "review-requests", "home-cards", "cart-suggestions", "rollouts-tick", "sender-email-verify", "shopify-token-sweep", "import-snapshot-cleanup", "member-daily-summary", "member-reports", "inbox-chat-emails", "whatsapp-app-sync", "shipping-tracker", "seo-weekly-email", "automations-tick", "bug-report-sync", "marketing-tick", "social-routines", "payment-fees", "refund-sync", "courier-charges", "unpaid-order-expiry", "preorder-balance", "billing-sweep", "order-push", "loyalty-points", "fx-rates", "review-summaries"]
}

/// Queue workers (not sweeps) this build can take over; listed in `RUST_WORKER_JOBS` like sweeps.
/// `heartbeat`: the TS worker then starts its heartbeat `Worker` paused and Rust consumes
/// `{system}-heartbeat` (the scheduler stays where TS puts it).
/// `theme-convert`: consumes `{themes}-convert` (`jobs/theme_convert.rs`).
/// `outbox-relay`: consumes `{outbox}-relay` (ticks and nudges; `jobs/outbox_relay`), the TS
/// worker's Worker then starts unstarted and TS relays only the platform sales store.
pub fn queue_jobs() -> Vec<&'static str> {
    let mut v = vec!["heartbeat", "theme-convert", "automations-trigger", "automations-step", "marketing-send", "outbox-relay"];
    // `jobs/queue_workers`: notifications, push, mobile-push, inbox-whatsapp-send, pixels-order,
    // pixels-send, channel-sync, back-in-stock, store-export.
    v.extend(queue_workers::NAMES);
    v
}

/// Listeners inside the worker process, not BullMQ jobs (apps/worker/src/index.ts starts them
/// next to the webhook server): listed in `RUST_WORKER_JOBS` like the rest, and the TS worker then
/// does not start its own. Both listen on `storefront_cache` over one shared connection here.
pub fn listener_jobs() -> Vec<&'static str> {
    vec!["edge-purge", "storefront-warmup"]
}

fn env_var(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.is_empty())
}

/// Starts the listed listeners (`listener_jobs`) with the same conditions as TS: edge purge only
/// with `CLOUDFLARE_CACHE_PURGE_TOKEN` and `CLOUDFLARE_ZONE_ID`, the warm-up only with
/// `NODE_ENV=production`. Listens on `DATABASE_URL_DIRECT`, else `DATABASE_URL`. Returns the names
/// started.
pub fn start_listeners(ctx: &Ctx, allow: &HashSet<String>) -> anyhow::Result<Vec<&'static str>> {
    type Handler = Box<dyn Fn(&crate::store_changes::Event) + Send + Sync>;
    let mut handlers: Vec<Handler> = vec![];
    let mut started = vec![];
    if allow.contains("edge-purge") {
        match edge_purge::config_from(env_var("CLOUDFLARE_CACHE_PURGE_TOKEN").as_deref(), env_var("CLOUDFLARE_ZONE_ID").as_deref()) {
            Some(config) => {
                let state = Arc::new(Mutex::new(edge_purge::State::default()));
                let send = edge_purge::http_send()?;
                tokio::spawn(edge_purge::run_ticks(ctx.pool.clone(), state.clone(), config.clone(), send.clone()));
                handlers.push(Box::new(edge_purge::listener(state, config, send)));
                started.push("edge-purge");
            }
            None => eprintln!("worker-rs: edge-purge listed but CLOUDFLARE_CACHE_PURGE_TOKEN / CLOUDFLARE_ZONE_ID unset; off (as in TS)"),
        }
    }
    if allow.contains("storefront-warmup") {
        if env_var("NODE_ENV").as_deref() == Some("production") {
            handlers.push(Box::new(storefront_warmup::listener(ctx.pool.clone(), storefront_warmup::http_fetch()?)));
            started.push("storefront-warmup");
        } else {
            eprintln!("worker-rs: storefront-warmup listed but NODE_ENV is not production; off (as in TS)");
        }
    }
    if !handlers.is_empty() {
        let url = env_var("DATABASE_URL_DIRECT").or_else(|| env_var("DATABASE_URL")).unwrap_or_else(|| "postgres://app:app@localhost:5432/commerce".into());
        let cfg: tokio_postgres::Config = url.parse()?;
        tokio::spawn(crate::store_changes::run(cfg, move |ev| {
            for h in &handlers {
                h(&ev);
            }
        }));
    }
    Ok(started)
}

pub async fn run(ctx: &Ctx, name: &str) -> anyhow::Result<Json> {
    match name {
        "api-activity-prune" => prune::api_activity(ctx).await,
        "store-activity-prune" => prune::store_activity(ctx).await,
        "automations-prune" => prune::automations(ctx).await,
        "pixels-prune" => prune::pixels(ctx).await,
        "retention-prune" => prune::retention(ctx).await,
        "store-credit-expiry" => store_credit::run(ctx).await,
        "media-video-backfill" => media_video::backfill(ctx).await,
        "indexnow" => indexnow::run(ctx).await,
        "search-console-sweep" => apps::search_console(ctx).await,
        "shipping-tracker" => shipping_tracker::run(ctx).await,
        "seo-weekly-email" => seo_weekly::run(ctx).await,
        "automations-tick" => automations::run(ctx).await,
        "social-due-posts" => apps::social_due(ctx).await,
        "affiliate-commissions" => affiliates::run(ctx).await,
        "emails-stopped" => emails_stopped::run(ctx).await,
        "review-requests" => reviews::run(ctx).await,
        "home-cards" => home_cards::run(ctx).await,
        "cart-suggestions" => cart_suggestions::run(ctx).await,
        "rollouts-tick" => rollouts::run(ctx).await,
        "sender-email-verify" => sender_email::run(ctx).await,
        "shopify-token-sweep" => shopify_tokens::run(ctx).await,
        "import-snapshot-cleanup" => import_snapshots::run(ctx).await,
        "member-daily-summary" => member_reports::daily_summary(ctx).await,
        "member-reports" => member_reports::reports(ctx).await,
        "inbox-chat-emails" => inbox_chat_emails::run(ctx).await,
        "whatsapp-app-sync" => whatsapp_app_sync::run(ctx).await,
        "bug-report-sync" => bug_reports::run(ctx).await,
        "marketing-tick" => marketing::run(ctx).await,
        "social-routines" => social_routines::run(ctx).await,
        "payment-fees" => payment_fees::run(ctx).await,
        "refund-sync" => refund_sync::run(ctx).await,
        "courier-charges" => courier_charges::run(ctx).await,
        "unpaid-order-expiry" => unpaid_expiry::run(ctx).await,
        "preorder-balance" => preorder_balance::run(ctx).await,
        "billing-sweep" => billing_sweep::run(ctx).await,
        "order-push" => order_push::run(ctx).await,
        "loyalty-points" => loyalty::run(ctx).await,
        "review-summaries" => review_summaries::run(ctx).await,
        // Its own queue in TS (`{outbox}-relay`, every 5 s and nudged by the apps), not a sweep:
        // runnable here with `once outbox-relay`, not in `names()`; the queue is in `queue_jobs()`.
        "outbox-relay" => outbox_relay::run(ctx).await,
        // A sweep on the shared queue in TS now (daily 21:30 IST, and added once at boot): it must
        // be in `names()`, or `RUST_WORKER_JOBS=fx-rates` would move it here and see it ignored.
        "fx-rates" => fx_rates::run(ctx).await,
        _ => anyhow::bail!("worker-rs has no sweep {name}"),
    }
}

/// `RUST_WORKER_JOBS` as a set; names this build cannot run are dropped with a warning.
pub fn allow_list(raw: Option<&str>) -> HashSet<String> {
    let known: HashSet<&str> = names().into_iter().chain(queue_jobs()).chain(listener_jobs()).collect();
    raw.unwrap_or("")
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .filter(|s| {
            let ok = known.contains(s);
            if !ok {
                eprintln!("worker-rs: RUST_WORKER_JOBS names {s}, which this build has not ported; ignored");
            }
            ok
        })
        .map(String::from)
        .collect()
}

/// The sweeps queue processor, like `runSweep` in apps/worker/src/sweeps.ts: a sweep never
/// overlaps itself (`{ skipped: 1 }`), an unknown or not-allowed name is `{ unknown: 1 }`.
pub fn sweep_processor(ctx: Arc<Ctx>, allow: HashSet<String>) -> Processor {
    let running: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    let allow = Arc::new(allow);
    Arc::new(move |job: Job| {
        let (ctx, running, allow) = (ctx.clone(), running.clone(), allow.clone());
        async move {
            if !allow.contains(&job.name) {
                eprintln!("worker-rs: unknown sweep {}", job.name);
                return Ok(json!({ "unknown": 1 }));
            }
            if !running.lock().unwrap().insert(job.name.clone()) {
                return Ok(json!({ "skipped": 1 }));
            }
            let out = run(&ctx, &job.name).await;
            running.lock().unwrap().remove(&job.name);
            // The result counts in the log, like the TS worker's wide event `result`, so the first
            // days after a move can be compared with what the TS worker logged for the same sweep.
            if let Ok(v) = &out {
                println!("{}", sweep_result_line(&job.name, v));
            }
            out.map_err(|e| JobError::Fail(format!("{e:#}")))
        }
        .boxed()
    })
}

/// The log line a finished sweep prints: `worker-rs: sweep <name> result <json>`.
pub fn sweep_result_line(name: &str, result: &Json) -> String {
    format!("worker-rs: sweep {name} result {}", serde_json::to_string(result).unwrap_or_else(|_| "null".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sweep_result_line_has_name_and_counts() {
        assert_eq!(sweep_result_line("api-activity-prune", &json!({ "deleted": 3 })), r#"worker-rs: sweep api-activity-prune result {"deleted":3}"#);
    }

    #[test]
    fn allow_list_keeps_only_ported_names() {
        let a = allow_list(Some(" api-activity-prune, store-activity-prune ,automations-prune,not-a-job,"));
        let mut v: Vec<_> = a.into_iter().collect();
        v.sort();
        assert_eq!(v, vec!["api-activity-prune", "automations-prune", "store-activity-prune"]);
        assert!(allow_list(None).is_empty());
        // fx-rates is a sweep in TS (apps/worker/src/index.ts sweepList): listing it must keep it.
        assert!(allow_list(Some("fx-rates")).contains("fx-rates"));
        // The two listeners (edge purge, storefront warm-up) are listed the same way.
        let l = allow_list(Some("edge-purge,storefront-warmup"));
        assert!(l.contains("edge-purge") && l.contains("storefront-warmup"));
    }
}
