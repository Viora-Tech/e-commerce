//! The Pixels app's `{pixels}-order` and `{pixels}-send` queues (apps/worker/src/pixels.ts), each
//! fair per store (`QUEUE_LIMITS.pixelsOrder` / `pixelsSend`).
//!
//! `{pixels}-order`, native in Rust: `deliverPixelAlertRow` (a `pixel.connection_failed` row: the
//! owners emailed once through the store's email channel, one `pixel_connection_failed`
//! notification row each) and `runPixelOrderJob` (order placed / paid / delivered: each Meta pixel
//! with a token, Purchase on and its trigger matching; a sent Purchase never again; skips logged
//! with their reason and counted per IST day: test, imported, no new sale (`noSaleReason`), no
//! tracking unless the buyer's region implies consent (`orderImpliedConsent`), no consent, older
//! than 7 days, paused, errored; else a `queued` log row and one `{pixels}-send` job per pixel).
//!
//! `{pixels}-send`: handed whole to the TS render step (`runPixelSendJob`, op `pixelSend`): the
//! Conversions API event (hashing, matching, the catalogue and cart values), Meta's answer and the
//! log / day / pixel status writes are about 1,500 lines of TS (client.ts, meta.ts, send.ts,
//! match.ts, hash.ts, connections.ts). The queue itself (fairness, attempts, retries) is Rust.

use super::{add, backoff, s, Attempt, PIXELS_SEND_QUEUE};
use crate::bull::pack::P;
use crate::db::{with_store, Cached};
use crate::deliver::{active_suppressions, store_channels, suppressed_error, Channel};
use crate::jobs::emails_stopped::{escape_html, owner_emails};
use crate::jobs::member_alerts::day_key;
use crate::jobs::Ctx;
use crate::render::Renderer;
use crate::ses::{self, SendResult};
use chrono::{DateTime, Utc};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

pub const PIXEL_SEND_ATTEMPTS: f64 = 6.0;
const META_MAX_EVENT_AGE_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const ALERT_TEMPLATE: &str = "pixel_connection_failed";
const MANUAL_METHODS: [&str; 6] = ["upi", "bank_transfer", "cash", "cheque", "store_credit", "other"];
const CONSENT_REQUIRED: [&str; 32] = [
    "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "GB", "CH",
];
const NO_SALE: [&str; 3] = ["replacement", "store_credit", "staff_order"];

pub async fn run_send(render: &Renderer, data: &Json, attempt: &Attempt) -> anyhow::Result<Json> {
    let out = render
        .queue_op(json!({ "op": "pixelSend", "data": data, "attempt": attempt.made + 1, "maxAttempts": attempt.attempts.unwrap_or(PIXEL_SEND_ATTEMPTS) }), 120)
        .await?;
    Ok(json!({ "outcome": out.get("outcome").cloned().unwrap_or(Json::Null) }))
}

pub async fn run_order(ctx: &Ctx, data: &Json) -> anyhow::Result<Json> {
    if alert_row(ctx, data).await? {
        return Ok(json!({ "alert": true }));
    }
    order_job(ctx, data).await
}

