//! The `preorder-balance` sweep (apps/worker/src/preorder-balance.ts `createPreorderBalanceJob`,
//! every minute): every store with deposit pre-order balances owed walks its candidates
//! (`runBalanceSchedule`, core preorder/balance-schedule.ts) and takes each one's next step
//! (`nextBalanceStep`, from `store.preorder`):
//!
//! - **remind** (`sendBalanceReminder`: the reminder count moved under a conditional update and
//!   one `order.balance_reminder` outbox row): **Rust**.
//! - **request** (`requestBalance`: a balance payment link and the shopper's email): **TS step**
//!   (`money:balanceRequest`, render/money.ts).
//! - **expire** (`expireUnpaidBalance`: open balance attempts checked with the gateway, then the
//!   cancel through `cancelOrder` and, with `cancel_refund`, the deposit refunded): **TS step**
//!   (`money:balanceExpire`).
//!
//! Candidates, the schedule and the counts are Rust; the money moves in the TS process with the
//! providers TS resolves, so stock, refunds and order statuses match TS. One order or store
//! failing is logged and skipped.

use super::prune::js_now;
use super::shipping_tracker::recompute::outbox;
use super::Ctx;
use crate::db::{store_ids, with_store, Cached};
use chrono::{DateTime, Utc};
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

const DAY_MS: i64 = 86_400_000;
const BATCH: i64 = 100;

/// `PreorderStoreSettings` as the schedule reads it.
#[derive(Debug, Clone, PartialEq)]
struct Settings {
    auto_request_days: Option<i64>,
    reminder_days: Vec<i64>,
    unpaid_action: String,
    pay_within_days: i64,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { auto_request_days: None, reminder_days: vec![3, 6], unpaid_action: "none".into(), pay_within_days: 10 }
    }
}

fn int_in(v: &Json, min: i64, max: i64) -> Option<i64> {
    let f = v.as_f64()?;
    (f.fract() == 0.0 && f >= min as f64 && f <= max as f64).then_some(f as i64)
}

/// `parsePreorderStoreSettings(raw)`: a blob failing the schema reads as the defaults.
fn parse_settings(raw: Option<&Json>) -> Settings {
    let empty = json!({});
    let raw = match raw {
        None | Some(Json::Null) => &empty,
        Some(r) => r,
    };
    let Some(o) = raw.as_object() else { return Settings::default() };
    let mut s = Settings::default();
    match o.get("autoRequestDaysBeforeShip") {
        None | Some(Json::Null) => {}
        Some(v) => match int_in(v, 0, 90) {
            Some(n) => s.auto_request_days = Some(n),
            None => return Settings::default(),
        },
    }
    if let Some(v) = o.get("reminderDays") {
        let Some(a) = v.as_array().filter(|a| a.len() <= 2) else { return Settings::default() };
        let mut days = Vec::new();
        for d in a {
            let Some(n) = int_in(d, 1, 90) else { return Settings::default() };
            if !days.contains(&n) {
                days.push(n);
            }
        }
        days.sort_unstable();
        s.reminder_days = days;
    }
    if let Some(v) = o.get("unpaidAction") {
        match v.as_str() {
            Some(a @ ("none" | "cancel_refund" | "cancel_keep")) => s.unpaid_action = a.into(),
            _ => return Settings::default(),
        }
    }
    if let Some(v) = o.get("payWithinDays") {
        match int_in(v, 1, 90) {
            Some(n) => s.pay_within_days = n,
            None => return Settings::default(),
        }
    }
    match o.get("note") {
        None | Some(Json::Null) => {}
        Some(Json::String(n)) if crate::payment_settings::zodish::js_trim(n).encode_utf16().count() <= 500 => {}
        Some(_) => return Settings::default(),
    }
    s
}

/// `nextBalanceStep(settings, candidate, now)`.
fn next_step(s: &Settings, requested: Option<DateTime<Utc>>, sent: i64, ship: Option<DateTime<Utc>>, now: DateTime<Utc>) -> Option<&'static str> {
    let t = now.timestamp_millis();
    let Some(requested) = requested else {
        let (Some(days), Some(ship)) = (s.auto_request_days, ship) else { return None };
        return (t >= ship.timestamp_millis() - days * DAY_MS).then_some("request");
    };
    let since = t - requested.timestamp_millis();
    if s.unpaid_action != "none" && since >= s.pay_within_days * DAY_MS {
        return Some("expire");
    }
    let next = usize::try_from(sent).ok().and_then(|i| s.reminder_days.get(i));
    match next {
        Some(d) if since >= d * DAY_MS => Some("remind"),
        _ => None,
    }
}

struct Candidate {
    id: Uuid,
    requested: Option<DateTime<Utc>>,
    sent: i64,
    ship: Option<DateTime<Utc>>,
}

#[derive(Default)]
struct Counts {
    requested: i64,
    reminded: i64,
    cancelled: i64,
    paid: i64,
}

