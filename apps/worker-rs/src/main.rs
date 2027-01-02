//! worker-rs: the Koomerce background worker in Rust (Rust plan step 3). Off by default.
//!
//! The TS worker (apps/worker) keeps every job unless its name is on `RUST_WORKER_JOBS`
//! (comma list, e.g. `api-activity-prune,store-activity-prune`). The TS worker then schedules
//! those sweeps on `{system}-sweeps-rs` instead of `{system}-sweeps`, and this process consumes
//! that queue with the same BullMQ lifecycle (see src/bull). Commands:
//!
//! - `worker-rs run`               consume `{system}-sweeps-rs` (and the heartbeat if listed)
//! - `worker-rs once <sweep>`      run one sweep now, no queue (parity harness)
//! - `worker-rs theme-convert <store> <theme>`  convert one uploaded Shopify theme now
//! - `worker-rs test-queue <name>` consume a test queue with the harness processor (tools/queue)
//! - `worker-rs list`              the sweeps this build can run

mod bull;
mod db;
mod jobs;
mod ses;
mod render;
mod deliver;
mod secrets;
mod order_notify;
mod payment_settings;
mod rls;
mod store_changes;

use bull::{Job, JobError, Processor, Worker, WorkerOpts};
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use std::sync::Arc;
use tokio::sync::watch;

pub const SWEEPS_RS_QUEUE: &str = "{system}-sweeps-rs";
pub const HEARTBEAT_QUEUE: &str = "{system}-heartbeat";

