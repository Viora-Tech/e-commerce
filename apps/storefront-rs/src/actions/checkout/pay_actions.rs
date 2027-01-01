//! The thank-you and pay pages' payment buttons (`lib/payment-actions.ts`) as Rust actions.
//! Step 8 of docs/handoff/changes/2027-01-01-rust-checkout.md. Nothing here calls a gateway.
//!
//! - `POST /rs/actions/checkout/pay-plan` `{action, number, viewToken, ...}`: what the
//!   action would do, on one read-only snapshot that is always rolled back. Next's shadow
//!   (`lib/storefront-rs/pay-shadow.ts`, `STOREFRONT_RS_PAY_SHADOW=1`) asks it before doing the
//!   real work and logs every difference.
//! - `POST /rs/actions/checkout/pay` `{action: "retry" | "shopper-paid", ...}`: the database part
//!   of the action, committed (the new attempt row; the shopper's "I've paid"). Nothing in Next
//!   calls it yet: the gateway start stays Next's, and wiring it waits for a clean shadow week.
//!
//! The rules copied from TS:
//! - Access (`viewableOrderId`): the order by its reference (`2441`, `D57`, `-57`), then the
//!   signed-in owner (the `wc_customer` session cookie on the forwarded request, read like
//!   `customerForSession`; never an id from the body) or an `order-view` token for that exact
//!   order. Anyone else gets `{access: false}`.
//! - Retry (`retryPayment`): the order row is locked `for update` first, so two taps are served
//!   one after the other; the second finds the first's `created` attempt open and reuses it.
//!   Never a second gateway order.
//! - Confirm (`confirmClientPayment`): a browser-sent status is never used. Razorpay's handler
//!   signature is HMAC-SHA256(key secret, `<order id>|<payment id>`) with the store's own key;
//!   a good signature only means "ask Razorpay" (TS then fetches the payment), a bad one fails.
//! - Keys are decrypted in memory for the check and never logged or returned.
//!
//! Hand-backs (501 + `x-rs-fallback`): `pay-online` and `pay-another` (not ported yet), a retry
//! behind an expired UPI QR (TS asks the gateway first), a confirm for any gateway other than
//! Razorpay with a key secret (OAuth-connected Razorpay asks the gateway instead).

use super::super::db::WTx;
use super::super::NEW_ID;
use crate::AnyErr;
use serde_json::{json, Value};
use uuid::Uuid;

/// `OPEN_ATTEMPT_STATUSES`.
const OPEN: [&str; 3] = ["created", "pending", "authorized"];
/// `FAILED_TRIES_PER_HOUR` (card testing guard).
const FAILED_TRIES_PER_HOUR: i64 = 10;
/// `UTR_MAX`.
const UTR_MAX: usize = 40;

pub enum Plan {
    Answer(Value),
    Fallback(String),
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64)
}

/// `orderRefWhere`: the SQL condition and its one parameter (i32: `number`/`draft_number` are integer), or None for anything else.
fn order_ref(r: &str) -> Option<(&'static str, i32)> {
    let s = r.trim();
    if let Some(d) = s.strip_prefix(['d', 'D']) {
        if (1..=9).contains(&d.len()) && d.bytes().all(|b| b.is_ascii_digit()) {
            return Some(("draft_number = $2", d.parse().ok()?));
        }
        return None;
    }
    let digits = s.strip_prefix('-').unwrap_or(s);
    if !(1..=9).contains(&digits.len()) || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n: i32 = s.parse().ok()?;
    match n.signum() {
        1 => Some(("number = $2", n)),
        -1 => Some(("(number = $2 or draft_number = -$2)", n)),
        _ => None,
    }
}

