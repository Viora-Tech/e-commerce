//! Payment gateway webhooks in Rust (plan part 2, item 5), the worker's
//! `POST /webhooks/payments/:provider/:storeId` (apps/worker/src/payments.ts +
//! packages/core/src/payments/webhook.ts) at `POST /rs/actions/webhooks/payments/<provider>/<store>`.
//! Off: nothing forwards here. Trust is the same as every `/rs/` path: Next's signed forward
//! (and then its store must be the URL's), or any request when `RS_ALLOW_UNSIGNED=1` (local
//! parity runs only). The gateway's own signature, checked with the store's decrypted keys, is
//! what authenticates the call, as in the worker.
//!
//! Same answers as the worker: `200 {ok, eventId, applied, duplicate, capturedOrderId}` (plus
//! Decentro's acknowledgement), one `400 {"ok":false}` for every refusal, `429` when one IP
//! sends more than 120 a minute, `500 {"ok":false}` when the event was stored but processing
//! failed (the failure is committed on `payment_event`, the gateway retries). `501` +
//! `x-rs-fallback` with NOTHING written where a step is not ported (see apply.rs; Snapmint's
//! order status API confirm), so a caller hands the request to the worker.
pub mod apply;
pub mod courier;
pub mod gw;
pub mod providers;
pub mod secrets;

use crate::platform::forward::{self, Check};
use crate::platform::{self, rate_limit};
use crate::actions::NEW_ID;
use crate::{text, AnyErr, AppState};
use apply::ApplyInput;
use axum::body::to_bytes;
use axum::extract::{ConnectInfo, Request};
use axum::http::{HeaderValue, Method, StatusCode};
use axum::response::Response;
use providers::{Keys, NoProvider, Provider};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use uuid::Uuid;

pub const PREFIX: &str = "/rs/actions/webhooks/payments/";
const MAX_BODY: usize = 1024 * 1024;

/// A step that is not ported: roll everything back and let the worker answer.
#[derive(Debug)]
pub struct Fallback(pub String);
impl std::fmt::Display for Fallback {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "not ported: {}", self.0)
    }
}
impl std::error::Error for Fallback {}

pub fn fallback(why: &str) -> AnyErr {
    Box::new(Fallback(why.into()))
}

/// `formatMoney(paise, 'INR', { showZeroDecimals: true })` in en-IN: `₹1,23,456.00`.
pub fn js_money_inr(paise: f64) -> String {
    let neg = paise < 0.0;
    let cents = paise.abs().round() as u64;
    let (whole, frac) = (cents / 100, cents % 100);
    let digits = whole.to_string();
    let grouped = if digits.len() <= 3 {
        digits
    } else {
        let (head, last3) = digits.split_at(digits.len() - 3);
        let mut parts: Vec<String> = Vec::new();
        let mut h = head.to_string();
        while h.len() > 2 {
            parts.insert(0, h[h.len() - 2..].to_string());
            h.truncate(h.len() - 2);
        }
        if !h.is_empty() {
            parts.insert(0, h);
        }
        format!("{},{last3}", parts.join(","))
    };
    format!("{}₹{grouped}.{frac:02}", if neg { "-" } else { "" })
}

/// Payment gateway webhooks, and courier tracking webhooks (courier.rs).
pub fn is_payment_webhook(path: &str) -> bool {
    path.starts_with(PREFIX) || courier::is_courier_webhook(path)
}

pub(super) fn json_res(status: StatusCode, v: &Value) -> Response {
    text(status, "application/json", v.to_string())
}

pub(super) fn rejected() -> Response {
    json_res(StatusCode::BAD_REQUEST, &json!({ "ok": false }))
}

pub(super) fn fallback_res(why: &str) -> Response {
    let mut r = text(StatusCode::NOT_IMPLEMENTED, "text/plain", format!("not ported: {why}"));
    r.headers_mut().insert("x-rs-fallback", HeaderValue::from_str(why).unwrap_or(HeaderValue::from_static("other")));
    r
}

/// `isStoreId`: the canonical hyphenated form only, any case.
pub(super) fn store_id(s: &str) -> Option<Uuid> {
    let b = s.as_bytes();
    let ok = b.len() == 36
        && b.iter().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { *c == b'-' } else { c.is_ascii_hexdigit() });
    ok.then(|| Uuid::parse_str(s).ok()).flatten()
}

/// The error text kept on a failed event (`readableError`).
fn readable(e: &AnyErr) -> String {
    if let Some(pg) = e.downcast_ref::<tokio_postgres::Error>() {
        if let Some(db) = pg.as_db_error() {
            return db.message().to_string();
        }
    }
    e.to_string()
}