/// `deliverPixelAlertRow`: false for any row that is not `pixel.connection_failed`.
async fn alert_row(ctx: &Ctx, data: &Json) -> anyhow::Result<bool> {
    let store = s(data, "storeId").to_string();
    let sid: Uuid = store.parse()?;
    let outbox: Uuid = s(data, "outboxId").parse()?;
    let http = ctx.http.clone();
    let admin = std::env::var("ADMIN_URL").unwrap_or_default();
    with_store(&ctx.pool, &store, move |tx| {
        async move {
            let Some(row) = tx.q_opt("select type, payload from outbox_event where id = $1", &[&outbox]).await? else { return Ok(false) };
            if row.get::<_, String>(0) != "pixel.connection_failed" {
                return Ok(false);
            }
            let payload: Option<Json> = row.get(1);
            let pixel_id = payload.as_ref().and_then(|p| p.get("externalId")).and_then(Json::as_str).unwrap_or("").to_string();
            let p = tx.q_opt("select name, pixel_id from pixel_connection where store_id = $1 and pixel_id = $2", &[&sid, &pixel_id]).await?;
            let (name, pid): (String, String) = p.map(|r| (r.get(0), r.get(1))).unwrap_or((String::new(), pixel_id));
            let srow = tx.q_opt("select name, notifications, contact_email from store where id = $1", &[&sid]).await?;
            let store_name: String = srow.as_ref().map(|r| r.get(0)).unwrap_or_default();
            let notifications: Option<Json> = srow.as_ref().and_then(|r| r.get(1));
            let contact: Option<String> = srow.as_ref().and_then(|r| r.get(2));
            let channels = store_channels(tx, sid, &store_name, notifications.as_ref(), contact).await?;
            let Some(Channel::Email(cfg)) = channels.into_iter().find(Channel::is_email) else { return Ok(true) };
            let link = format!("{}/apps/pixels", admin.strip_suffix('/').unwrap_or(&admin));
            let label = if name.is_empty() { pid.clone() } else { format!("{name} ({pid})") };
            let subject = "Pixels: Meta stopped accepting a pixel token";
            let text = format!(
                "Meta stopped accepting the Conversions API token for {label}, so server events for it have stopped. The browser pixel still runs.\n\nPaste a new token from Events Manager: {link}\n\n{}",
                crate::jobs::BRAND_NAME
            );
            let html = format!("<div style=\"white-space:pre-wrap;font-family:sans-serif\">{}</div>", escape_html(&text));
            let suppressions = active_suppressions(tx).await?;
            for to in owner_emails(tx, sid).await? {
                let key = to.trim().to_lowercase();
                let r = match suppressions.iter().find(|(e, _)| *e == key) {
                    Some((_, reason)) => SendResult::Failed(suppressed_error(reason)),
                    // rust-api-ok: one email per owner, as TS sends them
                    None => ses::send(&http, &cfg, &to, subject, &text, &html, &[]).await,
                };
                let (status, provider_ref, error) = r.row();
                // rust-api-ok: one row per owner, as TS writes them
                tx.exec(
                    "insert into notification (id, store_id, channel, template, \"to\", status, provider_ref, error) values ($1, $2, $3, $4, $5, $6, $7, $8)",
                    &[&Uuid::now_v7(), &sid, &cfg.channel_id, &ALERT_TEMPLATE, &to, &status, &provider_ref, &error],
                )
                .await?;
            }
            Ok(true)
        }
        .boxed()
    })
    .await
}

/// `purchaseTriggerMatches`.
fn trigger_matches(trigger: &str, event: &str, method: Option<&str>) -> bool {
    match trigger {
        "placed" => event == "order.placed",
        "paid" => event == "order.paid",
        "delivered" => event == "order.delivered",
        _ => {
            if method == Some("cod") {
                event == "order.delivered"
            } else {
                event == "order.paid"
            }
        }
    }
}

/// `maySendOrderPurchase`.
fn may_send(tracking: &Json) -> bool {
    tracking.pointer("/consent/marketing") == Some(&Json::Bool(true)) || tracking.pointer("/orderSharing/source").and_then(Json::as_str) == Some("checkout")
}

/// `parseCustomerPrivacySettings(preferences).bannerRegions`: "everyone" only when the stored
/// object passes the whole schema (else the defaults: "consent_required").
fn banner_regions(prefs: Option<&Json>) -> &'static str {
    let Some(Json::Object(p)) = prefs else { return "consent_required" };
    let raw = match p.get("customerPrivacy") {
        None => return "consent_required",
        Some(Json::Null) => return "consent_required",
        Some(v) => v,
    };
    let Json::Object(o) = raw else { return "consent_required" };
    let msg_ok = match o.get("bannerMessage") {
        None => true,
        Some(Json::String(m)) => crate::jobs::affiliates::js_trim(m).encode_utf16().count() <= 500,
        _ => false,
    };
    let int_in = |v: Option<&Json>, lo: f64, hi: f64| match v {
        None => true,
        Some(Json::Number(n)) => n.as_f64().is_some_and(|f| f.fract() == 0.0 && f >= lo && f <= hi && f.abs() <= 9_007_199_254_740_991.0),
        _ => false,
    };
    let version_ok = int_in(o.get("bannerVersion"), 1.0, f64::MAX);
    let due_ok = int_in(o.get("requestDueDays"), 7.0, 90.0);
    let regions = match o.get("bannerRegions") {
        None => Some("consent_required"),
        Some(Json::String(r)) if r == "consent_required" => Some("consent_required"),
        Some(Json::String(r)) if r == "everyone" => Some("everyone"),
        _ => None,
    };
    match regions {
        Some(r) if msg_ok && version_ok && due_ok => r,
        _ => "consent_required",
    }
}