/// `viewableOrderId` + `canViewOrder`: the order's id when this caller may act on it.
pub async fn accessible_order(tx: &WTx<'_>, number: &str, session: Option<&str>, token: Option<&str>, secret: &str) -> Result<Option<Uuid>, AnyErr> {
    let Some((cond, n)) = order_ref(number) else { return Ok(None) };
    let rows = tx
        .query(&format!("select id, customer_id::text from \"order\" where store_id = $1 and {cond}"), &[&tx.store, &n])
        .await?;
    let Some(r) = rows.first() else { return Ok(None) };
    let id: Uuid = r.get(0);
    let owner: Option<String> = r.get(1);
    if let Some(o) = owner.as_deref() {
        if let Some(me) = super::store_credit::session_customer(tx, session, secret).await? {
            if me.to_string() == o {
                return Ok(Some(id));
            }
        }
    }
    let Some(t) = token.filter(|t| !t.is_empty()) else { return Ok(None) };
    if secret.is_empty() {
        return Ok(None);
    }
    let ok = crate::pages::render::token_pages::verify_order_token("order-view", t, secret, now_ms()).is_some_and(|v| v == id.to_string());
    Ok(ok.then_some(id))
}

/// One payment attempt as the plan reports it.
struct Attempt {
    id: Uuid,
    provider: String,
    status: String,
    amount: i64,
    attempt: i32,
    purpose: String,
    refund_needed: bool,
    session: Value,
}

/// `paymentAttempts`: the order's gateway attempts (no gift card or store credit), newest first.
async fn attempts(tx: &WTx<'_>, order: Uuid) -> Result<Vec<Attempt>, AnyErr> {
    let rows = tx
        .query(
            "select id, provider, status, amount_paise::int8, attempt, purpose, refund_needed, checkout_session \
             from payment where order_id = $1 and provider not in ('gift_card', 'store_credit') order by attempt desc, id desc",
            &[&order],
        )
        .await?;
    Ok(rows
        .iter()
        .map(|r| Attempt {
            id: r.get(0),
            provider: r.get(1),
            status: r.get(2),
            amount: r.get(3),
            attempt: r.get(4),
            purpose: r.get(5),
            refund_needed: r.get(6),
            session: r.get::<_, Option<Value>>(7).unwrap_or(Value::Null),
        })
        .collect())
}

/// `nextPaymentStatus`: where an attempt goes on `incoming`, or None to leave it. Statuses only
/// move forward; a capture moves only to a refund; failed/cancelled end an open attempt.
pub fn next_status<'a>(current: &str, incoming: &'a str) -> Option<&'a str> {
    let rank = |s: &str| match s {
        "created" => 0,
        "pending" => 1,
        "authorized" => 2,
        "captured" => 3,
        "refunded" => 4,
        _ => -1,
    };
    if current == incoming || current == "refunded" {
        return None;
    }
    if current == "captured" {
        return (incoming == "refunded").then_some(incoming);
    }
    if incoming == "refunded" {
        return None;
    }
    let ended = current == "failed" || current == "cancelled";
    if incoming == "failed" || incoming == "cancelled" {
        return (!ended).then_some(incoming);
    }
    if ended {
        return matches!(incoming, "captured" | "authorized").then_some(incoming);
    }
    (rank(incoming) > rank(current)).then_some(incoming)
}

fn is_open(status: &str) -> bool {
    OPEN.contains(&status)
}

