//! Cashfree, Decentro and Snapmint webhook checks, as each adapter's `parseWebhook`
//! (packages/payments-cashfree/src/cashfree.ts + webhook-events.ts + charges.ts;
//! payments-decentro/src/decentro.ts + client.ts; payments-snapmint/src/snapmint.ts +
//! checksum.ts + status.ts + cart.ts). Pure, answered as the `WebhookVerification` JSON without
//! `raw`, keys TS leaves `undefined` left out, so the parity cases compare field for field.
//! `Err(Throw)` where the TS adapter throws (a `null` JSON body, a non-string where it calls a
//! string method): the worker answers 500 then.
use crate::actions::webhooks::{get, num, present, refused, safe_equal};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256, Sha512};
use std::collections::HashMap;

/// The TS adapter threw.
#[derive(Debug, PartialEq)]
pub struct Throw;

// ---------- JS value semantics ----------

/// JS `String(n)` for a number.
pub fn js_num_str(f: f64) -> String {
    if f.is_nan() {
        return "NaN".into();
    }
    if f.is_infinite() {
        return if f > 0.0 { "Infinity" } else { "-Infinity" }.into();
    }
    if f == 0.0 {
        return "0".into();
    }
    let a = f.abs();
    if (1e-6..1e21).contains(&a) {
        return format!("{f}");
    }
    // Exponent form: Rust `1.5e21` / `1e-7` → JS `1.5e+21` / `1e-7`.
    let s = format!("{f:e}");
    match s.split_once('e') {
        Some((m, e)) if !e.starts_with('-') => format!("{m}e+{e}"),
        _ => s,
    }
}

/// JS whitespace for `trim` / `Number(string)`.
fn js_ws(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// JS `Number(string)`.
pub fn js_str_number(s: &str) -> f64 {
    let t = s.trim_matches(js_ws);
    if t.is_empty() {
        return 0.0;
    }
    let radix = |p: &str, r: u32| u64::from_str_radix(p, r).map(|n| n as f64).unwrap_or(f64::NAN);
    if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
        return radix(h, 16);
    }
    if let Some(o) = t.strip_prefix("0o").or_else(|| t.strip_prefix("0O")) {
        return radix(o, 8);
    }
    if let Some(b) = t.strip_prefix("0b").or_else(|| t.strip_prefix("0B")) {
        return radix(b, 2);
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    // Rust also reads "inf"/"nan"; JS does not.
    if !t.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'+' | b'-')) {
        return f64::NAN;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// JS `String(v)` / template `${v}` (undefined → "undefined").
pub fn js_string(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => js_num_str(n.as_f64().unwrap_or(f64::NAN)),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| if x.is_null() { String::new() } else { js_string(Some(x)) })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// JS truthiness.
pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// JS unary number coercion (`x * 100`).
fn to_number(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => js_str_number(s),
        Some(Value::Array(a)) if a.is_empty() => 0.0,
        Some(Value::Array(a)) if a.len() == 1 => js_str_number(&js_string(a.first())),
        Some(_) => f64::NAN,
    }
}

/// JS `Math.round`.
pub fn js_round(f: f64) -> f64 {
    if !f.is_finite() {
        return f;
    }
    (f + 0.5).floor()
}

/// `a ?? b` as a defined value.
fn coalesce<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    present(a).or(b)
}

/// Put `k` only when defined (JSON.stringify drops undefined).
fn put(m: &mut Map<String, Value>, k: &str, v: Option<Value>) {
    if let Some(v) = v {
        m.insert(k.into(), v);
    }
}

fn header<'a>(h: &'a HashMap<String, String>, k: &str) -> Option<&'a str> {
    h.get(k).map(String::as_str)
}

// ---------- Cashfree ----------

/// `webhookTimeMs`: 9 to 13 digits; up to 10 read as seconds.
fn cf_time_ms(raw: &str) -> Option<f64> {
    if !(9..=13).contains(&raw.len()) || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n: f64 = raw.parse().ok()?;
    Some(if raw.len() <= 10 { n * 1000.0 } else { n })
}

