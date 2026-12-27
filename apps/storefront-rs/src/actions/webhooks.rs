//! Payment webhooks: signature check and the event they describe, as each gateway adapter's
//! `parseWebhook` does (Razorpay: packages/payments-razorpay/src/razorpay.ts + webhook-events.ts
//! + charges.ts; Velocity: packages/payments-velocity/src/velocity.ts + signature.ts + status.ts
//! + order.ts). Pure: the answer is the `WebhookVerification` as JSON (without `raw`), so the
//! parity cases compare it field for field. Applying an event (the payment, order and outbox
//! writes in core `applyPaymentStatus`) is NOT ported: see docs/actions-plan.md.
#![allow(dead_code)] // library + parity tests only until a webhook route is wired

use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::Sha256;
use std::collections::HashMap;

fn hmac_hex(secret: &str, body: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(body.as_bytes());
    mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

/// `safeEqual`: same bytes and length, without stopping early.
pub(crate) fn safe_equal(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub(crate) fn refused(reason: &str) -> Value {
    json!({ "ok": false, "reason": reason })
}

/// JS `Number(v)` for a JSON value (only what webhook bodies carry).
pub(crate) fn js_number(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => crate::webhooks_pay::gw::js_str_number(s),
        Some(_) => f64::NAN,
    }
}

/// A number as `JSON.stringify` writes it (NaN and infinities become null).
pub(crate) fn num(f: f64) -> Value {
    if !f.is_finite() {
        return Value::Null;
    }
    if f.fract() == 0.0 && f.abs() < 9.007_199_254_740_992e15 {
        return json!(f as i64);
    }
    json!(f)
}

/// `a ?? b` on optional JSON: null and missing read as absent.
pub(crate) fn present(v: Option<&Value>) -> Option<&Value> {
    v.filter(|v| !v.is_null())
}

fn s(v: Option<&Value>) -> Option<String> {
    present(v).and_then(Value::as_str).map(String::from)
}

/// Object field lookup that is safe on any JSON value (`a?.b`).
pub(crate) fn get<'a>(v: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    present(v).and_then(|v| v.as_object()).and_then(|o| o.get(k))
}

// ---------- Razorpay ----------

/// `paise`: a finite, non-negative number rounded; else null.
fn paise(v: Option<&Value>) -> Option<f64> {
    match present(v) {
        Some(Value::Number(n)) => n.as_f64().filter(|f| f.is_finite() && *f >= 0.0).map(|f| (f + 0.5).floor()),
        _ => None,
    }
}

fn card_network(n: &str) -> Option<&'static str> {
    Some(match n.to_lowercase().as_str() {
        "american express" => "amex",
        "diners club" => "diners",
        "mastercard" => "mastercard",
        "maestro" => "maestro",
        "rupay" => "rupay",
        "visa" => "visa",
        _ => return None,
    })
}

/// `methodOf`: how a Razorpay payment was paid (keys left out where TS has undefined).
fn rzp_method(p: Option<&Value>) -> Value {
    let Some(method) = present(get(p, "method")) else { return Value::Null };
    // `if (!p.method)`: '' and false are no method too.
    let m = match method {
        Value::String(s) if s.is_empty() => return Value::Null,
        Value::Bool(false) => return Value::Null,
        Value::Number(n) if n.as_f64() == Some(0.0) => return Value::Null,
        Value::String(s) => s.clone(),
        _ => String::new(),
    };
    let kind = match m.as_str() {
        "upi" | "card" | "netbanking" | "wallet" | "emi" | "cardless_emi" | "paylater" => m.as_str(),
        _ => "other",
    };
    let card = present(get(p, "card"));
    let mut out = Map::new();
    out.insert("kind".into(), json!(kind));
    if let Some(t) = s(get(card, "type")).filter(|t| matches!(t.as_str(), "credit" | "debit" | "prepaid")) {
        out.insert("cardType".into(), json!(t));
    }
    if let Some(n) = s(get(card, "network")).filter(|n| !n.is_empty()).and_then(|n| card_network(&n)) {
        out.insert("network".into(), json!(n));
    }
    if let Some(i) = present(get(card, "international")).or_else(|| present(get(p, "international"))) {
        out.insert("international".into(), i.clone());
    }
    if let Some(st) = present(get(card, "sub_type")).filter(|v| v.as_str().is_none_or(|s| !s.is_empty())) {
        out.insert("corporate".into(), json!(st.as_str() == Some("business")));
    }
    if let Some(pv) = present(get(p, "bank")).or_else(|| present(get(p, "wallet"))) {
        out.insert("provider".into(), pv.clone());
    }
    Value::Object(out)
}