fn env(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.is_empty())
}

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let cmd = args.get(1).map(String::as_str).unwrap_or("run");
    let redis_url = env("REDIS_URL").unwrap_or_else(|| "redis://127.0.0.1:6379".into());
    let prefix = env("BULL_PREFIX").unwrap_or_else(|| "bull".into());
    match cmd {
        "list" => {
            for name in jobs::names() {
                println!("{name}");
            }
            Ok(())
        }
        "restock" => {
            // One `{back-in-stock}-restock` job: worker-rs restock <storeId> <variantId>
            let (Some(store), Some(variant)) = (args.get(2), args.get(3)) else {
                anyhow::bail!("usage: worker-rs restock <storeId> <variantId>");
            };
            let ctx = jobs::Ctx::from_env().await?;
            println!("{}", serde_json::to_string(&jobs::back_in_stock::restock(&ctx, store, variant.parse()?).await?)?);
            Ok(())
        }
        "cart-facts" => {
            let store = args.get(2).ok_or_else(|| anyhow::anyhow!("usage: worker-rs cart-facts <storeId>"))?;
            let ctx = jobs::Ctx::from_env().await?;
            println!("{}", serde_json::to_string(&jobs::cart_suggestions::facts(&ctx, store).await?)?);
            Ok(())
        }
        "theme-convert" => {
            // One conversion now, no queue: worker-rs theme-convert <storeId> <themeId>
            let (Some(store), Some(theme)) = (args.get(2), args.get(3)) else { anyhow::bail!("usage: worker-rs theme-convert <storeId> <themeId>") };
            let out = jobs::theme_convert::run(&json!({ "storeId": store, "themeId": theme })).await.map_err(|e| anyhow::anyhow!("{e:?}"))?;
            println!("{}", serde_json::to_string(&out)?);
            Ok(())
        }
        "once" => {
            let name = args.get(2).ok_or_else(|| anyhow::anyhow!("usage: worker-rs once <sweep>"))?;
            let ctx = jobs::Ctx::from_env().await?;
            let out = jobs::run(&ctx, name).await?;
            println!("{}", serde_json::to_string(&out)?);
            Ok(())
        }
        "outbox-relay-store" => {
            // One nudge of the relay queue (`{ storeId }`), no queue: worker-rs outbox-relay-store <storeId>
            let store = args.get(2).ok_or_else(|| anyhow::anyhow!("usage: worker-rs outbox-relay-store <storeId>"))?;
            let ctx = jobs::Ctx::from_env().await?;
            println!("{}", serde_json::to_string(&jobs::outbox_relay::run_for(&ctx, Some(store.clone())).await?)?);
            Ok(())
        }
        "deliver" => {
            // One message through the Rust delivery path (parity harness):
            // worker-rs deliver <storeId> <template> '{"to":{"email":..,"phone":..},"data":{..}}'
            let (Some(store), Some(template), Some(case)) = (args.get(2), args.get(3), args.get(4)) else {
                anyhow::bail!("usage: worker-rs deliver <storeId> <template> <case json>");
            };
            let case: Json = serde_json::from_str(case)?;
            let ctx = jobs::Ctx::from_env().await?;
            let render = render::Renderer::default();
            let sid: uuid::Uuid = store.parse()?;
            let (template, http) = (template.clone(), ctx.http.clone());
            let out = db::with_store(&ctx.pool, store, |tx| {
                async move {
                    let deps = deliver::Deps { http: &http, render: &render };
                    let to = case.get("to").cloned().unwrap_or(Json::Null);
                    let email = to.get("email").and_then(Json::as_str);
                    let phone = to.get("phone").and_then(Json::as_str);
                    let data = case.get("data").cloned().unwrap_or(json!({}));
                    deliver::deliver_message_to(tx, &deps, sid, &template, email, phone, &data).await
                }
                .boxed()
            })
            .await?;
            println!("{}", serde_json::to_string(&out.iter().map(|r| r.to_json()).collect::<Vec<_>>())?);
            Ok(())
        }
        "notify" => {
            // One order message through the Rust path (parity harness):
            // worker-rs notify <storeId> '{"orderId":..,"template":..,"custom"?:..,"requires"?:..,"resend"?:bool}'
            let (Some(store), Some(case)) = (args.get(2), args.get(3)) else {
                anyhow::bail!("usage: worker-rs notify <storeId> <case json>");
            };
            let case: Json = serde_json::from_str(case)?;
            let ctx = jobs::Ctx::from_env().await?;
            let render = render::Renderer::default();
            let sid: uuid::Uuid = store.parse()?;
            let input = order_notify::NotifyInput {
                order: case.get("orderId").and_then(Json::as_str).unwrap_or_default().parse()?,
                template: case.get("template").and_then(Json::as_str).unwrap_or_default().to_string(),
                custom: case.get("custom").cloned(),
                requires: case.get("requires").and_then(Json::as_str).map(String::from),
                resend: case.get("resend").and_then(Json::as_bool).unwrap_or(false),
                return_id: case.get("returnId").and_then(Json::as_str).map(str::parse).transpose()?,
                refund_id: case.get("refundId").and_then(Json::as_str).map(str::parse).transpose()?,
                shipment_id: case.get("shipmentId").and_then(Json::as_str).map(str::parse).transpose()?,
            };
            let http = ctx.http.clone();
            let out = db::with_store(&ctx.pool, store, |tx| {
                async move {
                    let deps = deliver::Deps { http: &http, render: &render };
                    order_notify::deliver_notification(tx, &deps, sid, &input).await
                }
                .boxed()
            })
            .await?;
            println!("{}", serde_json::to_string(&out.iter().map(|r| r.to_json()).collect::<Vec<_>>())?);
            Ok(())
        }
        "test-queue" => {
            let queue = args.get(2).ok_or_else(|| anyhow::anyhow!("usage: worker-rs test-queue <queue>"))?;
            let concurrency: usize = env("CONCURRENCY").and_then(|c| c.parse().ok()).unwrap_or(1);
            let client = redis::Client::open(redis_url)?;
            let mut opts = WorkerOpts { concurrency, ..Default::default() };
            // The stalled-job test shortens these (tools/queue-harness.ts).
            if let Some(v) = env("STALLED_INTERVAL").and_then(|v| v.parse().ok()) {
                opts.stalled_interval = v;
            }
            if let Some(v) = env("MAX_STALLED_COUNT").and_then(|v| v.parse().ok()) {
                opts.max_stalled_count = v;
            }
            // The fairness test (tools/fair-harness.ts) turns per-store slots on.
            if let Some(per_store) = env("FAIR_PER_STORE").and_then(|v| v.parse().ok()) {
                let mut f = bull::fair::FairOpts::per_store(per_store);
                if let Some(v) = env("FAIR_LEASE_MS").and_then(|v| v.parse().ok()) {
                    f.lease_ms = v;
                }
                if let Some(v) = env("FAIR_RETRY_MS").and_then(|v| v.parse().ok()) {
                    f.retry_delay_ms = v;
                }
                opts.fair = Some(f);
            }
            let worker = Worker::new(&client, &prefix, queue, opts, test_processor()).await?;
            serve(worker).await
        }
        "run" => {
            let ctx = Arc::new(jobs::Ctx::from_env().await?);
            // Store jobs lean on row-level security: refuse to start on a login it does not hold.
            let verdict = rls::check(&ctx.pool).await?;
            if !verdict.held {
                anyhow::bail!(
                    "worker-rs: ERROR the DATABASE_URL login is not held by row-level security ({}): no job is taken. Use the `app` role.",
                    verdict.detail
                );
            }
            let allow = jobs::allow_list(env("RUST_WORKER_JOBS").as_deref());
            println!("worker-rs: running sweeps {:?} from {SWEEPS_RS_QUEUE}", allow);
            let client = redis::Client::open(redis_url)?;
            let opts = WorkerOpts { concurrency: 6, ..Default::default() };
            let heartbeat = allow.contains("heartbeat");
            let theme_convert = allow.contains("theme-convert");
            let worker = Worker::new(&client, &prefix, SWEEPS_RS_QUEUE, opts, jobs::sweep_processor(ctx.clone(), allow.clone())).await?;
            let mut workers = vec![worker];
            // Edge purge and the storefront warm-up: listeners, not queues (jobs::listener_jobs).
            let listening = jobs::start_listeners(&ctx, &allow)?;
            if !listening.is_empty() {
                println!("worker-rs: listening on storefront_cache for {listening:?}");
            }
            if heartbeat {
                // Like createHeartbeat: nothing to do, the finished job is the liveness signal.
                let beat: Processor = Arc::new(|_job: Job| async { Ok(Json::Null) }.boxed());
                workers.push(Worker::new(&client, &prefix, HEARTBEAT_QUEUE, WorkerOpts::default(), beat).await?);
            }
            if theme_convert {
                // One theme at a time (a conversion renders every section a few dozen times).
                let opts = WorkerOpts { lock_duration: 120_000, ..Default::default() };
                workers.push(Worker::new(&client, &prefix, jobs::theme_convert::THEME_CONVERT_QUEUE, opts, jobs::theme_convert::processor()).await?);
            }
            // The outbox relay's queue (apps/worker/src/outbox-relay.ts): ticks and nudges, one at a time.
            if allow.contains("outbox-relay") {
                workers.push(Worker::new(&client, &prefix, jobs::outbox_relay::OUTBOX_RELAY_QUEUE, WorkerOpts::default(), jobs::outbox_relay::processor(ctx.clone())).await?);
            }
            // The automation trigger and step queues (apps/worker/src/automations.ts), fair per store.
            if allow.contains("automations-trigger") || allow.contains("automations-step") {
                let render = Arc::new(render::Renderer::default());
                let mut conn = ctx.redis.clone();
                bull::scripts::set_queue_meta(&mut conn, &bull::Keys::new(&prefix, jobs::automations::STEP_QUEUE)).await?;
                for (name, queue, limits, step) in [
                    ("automations-trigger", jobs::automations::TRIGGER_QUEUE, "automationsTrigger", false),
                    ("automations-step", jobs::automations::STEP_QUEUE, "automationsStep", true),
                ] {
                    if !allow.contains(name) {
                        continue;
                    }
                    let (concurrency, per_store) = bull::fair::queue_limits(limits).unwrap_or((10, 4));
                    let opts = WorkerOpts { concurrency, fair: Some(bull::fair::FairOpts::per_store(per_store)), ..Default::default() };
                    workers.push(Worker::new(&client, &prefix, queue, opts, jobs::automations::queue_processor(ctx.clone(), render.clone(), step)).await?);
                }
            }
            // The campaign send queue (apps/worker/src/marketing.ts `send`), fair per store.
            if allow.contains("marketing-send") {
                let render = Arc::new(render::Renderer::default());
                let (concurrency, per_store) = bull::fair::queue_limits("marketingSend").unwrap_or((2, 1));
                let opts = WorkerOpts { concurrency, fair: Some(bull::fair::FairOpts::per_store(per_store)), ..Default::default() };
                workers.push(Worker::new(&client, &prefix, jobs::marketing::SEND_QUEUE, opts, jobs::marketing::send::queue_processor(ctx.clone(), render)).await?);
            }
            // The queue workers of jobs/queue_workers (notifications, push, Inbox WhatsApp, Pixels,
            // sales channels, back in stock), each only when named.
            if jobs::queue_workers::NAMES.iter().any(|n| allow.contains(*n)) {
                let render = Arc::new(render::Renderer::default());
                for (queue, opts, processor) in jobs::queue_workers::allowed(ctx.clone(), render, &allow) {
                    workers.push(Worker::new(&client, &prefix, queue, opts, processor).await?);
                }
            }
            serve_all(workers).await
        }
        "queue-jobs" => {
            // The parity harness: worker-rs queue-jobs <queue>, WRS_CASE = [{ data, attemptsMade?,
            // attempts?, id? }, ...], each run in turn as that queue's worker would; prints the results.
            let queue = args.get(2).ok_or_else(|| anyhow::anyhow!("usage: worker-rs queue-jobs <queue>"))?;
            let cases: Vec<Json> = serde_json::from_str(&env("WRS_CASE").unwrap_or_else(|| "[]".into()))?;
            let ctx = jobs::Ctx::from_env().await?;
            println!("{}", serde_json::to_string(&jobs::queue_workers::harness(&ctx, queue, &cases).await)?);
            Ok(())
        }
        "marketing-send-jobs" => {
            // The parity harness: worker-rs marketing-send-jobs, WRS_CASE = [job data, ...], each
            // job run in turn as the queue worker would; prints the results.
            let jobs_in: Vec<Json> = serde_json::from_str(&env("WRS_CASE").unwrap_or_else(|| "[]".into()))?;
            let ctx = jobs::Ctx::from_env().await?;
            let render = Arc::new(render::Renderer::default());
            let mut out = vec![];
            for data in &jobs_in {
                out.push(jobs::marketing::send::run_job(&ctx, &render, data).await.unwrap_or_else(|e| json!({ "error": format!("{e:#}") })));
            }
            println!("{}", serde_json::to_string(&out)?);
            Ok(())
        }
        "automation-jobs" => {
            // The parity harness: worker-rs automation-jobs <trigger|step>, WRS_CASE = [job data, ...],
            // each job run in turn as the queue worker would; prints the results.
            let kind = args.get(2).map(String::as_str).unwrap_or("");
            let jobs_in: Vec<Json> = serde_json::from_str(&env("WRS_CASE").unwrap_or_else(|| "[]".into()))?;
            let ctx = jobs::Ctx::from_env().await?;
            // A Node Queue writes its meta when made; the TS side's step Queue does.
            let mut conn = ctx.redis.clone();
            bull::scripts::set_queue_meta(&mut conn, &bull::Keys::new(&ctx.prefix, jobs::automations::STEP_QUEUE)).await?;
            let render = render::Renderer::default();
            let mut out = vec![];
            for data in &jobs_in {
                let r = if kind == "step" { jobs::automations::step::run_job(&ctx, &render, data).await } else { jobs::automations::trigger::run_job(&ctx, &render, data).await };
                out.push(r.unwrap_or_else(|e| json!({ "error": format!("{e:#}") })));
            }
            println!("{}", serde_json::to_string(&out)?);
            Ok(())
        }
        other => anyhow::bail!("unknown command {other}"),
    }
}

