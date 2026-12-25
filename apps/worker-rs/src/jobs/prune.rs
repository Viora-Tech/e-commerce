//! Pure-database prunes, each a copy of its TS sweep (same lister, same SQL, same result object):
//! api-activity-prune, store-activity-prune, automations-prune, pixels-prune, retention-prune.

use crate::db::Cached;
use super::Ctx;
use crate::db::{store_ids, with_store};
use chrono::{DateTime, Datelike, Duration, NaiveDate, TimeZone, Utc};
use futures_util::FutureExt;
use serde_json::{json, Value as Json};

const DAY_MS: i64 = 86_400_000;

/// `new Date()`: now to the millisecond, as JS hands it to Postgres.
pub fn js_now() -> DateTime<Utc> {
    Utc.timestamp_millis_opt(crate::bull::now_ms()).unwrap()
}

fn minus_days(now: DateTime<Utc>, days: i64) -> DateTime<Utc> {
    now - Duration::milliseconds(days * DAY_MS)
}

/// `d.setMonth(d.getMonth() - n)` in JS (UTC, as the worker container runs): the day of month is
/// kept and overflows into the next month (31 Mar - 1 month = 3 Mar, like JS).
pub fn js_minus_months(now: DateTime<Utc>, n: i32) -> DateTime<Utc> {
    let total = now.year() * 12 + now.month0() as i32 - n;
    let (y, m0) = (total.div_euclid(12), total.rem_euclid(12) as u32);
    let first = NaiveDate::from_ymd_opt(y, m0 + 1, 1).unwrap();
    let date = first + Duration::days(now.day() as i64 - 1);
    Utc.from_utc_datetime(&date.and_time(now.time()))
}

/// `dayKey(at)` from @commerce/dates: the calendar day in India (Asia/Kolkata, +05:30, no DST).
pub fn day_key_india(at: DateTime<Utc>) -> NaiveDate {
    (at + Duration::minutes(330)).date_naive()
}

/// api-activity-prune (`createApiActivityPrune`): MCP & API activity older than 90 days.
pub async fn api_activity(ctx: &Ctx) -> anyhow::Result<Json> {
    let now = js_now();
    let cutoff = minus_days(now, 90);
    let mut deleted = 0u64;
    for store in store_ids(&ctx.pool, "select stores_with_old_api_activity($1::timestamptz) as id", &[&now]).await? {
        deleted += with_store(&ctx.pool, &store, |tx| {
            // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
            async move { Ok(tx.exec("delete from api_activity where created_at < $1", &[&cutoff]).await?) }.boxed()
        })
        .await?;
    }
    Ok(json!({ "deleted": deleted }))
}

/// store-activity-prune (`createStoreActivityPrune`): Settings → Activity log rows older than a year.
pub async fn store_activity(ctx: &Ctx) -> anyhow::Result<Json> {
    let now = js_now();
    let cutoff = minus_days(now, 365);
    let mut deleted = 0u64;
    for store in store_ids(&ctx.pool, "select stores_with_old_store_activity($1::timestamptz) as id", &[&now]).await? {
        deleted += with_store(&ctx.pool, &store, |tx| {
            // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
            async move { Ok(tx.exec("delete from store_activity where created_at < $1", &[&cutoff]).await?) }.boxed()
        })
        .await?;
    }
    Ok(json!({ "deleted": deleted }))
}

const OPEN_RUN_STATUSES: &str = "('queued','running','waiting','awaiting_approval')";