pub const CASHFREE_TOLERANCE_MS: f64 = 15.0 * 60_000.0;

fn cf_rupees_to_paise(v: Option<&Value>) -> f64 {
    match present(v) {
        Some(Value::Number(n)) => n.as_f64().filter(|f| f.is_finite() && *f > 0.0).map_or(0.0, |f| js_round(f * 100.0)),
        _ => 0.0,
    }
}

fn cf_group(g: &str) -> Option<(&'static str, Option<&'static str>)> {
    Some(match g {
        "credit_card" => ("card", Some("credit")),
        "debit_card" => ("card", Some("debit")),
        "prepaid_card" => ("card", Some("prepaid")),
        "credit_card_emi" => ("emi", Some("credit")),
        "debit_card_emi" => ("emi", Some("debit")),
        "upi" | "upi_credit_card" | "upi_ppi" | "upi_ppi_offline" => ("upi", None),
        "net_banking" => ("netbanking", None),
        "wallet" => ("wallet", None),
        "cardless_emi" => ("cardless_emi", None),
        "pay_later" => ("paylater", None),
        _ => return None,
    })
}

fn cf_network(n: &str) -> Option<&'static str> {
    Some(match n {
        "visa" => "visa",
        "mastercard" => "mastercard",
        "rupay" => "rupay",
        "amex" | "american express" => "amex",
        "diners" | "diners club" => "diners",
        "maestro" => "maestro",
        _ => return None,
    })
}

fn as_str_or_throw(v: Option<&Value>) -> Result<Option<&str>, Throw> {
    match present(v) {
        None => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(_) => Err(Throw),
    }
}

/// `cashfreeMethodOf`.
fn cf_method(group: Option<&Value>, method: Option<&Value>) -> Result<Value, Throw> {
    if !truthy(group) {
        return Ok(Value::Null);
    }
    let mut out = Map::new();
    match group.and_then(Value::as_str).and_then(cf_group) {
        Some((kind, card_type)) => {
            out.insert("kind".into(), json!(kind));
            put(&mut out, "cardType", card_type.map(|t| json!(t)));
        }
        None => {
            out.insert("kind".into(), json!("other"));
        }
    }
    let card = coalesce(get(method, "card"), get(method, "emi")).filter(|v| !v.is_null());
    if truthy(get(card, "card_network")) {
        let n = as_str_or_throw(get(card, "card_network"))?.unwrap_or_default();
        put(&mut out, "network", cf_network(&n.to_lowercase()).map(|n| json!(n)));
    }
    if truthy(get(card, "card_sub_type")) {
        let st = as_str_or_throw(get(card, "card_sub_type"))?.unwrap_or_default();
        out.insert("corporate".into(), json!(st.to_uppercase() == "C"));
    }
    if let Some(c) = as_str_or_throw(get(card, "card_country"))? {
        let c = c.to_uppercase();
        if !c.is_empty() {
            out.insert("international".into(), json!(c != "IN"));
        }
    }
    let instrument =
        coalesce(coalesce(get(method, "app"), get(method, "cardless_emi")), get(method, "paylater")).filter(|v| !v.is_null());
    let provider = present(get(instrument, "provider")).or_else(|| present(get(get(method, "netbanking"), "netbanking_bank_name")));
    put(&mut out, "provider", provider.cloned());
    Ok(Value::Object(out))
}

/// `cashfreeEventId`.
fn cf_event_id(ty: &Value, body: &Value) -> String {
    let data = get(Some(body), "data");
    let pay_id = present(get(get(data, "payment"), "cf_payment_id"));
    let refund = get(data, "refund");
    let refund_id = present(get(refund, "cf_refund_id"));
    if pay_id.is_none() {
        if let Some(rid) = refund_id {
            let st = coalesce(get(refund, "refund_status"), None);
            let st = if st.is_none() { "unknown".to_string() } else { js_string(st) };
            return format!("{}:{}:{st}", js_string(Some(ty)), js_string(Some(rid)));
        }
    }
    format!("{}:{}", js_string(Some(ty)), pay_id.map_or("unknown".to_string(), |p| js_string(Some(p))))
}

