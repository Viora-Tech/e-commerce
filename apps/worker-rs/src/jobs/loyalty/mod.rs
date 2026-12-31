//! loyalty-points: a copy of `createLoyaltySweep` (apps/worker/src/loyalty.ts). Every store with
//! the Loyalty points app (`stores_with_loyalty_points()`), per store and in the same separate
//! transactions as TS:
//! 1. the review and birthday entries that are due (`grantReviewPoints`, `grantBirthdayPoints`),
//! 2. every pending entry whose time has come credited, each in its own transaction (one failing
//!    is logged and skipped),
//! 3. the v2 steps (`runLoyaltySweepSteps`: rules from v1 settings, anniversaries, referrals past
//!    their hold, expired points, codes of cancelled orders opened again, expired codes, the
//!    expiry emails queued, tiers once a store-time day),
//! 4. the queued "points expiring" emails sent (the render step builds them, Rust sends them like
//!    `deliverEmailTo`) and marked sent; a switched-off one is marked sent without sending.
//!
//! A store that fails anywhere adds nothing to the totals, as in TS. The engine is in `engine.rs`,
//! balances and store credit in `points.rs`, the settings in `settings.rs`.
//! Parity: tools/parity case `loyalty-points` (rows, results and the emails sent, same as TS).

pub mod engine;
pub mod points;
pub mod settings;

use super::apps::parse_installed;
use super::member_alerts::now_ms;
use super::Ctx;
use crate::db::Cached;
use crate::deliver::{deliver_message_to, Deps};
use chrono::{DateTime, TimeZone, Utc};
use deadpool_postgres::Transaction;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

#[derive(Default, Clone, Copy)]
struct Counts {
    granted: i64,
    credited: i64,
    cancelled: i64,
    reminded: i64,
}

async fn begin<'a>(client: &'a mut deadpool_postgres::Object, store: &str) -> anyhow::Result<Transaction<'a>> {
    let tx = client.transaction().await?;
    tx.exec("select set_config('app.store_id', $1, true)", &[&store]).await?;
    Ok(tx)
}

/// `loyaltyState`: whether the app is installed, and its settings.
async fn state(tx: &Transaction<'_>, store: Uuid) -> anyhow::Result<(bool, settings::Settings)> {
    let row = tx.q_opt("select apps from store where id = $1", &[&store]).await?;
    let apps: Option<Json> = row.and_then(|r| r.get(0));
    let installed = parse_installed(apps.as_ref());
    // `parseAppsSettings`: a value that fails the shape has no settings either.
    let raw = apps.as_ref().filter(|a| apps_shape_ok(a)).and_then(|a| a.get("settings")).and_then(|s| s.get(settings::LOYALTY_APP_ID)).cloned();
    Ok((installed.iter().any(|i| i == settings::LOYALTY_APP_ID), settings::parse(raw.as_ref())))
}

/// Whether `store.apps` passes `AppsSettingsSchema` (else TS reads the defaults: no settings).
fn apps_shape_ok(a: &Json) -> bool {
    let Some(o) = a.as_object() else { return false };
    let installed_ok = match o.get("installed") {
        None => true,
        Some(Json::Array(v)) => v.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty())),
        _ => false,
    };
    installed_ok && o.get("settings").is_none_or(Json::is_object)
}

/// "15 January 2027": `formatInZone(dayStart(day), { day: 'numeric', month: 'long', year: 'numeric' })`.
fn long_day(day: &str) -> anyhow::Result<String> {
    let d = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")?;
    Ok(d.format("%-d %B %Y").to_string())
}