/// `chargesOf`.
fn rzp_charges(p: Option<&Value>) -> Value {
    let fee = paise(get(p, "fee"));
    let currency = s(get(p, "currency"));
    let foreign = currency.as_ref().is_some_and(|c| !c.is_empty() && c.to_uppercase() != "INR");
    let gross = if foreign { paise(get(p, "base_amount")) } else { paise(get(p, "amount")) };
    let base_currency = s(get(p, "base_currency")).filter(|c| !c.is_empty());
    let inr_base = base_currency.as_ref().is_none_or(|c| c.to_uppercase() == "INR");
    let settled = if foreign && inr_base { paise(get(p, "base_amount")) } else { None };
    let mut out = Map::new();
    out.insert("feePaise".into(), fee.map_or(Value::Null, num));
    out.insert("feeTaxPaise".into(), fee.map_or(Value::Null, |f| num(paise(get(p, "tax")).unwrap_or(0.0).min(f))));
    out.insert("method".into(), rzp_method(p));
    if let Some(g) = gross {
        out.insert("grossPaise".into(), num(g));
    }
    if let Some(st) = settled.filter(|x| *x > 0.0) {
        out.insert("settledBasePaise".into(), num(st));
    }
    Value::Object(out)
}

fn currency_of(out: &mut Map<String, Value>, c: Option<String>) {
    if let Some(c) = c.filter(|c| !c.is_empty()) {
        out.insert("currency".into(), json!(c.to_uppercase()));
    }
}

/// `qrWasPaid`.
fn qr_was_paid(qr: Option<&Value>) -> bool {
    if s(get(qr, "close_reason")).as_deref() == Some("paid") {
        return true;
    }
    let due = js_number(Some(present(get(qr, "payment_amount")).unwrap_or(&json!(0))));
    due > 0.0 && js_number(Some(present(get(qr, "payments_amount_received")).unwrap_or(&json!(0)))) >= due
}

/// `razorpayFailureReason`.
fn rzp_failure_reason(pay: Option<&Value>) -> String {
    let t = |k: &str| s(get(pay, k)).map(|x| x.trim().to_string()).filter(|x| !x.is_empty());
    let description = t("error_description");
    let reason = t("error_reason").or_else(|| t("error_code"));
    match (description, reason) {
        (Some(d), Some(r)) => format!("{d} ({r})"),
        (Some(d), None) => d,
        (None, Some(r)) => r,
        (None, None) => "Payment failed".into(),
    }
}

/// `pay?.order_id` truthy.
fn truthy_str(v: Option<&Value>) -> Option<String> {
    match present(v) {
        Some(Value::String(s)) if !s.is_empty() => Some(s.clone()),
        Some(Value::Number(n)) if n.as_f64() != Some(0.0) => Some(n.to_string()),
        Some(Value::Bool(true)) => Some("true".into()),
        _ => None,
    }
}