/// `retryPayment` after `settleExpiredQrAttempt`, as a decision. `lock` locks the order row first
/// (the write path); the plan reads the same rows without it.
async fn retry_decision(tx: &WTx<'_>, order: Uuid, lock: bool) -> Result<Plan, AnyErr> {
    let sql = format!(
        "select status, draft_source, draft_expired_at is not null, checkout_paid_at is not null from \"order\" where id = $1{}",
        if lock { " for update" } else { "" }
    );
    let rows = tx.query(&sql, &[&order]).await?;
    let Some(o) = rows.first() else { return Ok(Plan::Answer(json!({ "refused": "not found" }))) };
    let status: String = o.get(0);
    let source: Option<String> = o.get(1);
    let expired: bool = o.get(2);
    let paid: bool = o.get(3);
    let open_draft = status == "draft" && source.as_deref() == Some("checkout") && !expired;
    if status != "open" && !open_draft {
        return Ok(Plan::Answer(json!({ "refused": if expired { "expired".to_string() } else { status } })));
    }
    if paid {
        return Ok(Plan::Answer(json!({ "refused": "already paid" })));
    }
    let all = attempts(tx, order).await?;
    let orders: Vec<&Attempt> = all.iter().filter(|a| a.purpose == "order").collect();
    let Some(latest) = orders.first() else { return Ok(Plan::Answer(json!({ "refused": "no payment to retry" }))) };
    // `settleExpiredQrAttempt` asks the gateway about an open QR past its expiry first.
    if is_open(&latest.status) && latest.session.get("kind").and_then(Value::as_str) == Some("upi_qr") {
        let expires = latest.session.pointer("/qr/expiresAt").and_then(Value::as_str).unwrap_or("");
        let past = chrono::DateTime::parse_from_rfc3339(expires).map_or(true, |t| t.timestamp_millis() as f64 <= now_ms());
        if past {
            return Ok(Plan::Fallback("retry: expired upi qr".into()));
        }
    }
    if orders.iter().any(|a| a.status == "captured" && !a.refund_needed) {
        return Ok(Plan::Answer(json!({ "refused": "already paid" })));
    }
    if is_open(&latest.status) {
        return Ok(Plan::Answer(json!({ "reuse": { "id": latest.id.to_string(), "attempt": latest.attempt, "provider": latest.provider, "status": latest.status } })));
    }
    let failed = tx
        .query(
            "select count(*)::int8 from payment where order_id = $1 and purpose = 'order' and status = 'failed' and created_at >= now() - interval '1 hour'",
            &[&order],
        )
        .await?;
    if failed.first().map_or(0, |r| r.get::<_, i64>(0)) >= FAILED_TRIES_PER_HOUR {
        return Ok(Plan::Answer(json!({ "refused": "too many failed payments" })));
    }
    // `createPaymentAttempt`: numbered after every attempt of the order (balance ones too).
    let next = all.first().map_or(0, |a| a.attempt) + 1;
    let key = format!("{order}:{next}");
    Ok(Plan::Answer(json!({ "create": {
        "attempt": next,
        "provider": latest.provider,
        "amountPaise": latest.amount,
        "idempotencyKey": key,
        "providerRef": format!("attempt_{key}"),
        "purpose": "order",
    } })))
}

/// `recordShopperPaid`'s UTR: letters, digits and `-`, at most 40; empty is none.
pub fn clean_utr(raw: Option<&str>) -> Option<String> {
    let t: String = raw.unwrap_or("").chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(UTR_MAX).collect();
    (!t.is_empty()).then_some(t)
}

/// `shopperPaidNote`.
pub fn shopper_paid_note(utr: Option<&str>) -> String {
    match utr {
        Some(u) => format!("Shopper says they paid by UPI or bank transfer. UTR / reference: {u}"),
        None => "Shopper says they paid by UPI or bank transfer (no reference given).".into(),
    }
}

