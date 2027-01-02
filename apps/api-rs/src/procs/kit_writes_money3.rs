//! Writes, money (round 15): refunds through the gateways other than Razorpay, and the courier
//! wallet cards.
//!
//! - `refund` of the Cashfree, Snapmint, Velocity and Decentro adapters (packages/payments-*), for
//!   `orders.refund` (kit_writes_money.rs). Each reads its own `<NAME>_BASE_URL` test base (the TS
//!   adapter reads the same variable; ignored in production unless loopback, see
//!   `kit_writes_money2::test_base`), so the sweep points both sides at local fakes. Any failure
//!   is a 500, as the adapter's throw is in TS (`orders.refund` maps only `CommerceError`). A
//!   failure after the refund call never hands back: Velocity has no refund key, so a TS replay
//!   could refund twice.
//! - `shipments.wallets` (`listWalletCards`), `shipments.refreshWallet` (`refreshWalletBalance`:
//!   Shiprocket's live balance, else the saved one with a new threshold) and
//!   `shipments.recordWalletBalance` (a balance typed in by hand).
use super::courier_core::{self, Courier};
use super::kit_writes_a::{back, parse_in, s_at};
use super::kit_writes_money2::{gateway_config, http, test_base};
use super::writes::{record_change, returning_list, row_v};
use super::{query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use std::time::Duration;

fn internal() -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

/// The adapters' own 15 s timeout (`CASHFREE_TIMEOUT_MS`, `SNAPMINT_TIMEOUT_MS`, …).
const GATEWAY_TIMEOUT: Duration = Duration::from_secs(15);

/// A payment provider other than Razorpay, with what its `refund` needs.
pub(super) enum Gw {
    Cashfree { app_id: String, secret_key: String, live: bool },
    Snapmint { merchant_token: String, live: bool },
    Velocity { merchant_id: String, api_key: String, api_secret: String, live: bool },
    Decentro { client_id: String, client_secret: String, live: bool },
}

/// The providers whose refunds are ported here.
pub(super) const OTHER_GATEWAYS: [&str; 4] = ["cashfree", "snapmint", "velocity", "decentro"];

fn live(cfg: &Map<String, Value>) -> bool {
    cfg.get("mode").and_then(Value::as_str) == Some("live")
}

/// A config string as `r.x` reads it (a non-string is left out: the zod-less adapters only ever
/// get strings from the settings form).
fn st<'a>(cfg: &'a Map<String, Value>, k: &str) -> Option<&'a str> {
    cfg.get(k).and_then(Value::as_str)
}

/// `orderLimitRupees`: blank is no limit; whole rupees (commas, spaces and ₹ ignored); else invalid.
fn order_limit_ok(raw: Option<&str>) -> bool {
    let text: String = raw.unwrap_or("").chars().filter(|c| !matches!(c, ',' | '₹') && !c.is_whitespace()).collect();
    text.is_empty() || (text.len() <= 9 && text.bytes().all(|b| b.is_ascii_digit()))
}