/// One store's run (`runBalanceSchedule`).
async fn run_store(ctx: &Ctx, render: &crate::render::Renderer, store: &str, counts: &mut Counts) -> anyhow::Result<()> {
    let sid: Uuid = store.parse()?;
    let now = js_now();
    let (settings, candidates) = with_store(&ctx.pool, store, move |tx| {
        async move {
            // rust-api-ok: one store row inside the store's own transaction
            let s = tx.q_opt("select preorder from store where id = $1", &[&sid]).await?;
            let raw: Option<Json> = s.as_ref().and_then(|r| r.get(0));
            let rows = tx
                .q(
                    "select o.id, o.balance_requested_at, o.balance_reminders_sent, \
                       (select min(ol.preorder_ship_date) from order_line ol where ol.order_id = o.id and ol.preorder) \
                     from \"order\" o \
                     where o.balance_due_paise > 0 and o.balance_paid_at is null and o.imported_from is null \
                       and o.status not in ('cancelled', 'draft') and o.checkout_paid_at is not null and o.deposit_paise is not null \
                     order by o.placed_at asc limit $1",
                    &[&BATCH],
                )
                .await?;
            let candidates: Vec<Candidate> = rows
                .iter()
                .map(|r| Candidate { id: r.get(0), requested: r.get(1), sent: i64::from(r.get::<_, i32>(2)), ship: r.get(3) })
                .collect();
            Ok((parse_settings(raw.as_ref()), candidates))
        }
        .boxed()
    })
    .await?;
    for c in candidates {
        let Some(step) = next_step(&settings, c.requested, c.sent, c.ship, now) else { continue };
        let id = c.id;
        let outcome: anyhow::Result<(&str, Option<String>)> = match step {
            "request" => render
                .money(json!({ "op": "money:balanceRequest", "storeId": store, "orderId": id.to_string(), "nowMs": now.timestamp_millis() }))
                .await
                .map(|_| ("requested", None)),
            "remind" => {
                let sent = c.sent;
                // `sendBalanceReminder`: only while the count is still `sent` and the balance owed.
                with_store(&ctx.pool, store, move |tx| {
                    async move {
                        let moved = tx
                            .q_opt(
                                "update \"order\" set balance_reminders_sent = $2 \
                                 where id = $1 and balance_reminders_sent = $3 and balance_paid_at is null and balance_due_paise > 0 \
                                   and status not in ('cancelled', 'draft') returning id",
                                &[&id, &((sent + 1) as i32), &(sent as i32)],
                            )
                            .await?;
                        if moved.is_none() {
                            return Ok(false);
                        }
                        outbox(tx, sid, "order.balance_reminder", json!({ "orderId": id.to_string() })).await?;
                        Ok(true)
                    }
                    .boxed()
                })
                .await
                .map(|sent| (if sent { "reminded" } else { "skipped" }, None))
            }
            _ => render
                .money(json!({ "op": "money:balanceExpire", "storeId": store, "orderId": id.to_string(), "nowMs": now.timestamp_millis() }))
                .await
                .map(|out| {
                    let o = out.get("outcome").cloned().unwrap_or(Json::Null);
                    let result = match o.get("result").and_then(Json::as_str) {
                        Some("cancelled") => "cancelled",
                        Some("paid") => "paid",
                        Some("requested") => "requested",
                        Some("reminded") => "reminded",
                        _ => "skipped",
                    };
                    (result, o.get("reason").and_then(Json::as_str).map(String::from))
                }),
        };
        match outcome {
            Ok(("skipped", reason)) => {
                if let Some(reason) = reason {
                    eprintln!("[preorder-balance] preorder balance skipped store={store} order={id} reason={reason}");
                }
            }
            Ok((result, _)) => match result {
                "requested" => counts.requested += 1,
                "reminded" => counts.reminded += 1,
                "cancelled" => counts.cancelled += 1,
                "paid" => counts.paid += 1,
                _ => {}
            },
            // A step that threw is a skipped outcome with its reason (`runBalanceSchedule`).
            Err(e) => eprintln!("[preorder-balance] preorder balance skipped store={store} order={id} reason={e:#}"),
        }
    }
    Ok(())
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = store_ids(&ctx.pool, "select stores_with_balance_due() as id", &[]).await?;
    let render = crate::render::Renderer::default();
    let mut counts = Counts::default();
    for store in &stores {
        if let Err(e) = run_store(ctx, &render, store, &mut counts).await {
            eprintln!("[preorder-balance] preorder balance failed store={store}: {e:#}");
        }
    }
    if counts.requested + counts.reminded + counts.cancelled + counts.paid > 0 {
        eprintln!("[preorder-balance] preorder balances processed requested={} reminded={} cancelled={} paid={}", counts.requested, counts.reminded, counts.cancelled, counts.paid);
    }
    Ok(json!({ "stores": stores.len(), "requested": counts.requested, "reminded": counts.reminded, "cancelled": counts.cancelled, "paid": counts.paid }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;

    #[test]
    fn settings_like_zod() {
        assert_eq!(parse_settings(None), Settings::default());
        let s = parse_settings(Some(&json!({ "reminderDays": [6, 2], "unpaidAction": "cancel_keep", "payWithinDays": 5 })));
        assert_eq!(s.reminder_days, vec![2, 6]);
        assert_eq!(s.unpaid_action, "cancel_keep");
        assert_eq!(parse_settings(Some(&json!({ "payWithinDays": 0, "unpaidAction": "cancel_keep" }))), Settings::default());
    }

    #[test]
    fn schedule() {
        let s = Settings { auto_request_days: Some(5), reminder_days: vec![3, 6], unpaid_action: "cancel_refund".into(), pay_within_days: 10 };
        let now = Utc::now();
        assert_eq!(next_step(&s, None, 0, Some(now + Duration::days(4)), now), Some("request"));
        assert_eq!(next_step(&s, None, 0, Some(now + Duration::days(6)), now), None);
        assert_eq!(next_step(&s, Some(now - Duration::days(4)), 0, None, now), Some("remind"));
        assert_eq!(next_step(&s, Some(now - Duration::days(4)), 1, None, now), None);
        assert_eq!(next_step(&s, Some(now - Duration::days(11)), 1, None, now), Some("expire"));
    }
}