/// Step 4: the queued "points expiring" emails.
async fn send_emails(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, s: &settings::Settings, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let due = tx
        .q(
            "select n.id, n.template, n.data, c.email, c.name from loyalty_notification n join customer c on c.id = n.customer_id \
             where n.sent_at is null and n.template = any($1) order by n.created_at asc limit 100",
            &[&vec!["points_expiring".to_string()]],
        )
        .await?;
    if due.is_empty() {
        return Ok(0);
    }
    let fallback = std::env::var("STOREFRONT_URL").ok().filter(|u| !u.is_empty()).unwrap_or_else(|| "http://localhost:3100".into());
    let origin = crate::order_notify::storefront_origin(tx, store, &fallback).await?;
    let base = origin.trim_end_matches('/');
    let mut sent = 0;
    for r in due {
        let (id, template, data): (Uuid, String, Json) = (r.get(0), r.get(1), r.get(2));
        let (email, name): (Option<String>, Option<String>) = (r.get(3), r.get(4));
        let on = settings::email_on(s, &settings::email_key(&template, &data));
        if let (Some(email), true) = (email.filter(|e| !e.is_empty()), on) {
            let first = name.as_deref().and_then(|n| n.split(' ').next()).filter(|f| !f.is_empty()).unwrap_or("there");
            let last = data.get("lastDay").and_then(Json::as_str).unwrap_or_default();
            let mut m = Map::new();
            m.insert("customerName".into(), json!(first));
            if !base.is_empty() {
                m.insert("actionUrl".into(), json!(format!("{base}/account/points")));
            }
            let pick = |k: &str| data.get(k).cloned().unwrap_or(Json::Null);
            m.insert("points".into(), json!({ "expiringPoints": pick("expiringPoints"), "lastDay": long_day(last)?, "balancePoints": pick("balancePoints") }));
            // rust-api-ok: one delivery per queued email, as TS
            deliver_message_to(tx, deps, store, "points_expiring", Some(&email), None, &Json::Object(m)).await?;
            sent += 1;
        }
        tx.exec("update loyalty_notification set sent_at = $2 where id = any($1) and sent_at is null", &[&vec![id], &now]).await?;
    }
    Ok(sent)
}

async fn run_store(ctx: &Ctx, deps: &Deps<'_>, store: &str, now: DateTime<Utc>) -> anyhow::Result<Counts> {
    let sid: Uuid = store.parse()?;
    let mut c = Counts::default();
    let mut client = ctx.pool.get().await?;
    let tx = begin(&mut client, store).await?;
    let (installed, s) = state(&tx, sid).await?;
    if !installed {
        tx.commit().await?;
        return Ok(c);
    }
    c.granted += engine::grant_review_points(&tx, sid, &s, now).await?;
    c.granted += engine::grant_birthday_points(&tx, sid, &s, now).await?;
    tx.commit().await?;
    let tx = begin(&mut client, store).await?;
    let ids = engine::due_entry_ids(&tx, now).await?;
    tx.commit().await?;
    for id in ids {
        let out: anyhow::Result<engine::Credit> = async {
            // rust-api-ok: each due entry in its own transaction, as TS (one failing never blocks the rest)
            let tx = begin(&mut client, store).await?;
            let done = engine::credit_due_entry(&tx, sid, id, &s, now).await?;
            tx.commit().await?;
            Ok(done)
        }
        .await;
        match out {
            Ok(engine::Credit::Credited) => c.credited += 1,
            Ok(engine::Credit::Cancelled) => c.cancelled += 1,
            Ok(engine::Credit::Skipped) => {}
            Err(e) => eprintln!("loyalty points credit failed {store} {id}: {e:#}"),
        }
    }
    let tx = begin(&mut client, store).await?;
    engine::run_sweep_steps(&tx, sid, &s, now).await?;
    tx.commit().await?;
    let tx = begin(&mut client, store).await?;
    c.reminded += send_emails(&tx, deps, sid, &s, now).await?;
    tx.commit().await?;
    Ok(c)
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let now = Utc.timestamp_millis_opt(now_ms()).single().unwrap_or_default();
    let stores = crate::db::store_ids(&ctx.pool, "select stores_with_loyalty_points() as id", &[]).await?;
    let render = crate::render::Renderer::default();
    let deps = Deps { http: &ctx.http, render: &render };
    let mut t = Counts::default();
    for store in &stores {
        match run_store(ctx, &deps, store, now).await {
            Ok(c) => {
                t.granted += c.granted;
                t.credited += c.credited;
                t.cancelled += c.cancelled;
                t.reminded += c.reminded;
            }
            Err(e) => eprintln!("loyalty points sweep failed {store}: {e:#}"),
        }
    }
    if t.granted + t.credited + t.cancelled + t.reminded > 0 {
        eprintln!("loyalty points granted {} credited {} cancelled {} reminded {}", t.granted, t.credited, t.cancelled, t.reminded);
    }
    Ok(json!({ "stores": stores.len(), "granted": t.granted, "credited": t.credited, "cancelled": t.cancelled, "reminded": t.reminded }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_days_and_apps_shape() {
        assert_eq!(long_day("2027-01-05").unwrap(), "5 January 2027");
        assert!(apps_shape_ok(&json!({ "installed": ["loyalty"], "settings": {} })));
        assert!(!apps_shape_ok(&json!({ "installed": [""] })));
        assert!(!apps_shape_ok(&json!({ "settings": [] })));
    }
}
