//! review-requests: a copy of `createReviewRequestSweep` (apps/worker/src/reviews.ts) with
//! `queueDueReviewRequests` / `markAndQueue` (packages/plugin-reviews/src/requests.ts) and the
//! settings read like `parseReviewsSettings` (the whole entry must pass the zod schema, else
//! every default applies). No message is sent here: each order gets one `review.request_due`
//! outbox row and the relay + notifications worker (TS) send it.

use crate::db::Cached;
use super::affiliates::{bool_, insert_outbox, int_in, obj, one_of, opt, string};
use super::apps::{app_entry, installed_apps};
use super::prune::js_now;
use super::Ctx;
use crate::db::{store_ids, with_store};
use chrono::{DateTime, Duration, Utc};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

pub const REVIEWS_ID: &str = "reviews";
const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const REQUEST_STALE_AFTER_MS: i64 = 30 * DAY_MS;

/// `ReviewsSettingsSchema.safeParse(raw).success`.
pub fn valid_settings(raw: &Json) -> bool {
    obj(raw, |o| {
        opt(o, "publishing", |v| one_of(v, &["all", "high", "none"]))
            && opt(o, "holdPhotos", bool_)
            && opt(o, "whoCanReview", |v| one_of(v, &["verified", "anyone"]))
            && opt(o, "maxPerDay", |v| int_in(v, 1, 50))
            && opt(o, "requestEmail", |v| {
                obj(v, |r| {
                    opt(r, "enabled", bool_)
                        && opt(r, "daysAfterDelivery", |v| int_in(v, 0, 60))
                        && opt(r, "reminderDays", |v| int_in(v, 0, 60))
                        && opt(r, "subject", |v| string(v, true, 0, 150))
                        && opt(r, "channel", |v| one_of(v, &["email", "whatsapp", "both"]))
                })
            })
            && opt(o, "photoReward", |v| obj(v, |r| opt(r, "enabled", bool_) && opt(r, "percent", |v| int_in(v, 1, 90)) && opt(r, "days", |v| int_in(v, 1, 365))))
            && opt(o, "aiSummary", |v| obj(v, |r| opt(r, "enabled", bool_)))
            && opt(o, "storefront", |v| {
                obj(v, |r| opt(r, "starsOnCards", bool_) && opt(r, "showPhotos", bool_) && opt(r, "sort", |v| one_of(v, &["helpful", "newest", "highest", "lowest"])))
            })
    })
}

/// `settings.requestEmail.enabled` and `.reminderDays` of `parseReviewsSettings`.
pub fn request_settings(apps: Option<&Json>) -> (bool, i64) {
    let raw = app_entry(apps, REVIEWS_ID);
    if !valid_settings(&raw) {
        return (true, 5);
    }
    let r = raw.get("requestEmail");
    let enabled = r.and_then(|r| r.get("enabled")).and_then(Json::as_bool).unwrap_or(true);
    let reminder = r.and_then(|r| r.get("reminderDays")).and_then(Json::as_f64).map(|f| f as i64).unwrap_or(5);
    (enabled, reminder)
}

async fn mark_and_queue(tx: &Transaction<'_>, store: Uuid, rows: &[(Uuid, Uuid)], kind: &str, now: DateTime<Utc>) -> anyhow::Result<u64> {
    if rows.is_empty() {
        return Ok(0);
    }
    let ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    let col = if kind == "request" { "sent_at" } else { "reminder_sent_at" };
    // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
    tx.exec(&format!("update review_request set {col} = $1 where id = any($2)"), &[&now, &ids]).await?;
    let mut orders: Vec<Uuid> = Vec::new();
    for (_, o) in rows {
        if !orders.contains(o) {
            orders.push(*o);
        }
    }
    for o in &orders {
        insert_outbox(tx, store, "review.request_due", json!({ "orderId": o.to_string(), "reviewRequestKind": kind })).await?;
    }
    Ok(orders.len() as u64)
}

/// `queueDueReviewRequests(tx, storeId, settings, now)`.
pub async fn queue_due(tx: &Transaction<'_>, store: Uuid, enabled: bool, reminder_days: i64, now: DateTime<Utc>) -> anyhow::Result<(u64, u64)> {
    if !enabled {
        return Ok((0, 0));
    }
    let stale = Duration::milliseconds(REQUEST_STALE_AFTER_MS);
    let pairs = |rows: Vec<tokio_postgres::Row>| rows.iter().map(|r| (r.get::<_, Uuid>(0), r.get::<_, Uuid>(1))).collect::<Vec<_>>();
    let due = pairs(
        tx.q(
            "select id, order_id from review_request where reviewed_at is null and opted_out_at is null and sent_at is null and due_at <= $1 and due_at > $2 limit 500",
            &[&now, &(now - stale)],
        )
        .await?,
    );
    let requests = mark_and_queue(tx, store, &due, "request", now).await?;
    let mut reminders = 0;
    if reminder_days > 0 {
        let cutoff = now - Duration::milliseconds(reminder_days * DAY_MS);
        let late = pairs(
            tx.q(
                "select id, order_id from review_request where reviewed_at is null and opted_out_at is null and reminder_sent_at is null and sent_at <= $1 and sent_at > $2 limit 500",
                &[&cutoff, &(cutoff - stale)],
            )
            .await?,
        );
        reminders = mark_and_queue(tx, store, &late, "reminder", now).await?;
    }
    Ok((requests, reminders))
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = store_ids(&ctx.pool, "select stores_with_due_review_requests() as id", &[]).await?;
    let (mut requests, mut reminders) = (0, 0);
    for store in &stores {
        let out: anyhow::Result<(u64, u64)> = async {
            if !installed_apps(ctx, store).await?.iter().any(|a| a == REVIEWS_ID) {
                return Ok((0, 0));
            }
            let sid: Uuid = store.parse()?;
            with_store(&ctx.pool, store, move |tx| {
                async move {
                    // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
                    let apps: Option<Json> = tx.q_opt("select apps from store where id = $1", &[&sid]).await?.and_then(|r| r.get(0));
                    let (enabled, reminder_days) = request_settings(apps.as_ref());
                    queue_due(tx, sid, enabled, reminder_days, js_now()).await
                }
                .boxed()
            })
            .await
        }
        .await;
        match out {
            Ok((a, b)) => {
                requests += a;
                reminders += b;
            }
            Err(e) => eprintln!("review request sweep failed {store}: {e:#}"),
        }
    }
    if requests > 0 || reminders > 0 {
        eprintln!("review requests queued requests {requests} reminders {reminders}");
    }
    Ok(json!({ "stores": stores.len(), "requests": requests, "reminders": reminders }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_like_zod() {
        let apps = |e: Json| json!({ "installed": ["reviews"], "settings": { "reviews": e } });
        assert_eq!(request_settings(Some(&apps(json!({ "requestEmail": { "reminderDays": 0 } })))), (true, 0));
        assert_eq!(request_settings(Some(&apps(json!({ "requestEmail": { "enabled": false, "reminderDays": 3 } })))), (false, 3));
        // One bad field anywhere: every default.
        assert_eq!(request_settings(Some(&apps(json!({ "requestEmail": { "enabled": false }, "maxPerDay": 0 })))), (true, 5));
        assert_eq!(request_settings(Some(&apps(json!(null)))), (true, 5));
        assert_eq!(request_settings(None), (true, 5));
    }
}