/// automations-prune (`runAutomationPruneJob`): step detail over 90 days (not of open runs), closed
/// runs over 13 months. One store failing is logged and the rest go on.
pub async fn automations(ctx: &Ctx) -> anyhow::Result<Json> {
    let now = js_now();
    let step_cutoff = minus_days(now, 90);
    let run_cutoff = js_minus_months(now, 13);
    let (mut stores, mut steps, mut runs) = (0u64, 0u64, 0u64);
    for store in store_ids(&ctx.pool, "select stores_with_old_automation_runs($1::timestamptz) as id", &[&now]).await? {
        let r = with_store(&ctx.pool, &store, |tx| {
            async move {
                let s = tx
                    // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
                    .exec(
                        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
                        &format!("delete from automation_step_run where started_at < $1 and run_id not in (select id from automation_run where status in {OPEN_RUN_STATUSES})"),
                        &[&step_cutoff],
                    )
                    .await?;
                let r = tx
                    .exec(
                        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
                        &format!("delete from automation_run where status not in {OPEN_RUN_STATUSES} and (finished_at < $1 or (finished_at is null and started_at < $1))"),
                        &[&run_cutoff],
                    )
                    .await?;
                Ok((s, r))
            }
            .boxed()
        })
        .await;
        match r {
            Ok((s, r)) => {
                stores += 1;
                steps += s;
                runs += r;
            }
            Err(e) => eprintln!("[automations] prune {store} failed: {e:#}"),
        }
    }
    Ok(json!({ "stores": stores, "steps": steps, "runs": runs }))
}

/// pixels-prune (`runPixelPruneJob`): event log and day rows over 30 days, and orders' tracking
/// IP and user agent 30 days after the order.
pub async fn pixels(ctx: &Ctx) -> anyhow::Result<Json> {
    let now = js_now();
    let cutoff = minus_days(now, 30);
    let day = day_key_india(cutoff);
    let (mut stores, mut logs, mut days, mut orders) = (0u64, 0u64, 0u64, 0u64);
    for store in store_ids(&ctx.pool, "select stores_with_old_pixel_data($1::timestamptz) as id", &[&now]).await? {
        let sid: uuid::Uuid = store.parse()?;
        let r = with_store(&ctx.pool, &store, |tx| {
            async move {
                // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
                let l = tx.exec("delete from pixel_event_log where store_id = $1 and created_at < $2", &[&sid, &cutoff]).await?;
                let d = tx.exec("delete from pixel_event_day where store_id = $1 and day < $2", &[&sid, &day]).await?;
                let o = tx
                    .exec(
                        "update \"order\" set tracking = tracking - 'ip' - 'ua' where store_id = $1 and placed_at < $2 and (tracking ? 'ip' or tracking ? 'ua')",
                        &[&sid, &cutoff],
                    )
                    .await?;
                Ok((l, d, o))
            }
            .boxed()
        })
        .await;
        match r {
            Ok((l, d, o)) => {
                stores += 1;
                logs += l;
                days += d;
                orders += o;
            }
            Err(e) => eprintln!("[pixels] prune {store} failed: {e:#}"),
        }
    }
    Ok(json!({ "stores": stores, "logs": logs, "days": days, "orders": orders }))
}

const BATCH: i64 = 500;
const MAX_BATCHES: usize = 100;

/// retention-prune (`runRetentionJob`): carts, dispatched outbox rows, old webhook payloads and
/// discovery events, 500 rows per statement, each batch in its own transaction.
pub async fn retention(ctx: &Ctx) -> anyhow::Result<Json> {
    retention_with(ctx, BATCH).await
}