/// `providerForPayment` for these providers: their own `validateConfig` over the usable config.
pub(super) async fn admin_gateway(ctx: &Ctx<'_>, id: &str) -> R<Option<Gw>> {
    let Some(cfg) = gateway_config(ctx, id, id, None).await? else { return Ok(None) };
    let nonempty = |k: &str| st(&cfg, k).filter(|s| !s.is_empty());
    let trimmed = |k: &str| st(&cfg, k).map(str::trim).filter(|s| !s.is_empty());
    Ok(match id {
        "cashfree" => match (nonempty("appId"), nonempty("secretKey")) {
            (Some(a), Some(s)) => Some(Gw::Cashfree { app_id: a.into(), secret_key: s.into(), live: live(&cfg) }),
            _ => None,
        },
        "snapmint" => match (trimmed("merchantId"), nonempty("merchantKey"), nonempty("merchantToken")) {
            (Some(_), Some(_), Some(t)) => Some(Gw::Snapmint { merchant_token: t.into(), live: live(&cfg) }),
            _ => None,
        },
        "velocity" => {
            let emi_ok = st(&cfg, "emiType").is_none_or(|e| e.is_empty() || matches!(e, "pay_in_3" | "pay_in_4" | "pay_in_6"));
            let limits = |k: &str| {
                let text: String = st(&cfg, k).unwrap_or("").chars().filter(|c| !matches!(c, ',' | '₹') && !c.is_whitespace()).collect();
                text.parse::<u64>().ok().filter(|_| !text.is_empty())
            };
            let range_ok = match (limits("minOrderRupees"), limits("maxOrderRupees")) {
                (Some(a), Some(b)) if a > 0 && b > 0 => a <= b,
                _ => true,
            };
            match (trimmed("merchantId"), trimmed("apiKey"), nonempty("apiSecret"), nonempty("webhookSecret")) {
                (Some(m), Some(k), Some(s), Some(_))
                    if emi_ok && order_limit_ok(st(&cfg, "minOrderRupees")) && order_limit_ok(st(&cfg, "maxOrderRupees")) && range_ok =>
                {
                    Some(Gw::Velocity { merchant_id: m.into(), api_key: k.into(), api_secret: s.into(), live: live(&cfg) })
                }
                _ => None,
            }
        }
        "decentro" => match (trimmed("clientId"), trimmed("clientSecret"), trimmed("consumerUrn")) {
            (Some(c), Some(s), Some(_)) => Some(Gw::Decentro { client_id: c.into(), client_secret: s.into(), live: live(&cfg) }),
            _ => None,
        },
        _ => return Err(back(format!("refund through {id} (not ported)"))),
    })
}

/// What `refund` is told besides the payment id and amount (`RefundContext`).
pub(super) struct RefundCtx<'a> {
    pub provider_ref: Option<&'a str>,
    pub refund_key: &'a str,
    pub whole: bool,
    pub note: Option<&'a str>,
}

/// One gateway answer: HTTP status and the parsed body (`{}` when it is not JSON, as TS reads it).
struct Reply {
    ok: bool,
    status: u16,
    json: Value,
}

async fn send(req: reqwest::RequestBuilder, who: &str) -> Result<Reply, ()> {
    super::sent_out::mark();
    let res = match req.timeout(GATEWAY_TIMEOUT).send().await {
        Ok(r) => r,
        Err(e) => {
            eprintln!("[{who}] no answer ({})", if e.is_timeout() { "timeout" } else { "request" });
            return Err(());
        }
    };
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    let json = if text.is_empty() { json!({}) } else { serde_json::from_str(&text).unwrap_or_else(|_| json!({})) };
    Ok(Reply { ok: status.is_success(), status: status.as_u16(), json })
}

/// The failure line for the log: provider, status and the provider's code, never keys or bodies.
fn log_fail(who: &str, r: &Reply, code: Option<&str>) {
    let code: Option<String> = code.map(|c| c.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').take(60).collect());
    eprintln!("[{who}] refund call refused: HTTP {} {}", r.status, code.as_deref().unwrap_or("-"));
}

/// `Number((paise / 100).toFixed(2))` as JSON: a whole rupee amount prints without decimals.
fn rupees(paise: i64) -> Value {
    if paise % 100 == 0 {
        json!(paise / 100)
    } else {
        let sign = if paise < 0 { "-" } else { "" };
        let a = paise.unsigned_abs();
        format!("{sign}{}.{:02}", a / 100, a % 100).parse::<f64>().map(|f| json!(f)).unwrap_or(Value::Null)
    }
}

/// `Math.round(n * 100)` of a rupee figure that is a number, or a non-blank string (`Number`).
fn paise_of(v: Option<&Value>) -> Option<i64> {
    let n = match v? {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) if !s.trim().is_empty() => super::kit_writes_money2::js_number(s),
        _ => return None,
    };
    n.is_finite().then(|| (n * 100.0 + 0.5).floor() as i64)
}

/// `String(x)` for an id the gateway sends as text or a number.
fn id_text(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 9.007_199_254_740_992e15 => format!("{}", f as i64),
            _ => n.to_string(),
        }),
        Value::Null => None,
        other => Some(other.to_string()),
    }
}

/// `encodeURIComponent`.
fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// JS `s.slice(0, n)` (UTF-16 code units).
fn js_slice(s: &str, n: usize) -> String {
    let units: Vec<u16> = s.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&units)
}