struct OrderFacts {
    id: Uuid,
    total: i64,
    is_test: bool,
    imported: Option<String>,
    tracking: Option<Json>,
    placed_at: DateTime<Utc>,
    method: Option<String>,
    ship: Option<Uuid>,
    bill: Option<Uuid>,
    customer: Option<Uuid>,
    email: Option<String>,
}

/// `orderImpliedConsent`.
async fn implied_consent(tx: &Transaction<'_>, store: Uuid, o: &OrderFacts) -> anyhow::Result<bool> {
    if o.tracking.is_some() {
        return Ok(false);
    }
    let prefs: Option<Json> = tx.q_opt("select preferences from store where id = $1", &[&store]).await?.and_then(|r| r.get(0));
    if banner_regions(prefs.as_ref()) != "consent_required" {
        return Ok(false);
    }
    let country: Option<String> = match o.ship.or(o.bill) {
        Some(a) => tx.q_opt("select country from address where id = $1", &[&a]).await?.and_then(|r| r.get(0)),
        None => None,
    };
    // customerSaidNo
    let said_no = match o.customer {
        None => false,
        Some(c) => {
            let saved: Option<bool> = tx.q_opt("select marketing from cookie_consent where customer_id = $1 order by created_at desc limit 1", &[&c]).await?.map(|r| r.get(0));
            if saved == Some(false) {
                true
            } else {
                let earlier: Option<String> = tx
                    .q_opt(
                        "select tracking->'consent'->>'marketing' from \"order\" where customer_id = $1 and id <> $2 and (tracking->'consent') is not null \
                         and coalesce((tracking->'consent'->>'version')::int, 0) > 0 order by placed_at desc limit 1",
                        &[&c, &o.id],
                    )
                    .await?
                    .and_then(|r| r.get(0));
                earlier.as_deref() == Some("false")
            }
        }
    };
    if said_no {
        return Ok(false);
    }
    let country = country.map(|c| crate::jobs::affiliates::js_trim(&c).to_string()).filter(|c| !c.is_empty());
    Ok(country.is_some_and(|c| !CONSENT_REQUIRED.contains(&c.to_uppercase().as_str())))
}

/// `noSaleReason`.
async fn no_sale(tx: &Transaction<'_>, store: Uuid, o: &OrderFacts) -> anyhow::Result<Option<&'static str>> {
    if tx.q_opt("select 1 from order_replacement where store_id = $1 and order_id = $2 limit 1", &[&store, &o.id]).await?.is_some() {
        return Ok(Some("replacement"));
    }
    if tx
        .q_opt("select 1 from return_request where store_id = $1 and exchange_order_id = $2 and kind in ('exchange', 'warranty') limit 1", &[&store, &o.id])
        .await?
        .is_some()
    {
        return Ok(Some("replacement"));
    }
    if o.total > 0 {
        let rows = tx.q("select provider, checkout_session, amount_paise::bigint from payment where order_id = $1 and status in ('captured', 'refunded')", &[&o.id]).await?;
        let credit: i64 = rows
            .iter()
            .filter(|r| {
                let provider: String = r.get(0);
                let session: Option<Json> = r.get(1);
                let manual = session.as_ref().and_then(|s| s.get("collected")).filter(|c| c.is_object()).and_then(|c| c.get("method")).and_then(Json::as_str).filter(|m| MANUAL_METHODS.contains(m));
                manual.map(String::from).unwrap_or(provider) == "store_credit"
            })
            .map(|r| r.get::<_, i64>(2))
            .sum();
        if credit >= o.total {
            return Ok(Some("store_credit"));
        }
    }
    let email = o.email.as_deref().map(|e| crate::jobs::affiliates::js_trim(e).to_lowercase()).filter(|e| !e.is_empty());
    if let Some(e) = email {
        let staff = tx
            .q_opt("select m.id from store_member m join \"user\" u on u.id = m.user_id where m.store_id = $1 and m.status = 'active' and lower(u.email) = $2 limit 1", &[&store, &e])
            .await?;
        if staff.is_some() {
            return Ok(Some("staff_order"));
        }
    }
    Ok(None)
}

struct Key<'a> {
    store: Uuid,
    connection: Uuid,
    event_id: &'a str,
}