/// `normaliseCashfreeWebhook` (without `raw`).
fn cf_event(ty: &Value, body: &Value) -> Result<Value, Throw> {
    let data = get(Some(body), "data");
    let order = get(data, "order");
    let pay = get(data, "payment");
    let tags = get(order, "order_tags");
    let tag = |k: &str| present(get(tags, k)).cloned().unwrap_or(Value::Null);
    let mut m = Map::new();
    match ty.as_str() {
        Some("PAYMENT_SUCCESS_WEBHOOK") if truthy(order) && truthy(pay) => {
            m.insert("type".into(), json!("payment.captured"));
            put(&mut m, "providerRef", get(order, "order_id").cloned());
            m.insert("providerPaymentId".into(), json!(js_string(get(pay, "cf_payment_id"))));
            m.insert("idempotencyKey".into(), tag("idempotencyKey"));
            m.insert("amountPaise".into(), num(js_round(to_number(get(pay, "payment_amount")) * 100.0)));
            m.insert("orderId".into(), tag("orderId"));
            let method = cf_method(get(pay, "payment_group"), get(pay, "payment_method"))?;
            m.insert("charges".into(), json!({ "feePaise": null, "feeTaxPaise": null, "method": method }));
            return Ok(Value::Object(m));
        }
        Some("PAYMENT_CHARGES_WEBHOOK") => {
            let d = get(data, "charges_details");
            let has_fee = truthy(d) && (present(get(d, "service_charge")).is_some() || present(get(d, "service_tax")).is_some());
            if truthy(order) && truthy(pay) && has_fee {
                let tax = cf_rupees_to_paise(get(d, "service_tax"));
                let fee = cf_rupees_to_paise(get(d, "service_charge")) + tax;
                m.insert("type".into(), json!("payment.charges"));
                put(&mut m, "providerRef", get(order, "order_id").cloned());
                m.insert("providerPaymentId".into(), json!(js_string(get(pay, "cf_payment_id"))));
                m.insert("charges".into(), json!({ "feePaise": num(fee), "feeTaxPaise": num(tax), "method": null }));
                m.insert("orderId".into(), tag("orderId"));
                return Ok(Value::Object(m));
            }
        }
        Some("PAYMENT_FAILED_WEBHOOK") if truthy(order) && truthy(pay) => {
            let pid = present(get(pay, "cf_payment_id"));
            m.insert("type".into(), json!("payment.failed"));
            put(&mut m, "providerRef", get(order, "order_id").cloned());
            m.insert("providerPaymentId".into(), pid.map_or(Value::Null, |p| json!(js_string(Some(p)))));
            m.insert("idempotencyKey".into(), tag("idempotencyKey"));
            m.insert("reason".into(), present(get(pay, "payment_message")).cloned().unwrap_or(json!("failed")));
            m.insert("orderId".into(), tag("orderId"));
            return Ok(Value::Object(m));
        }
        Some("REFUND_STATUS_WEBHOOK") => {
            let r = get(data, "refund");
            let st = get(r, "refund_status");
            let failed = matches!(st.and_then(Value::as_str), Some("CANCELLED" | "FAILED"));
            if truthy(r) && failed {
                let s = st.and_then(Value::as_str).unwrap_or_default();
                m.insert("type".into(), json!("refund.failed"));
                put(&mut m, "providerRef", get(r, "order_id").cloned());
                m.insert("providerRefundId".into(), json!(js_string(get(r, "cf_refund_id"))));
                m.insert("reason".into(), json!(format!("Cashfree refund {}", s.to_lowercase())));
                m.insert("orderId".into(), Value::Null);
                return Ok(Value::Object(m));
            }
            if st.and_then(Value::as_str) == Some("SUCCESS") && present(r).is_some() {
                m.insert("type".into(), json!("refund.processed"));
                put(&mut m, "providerRef", get(r, "order_id").cloned());
                m.insert("providerRefundId".into(), json!(js_string(get(r, "cf_refund_id"))));
                m.insert("amountPaise".into(), num(js_round(to_number(get(r, "refund_amount")) * 100.0)));
                m.insert("orderId".into(), Value::Null);
                return Ok(Value::Object(m));
            }
        }
        _ => {}
    }
    Ok(json!({ "type": "ignored", "eventName": ty }))
}