/// `new URL(path, base)` for an absolute path: the base's origin, then the path.
fn origin_join(base: &str, path: &str) -> String {
    let origin = match base.split_once("://") {
        Some((scheme, rest)) => format!("{scheme}://{}", rest.split('/').next().unwrap_or("")),
        None => base.to_string(),
    };
    format!("{origin}{path}")
}

/// The adapter's `refund`: (provider refund id, `processed`/`pending`).
pub(super) async fn refund(gw: &Gw, payment_id: &str, amount: i64, c: &RefundCtx<'_>) -> R<(String, &'static str)> {
    match gw {
        Gw::Cashfree { app_id, secret_key, live } => cashfree_refund(app_id, secret_key, *live, payment_id, amount, c).await,
        Gw::Snapmint { merchant_token, live } => snapmint_refund(merchant_token, *live, payment_id, amount, c).await,
        Gw::Velocity { merchant_id, api_key, api_secret, live } => velocity_refund(merchant_id, api_key, api_secret, *live, payment_id, amount, c).await,
        Gw::Decentro { client_id, client_secret, live } => decentro_refund(client_id, client_secret, *live, payment_id, amount, c).await,
    }
}

// ---- Cashfree -----------------------------------------------------------------------------------

async fn cashfree_call(app_id: &str, secret: &str, live: bool, method: reqwest::Method, path: &str, body: Option<&Value>) -> Result<Reply, ()> {
    let host = test_base("CASHFREE_BASE_URL").unwrap_or_else(|| if live { "https://api.cashfree.com/pg".into() } else { "https://sandbox.cashfree.com/pg".into() });
    let mut req = http()
        .request(method, format!("{host}{path}"))
        .header("x-client-id", app_id)
        .header("x-client-secret", secret)
        .header("x-api-version", "2026-01-01")
        .header("content-type", "application/json");
    if let Some(b) = body {
        req = req.body(b.to_string());
    }
    send(req, "cashfree").await
}

/// `CashfreeProvider.refund`: the refund id is our refund key (alphanumeric, 40 at most); a
/// refused create looks the key up and reports that refund when it is for this amount.
async fn cashfree_refund(app_id: &str, secret: &str, live: bool, _payment: &str, amount: i64, c: &RefundCtx<'_>) -> R<(String, &'static str)> {
    let Some(order_ref) = c.provider_ref else { return Err(internal()) };
    let refund_id: String = js_slice(&c.refund_key.chars().filter(char::is_ascii_alphanumeric).collect::<String>(), 40);
    let mut body = Map::new();
    body.insert("refund_amount".into(), rupees(amount));
    body.insert("refund_id".into(), Value::String(refund_id.clone()));
    if let Some(n) = c.note.filter(|n| n.encode_utf16().count() >= 3) {
        body.insert("refund_note".into(), Value::String(js_slice(n, 100)));
    }
    let path = format!("/orders/{order_ref}/refunds");
    let r = cashfree_call(app_id, secret, live, reqwest::Method::POST, &path, Some(&Value::Object(body))).await.map_err(|_| internal())?;
    let r = if r.ok {
        r.json
    } else {
        log_fail("cashfree", &r, r.json.get("code").and_then(Value::as_str));
        let existing = cashfree_call(app_id, secret, live, reqwest::Method::GET, &format!("{path}/{refund_id}"), None).await.ok().filter(|e| e.ok).map(|e| e.json);
        match existing {
            Some(e) if paise_of(e.get("refund_amount")) == Some(amount) => e,
            // Refused and no refund under our id (#1968): TS words the refusal with the same id.
            None => return Err(super::kit_writes_a::back("refund: Cashfree refused (TS words gatewayRefusal)")),
            _ => return Err(internal()),
        }
    };
    let id = id_text(r.get("cf_refund_id")).unwrap_or(refund_id);
    Ok((id, if r.get("refund_status").and_then(Value::as_str) == Some("SUCCESS") { "processed" } else { "pending" }))
}

// ---- Snapmint -----------------------------------------------------------------------------------