/// Entry from main.rs for `/rs/actions/webhooks/payments/...`.
pub async fn handle(st: Arc<AppState>, req: Request) -> (Response, Option<Uuid>) {
    if courier::is_courier_webhook(req.uri().path()) {
        return courier::handle(st, req).await;
    }
    let peer = req.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip());
    let mut headers = req.headers().clone();
    let rest = req.uri().path()[PREFIX.len()..].to_string();
    let parts: Vec<&str> = rest.split('/').collect();
    let [provider_id, store_raw] = parts[..] else { return (text(StatusCode::NOT_FOUND, "text/plain", "404 Not Found".into()), None) };
    let (provider_id, store_raw) = (provider_id.to_string(), store_raw.to_string());
    if req.method() != Method::POST || provider_id.is_empty() || store_raw.is_empty() {
        return (text(StatusCode::NOT_FOUND, "text/plain", "404 Not Found".into()), None);
    }
    let (signed_store, peer) = match forward::check(&st.secret, st.allow_unsigned, &mut headers) {
        Check::Forwarded(f) => (Some(f.store), None),
        Check::Direct => (None, peer),
        Check::Refused => return (text(StatusCode::FORBIDDEN, "text/plain", "Forbidden".into()), None),
    };
    let ip = rate_limit::client_ip(&headers, st.trusted_proxy, peer);
    if let Err(secs) = st.limiter.hit(&format!("ratelimit:payment-webhook:ip:{ip}"), platform::now_ms()) {
        let mut r = json_res(StatusCode::TOO_MANY_REQUESTS, &json!({ "ok": false, "reason": "rate limited" }));
        r.headers_mut().insert("retry-after", HeaderValue::from_str(&secs.to_string()).unwrap());
        return (r, None);
    }
    let Some(store) = store_id(&store_raw) else { return (rejected(), None) };
    if signed_store.is_some_and(|s| s != store) {
        return (rejected(), None);
    }
    let body = match to_bytes(req.into_body(), MAX_BODY).await {
        Ok(b) => String::from_utf8_lossy(&b).into_owned(),
        Err(_) => return (text(StatusCode::PAYLOAD_TOO_LARGE, "text/plain", "Too large".into()), Some(store)),
    };
    // Header names lower-case; repeated headers joined with ", " (the Fetch `Headers` view).
    let mut hmap: HashMap<String, String> = HashMap::new();
    for (k, v) in &headers {
        let v = String::from_utf8_lossy(v.as_bytes()).into_owned();
        hmap.entry(k.as_str().to_ascii_lowercase()).and_modify(|e| *e = format!("{e}, {v}")).or_insert(v);
    }
    // Its own task: a client hanging up never leaves a transaction open on a pooled connection.
    let work = tokio::spawn(async move { run(&st, store, &provider_id, &body, &hmap).await });
    match work.await {
        Ok(Ok(r)) => (r, Some(store)),
        Ok(Err(e)) => match e.downcast_ref::<Fallback>() {
            Some(f) => (fallback_res(&f.0), Some(store)),
            None => {
                eprintln!("payment webhook error: {e}");
                (text(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "Internal Server Error".into()), Some(store))
            }
        },
        Err(e) => {
            eprintln!("payment webhook task failed: {e}");
            (text(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "Internal Server Error".into()), Some(store))
        }
    }
}

/// The verified event, or the refusal JSON (`{ok:false, reason}`), or a throw.
fn parse(p: &Provider, raw: &str, headers: &HashMap<String, String>) -> Result<Value, AnyErr> {
    let thrown = |_| -> AnyErr { "adapter threw".into() };
    Ok(match &p.keys {
        Keys::Razorpay { webhook_secret, .. } => crate::actions::webhooks::razorpay(webhook_secret, raw, headers),
        Keys::Velocity { webhook_secret, .. } => crate::actions::webhooks::velocity(webhook_secret, raw, headers),
        Keys::Cashfree { secret_key } => gw::cashfree(secret_key, raw, headers, platform::now_ms() as f64).map_err(thrown)?,
        Keys::Decentro { webhook_secret, consumer_urn } => gw::decentro(webhook_secret.as_deref(), consumer_urn, raw, headers).map_err(thrown)?,
        Keys::Snapmint { merchant_token, merchant_key } => gw::snapmint(merchant_token, merchant_key, raw),
    })
}

async fn run(st: &AppState, store: Uuid, provider_id: &str, raw: &str, headers: &HashMap<String, String>) -> Result<Response, AnyErr> {
    let c = st.pool.get().await?;
    let tx = crate::actions::db::WTx::begin(&c, store, None).await?;
    match work(&tx, store, provider_id, raw, headers, &st.secret).await {
        Ok(Done::Reply(r)) => {
            tx.commit().await?;
            Ok(r)
        }
        Ok(Done::Refuse(why)) => {
            tx.rollback().await;
            eprintln!("payment webhook rejected store={store} provider={provider_id}: {why}");
            Ok(rejected())
        }
        Err(e) => {
            tx.rollback().await;
            Err(e)
        }
    }
}