/// Cashfree `parseWebhook`. `now_ms` is `Date.now()`.
pub fn cashfree(secret_key: &str, raw: &str, headers: &HashMap<String, String>, now_ms: f64) -> Result<Value, Throw> {
    let (Some(sig), Some(ts)) = (header(headers, "x-webhook-signature"), header(headers, "x-webhook-timestamp")) else {
        return Ok(refused("missing signature"));
    };
    if sig.is_empty() || ts.is_empty() {
        return Ok(refused("missing signature"));
    }
    let mut mac = Hmac::<Sha256>::new_from_slice(secret_key.as_bytes()).expect("any key length");
    mac.update(ts.as_bytes());
    mac.update(raw.as_bytes());
    let expected = STANDARD.encode(mac.finalize().into_bytes());
    if !safe_equal(&expected, sig) {
        return Ok(refused("bad signature"));
    }
    match cf_time_ms(ts) {
        Some(at) if (now_ms - at).abs() <= CASHFREE_TOLERANCE_MS => {}
        _ => return Ok(refused("stale timestamp")),
    }
    let Ok(body) = serde_json::from_str::<Value>(raw) else { return Ok(refused("invalid json")) };
    if body.is_null() {
        return Err(Throw); // `body.type` on null
    }
    let ty = present(body.get("type"))
        .or_else(|| present(get(get(Some(&body), "data"), "type")))
        .cloned()
        .unwrap_or(json!("unknown"));
    let event_id = cf_event_id(&ty, &body);
    Ok(json!({ "ok": true, "eventId": event_id, "event": cf_event(&ty, &body)? }))
}

// ---------- Decentro ----------

pub const DECENTRO_ACK: (&str, &str) = ("response_code", "CB_S00000");

/// `toPaise` (client.ts).
fn decentro_paise(v: Option<&Value>) -> f64 {
    let n = match present(v) {
        Some(Value::String(s)) => js_str_number(s),
        None => 0.0,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(_) => f64::NAN,
    };
    if n.is_finite() {
        js_round(n * 100.0)
    } else {
        0.0
    }
}

/// `attemptFromReference`.
fn decentro_attempt(r: Option<&Value>) -> Result<(Value, Value), Throw> {
    if !truthy(r) {
        return Ok((Value::Null, Value::Null));
    }
    let Some(Value::String(r)) = r else { return Err(Throw) };
    match r.rfind('-') {
        Some(cut) if cut > 0 => {
            let order = &r[..cut];
            Ok((json!(format!("{order}:{}", &r[cut + 1..])), json!(order)))
        }
        _ => Ok((Value::Null, Value::Null)),
    }
}

fn or_value<'a>(vals: &[Option<&'a Value>]) -> Option<&'a Value> {
    vals.iter().copied().find(|v| truthy(*v)).flatten()
}