/// `snapmintRequest` on the `api` host with the bearer merchant token: Err((code)) when Snapmint
/// refuses (a non-2xx answer, or `status: "Error"` with a 200).
async fn snapmint_call(token: &str, live: bool, method: reqwest::Method, path: &str, query: &[(&str, &str)], body: Option<&Value>) -> Result<Value, Option<String>> {
    let base = test_base("SNAPMINT_BASE_URL").unwrap_or_else(|| if live { "https://api.snapmint.com".into() } else { "https://sandboxapi.snapmint.com".into() });
    let mut req = http()
        .request(method, origin_join(&base, path))
        .header("accept", "application/json")
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {token}"));
    if !query.is_empty() {
        req = req.query(query);
    }
    if let Some(b) = body {
        req = req.body(b.to_string());
    }
    let r = send(req, "snapmint").await.map_err(|_| None)?;
    let errored = r.json.get("status").and_then(Value::as_str).is_some_and(|s| s.eq_ignore_ascii_case("error"));
    if !r.ok || errored {
        let code = r.json.get("code").and_then(Value::as_str).filter(|c| !c.is_empty()).map(String::from);
        log_fail("snapmint", &r, code.as_deref());
        return Err(code);
    }
    Ok(r.json)
}

/// `refundState`.
fn snapmint_state(s: Option<&str>) -> &'static str {
    match s.unwrap_or("").to_ascii_lowercase().as_str() {
        "completed" => "processed",
        "rejected" => "failed",
        _ => "pending",
    }
}

/// `SnapmintProvider.refund`: `merchant_refund_id` is our refund key; a duplicate (SNM0020) is
/// the first try's refund, looked up and reported when it is for this amount.
async fn snapmint_refund(token: &str, live: bool, payment: &str, amount: i64, c: &RefundCtx<'_>) -> R<(String, &'static str)> {
    let order_id = c.provider_ref.unwrap_or(payment);
    let mid: String = c.refund_key.chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '_').collect();
    let mid = js_slice(&mid, 40);
    let body = json!({ "order_id": order_id, "refund_amount": rupees(amount), "merchant_refund_id": mid });
    let (rid, status) = match snapmint_call(token, live, reqwest::Method::POST, "/v1/merchants/orders/refund_order", &[], Some(&body)).await {
        Ok(r) => (id_text(r.get("refund_id")), r.get("refund_status").and_then(Value::as_str).map(String::from)),
        Err(Some(code)) if code == "SNM0020" => {
            let found = snapmint_call(token, live, reqwest::Method::GET, "/v1/merchants/orders/refund_status", &[("merchant_refund_id", mid.as_str())], None)
                .await
                .map_err(|_| internal())?;
            let hit = found
                .get("refund_array")
                .and_then(Value::as_array)
                .and_then(|a| a.iter().find(|x| x.get("merchant_refund_id").and_then(Value::as_str) == Some(mid.as_str())).cloned());
            match hit {
                Some(h) if paise_of(h.get("refund_amount")) == Some(amount) => (id_text(h.get("refund_id")), h.get("status").and_then(Value::as_str).map(String::from)),
                _ => return Err(internal()),
            }
        }
        Err(_) => return Err(internal()),
    };
    match snapmint_state(status.as_deref()) {
        "failed" => Err(internal()),
        s => Ok((rid.unwrap_or(mid), if s == "processed" { "processed" } else { "pending" })),
    }
}

// ---- Velocity -----------------------------------------------------------------------------------

/// `readVelocityMerchantOrderId(id) !== null`: `[od]<digits>_<32 hex>_<attempt>_<amount>`.
fn velocity_merchant_order(id: &str) -> bool {
    let t = id.trim();
    let mut parts = t.splitn(4, '_');
    let (Some(head), Some(hex), Some(attempt), Some(amount)) = (parts.next(), parts.next(), parts.next(), parts.next()) else { return false };
    let head_ok = head.starts_with(['o', 'd']) && head[1..].bytes().all(|b| b.is_ascii_digit());
    let hex_ok = hex.len() == 32 && hex.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    head_ok && hex_ok && digits(attempt) && digits(amount) && amount.parse::<f64>().is_ok_and(|n| n <= 9_007_199_254_740_991.0)
}