/// `normaliseRazorpayWebhook` (without `raw`).
fn rzp_event(body: &Value) -> Value {
    let payload = get(Some(body), "payload");
    let pay = present(get(get(payload, "payment"), "entity"));
    let qr = present(get(get(payload, "qr_code"), "entity"));
    let note = |k: &str| {
        present(get(get(pay, "notes"), k)).or_else(|| present(get(get(qr, "notes"), k))).cloned().unwrap_or(Value::Null)
    };
    let order_id = note("orderId");
    let key = note("idempotencyKey");
    let event = present(body.get("event"));
    let name = event.and_then(Value::as_str);
    let mut out = Map::new();
    match name {
        Some("qr_code.credited") if pay.is_some() && qr.is_some() => {
            out.insert("type".into(), json!("payment.captured"));
            out.insert("providerRef".into(), get(qr, "id").cloned().unwrap_or(Value::Null));
            out.insert("providerPaymentId".into(), get(pay, "id").cloned().unwrap_or(Value::Null));
            out.insert("idempotencyKey".into(), key);
            out.insert("amountPaise".into(), num(js_number(get(pay, "amount"))));
            currency_of(&mut out, s(get(pay, "currency")));
            out.insert("orderId".into(), order_id);
            out.insert("charges".into(), rzp_charges(pay));
        }
        Some("qr_code.closed") if qr.is_some() && !qr_was_paid(qr) => {
            let why = s(get(qr, "close_reason")).unwrap_or_else(|| "expired".into());
            out.insert("type".into(), json!("payment.failed"));
            out.insert("providerRef".into(), get(qr, "id").cloned().unwrap_or(Value::Null));
            out.insert("providerPaymentId".into(), Value::Null);
            out.insert("idempotencyKey".into(), key);
            out.insert("reason".into(), json!(format!("UPI QR closed unpaid ({why})")));
            out.insert("orderId".into(), order_id);
        }
        Some(n @ ("payment.captured" | "payment.authorized" | "payment.failed")) if truthy_str(get(pay, "order_id")).is_some() => {
            let rf = get(pay, "order_id").cloned().unwrap_or(Value::Null);
            out.insert("type".into(), json!(n));
            out.insert("providerRef".into(), rf);
            out.insert("providerPaymentId".into(), get(pay, "id").cloned().unwrap_or(Value::Null));
            out.insert("idempotencyKey".into(), key);
            if n == "payment.failed" {
                out.insert("reason".into(), json!(rzp_failure_reason(pay)));
            } else {
                out.insert("amountPaise".into(), num(js_number(get(pay, "amount"))));
                currency_of(&mut out, s(get(pay, "currency")));
            }
            out.insert("orderId".into(), order_id);
            if n == "payment.captured" {
                out.insert("charges".into(), rzp_charges(pay));
            }
        }
        Some(n @ ("refund.processed" | "refund.failed")) if present(get(get(payload, "refund"), "entity")).is_some() => {
            let r = present(get(get(payload, "refund"), "entity"));
            let rf = present(get(pay, "order_id")).cloned().unwrap_or(json!(""));
            out.insert("type".into(), json!(n));
            out.insert("providerRef".into(), rf);
            out.insert("providerRefundId".into(), get(r, "id").cloned().unwrap_or(Value::Null));
            if n == "refund.processed" {
                out.insert("amountPaise".into(), num(js_number(get(r, "amount"))));
                currency_of(&mut out, s(get(r, "currency")).or_else(|| s(get(pay, "currency"))));
            } else {
                out.insert("reason".into(), json!("Razorpay could not complete the refund"));
            }
            out.insert("orderId".into(), order_id);
        }
        _ => {
            out.insert("type".into(), json!("ignored"));
            out.insert("eventName".into(), event.cloned().unwrap_or(json!("unknown")));
        }
    }
    Value::Object(out)
}

/// Razorpay `parseWebhook`.
pub fn razorpay(webhook_secret: &str, raw: &str, headers: &HashMap<String, String>) -> Value {
    let Some(sig) = headers.get("x-razorpay-signature").filter(|s| !s.is_empty()) else { return refused("missing signature") };
    if !safe_equal(&hmac_hex(webhook_secret, raw), sig) {
        return refused("bad signature");
    }
    let Ok(body) = serde_json::from_str::<Value>(raw) else { return refused("invalid json") };
    let payload = get(Some(&body), "payload");
    let entity = present(get(get(get(payload, "payment"), "entity"), "id"))
        .or_else(|| present(get(get(get(payload, "refund"), "entity"), "id")))
        .or_else(|| present(get(get(get(payload, "qr_code"), "entity"), "id")));
    let event = present(body.get("event"));
    let ev = |v: Option<&Value>| match v {
        None => "undefined".to_string(),
        Some(Value::String(s)) => s.clone(),
        Some(o) => o.to_string(),
    };
    let event_id = match entity {
        Some(id) => format!("{}:{}", ev(event), ev(Some(id))),
        None => headers.get("x-razorpay-event-id").cloned().unwrap_or_else(|| format!("{}:unknown", ev(event))),
    };
    json!({ "ok": true, "eventId": event_id, "event": rzp_event(&body) })
}

// ---------- Velocity ----------