pub async fn retention_with(ctx: &Ctx, limit: i64) -> anyhow::Result<Json> {
    let now = js_now();
    let cutoff30 = minus_days(now, 30);
    let cutoff90 = minus_days(now, 90);
    let cutoff180 = minus_days(now, 180);
    let parts: [(&str, &str); 5] = [
        ("carts", ""),
        ("outboxEvents", "delete from outbox_event where id in (select id from outbox_event where dispatched_at < $1 limit $2 for update skip locked)"),
        (
            "paymentPayloads",
            "update payment_event set payload = '{}'::jsonb where id in (select id from payment_event where status in ('processed','failed') and received_at < $1 and payload <> '{}'::jsonb limit $2 for update skip locked)",
        ),
        (
            "shipmentPayloads",
            "update shipment_webhook_event set payload = '{}'::jsonb where id in (select id from shipment_webhook_event where status in ('processed','failed') and received_at < $1 and payload <> '{}'::jsonb limit $2 for update skip locked)",
        ),
        ("discoveryEvents", "delete from discovery_event where id in (select id from discovery_event where created_at < $1 limit $2 for update skip locked)"),
    ];
    let mut out = serde_json::Map::new();
    out.insert("stores".into(), json!(0));
    for (p, _) in &parts {
        out.insert((*p).into(), json!(0));
    }
    let stores = store_ids(&ctx.pool, "select stores_with_retention_due($1::timestamptz) as id", &[&now]).await?;
    out.insert("stores".into(), json!(stores.len()));
    for store in &stores {
        for (part, sql) in &parts {
            let mut total = 0i64;
            let mut failed = None;
            for _ in 0..MAX_BATCHES {
                let sql = sql.to_string();
                let part = part.to_string();
                let n = with_store(&ctx.pool, store, move |tx| {
                    async move {
                        if part == "carts" {
                            return prune_cart_batch(tx, cutoff30, cutoff90, limit).await;
                        }
                        let cutoff = match part.as_str() {
                            "outboxEvents" => cutoff30,
                            "discoveryEvents" => cutoff90,
                            _ => cutoff180,
                        };
                        // rust-api-ok: per store, per table, capped batches of deletes so no transaction runs long
                        Ok(tx.exec(sql.as_str(), &[&cutoff, &limit]).await? as i64)
                    }
                    .boxed()
                })
                .await;
                match n {
                    Ok(n) => {
                        total += n;
                        if n < limit {
                            break;
                        }
                    }
                    Err(e) => {
                        failed = Some(e);
                        break;
                    }
                }
            }
            if let Some(e) = failed {
                eprintln!("[retention] {part} for {store} failed: {e:#}");
            }
            let prev = out.get(*part).and_then(Json::as_i64).unwrap_or(0);
            out.insert((*part).into(), json!(prev + total));
        }
    }
    Ok(Json::Object(out))
}

/// `pruneCartBatch` (packages/core/src/retention/carts.ts).
async fn prune_cart_batch(tx: &deadpool_postgres::Transaction<'_>, cutoff: DateTime<Utc>, recoverable: DateTime<Utc>, limit: i64) -> anyhow::Result<i64> {
    let rows = tx
        .q(
            "select id from cart where (status = 'open' and email is null and phone is null and updated_at < $1) \
             or (status <> 'converted' and (email is not null or phone is not null) and updated_at < $2) \
             or (status = 'converted' and updated_at < $1) limit $3 for update skip locked",
            &[&cutoff, &recoverable, &limit],
        )
        .await?;
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    if ids.is_empty() {
        return Ok(0);
    }
    tx.exec("update notification set cart_id = null where cart_id = any($1)", &[&ids]).await?;
    tx.exec("update marketing_automation_run set cart_id = null where cart_id = any($1)", &[&ids]).await?;
    tx.exec("delete from cart_line where cart_id = any($1)", &[&ids]).await?;
    tx.exec("delete from cart where id = any($1)", &[&ids]).await?;
    Ok(ids.len() as i64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn months_like_js_set_month() {
        let d = Utc.with_ymd_and_hms(2027, 3, 31, 10, 0, 0).unwrap();
        // JS: new Date('2027-03-31T10:00Z').setUTCMonth(1) -> 2027-03-03 (Feb 31 overflows).
        assert_eq!(js_minus_months(d, 1), Utc.with_ymd_and_hms(2027, 3, 3, 10, 0, 0).unwrap());
        assert_eq!(js_minus_months(d, 13), Utc.with_ymd_and_hms(2026, 3, 3, 10, 0, 0).unwrap());
        let d = Utc.with_ymd_and_hms(2026, 12, 24, 1, 2, 3).unwrap();
        assert_eq!(js_minus_months(d, 13), Utc.with_ymd_and_hms(2025, 11, 24, 1, 2, 3).unwrap());
    }

    #[test]
    fn india_day() {
        let at = Utc.with_ymd_and_hms(2026, 12, 24, 19, 0, 0).unwrap();
        assert_eq!(day_key_india(at), NaiveDate::from_ymd_opt(2026, 12, 25).unwrap());
    }
}