/// `VelocityProvider.refund`: full or partial against Velocity's order id; Velocity has no refund
/// key, so the answer is always `pending` and never retried here.
async fn velocity_refund(merchant: &str, key: &str, secret: &str, live: bool, payment: &str, amount: i64, c: &RefundCtx<'_>) -> R<(String, &'static str)> {
    let order_id = c.provider_ref.unwrap_or(payment);
    let mut body = Map::new();
    body.insert("refund_type".into(), Value::String(if c.whole { "full" } else { "partial" }.into()));
    body.insert("refund_amount".into(), rupees(amount));
    if velocity_merchant_order(payment) {
        body.insert("merchant_order_id".into(), Value::String(payment.into()));
    }
    let base = test_base("VELOCITY_BASE_URL").unwrap_or_else(|| if live { "https://loki.velocity.in".into() } else { "https://loki.stagingvelocity.in".into() });
    let req = http()
        .post(origin_join(&base, &format!("/merchant/api/orders/{}/initiate-refund", enc(order_id))))
        .header("accept", "application/json")
        .header("content-type", "application/json")
        .basic_auth(key, Some(secret))
        .header("x-merchant-id", merchant)
        .body(Value::Object(body).to_string());
    let r = send(req, "velocity").await.map_err(|_| internal())?;
    if !r.ok || r.json.get("success") == Some(&Value::Bool(false)) {
        log_fail("velocity", &r, None);
        return Err(internal());
    }
    let id = r.json.pointer("/data/refund_uuid").and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from);
    Ok((id.unwrap_or_else(|| format!("{order_id}:{amount}")), "pending"))
}

// ---- Decentro -----------------------------------------------------------------------------------

/// `decentroRequest` on the collections host: Err(response_key) on a non-2xx answer or a
/// `FAILURE` call status.
async fn decentro_call(id: &str, secret: &str, live: bool, method: reqwest::Method, path: &str, body: Option<&Value>) -> Result<Value, Option<String>> {
    let base = test_base("DECENTRO_BASE_URL").unwrap_or_else(|| if live { "https://api.decentro.tech".into() } else { "https://staging.api.decentro.tech".into() });
    let mut req = http()
        .request(method, format!("{base}{path}"))
        .header("client_id", id)
        .header("client_secret", secret)
        .header("content-type", "application/json")
        .header("accept", "application/json");
    if let Some(b) = body {
        req = req.body(b.to_string());
    }
    let r = send(req, "decentro").await.map_err(|_| None)?;
    let call = r.json.get("api_status").and_then(Value::as_str).or_else(|| r.json.get("status").and_then(Value::as_str)).unwrap_or("").to_ascii_uppercase();
    if !r.ok || call == "FAILURE" {
        let key = r.json.get("response_key").and_then(Value::as_str).map(String::from);
        log_fail("decentro", &r, key.as_deref());
        return Err(key);
    }
    Ok(r.json)
}

/// `narration(text, max, fallback, min)`: letters, digits and single spaces, trimmed and cut.
fn narration(text: &str, max: usize, fallback: &str, min: usize) -> String {
    let spaced: String = text.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' }).collect();
    let clean = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut: String = clean.chars().take(max).collect::<String>().trim().to_string();
    if cut.chars().count() >= min {
        cut
    } else {
        fallback.to_string()
    }
}

/// `DecentroProvider.refund`: `reference_id` is our refund key; a duplicate reference is the first
/// try's refund, read back by its reference.
async fn decentro_refund(id: &str, secret: &str, live: bool, payment: &str, amount: i64, c: &RefundCtx<'_>) -> R<(String, &'static str)> {
    let reference: String = c.refund_key.chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '-' { ch } else { '-' }).collect();
    let body = json!({
        "reference_id": reference,
        "original_transaction_id": payment,
        "purpose_message": narration(c.note.unwrap_or("Order refund"), 49, "Order refund", 5),
        "amount": rupees(amount),
    });
    match decentro_call(id, secret, live, reqwest::Method::POST, "/v3/payments/upi/refund", Some(&body)).await {
        Ok(r) => {
            let st = r.pointer("/data/refund_status").and_then(Value::as_str).unwrap_or("").to_ascii_uppercase();
            if st == "REFUND_FAILED" {
                return Err(internal());
            }
            let rid = r.get("decentro_txn_id").and_then(Value::as_str).map(String::from).unwrap_or(reference);
            Ok((rid, if st == "REFUNDED" { "processed" } else { "pending" }))
        }
        Err(Some(key)) if key == "error_duplicate_reference_id" => {
            let r = decentro_call(id, secret, live, reqwest::Method::GET, &format!("/v3/payments/transaction/status?reference_id={}", enc(&reference)), None)
                .await
                .map_err(|_| internal())?;
            let st = r.pointer("/data/transaction_status").and_then(Value::as_str).unwrap_or("").to_ascii_uppercase();
            if st == "REFUND_FAILED" {
                return Err(internal());
            }
            let rid = r.pointer("/data/request_decentro_txn_id").and_then(Value::as_str).map(String::from).unwrap_or(reference);
            Ok((rid, if st == "REFUNDED" { "processed" } else { "pending" }))
        }
        Err(_) => Err(internal()),
    }
}