enum Done {
    Reply(Response),
    Refuse(String),
}

async fn work(
    tx: &crate::actions::db::WTx<'_>,
    store: Uuid,
    provider_id: &str,
    raw: &str,
    headers: &HashMap<String, String>,
    secret: &str,
) -> Result<Done, AnyErr> {
    let s = tx.query("select payments, apps from store where id = $1", &[&store]).await?;
    let Some(s) = s.first() else { return Ok(Done::Refuse("unknown store".into())) };
    let payments: Value = s.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let apps: Value = s.get::<_, Option<Value>>(1).unwrap_or(Value::Null);
    let provider = match providers::resolve(&payments, &providers::installed_apps(&apps), provider_id, secret) {
        Ok(p) => p,
        Err(NoProvider::NotConnected) => return Ok(Done::Refuse("provider not connected for store".into())),
        Err(NoProvider::Decrypt(e)) => return Err(e.into()),
    };
    let verified = parse(&provider, raw, headers)?;
    if verified["ok"] != json!(true) {
        return Ok(Done::Refuse(verified["reason"].as_str().unwrap_or("rejected").into()));
    }
    let event = &verified["event"];
    let ety = event["type"].as_str().unwrap_or("ignored").to_string();
    if matches!(provider.keys, Keys::Snapmint { .. }) && matches!(ety.as_str(), "payment.captured" | "payment.failed") {
        return Err(fallback("snapmint confirms with its order status API"));
    }
    let event_id = match &verified["eventId"] {
        Value::String(s) => s.clone(),
        other => gw::js_string(Some(other)),
    };
    let payload: Value = serde_json::from_str(raw).unwrap_or_else(|_| json!({}));
    tx.execute(
        &format!("insert into payment_event (id, store_id, provider, event_id, type, payload) values ({NEW_ID}, $1, $2, $3, $4, $5) on conflict do nothing"),
        &[&store, &provider.dedupe_as, &event_id, &ety, &payload],
    )
    .await?;
    let row = tx
        .query(
            "select id, status from payment_event where store_id = $1 and provider = $2 and event_id = $3 for update",
            &[&store, &provider.dedupe_as, &event_id],
        )
        .await?;
    let row = row.first().ok_or("payment_event row missing after insert")?;
    let ev_row: Uuid = row.get(0);
    let ev_status: String = row.get(1);
    let ack = matches!(provider.keys, Keys::Decentro { .. });
    let reply = |applied: bool, duplicate: bool, captured: Option<Uuid>| {
        let mut v = json!({ "ok": true, "eventId": verified["eventId"], "applied": applied, "duplicate": duplicate, "capturedOrderId": captured.map(|u| u.to_string()) });
        if ack {
            v[gw::DECENTRO_ACK.0] = json!(gw::DECENTRO_ACK.1);
        }
        json_res(StatusCode::OK, &v)
    };
    if ev_status == "processed" {
        return Ok(Done::Reply(reply(false, true, None)));
    }
    tx.execute("savepoint rs_webhook_event", &[]).await?;
    let done = match process(tx, event).await {
        Ok(d) => {
            tx.execute("release savepoint rs_webhook_event", &[]).await?;
            d
        }
        Err(e) if e.downcast_ref::<Fallback>().is_some() => return Err(e),
        Err(e) => {
            tx.execute("rollback to savepoint rs_webhook_event", &[]).await?;
            let msg = readable(&e);
            tx.execute("update payment_event set status = 'failed', error = $2 where id = $1", &[&ev_row, &msg]).await?;
            eprintln!("payment webhook processing failed store={store} provider={provider_id}: {msg}");
            return Ok(Done::Reply(json_res(StatusCode::INTERNAL_SERVER_ERROR, &json!({ "ok": false }))));
        }
    };
    tx.execute(
        "update payment_event set status = 'processed', processed_at = now(), error = $2 where id = $1",
        &[&ev_row, &done.error],
    )
    .await?;
    if let Some(order) = done.captured_order {
        let n = tx.query("select number from \"order\" where id = $1", &[&order]).await?;
        let summary = match n.first() {
            Some(r) => format!("Took a payment for #{}", r.get::<_, Option<i32>>(0).map_or("null".to_string(), |n| n.to_string())),
            None => "Took a payment".into(),
        };
        let summary: String = summary.trim().chars().take(200).collect();
        tx.execute(
            &format!("insert into app_installation (id, store_id, plugin_id, last_activity, last_activity_at) values ({NEW_ID}, $1, $2, $3, now()) \
             on conflict (store_id, plugin_id) do update set last_activity = excluded.last_activity, last_activity_at = excluded.last_activity_at"),
            &[&store, &provider.plugin, &summary],
        )
        .await?;
    }
    Ok(Done::Reply(reply(done.applied, false, done.captured_order)))
}