async fn serve(worker: Arc<Worker>) -> anyhow::Result<()> {
    serve_all(vec![worker]).await
}

async fn serve_all(workers: Vec<Arc<Worker>>) -> anyhow::Result<()> {
    let (tx, rx) = watch::channel(false);
    let handles: Vec<_> = workers.into_iter().map(|w| tokio::spawn(w.run(rx.clone()))).collect();
    shutdown_signal().await;
    eprintln!("worker-rs: stopping, letting running jobs finish");
    let _ = tx.send(true);
    for h in handles {
        let _ = h.await;
    }
    Ok(())
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("sigterm");
        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
        // Also stop when the harness writes a stop file (Windows has no SIGTERM for console apps).
    }
}

/// The queue harness processor: `data.failTimes` fails the first N attempts, `data.unrecoverable`
/// fails without retry, `data.sleepMs` waits first, and the result echoes the job.
fn test_processor() -> Processor {
    Arc::new(|job: Job| {
        async move {
            let started = bull::now_ms();
            let sleep = job.data.get("sleepMs").and_then(Json::as_u64).unwrap_or(0);
            if sleep > 0 {
                tokio::time::sleep(std::time::Duration::from_millis(sleep)).await;
            }
            if job.data.get("unrecoverable").and_then(Json::as_bool).unwrap_or(false) {
                return Err(JobError::Unrecoverable("unrecoverable on purpose".into()));
            }
            let fail = job.data.get("failTimes").and_then(Json::as_i64).unwrap_or(0);
            if job.attempts_made < fail {
                return Err(JobError::Fail(format!("fail on purpose {}", job.attempts_made + 1)));
            }
            // The fairness test times each run to measure how many of a store's jobs overlapped.
            if job.data.get("timed").and_then(Json::as_bool).unwrap_or(false) {
                let ended = bull::now_ms();
                return Ok(json!({ "by": "rust", "name": job.name, "attempt": job.attempts_made + 1, "startedAt": started, "endedAt": ended }));
            }
            Ok(json!({ "by": "rust", "name": job.name, "attempt": job.attempts_made + 1 }))
        }
        .boxed()
    })
}