// ---- Courier wallets ----------------------------------------------------------------------------

/// The store's wallet row for a courier, as the API returns it (camelCase, dates), or None.
async fn wallet_row(ctx: &Ctx<'_>, provider: &str) -> R<Option<V>> {
    let cols = returning_list(ctx, "courier_wallet_balance").await?;
    let row = query_opt_c(
        ctx,
        // rust-api-ok: the column list comes from the table itself
        &format!(r#"select {cols} from "courier_wallet_balance" where ("courier_wallet_balance"."store_id" = $1 and "courier_wallet_balance"."provider" = $2)"#),
        &[&ctx.scope.member.store_id, &provider],
    )
    .await?;
    Ok(row.as_ref().map(row_v))
}

fn field<'a>(row: &'a V, k: &str) -> Option<&'a V> {
    match row {
        V::O(f) => f.iter().find(|(n, _)| n == k).map(|(_, v)| v),
        _ => None,
    }
}

fn int_of(v: Option<&V>) -> Option<i64> {
    match v? {
        V::I(n) => Some(*n),
        V::F(f) => Some(*f as i64),
        _ => None,
    }
}

/// `shipments.wallets` (`listWalletCards`): one card per connected courier.
pub async fn shipments_wallets(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let settings = courier_core::shipping_settings(ctx).await?;
    let policy_low = settings.pointer("/policy/lowWalletBalancePaise").and_then(Value::as_i64).unwrap_or(50000);
    let mut cards = Vec::new();
    for p in courier_core::providers(ctx, false).await? {
        let w = wallet_row(ctx, p.id()).await?;
        let balance = w.as_ref().and_then(|w| int_of(field(w, "balancePaise"))).unwrap_or(0);
        let low = w.as_ref().and_then(|w| int_of(field(w, "lowBalanceThresholdPaise"))).unwrap_or(policy_low);
        let source = match w.as_ref().and_then(|w| field(w, "source")) {
            Some(V::S(s)) => s.clone(),
            _ => "manual".into(),
        };
        let fetched = w.as_ref().and_then(|w| field(w, "fetchedAt")).cloned().unwrap_or(V::Null);
        cards.push(
            V::obj()
                .set("provider", V::S(p.id().to_string()))
                .set("providerLabel", V::S(p.label().to_string()))
                .set("supportsLiveBalance", V::Bool(p.has("getWalletBalance")))
                .set("balancePaise", V::I(balance))
                .set("lowBalanceThresholdPaise", V::I(low))
                .set("source", V::S(source))
                .set("fetchedAt", fetched)
                .set("low", V::Bool(balance < low))
                .build(),
        );
    }
    Ok(V::A(cards))
}

/// `requireProviderById`.
async fn require_courier(ctx: &Ctx<'_>, id: &str) -> R<Box<dyn Courier>> {
    courier_core::connected(ctx, id)
        .await?
        .ok_or_else(|| Out::Err(RpcError::new("PRECONDITION_FAILED", 412, format!("Courier {id} is no longer enabled."))))
}