/// `upsertLogRow` for the two writes the order job makes.
async fn upsert_log(tx: &Transaction<'_>, k: &Key<'_>, status: &str, reason: Option<(Option<&str>, Option<&str>)>, order: Uuid, value: i64) -> anyhow::Result<()> {
    let value = value as i32;
    match reason {
        None => {
            tx.exec(
                "insert into pixel_event_log (id, store_id, connection_id, event_name, event_id, origin, status, value_paise, order_id) values ($7, $1, $2, 'Purchase', $3, 'order', $4, $5, $6) \
                 on conflict (connection_id, event_name, event_id, origin) do update set status = excluded.status, value_paise = excluded.value_paise, order_id = excluded.order_id",
                &[&k.store, &k.connection, &k.event_id, &status, &value, &order, &Uuid::now_v7()],
            )
            .await?;
        }
        Some((skip, error)) => {
            tx.exec(
                "insert into pixel_event_log (id, store_id, connection_id, event_name, event_id, origin, status, skip_reason, error, order_id, value_paise) values ($9, $1, $2, 'Purchase', $3, 'order', $4, $5, $6, $7, $8) \
                 on conflict (connection_id, event_name, event_id, origin) do update set status = excluded.status, skip_reason = excluded.skip_reason, error = excluded.error, order_id = excluded.order_id, value_paise = excluded.value_paise",
                &[&k.store, &k.connection, &k.event_id, &status, &skip, &error, &order, &value, &Uuid::now_v7()],
            )
            .await?;
        }
    }
    Ok(())
}

/// `logSkip`: logged with its reason (no-sale reasons sit in `error`) and counted on its IST day.
async fn log_skip(tx: &Transaction<'_>, k: &Key<'_>, existing: Option<(String, Option<String>, Option<String>)>, reason: &str, order: Uuid, value: i64, now: DateTime<Utc>) -> anyhow::Result<()> {
    if let Some((status, skip, error)) = &existing {
        let kept = if status == "skipped" && error.as_deref().is_some_and(|e| NO_SALE.contains(&e)) { error.clone() } else { skip.clone() };
        if status == "skipped" && kept.as_deref() == Some(reason) {
            return Ok(());
        }
    }
    let cols = if NO_SALE.contains(&reason) { (None, Some(reason)) } else { (Some(reason), None) };
    upsert_log(tx, k, "skipped", Some(cols), order, value).await?;
    let day = day_key(now.timestamp_millis());
    tx.exec(
        "insert into pixel_event_day (store_id, connection_id, day, event_name, origin, sent, failed, skipped) values ($1, $2, $3::text::date, 'Purchase', 'order', 0, 0, 1) \
         on conflict (connection_id, day, event_name, origin) do update set skipped = pixel_event_day.skipped + 1",
        &[&k.store, &k.connection, &day],
    )
    .await?;
    Ok(())
}