/// `recordShopperPaid` as a decision: the attempt it would mark, or why not.
async fn shopper_paid_decision(tx: &WTx<'_>, order: Uuid, lock: bool) -> Result<Result<(Uuid, Value), &'static str>, AnyErr> {
    let sql = format!(
        "select status, draft_source, draft_expired_at is not null, payment_method from \"order\" where id = $1{}",
        if lock { " for update" } else { "" }
    );
    let rows = tx.query(&sql, &[&order]).await?;
    let Some(o) = rows.first() else { return Ok(Err("not found")) };
    let open_draft = o.get::<_, String>(0) == "draft" && o.get::<_, Option<String>>(1).as_deref() == Some("checkout") && !o.get::<_, bool>(2);
    if !open_draft || o.get::<_, Option<String>>(3).as_deref() != Some("manual") {
        return Ok(Err("not an open transfer checkout"));
    }
    let p = tx
        .query(
            "select id, checkout_session from payment where order_id = $1 and provider = 'manual' and status in ('created', 'pending') order by attempt desc limit 1",
            &[&order],
        )
        .await?;
    let Some(p) = p.first() else { return Ok(Err("no open transfer attempt")) };
    let session = p.get::<_, Option<Value>>(1).unwrap_or(Value::Null);
    if session.get("shopperPaid").is_some_and(|v| !v.is_null()) {
        return Ok(Err("already said"));
    }
    Ok(Ok((p.get(0), session)))
}

/// Razorpay's handler signature check (`RazorpayProvider.confirm` with a key secret).
pub fn razorpay_signature_ok(key_secret: &str, order_ref: &str, payment_id: &str, signature: &str) -> bool {
    use hmac::{Hmac, Mac};
    let mut m = <Hmac<sha2::Sha256> as Mac>::new_from_slice(key_secret.as_bytes()).expect("any key length");
    m.update(format!("{order_ref}|{payment_id}").as_bytes());
    let want: String = m.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect();
    // `safeEqual`: same length and every byte, compared without an early exit.
    want.len() == signature.len() && want.bytes().zip(signature.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

fn s<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str)
}

/// `POST checkout/pay-plan`.
pub async fn pay_plan(tx: &WTx<'_>, input: &Value, session: Option<&str>, secret: &str) -> Result<Plan, AnyErr> {
    let action = s(input, "action").unwrap_or("");
    if action == "confirm" {
        return confirm_plan(tx, input, secret).await;
    }
    if matches!(action, "pay-online" | "pay-another") {
        return Ok(Plan::Fallback(format!("{action}: not ported")));
    }
    if !matches!(action, "retry" | "shopper-paid" | "check-qr") {
        return Ok(Plan::Fallback("unknown action".into()));
    }
    let number = match input.get("number") {
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::String(t)) => t.clone(),
        _ => return Ok(Plan::Answer(json!({ "access": false }))),
    };
    let Some(order) = accessible_order(tx, &number, session, s(input, "viewToken"), secret).await? else {
        return Ok(Plan::Answer(json!({ "access": false })));
    };
    match action {
        "retry" => Ok(match retry_decision(tx, order, false).await? {
            Plan::Answer(mut v) => {
                v["orderId"] = json!(order.to_string());
                Plan::Answer(v)
            }
            f => f,
        }),
        "shopper-paid" => {
            let utr = clean_utr(s(input, "utr"));
            Ok(Plan::Answer(match shopper_paid_decision(tx, order, false).await? {
                Ok((id, _)) => json!({ "orderId": order.to_string(), "record": { "paymentId": id.to_string(), "utr": utr } }),
                Err(why) => json!({ "orderId": order.to_string(), "skip": why }),
            }))
        }
        _ => {
            // `checkQrPaymentAction` → `syncOpenQrAttempt`: which open QR attempt it would ask about.
            let all = attempts(tx, order).await?;
            let latest = all.iter().find(|a| a.purpose == "order");
            Ok(Plan::Answer(match latest {
                Some(a) if is_open(&a.status) && a.session.get("kind").and_then(Value::as_str) == Some("upi_qr") => {
                    json!({ "orderId": order.to_string(), "ask": { "paymentId": a.id.to_string(), "provider": a.provider } })
                }
                _ => json!({ "orderId": order.to_string(), "skip": "no open qr" }),
            }))
        }
    }
}