/// The wallet upsert both writes share; `threshold` None keeps the saved one (50000 for a new row).
async fn upsert_wallet(ctx: &Ctx<'_>, provider: &str, balance: i64, source: &str, threshold: Option<i64>) -> R<V> {
    let cols = returning_list(ctx, "courier_wallet_balance").await?;
    let balance32 = i32::try_from(balance).map_err(|_| internal())?;
    let threshold32 = threshold.map(i32::try_from).transpose().map_err(|_| back("threshold past an integer"))?;
    let row = query_opt_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; the column list is the table's own
            r#"insert into "courier_wallet_balance" ("id", "store_id", "provider", "balance_paise", "low_balance_threshold_paise", "source", "fetched_at")
               values ({}, $1, $2, $3, coalesce($5, (select w."low_balance_threshold_paise" from "courier_wallet_balance" w where w."store_id" = $1 and w."provider" = $2), 50000), $4, now())
               on conflict ("store_id", "provider") do update set "balance_paise" = $3, "source" = $4,
                 "low_balance_threshold_paise" = coalesce($5, "courier_wallet_balance"."low_balance_threshold_paise"), "fetched_at" = now()
               returning {cols}"#,
            super::writes::NEW_ID_SQL
        ),
        &[&ctx.scope.member.store_id, &provider, &balance32, &source, &threshold32],
    )
    .await?;
    row.as_ref().map(row_v).ok_or_else(internal)
}

/// `shipments.refreshWallet` (`refreshWalletBalance`): the courier's live balance when it has one
/// (Shiprocket), else the saved balance with the threshold given.
pub async fn shipments_refresh_wallet(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_shipments_refresh_wallet"), &i)?;
    let id = s_at(&input, "providerId").ok_or_else(|| back("input: providerId"))?.to_string();
    let threshold = input.get("lowBalanceThresholdPaise").and_then(Value::as_i64);
    let provider = require_courier(ctx, &id).await?;
    let current = wallet_row(ctx, provider.id()).await?;
    let mut balance = current.as_ref().and_then(|w| int_of(field(w, "balancePaise"))).unwrap_or(0);
    let mut source = match current.as_ref().and_then(|w| field(w, "source")) {
        Some(V::S(s)) => s.clone(),
        _ => "manual".into(),
    };
    if provider.has("getWalletBalance") {
        // A read at the courier: safe to ask again, but an error is TS's 500 (not mapped there).
        balance = match provider.get_wallet_balance().await {
            Ok(b) => b,
            Err(courier_core::CourierErr::Port(why)) => return Err(back(why)),
            Err(_) => return Err(internal()),
        };
        source = "api".into();
    }
    let out = upsert_wallet(ctx, provider.id(), balance, &source, threshold).await?;
    record_change(ctx, "shipments.refreshWallet", &i, &out).await;
    Ok(out)
}

/// `shipments.recordWalletBalance` (`recordWalletBalance`): a balance typed in by hand.
pub async fn shipments_record_wallet_balance(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_shipments_record_wallet_balance"), &i)?;
    let id = s_at(&input, "providerId").ok_or_else(|| back("input: providerId"))?.to_string();
    let balance = input.get("balancePaise").and_then(Value::as_i64).ok_or_else(|| back("input: balancePaise"))?;
    let provider = require_courier(ctx, &id).await?;
    let out = upsert_wallet(ctx, provider.id(), balance, "manual", None).await?;
    record_change(ctx, "shipments.recordWalletBalance", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers_match_js() {
        assert_eq!(rupees(1000).to_string(), "10");
        assert_eq!(rupees(1050).to_string(), "10.5");
        assert_eq!(rupees(1005).to_string(), "10.05");
        assert_eq!(paise_of(Some(&json!("10.05"))), Some(1005));
        assert_eq!(paise_of(Some(&json!(10.5))), Some(1050));
        assert_eq!(paise_of(Some(&json!(""))), None);
        assert_eq!(enc("a b/c"), "a%20b%2Fc");
        assert_eq!(narration("Damaged in transit!", 49, "Order refund", 5), "Damaged in transit");
        assert_eq!(narration("ok", 49, "Order refund", 5), "Order refund");
        assert!(velocity_merchant_order("o12_0123456789abcdef0123456789abcdef_1_5000"));
        assert!(!velocity_merchant_order("x12_0123456789abcdef0123456789abcdef_1_5000"));
        assert_eq!(origin_join("http://127.0.0.1:9/pg", "/v1/x"), "http://127.0.0.1:9/v1/x");
        assert_eq!(id_text(Some(&json!(12345))).as_deref(), Some("12345"));
        assert!(order_limit_ok(Some("₹1,000")));
        assert!(!order_limit_ok(Some("10.5")));
    }
}