/// `runPixelOrderJob`.
async fn order_job(ctx: &Ctx, data: &Json) -> anyhow::Result<Json> {
    let store = s(data, "storeId").to_string();
    let sid: Uuid = store.parse()?;
    let outbox: Uuid = s(data, "outboxId").parse()?;
    let now = crate::jobs::prune::js_now();
    let planned = with_store(&ctx.pool, &store, move |tx| {
        async move {
            let Some(row) = tx.q_opt("select type, payload from outbox_event where id = $1", &[&outbox]).await? else { return Ok(None) };
            let kind: String = row.get(0);
            if !["order.placed", "order.paid", "order.delivered"].contains(&kind.as_str()) {
                return Ok(None);
            }
            let payload: Option<Json> = row.get(1);
            let Some(order_id) = payload.as_ref().and_then(|p| p.get("orderId")).and_then(Json::as_str).filter(|s| !s.is_empty()) else { return Ok(None) };
            let Ok(oid) = order_id.parse::<Uuid>() else { return Ok(None) };
            let Some(r) = tx
                .q_opt(
                    "select id, total_paise::bigint, is_test, imported_from, tracking, placed_at, payment_method, shipping_address_id, billing_address_id, customer_id, email from \"order\" where id = $1",
                    &[&oid],
                )
                .await?
            else {
                return Ok(None);
            };
            let o = OrderFacts {
                id: r.get(0),
                total: r.get(1),
                is_test: r.get(2),
                imported: r.get(3),
                tracking: r.get::<_, Option<Json>>(4).filter(|t| !t.is_null()),
                placed_at: r.get(5),
                method: r.get(6),
                ship: r.get(7),
                bill: r.get(8),
                customer: r.get(9),
                email: r.get(10),
            };
            let implied = implied_consent(tx, sid, &o).await?;
            let no_sale = no_sale(tx, sid, &o).await?;
            let pixels = tx
                .q("select id, token_enc, events, purchase_trigger, status from pixel_connection where store_id = $1 and platform = 'meta'", &[&sid])
                .await?;
            let event_id = format!("ord_{}", o.id);
            let mut jobs = Vec::new();
            let mut skipped = 0;
            for p in pixels {
                let (pid, token, events, trigger, status): (Uuid, Option<String>, Vec<String>, String, String) = (p.get(0), p.get(1), p.get(2), p.get(3), p.get(4));
                if token.is_none_or(|t| t.is_empty()) || !events.iter().any(|e| e == "Purchase") {
                    continue;
                }
                if !trigger_matches(&trigger, &kind, o.method.as_deref()) {
                    continue;
                }
                let key = Key { store: sid, connection: pid, event_id: &event_id };
                let existing = tx
                    .q_opt("select status, skip_reason, error from pixel_event_log where connection_id = $1 and event_name = 'Purchase' and event_id = $2 and origin = 'order'", &[&pid, &event_id])
                    .await?
                    .map(|r| (r.get::<_, String>(0), r.get::<_, Option<String>>(1), r.get::<_, Option<String>>(2)));
                if existing.as_ref().is_some_and(|e| e.0 == "sent") {
                    continue;
                }
                let reason = if o.is_test {
                    Some("test_order")
                } else if o.imported.as_deref().is_some_and(|i| !i.is_empty()) {
                    Some("imported")
                } else if let Some(n) = no_sale {
                    Some(n)
                } else if o.tracking.is_none() && !implied {
                    Some("no_tracking")
                } else if o.tracking.as_ref().is_some_and(|t| !may_send(t)) {
                    Some("no_consent")
                } else if now.timestamp_millis() - o.placed_at.timestamp_millis() > META_MAX_EVENT_AGE_MS {
                    Some("too_old")
                } else if status == "paused" {
                    Some("paused")
                } else if status == "errored" {
                    Some("errored")
                } else {
                    None
                };
                if let Some(reason) = reason {
                    log_skip(tx, &key, existing, reason, o.id, o.total, now).await?;
                    skipped += 1;
                    continue;
                }
                upsert_log(tx, &key, "queued", None, o.id, o.total).await?;
                jobs.push(json!({ "storeId": sid.to_string(), "connectionId": pid.to_string(), "origin": "order", "eventName": "Purchase", "eventId": event_id, "orderId": o.id.to_string() }));
            }
            Ok(Some((jobs, skipped)))
        }
        .boxed()
    })
    .await?;
    let Some((jobs, skipped)) = planned else { return Ok(json!({ "queued": 0, "skipped": 0 })) };
    for j in &jobs {
        let id = format!("px-{}-Purchase-{}", s(j, "connectionId"), s(j, "eventId"));
        add(
            ctx,
            PIXELS_SEND_QUEUE,
            "send",
            j,
            Some(&id),
            vec![("jobId", P::s(id.clone())), ("attempts", P::n(PIXEL_SEND_ATTEMPTS)), ("backoff", backoff("exponential", 30_000.0)), ("removeOnComplete", P::Bool(true)), ("removeOnFail", P::n(1000))],
        )
        .await?;
    }
    Ok(json!({ "queued": jobs.len(), "skipped": skipped }))
}