/// Decentro `parseWebhook`. `webhook_secret` / `consumer_urn` as the config holds them (trimmed).
pub fn decentro(webhook_secret: Option<&str>, consumer_urn: &str, raw: &str, headers: &HashMap<String, String>) -> Result<Value, Throw> {
    let Some(secret) = webhook_secret.filter(|s| !s.is_empty()) else { return Ok(refused("webhook secret not configured")) };
    let bearer = header(headers, "authorization").map(|a| {
        let lower = a.to_ascii_lowercase();
        if lower.starts_with("bearer") {
            let rest = &a[6..];
            let t = rest.trim_start_matches(js_ws);
            if t.len() < rest.len() {
                return t.to_string();
            }
        }
        a.to_string()
    });
    let got = header(headers, "x-webhook-token").map(String::from).or(bearer);
    let Some(got) = got.filter(|g| !g.is_empty()) else { return Ok(refused("missing token")) };
    if !safe_equal(&got, secret) {
        return Ok(refused("bad token"));
    }
    let Ok(body) = serde_json::from_str::<Value>(raw) else { return Ok(refused("invalid json")) };
    let b = Some(&body);
    if !matches!(body, Value::Object(_) | Value::Array(_)) || !truthy(get(b, "decentro_txn_id")) || !truthy(get(b, "transaction_status")) {
        return Ok(refused("not a transaction callback"));
    }
    if get(b, "consumer_urn") != Some(&json!(consumer_urn)) {
        return Ok(refused("callback is for another Decentro account"));
    }
    let event_id = match or_value(&[get(b, "original_callback_txn_id"), get(b, "callback_txn_id")]) {
        Some(v) => v.clone(),
        None => {
            let att = present(get(b, "attempt_decentro_txn_id")).map_or(String::new(), |v| js_string(Some(v)));
            json!(format!("{}:{}:{att}", js_string(get(b, "decentro_txn_id")), js_string(get(b, "transaction_status"))))
        }
    };
    let up = |k: &str| as_str_or_throw(get(b, k)).map(|s| s.unwrap_or_default().to_uppercase());
    let status = up("transaction_status")?;
    let attempt = up("transaction_attempt_status")?;
    let action = up("attempt_action")?;
    let mut name = status.clone();
    if !attempt.is_empty() {
        name.push('/');
        name.push_str(&attempt);
    }
    if !action.is_empty() {
        name.push('/');
        name.push_str(&action);
    }
    let provider_ref = get(b, "decentro_txn_id").cloned().unwrap_or(Value::Null);
    let (key, order_id) = decentro_attempt(get(b, "reference_id"))?;
    let ignored = json!({ "type": "ignored", "eventName": name });
    let event = if attempt == "HOLD" || matches!(action.as_str(), "RELEASED" | "AUTO_REFUND" | "AUTO_REFUNDED") {
        ignored
    } else if status == "SUCCESS" {
        json!({
            "type": "payment.captured", "providerRef": provider_ref, "idempotencyKey": key,
            "providerPaymentId": provider_ref,
            "amountPaise": num(decentro_paise(coalesce(get(b, "paid_amount"), get(b, "amount")))),
            "orderId": order_id, "charges": { "feePaise": null, "feeTaxPaise": null, "method": { "kind": "upi" } },
        })
    } else if matches!(status.as_str(), "FAILED" | "FAILURE" | "EXPIRED" | "REQUEST_UNINITIALIZED") {
        let reason = or_value(&[get(b, "error_key_description"), get(b, "transaction_status_description")])
            .cloned()
            .unwrap_or_else(|| json!(status.to_lowercase()));
        json!({
            "type": "payment.failed", "providerRef": provider_ref, "idempotencyKey": key,
            "providerPaymentId": or_value(&[get(b, "attempt_decentro_txn_id")]).cloned().unwrap_or(Value::Null),
            "reason": reason, "orderId": order_id,
        })
    } else {
        ignored
    };
    Ok(json!({ "ok": true, "eventId": event_id, "event": event }))
}

// ---------- Snapmint ----------

/// `text` / `str`: null and missing read as ''.
fn stext(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        other => js_string(other),
    }
}

/// JS `n.toFixed(d)` for |n| < 1e21 (exact binary ties, rare in prices, round to even here).
fn to_fixed(n: f64, d: usize) -> String {
    format!("{n:.d$}")
}