/// `confirmPaymentAction` as a plan: the attempt by its gateway reference, then the signature.
async fn confirm_plan(tx: &WTx<'_>, input: &Value, secret: &str) -> Result<Plan, AnyErr> {
    let Some(reference) = s(input, "providerRef").filter(|r| !r.is_empty()) else { return Ok(Plan::Answer(json!({ "skip": "no payment" }))) };
    let rows = tx.query("select id, provider, status from payment where store_id = $1 and provider_ref = $2", &[&tx.store, &reference]).await?;
    let Some(p) = rows.first() else { return Ok(Plan::Answer(json!({ "skip": "no payment" }))) };
    let id: Uuid = p.get(0);
    let provider: String = p.get(1);
    let was: String = p.get(2);
    // What `applyPaymentStatus` leaves on the row for the status the check gives.
    let lands = |incoming: &str| next_status(&was, incoming).unwrap_or(&was).to_string();
    if provider != "razorpay" && provider != "razorpay_upi" {
        return Ok(Plan::Fallback(format!("confirm: {provider}")));
    }
    let st = tx.query("select payments, apps from store where id = $1", &[&tx.store]).await?;
    let Some(st) = st.first() else { return Ok(Plan::Answer(json!({ "skip": "no provider" }))) };
    let payments: Value = st.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let apps: Value = st.get::<_, Option<Value>>(1).unwrap_or(Value::Null);
    let keys = match crate::webhooks_pay::providers::resolve(&payments, &crate::webhooks_pay::providers::installed_apps(&apps), &provider, secret) {
        Ok(p) => p.keys,
        Err(_) => return Ok(Plan::Answer(json!({ "paymentId": id.to_string(), "skip": "no provider" }))),
    };
    let crate::webhooks_pay::providers::Keys::Razorpay { key_secret, .. } = keys else {
        return Ok(Plan::Fallback("confirm: keys".into()));
    };
    let c = input.get("confirmation").cloned().unwrap_or(Value::Null);
    let (Some(pid), Some(sig)) = (s(&c, "razorpay_payment_id").filter(|v| !v.is_empty()), s(&c, "razorpay_signature").filter(|v| !v.is_empty())) else {
        return Ok(Plan::Answer(json!({ "paymentId": id.to_string(), "signature": "missing", "status": lands("pending") })));
    };
    // Checked after "missing", as `confirm` does: OAuth-connected Razorpay asks the gateway.
    let Some(key_secret) = key_secret else { return Ok(Plan::Fallback("confirm: razorpay oauth".into())) };
    Ok(Plan::Answer(if razorpay_signature_ok(&key_secret, reference, pid, sig) {
        // TS then fetches the payment from Razorpay; the status comes from there, never from here.
        json!({ "paymentId": id.to_string(), "signature": "ok", "ask": pid })
    } else {
        json!({ "paymentId": id.to_string(), "signature": "bad", "status": lands("failed") })
    }))
}