struct Processed {
    applied: bool,
    captured_order: Option<Uuid>,
    error: Option<String>,
}

/// A text field of the event as the TS code would bind it (strings as they are, numbers as
/// `String(n)`); `undefined` / `null` refuse the step like drizzle's `eq(col, undefined)`.
fn text_of(v: &Value) -> Result<String, AnyErr> {
    match v {
        Value::String(s) => Ok(s.clone()),
        Value::Null => Err("event field is missing".into()),
        other => Ok(gw::js_string(Some(other))),
    }
}

fn opt_text(v: &Value) -> Option<String> {
    match v {
        Value::Null => None,
        Value::String(s) => Some(s.clone()),
        other => Some(gw::js_string(Some(other))),
    }
}

/// `processEvent`.
async fn process(tx: &crate::actions::db::WTx<'_>, e: &Value) -> Result<Processed, AnyErr> {
    let none = Processed { applied: false, captured_order: None, error: None };
    match e["type"].as_str().unwrap_or("") {
        ty @ ("payment.captured" | "payment.authorized") => {
            let pref = text_of(&e["providerRef"])?;
            let key = opt_text(&e["idempotencyKey"]);
            let ppid = opt_text(&e["providerPaymentId"]);
            // The adapters always set a number; JSON `null` here is a NaN in TS.
            let amount = e["amountPaise"].as_f64().unwrap_or(f64::NAN);
            let currency = opt_text(&e["currency"]);
            let r = apply::apply_payment_status(
                tx,
                &ApplyInput {
                    provider_ref: &pref,
                    key: key.as_deref(),
                    status: if ty == "payment.captured" { "captured" } else { "authorized" },
                    provider_payment_id: ppid.as_deref(),
                    amount: Some(amount),
                    currency: currency.as_deref(),
                    error: None,
                },
            )
            .await?;
            let Some(r) = r else { return Ok(none) };
            if r.rejected_underpaid {
                return Ok(Processed { applied: false, captured_order: None, error: Some(apply::underpaid_error(&r.payment, amount, currency.as_deref())) });
            }
            if ty == "payment.captured" && gw::truthy(Some(&e["charges"])) {
                apply::record_charges(tx, r.payment.id, &e["charges"]).await?;
            }
            Ok(Processed { applied: true, captured_order: r.became_captured.then_some(r.payment.order_id), error: None })
        }
        "payment.charges" => {
            let pref = text_of(&e["providerRef"])?;
            let id = apply::find_payment_id(tx, &pref, None).await?;
            if let Some(id) = id {
                apply::record_charges(tx, id, &e["charges"]).await?;
            }
            Ok(Processed { applied: id.is_some(), ..none })
        }
        "payment.failed" => {
            let pref = text_of(&e["providerRef"])?;
            let key = opt_text(&e["idempotencyKey"]);
            let ppid = opt_text(&e["providerPaymentId"]);
            let reason = opt_text(&e["reason"]);
            let r = apply::apply_payment_status(
                tx,
                &ApplyInput {
                    provider_ref: &pref,
                    key: key.as_deref(),
                    status: "failed",
                    provider_payment_id: ppid.as_deref(),
                    amount: None,
                    currency: None,
                    error: reason.as_deref(),
                },
            )
            .await?;
            Ok(Processed { applied: r.is_some(), ..none })
        }
        "refund.processed" => {
            let Some(rid) = opt_text(&e["providerRefundId"]).filter(|s| !s.is_empty()) else { return Ok(none) };
            let pref = text_of(&e["providerRef"])?;
            let amount = e["amountPaise"].as_f64().unwrap_or(f64::NAN);
            Ok(Processed { applied: apply::refund_processed(tx, &pref, &rid, amount).await?, ..none })
        }
        "refund.failed" => {
            let rid = opt_text(&e["providerRefundId"]).unwrap_or_default();
            Ok(Processed { applied: apply::settle_refund(tx, &rid, "failed").await?, ..none })
        }
        _ => Ok(none),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_en_in() {
        assert_eq!(js_money_inr(12345678.0), "₹1,23,456.78");
        assert_eq!(js_money_inr(100.0), "₹1.00");
        assert_eq!(js_money_inr(99_99_999_00.0), "₹99,99,999.00");
    }

    #[test]
    fn store_ids() {
        assert!(store_id("0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0").is_some());
        assert!(store_id("0f1e2d3c4b5a69788796a5b4c3d2e1f0").is_none());
    }
}