fn order_value_spellings(v: Option<&Value>) -> Vec<String> {
    let t = stext(v);
    let mut out = vec![t.clone()];
    let n = match v {
        Some(Value::Number(x)) => x.as_f64().unwrap_or(f64::NAN),
        _ => js_str_number(&t),
    };
    if !t.is_empty() && n.is_finite() {
        out.push(js_num_str(n));
        out.push(to_fixed(n, 1));
        out.push(to_fixed(n, 2));
        if n.fract() == 0.0 {
            out.push(js_num_str(n.trunc()));
        }
    }
    out.dedup();
    out
}

/// `verifySnapmintChecksum`.
pub fn snapmint_checksum_ok(token: &str, key: &str, post: &Value) -> bool {
    let p = Some(post);
    let given = stext(get(p, "checksum_hash")).trim_matches(js_ws).to_lowercase();
    if given.len() != 128 || !given.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return false;
    }
    if token.is_empty() || key.is_empty() {
        return false;
    }
    let mut ok = false;
    for ov in order_value_spellings(get(p, "order_value")) {
        let raw = [token.to_string(), stext(get(p, "status")), stext(get(p, "order_id")), ov, stext(get(p, "full_name")), stext(get(p, "email")), key.to_string()]
            .join("|");
        let expected: String = Sha512::digest(raw.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
        if safe_equal(&expected, &given) {
            ok = true;
        }
    }
    ok
}

/// `rupeesToPaise` (cart.ts).
fn snapmint_paise(v: Option<&Value>) -> f64 {
    let n = match v {
        Some(Value::Number(x)) => x.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) if !s.trim_matches(js_ws).is_empty() => js_str_number(s),
        _ => f64::NAN,
    };
    if n.is_finite() {
        js_round(n * 100.0)
    } else {
        f64::NAN
    }
}

/// Snapmint `parseWebhook` (before `confirmWebhookEvent` asks the order status API).
pub fn snapmint(token: &str, key: &str, raw: &str) -> Value {
    let post = match serde_json::from_str::<Value>(raw) {
        Ok(v @ Value::Object(_)) => v,
        _ => return refused("invalid json"),
    };
    if !snapmint_checksum_ok(token, key, &post) {
        return refused("bad checksum");
    }
    let p = Some(&post);
    if !truthy(get(p, "order_id")) {
        return refused("no order id");
    }
    let provider_ref = stext(get(p, "order_id"));
    let status = stext(get(p, "status")).trim_matches(js_ws).to_lowercase();
    let event_id = format!("{provider_ref}:{}", if status.is_empty() { "unknown" } else { &status });
    let snap_id = Some(stext(get(p, "snapmint_id"))).filter(|s| !s.is_empty());
    let event = if status == "success" {
        json!({
            "type": "payment.captured", "providerRef": provider_ref,
            "providerPaymentId": snap_id.clone().unwrap_or_else(|| provider_ref.clone()),
            "amountPaise": num(snapmint_paise(get(p, "order_value"))), "orderId": null,
        })
    } else {
        let msg = stext(get(p, "message"));
        json!({
            "type": "payment.failed", "providerRef": provider_ref, "providerPaymentId": snap_id,
            "reason": if msg.is_empty() { "Snapmint did not approve the EMI".to_string() } else { msg }, "orderId": null,
        })
    };
    json!({ "ok": true, "eventId": event_id, "event": event })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn js_numbers() {
        assert_eq!(js_num_str(1.0), "1");
        assert_eq!(js_num_str(26.99), "26.99");
        assert_eq!(js_num_str(1e21), "1e+21");
        assert_eq!(js_num_str(1e-7), "1e-7");
        assert_eq!(js_str_number(" 0x10 "), 16.0);
        assert!(js_str_number("inf").is_nan());
        assert_eq!(js_str_number(""), 0.0);
        assert_eq!(js_round(-2.5), -2.0);
    }
}