/// `POST checkout/pay`: the committed database part. `Ok(Answer)` = commit; `Fallback` = roll back.
pub async fn pay_write(tx: &WTx<'_>, input: &Value, session: Option<&str>, secret: &str) -> Result<Plan, AnyErr> {
    let action = s(input, "action").unwrap_or("");
    if !matches!(action, "retry" | "shopper-paid") {
        return Ok(Plan::Fallback("not a write action".into()));
    }
    let number = match input.get("number") {
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::String(t)) => t.clone(),
        _ => return Ok(Plan::Answer(json!({ "access": false }))),
    };
    let Some(order) = accessible_order(tx, &number, session, s(input, "viewToken"), secret).await? else {
        return Ok(Plan::Answer(json!({ "access": false })));
    };
    if action == "shopper-paid" {
        let utr = clean_utr(s(input, "utr"));
        return Ok(Plan::Answer(match shopper_paid_decision(tx, order, true).await? {
            Ok((id, _)) => {
                // `{ ...session, shopperPaid: { utr, at: now.toISOString() } }`.
                tx.execute(
                    "update payment set checkout_session = (case when jsonb_typeof(checkout_session) = 'object' then checkout_session else '{}'::jsonb end) \
                     || jsonb_build_object('shopperPaid', jsonb_build_object('utr', $2::text, 'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'))) where id = $1",
                    &[&id, &utr],
                )
                .await?;
                tx.execute("update \"order\" set last_activity_at = now() where id = $1", &[&order]).await?;
                tx.execute(
                    &format!("insert into order_note (id, store_id, order_id, body, author) values ({NEW_ID}, $1, $2, $3, 'system')"),
                    &[&tx.store, &order, &shopper_paid_note(utr.as_deref())],
                )
                .await?;
                json!({ "orderId": order.to_string(), "recorded": true })
            }
            Err(why) => json!({ "orderId": order.to_string(), "recorded": false, "skip": why }),
        }));
    }
    // Retry: the order row lock is taken inside `retry_decision`, before the attempts are read.
    match retry_decision(tx, order, true).await? {
        Plan::Answer(v) if v.get("create").is_some() => {
            let c = &v["create"];
            let rows = tx
                .query(
                    &format!(
                        "insert into payment (id, store_id, order_id, provider, provider_ref, status, amount_paise, attempt, idempotency_key, purpose, multi_capture) \
                         values ({NEW_ID}, $1, $2, $3, $4, 'created', $5::int8, $6, $7, 'order', false) returning id"
                    ),
                    &[
                        &tx.store,
                        &order,
                        &s(c, "provider").unwrap_or(""),
                        &s(c, "providerRef").unwrap_or(""),
                        &c["amountPaise"].as_i64().unwrap_or(0),
                        &(c["attempt"].as_i64().unwrap_or(0) as i32),
                        &s(c, "idempotencyKey").unwrap_or(""),
                    ],
                )
                .await?;
            let id: Uuid = rows.first().map(|r| r.get(0)).ok_or("payment insert returned nothing")?;
            let mut out = v.clone();
            out["create"]["id"] = json!(id.to_string());
            out["orderId"] = json!(order.to_string());
            Ok(Plan::Answer(out))
        }
        Plan::Answer(mut v) => {
            v["orderId"] = json!(order.to_string());
            Ok(Plan::Answer(v))
        }
        f => Ok(f),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_order_refs_like_typescript() {
        assert_eq!(order_ref("2441"), Some(("number = $2", 2441)));
        assert_eq!(order_ref(" D57 "), Some(("draft_number = $2", 57)));
        assert_eq!(order_ref("d57"), Some(("draft_number = $2", 57)));
        assert_eq!(order_ref("-57"), Some(("(number = $2 or draft_number = -$2)", -57)));
        assert_eq!(order_ref("0"), None);
        assert_eq!(order_ref("1234567890"), None);
        assert_eq!(order_ref("D"), None);
        assert_eq!(order_ref("12a"), None);
    }

    #[test]
    fn cleans_the_utr_like_typescript() {
        assert_eq!(clean_utr(Some(" 4123-ab/99 ")), Some("4123-ab99".into()));
        assert_eq!(clean_utr(Some("!!")), None);
        assert_eq!(clean_utr(None), None);
        assert_eq!(clean_utr(Some(&"9".repeat(60))).map(|u| u.len()), Some(40));
        assert_eq!(shopper_paid_note(None), "Shopper says they paid by UPI or bank transfer (no reference given).");
    }

    #[test]
    fn moves_statuses_only_forward_like_typescript() {
        assert_eq!(next_status("created", "pending"), Some("pending"));
        assert_eq!(next_status("authorized", "pending"), None);
        assert_eq!(next_status("pending", "failed"), Some("failed"));
        assert_eq!(next_status("captured", "failed"), None);
        assert_eq!(next_status("failed", "failed"), None);
        assert_eq!(next_status("failed", "captured"), Some("captured"));
        assert_eq!(next_status("failed", "pending"), None);
        assert_eq!(next_status("captured", "refunded"), Some("refunded"));
    }

    #[test]
    fn checks_the_razorpay_handler_signature() {
        // Node: createHmac('sha256', 'k_secret').update('order_1|pay_1').digest('hex')
        let good = "0695af5d97b99ee515f6d5571f139687e30fbef987f16f1a32959f5075de0b31";
        assert!(razorpay_signature_ok("k_secret", "order_1", "pay_1", good));
        assert!(!razorpay_signature_ok("other", "order_1", "pay_1", good));
        assert!(!razorpay_signature_ok("k_secret", "order_2", "pay_1", good));
        assert!(!razorpay_signature_ok("k_secret", "order_1", "pay_1", &good[..63]));
    }
}