/// `str` in status.ts.
fn vstr(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => num(n.as_f64().unwrap_or(0.0)).to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Array(a)) => a.iter().map(|x| vstr(Some(x))).collect::<Vec<_>>().join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// `readVelocityMerchantOrderId`: `/^[od]\d*_([0-9a-f]{32})_(\d+)_(\d+)$/`.
fn velocity_ours(id: &str) -> Option<(String, Value)> {
    let id = id.trim();
    let rest = id.strip_prefix('o').or_else(|| id.strip_prefix('d'))?;
    let digits = rest.find('_')?;
    if !rest[..digits].bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let parts: Vec<&str> = rest[digits + 1..].split('_').collect();
    let [hex, attempt, amount] = parts[..] else { return None };
    if hex.len() != 32 || !hex.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return None;
    }
    if attempt.is_empty() || !attempt.bytes().all(|b| b.is_ascii_digit()) || amount.is_empty() || !amount.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let amount_f: f64 = amount.parse().ok()?;
    if amount_f > 9_007_199_254_740_991.0 {
        return None;
    }
    let uuid = format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..]);
    let attempt_n: f64 = attempt.parse().ok()?;
    Some((format!("{uuid}:{}", num(attempt_n)), num(amount_f)))
}

/// Velocity `parseWebhook`.
pub fn velocity(webhook_secret: &str, raw: &str, headers: &HashMap<String, String>) -> Value {
    let sig = headers.get("x-velocity-signature");
    let ok = match sig {
        Some(sig) if !webhook_secret.is_empty() && !sig.is_empty() => safe_equal(&hmac_hex(webhook_secret, raw), &sig.trim().to_lowercase()),
        _ => false,
    };
    if !ok {
        return refused("bad signature");
    }
    let body = match serde_json::from_str::<Value>(raw) {
        Ok(v @ Value::Object(_)) => v,
        _ => return refused("invalid json"),
    };
    let data = get(Some(&body), "data");
    let order_raw = present(get(data, "order_id"));
    // `!body.data?.order_id`
    let truthy = match order_raw {
        None => false,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(_) => true,
    };
    if !truthy {
        return refused("no order id");
    }
    let name = vstr(body.get("event"));
    let order_id = vstr(get(data, "order_id"));
    let pay = vstr(get(data, "payment_id"));
    let event_id = format!("{}:{name}", if pay.is_empty() { &order_id } else { &pay });
    let ours = velocity_ours(&order_id);
    let event = match name.as_str() {
        "payments.success" => match &ours {
            None => json!({ "type": "ignored", "eventName": format!("{name}:amount-unknown") }),
            Some((key, amount)) => json!({
                "providerRef": order_id, "idempotencyKey": key, "orderId": null, "type": "payment.captured",
                "providerPaymentId": if pay.is_empty() { order_id.clone() } else { pay.clone() }, "amountPaise": amount,
            }),
        },
        "payments.failed" => json!({
            "providerRef": order_id, "idempotencyKey": ours.as_ref().map(|o| o.0.clone()), "orderId": null,
            "type": "payment.failed", "providerPaymentId": if pay.is_empty() { Value::Null } else { json!(pay) },
            "reason": "Velocity did not approve the pay later plan",
        }),
        _ => json!({ "type": "ignored", "eventName": if name.is_empty() { "unknown".to_string() } else { name.clone() } }),
    };
    json!({ "ok": true, "eventId": event_id, "event": event })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Cases printed by tools/actions_parity/gen_webhooks.ts from the TS adapters.
    #[test]
    fn webhook_parity() {
        let raw = include_str!("../../tools/actions_parity/webhook-cases.json");
        let cases: Vec<Value> = serde_json::from_str(raw).unwrap();
        let mut n = 0;
        for c in &cases {
            let headers: HashMap<String, String> =
                c["headers"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
            let body = c["rawBody"].as_str().unwrap();
            let secret = c["secret"].as_str().unwrap();
            let got = match c["provider"].as_str().unwrap() {
                "razorpay" => razorpay(secret, body, &headers),
                "velocity" => velocity(secret, body, &headers),
                "cashfree" => crate::webhooks_pay::gw::cashfree(secret, body, &headers, c["nowMs"].as_f64().unwrap())
                    .unwrap_or_else(|_| json!({ "throws": true })),
                "decentro" => crate::webhooks_pay::gw::decentro(Some(secret), c["config"]["consumerUrn"].as_str().unwrap(), body, &headers)
                    .unwrap_or_else(|_| json!({ "throws": true })),
                "snapmint" => crate::webhooks_pay::gw::snapmint(secret, c["config"]["merchantKey"].as_str().unwrap(), body),
                p => panic!("{p}"),
            };
            assert_eq!(got, c["expected"], "case {}: {}", n, c["label"]);
            n += 1;
        }
        assert!(n >= 80, "only {n} cases");
    }
}
