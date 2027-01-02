//! Step 9 of docs/handoff/changes/2027-01-01-rust-checkout.md: the checkout's redirect routes,
//! as plans Next compares in shadow (`STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1`). Nothing here
//! writes, calls a gateway or changes what the shopper gets: each plan runs on one read-only
//! snapshot that is always rolled back, after Next has answered the shopper.
//!
//! - `POST /rs/actions/checkout/return-plan` `{provider, method, query, contentType, body}`:
//!   the redirect `GET|POST /checkout/return/<provider>` chose
//!   (`apps/storefront/src/app/-s/[storeId]/checkout/return/[provider]/route.ts`). The gateway's
//!   fields are read as `returnFields` reads them (query, then a JSON or form body over it), the
//!   return is checked as the adapter's `parseReturn` checks it (Snapmint's SHA-512 checksum with
//!   both merchant keys, `payments-snapmint/src/checksum.ts`; Velocity's own HMAC'd `state`,
//!   `payments-velocity/src/signature.ts`), and the redirect is chosen from the attempt's
//!   **stored** status. TS first asks the gateway's status API (`confirmClientPayment`) and
//!   records what it says; Rust never calls a gateway, so it reads the row TS (or the webhook)
//!   left. A return, signed or not, is never taken as paid by itself: the post's own `status`
//!   only decides between "wait for the money" and "back to checkout" for a signed return.
//! - `POST /rs/actions/checkout/recover-plan` `{token}`: the redirect
//!   `GET /checkout/recover/<token>` chose (`.../checkout/recover/[token]/route.ts`): the
//!   recovery token checked as `verifyRecoveryToken` (HMAC-SHA256 over `recovery:<cart>.<expiry>`),
//!   the basket and the shopper's own `wc_cart` read as `getCart` counts their lines, and the
//!   redirect's `location`: `/`, `/checkout`, or Buy it now's `checkoutHandoffTarget` (handoff.rs).
//!
//! Secrets: the store's gateway keys are decrypted in memory (`webhooks_pay::providers::resolve`,
//! as the Rust webhooks do) and never logged or returned; the gateway's fields (a name and an
//! email for Snapmint) are never echoed back either.

use super::super::db::WTx;
use super::handoff::Origins;
use crate::actions::webhooks::safe_equal;
use crate::pages::render::token_pages::{sign_order_token, verify_order_token};
use crate::webhooks_pay::gw;
use crate::webhooks_pay::providers::{self, Keys, NoProvider};
use crate::AnyErr;
use serde_json::{json, Value};
use std::collections::HashMap;
use uuid::Uuid;

/// `MAX_BODY_CHARS`: bigger posts are not a gateway's return (UTF-16 units, as `slice`).
const MAX_BODY_CHARS: usize = 64_000;
/// `ORDER_LINK_TTL_MS` (preorder/balance-link.ts): ten years.
const ORDER_LINK_TTL_MS: i64 = 10 * 365 * 86_400_000;
/// `BACK_QUERY` / `WAIT_QUERY` (lib/returned-payment.ts).
const BACK_QUERY: &str = "back";
const WAIT_QUERY: &str = "wait";
/// What the return route counts as paid (`status === 'captured' || 'authorized' || 'refunded'`).
const PAID: [&str; 3] = ["captured", "authorized", "refunded"];

pub enum Plan {
    Answer(Value),
    Fallback(String),
}

/// JS `String.prototype.trim`'s white space (Rust's also has U+0085, which JS keeps).
fn js_ws(c: char) -> bool {
    c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(js_ws)
}

/// `raw.slice(0, max)`: the first `max` UTF-16 units (a pair that would be cut is left out).
fn js_slice(s: &str, max: usize) -> &str {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        units += c.len_utf16();
        if units > max {
            return &s[..i];
        }
    }
    s
}

/// `returnFields`: the query string, then (POST only) a JSON object's scalar values or a form
/// body over it. `query` is `nextUrl.search` (with or without its one leading `?`).
pub fn return_fields(query: &str, post: bool, content_type: &str, raw: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let q = query.strip_prefix('?').unwrap_or(query);
    for (k, v) in form_urlencoded::parse(q.as_bytes()) {
        out.insert(k.into_owned(), v.into_owned());
    }
    if !post {
        return out;
    }
    let raw = js_slice(raw, MAX_BODY_CHARS);
    if content_type.contains("application/json") {
        if let Ok(Value::Object(body)) = serde_json::from_str::<Value>(raw) {
            for (k, v) in body {
                // `v !== null && typeof v !== 'object'`, then `String(v)`.
                let text = match v {
                    Value::String(s) => s,
                    Value::Bool(b) => b.to_string(),
                    Value::Number(n) => gw::js_num_str(n.as_f64().unwrap_or(f64::NAN)),
                    Value::Null | Value::Array(_) | Value::Object(_) => continue,
                };
                out.insert(k, text);
            }
        }
        return out;
    }
    for (k, v) in form_urlencoded::parse(raw.as_bytes()) {
        out.insert(k.into_owned(), v.into_owned());
    }
    out
}

/// What an adapter's `parseReturn` says: the attempt it names, whether the return is signed,
/// and (Snapmint only) whether the signed post says it was paid.
#[derive(Debug, PartialEq)]
pub struct Ret {
    pub provider_ref: String,
    pub verified: bool,
    pub succeeded: Option<bool>,
}

/// Velocity's `stateMac`: the first 32 hex of HMAC-SHA256(api secret, `velocity-return:<id>`).
fn velocity_state_mac(velocity_order_id: &str, secret: &str) -> String {
    use hmac::{Hmac, Mac};
    let mut m = <Hmac<sha2::Sha256> as Mac>::new_from_slice(secret.as_bytes()).expect("any key length");
    m.update(format!("velocity-return:{velocity_order_id}").as_bytes());
    let hex: String = m.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect();
    hex[..32].to_string()
}

/// `provider.parseReturn?.(fields)`: only Snapmint and Velocity have one; any other gateway
/// (Razorpay, Cashfree, Decentro) returns None, as `undefined` does in TS.
pub fn parse_return(keys: &Keys, f: &HashMap<String, String>) -> Option<Ret> {
    let field = |k: &str| f.get(k).map_or("", String::as_str);
    match keys {
        Keys::Snapmint { merchant_token, merchant_key } => {
            let provider_ref = js_trim(field("order_id"));
            if provider_ref.is_empty() {
                return None;
            }
            let post = Value::Object(f.iter().map(|(k, v)| (k.clone(), Value::String(v.clone()))).collect());
            let verified = gw::snapmint_checksum_ok(merchant_token, merchant_key, &post);
            // `snapmintPostSucceeded`: `success`, trimmed, any case.
            let said_paid = js_trim(field("status")).to_lowercase() == "success";
            Some(Ret { provider_ref: provider_ref.to_string(), verified, succeeded: Some(verified && said_paid) })
        }
        Keys::Velocity { api_secret, .. } => {
            let s = js_trim(field("state"));
            let dot = s.rfind('.')?;
            if dot == 0 {
                return None;
            }
            let (id, mac) = (&s[..dot], &s[dot + 1..]);
            let verified = !api_secret.is_empty() && safe_equal(&velocity_state_mac(id, api_secret), mac);
            Some(Ret { provider_ref: id.to_string(), verified, succeeded: None })
        }
        _ => None,
    }
}

/// `linkRef`: a draft's placeholder number (negative) reads `D<n>`.
fn link_ref(number: i32) -> String {
    if number < 0 {
        format!("D{}", -(number as i64))
    } else {
        number.to_string()
    }
}

/// What the route found: the order, and how the return and the attempt stand.
#[derive(Debug, Clone)]
pub struct Outcome {
    pub order_id: String,
    pub number: i32,
    pub verified: bool,
    pub paid: bool,
    pub waiting: bool,
}

/// The redirect `handleReturn` sends (always 303): its kind and its `Location`.
pub fn return_location(o: Option<&Outcome>, secret: &str, now_ms: i64) -> (&'static str, String) {
    let Some(o) = o else { return ("home", "/".into()) };
    let page = format!("/checkout/thank-you/{}", link_ref(o.number));
    if !o.verified {
        // Unsigned: the order page opens only for the browser that placed the order (its cookie).
        return if o.paid { ("order-page", page) } else { ("order-page-back", format!("{page}?{BACK_QUERY}=1")) };
    }
    let token = sign_order_token("order-view", &o.order_id, secret, ORDER_LINK_TTL_MS, now_ms);
    if !o.paid && !o.waiting {
        return ("checkout-back", format!("/checkout/back/{}?t={token}", link_ref(o.number)));
    }
    let signed = format!("{page}?t={token}");
    if o.paid {
        ("order-page-signed", signed)
    } else {
        ("order-page-wait", format!("{signed}&{WAIT_QUERY}=1"))
    }
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn answer(o: Option<&Outcome>, status: Option<&str>, secret: &str, now_ms: i64) -> Plan {
    let (go, location) = return_location(o, secret, now_ms);
    Plan::Answer(json!({
        "go": go,
        "location": location,
        "orderId": o.map(|o| o.order_id.clone()),
        "verified": o.map(|o| o.verified),
        "paid": o.map(|o| o.paid),
        "waiting": o.map(|o| o.waiting),
        "status": status,
    }))
}

/// `POST checkout/return-plan`: the redirect the return route chose, from the stored state.
pub async fn return_plan(tx: &WTx<'_>, input: &Value, secret: &str, now_ms: i64) -> Result<Plan, AnyErr> {
    if secret.is_empty() {
        return Ok(Plan::Fallback("no settings secret".into()));
    }
    let provider_id = s(input, "provider");
    let fields = return_fields(s(input, "query"), s(input, "method").eq_ignore_ascii_case("POST"), s(input, "contentType"), s(input, "body"));
    let st = tx.query("select payments, apps from store where id = $1", &[&tx.store]).await?;
    let Some(st) = st.first() else { return Ok(answer(None, None, secret, now_ms)) };
    let payments: Value = st.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let apps: Value = st.get::<_, Option<Value>>(1).unwrap_or(Value::Null);
    let provider = match providers::resolve(&payments, &providers::installed_apps(&apps), provider_id, secret) {
        Ok(p) => p,
        Err(NoProvider::NotConnected) => return Ok(answer(None, None, secret, now_ms)),
        // TS throws inside its transaction (a 500); the reason never carries the key.
        Err(NoProvider::Decrypt(_)) => return Ok(Plan::Fallback("return: a stored key does not open".into())),
    };
    // `providers.find((p) => p.id === providerId)`: the exact id, never a shared webhook id.
    if provider.id != provider_id {
        return Ok(answer(None, None, secret, now_ms));
    }
    let Some(ret) = parse_return(&provider.keys, &fields) else { return Ok(answer(None, None, secret, now_ms)) };
    let rows = tx
        .query("select order_id, status from payment where store_id = $1 and provider_ref = $2 limit 1", &[&tx.store, &ret.provider_ref])
        .await?;
    let Some(p) = rows.first() else { return Ok(answer(None, None, secret, now_ms)) };
    let order_id: Uuid = p.get(0);
    let status: String = p.get(1);
    let o = tx.query("select id, number from \"order\" where store_id = $1 and id = $2", &[&tx.store, &order_id]).await?;
    let Some(o) = o.first() else { return Ok(answer(None, Some(&status), secret, now_ms)) };
    let out = Outcome {
        order_id: o.get::<_, Uuid>(0).to_string(),
        number: o.get(1),
        verified: ret.verified,
        paid: PAID.contains(&status.as_str()),
        waiting: ret.succeeded == Some(true),
    };
    Ok(answer(Some(&out), Some(&status), secret, now_ms))
}

/// `readCartId`: the cookie exactly as sent, when it is one of our ids (the UUID pattern, any case).
pub fn own_cart_cookie(raw: Option<&str>) -> Option<&str> {
    let v = raw?;
    let b = v.as_bytes();
    let ok = b.len() == 36
        && b.iter().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { *c == b'-' } else { c.is_ascii_hexdigit() });
    ok.then_some(v)
}

/// Where the recover route sends the shopper: `home` (a bad or expired link, or a basket already
/// bought or empty), `buy-now` (the shopper has another basket with things in it: the link opens
/// as Buy it now, their own cart untouched) or `checkout` (the basket becomes their cart again).
pub fn recover_go(recovered: Option<(&str, i64)>, own_cart: Option<(&str, i64)>) -> &'static str {
    match recovered {
        Some(("open", n)) if n > 0 => {}
        _ => return "home",
    }
    match own_cart {
        Some(("open", n)) if n > 0 => "buy-now",
        _ => "checkout",
    }
}

/// The recover route's `Location` for each branch: `/`, `/checkout`, or Buy it now's
/// `checkoutHandoffTarget({ cartId, customerId: null, buyNow: true })` (handoff.rs): same-origin
/// `/checkout/now`, else the branded origin's `/c/<token>` with no shopper in it.
pub fn recover_location(go: &str, store: &str, cart: &str, origins: &Origins, secret: &str, now_ms: i64) -> String {
    match go {
        "buy-now" => super::handoff::handoff_target(store, Some(cart), None, origins, secret, None, true, now_ms),
        "checkout" => "/checkout".into(),
        _ => "/".into(),
    }
}

/// `getCart`'s status and line count (lines joined to a variant and its product, as it lists them).
async fn cart_state(tx: &WTx<'_>, id: Uuid) -> Result<Option<(String, i64)>, AnyErr> {
    let rows = tx
        .query(
            "select c.status, (select count(*) from cart_line l inner join variant v on v.id = l.variant_id \
             inner join product p on p.id = v.product_id where l.cart_id = c.id)::int8 \
             from cart c where c.store_id = $1 and c.id = $2",
            &[&tx.store, &id],
        )
        .await?;
    Ok(rows.first().map(|r| (r.get(0), r.get(1))))
}

/// `POST checkout/recover-plan`: the redirect the recover route chose. `own_cookie` is the
/// forwarded `wc_cart` cookie.
pub async fn recover_plan(tx: &WTx<'_>, input: &Value, own_cookie: Option<&str>, secret: &str, now_ms: f64) -> Result<Plan, AnyErr> {
    if secret.is_empty() {
        return Ok(Plan::Fallback("no settings secret".into()));
    }
    let home = || Plan::Answer(json!({ "go": "home", "cartId": null, "location": "/" }));
    let Some(cart) = verify_order_token("recovery", s(input, "token"), secret, now_ms) else { return Ok(home()) };
    // Only a token we signed gets here; TS would hand a non-uuid id to SQL and fail (a 500).
    let Ok(cart_id) = Uuid::parse_str(&cart) else { return Ok(Plan::Fallback("recover: cart id not a uuid".into())) };
    let recovered = cart_state(tx, cart_id).await?;
    // `own && own !== verified.cartId`: compared as text, as TS does.
    let own = match own_cart_cookie(own_cookie).filter(|o| *o != cart) {
        Some(o) => match Uuid::parse_str(o) {
            Ok(id) => cart_state(tx, id).await?,
            Err(_) => None,
        },
        None => None,
    };
    let go = recover_go(recovered.as_ref().map(|(s, n)| (s.as_str(), *n)), own.as_ref().map(|(s, n)| (s.as_str(), *n)));
    // The origins only matter for Buy it now.
    let origins = if go == "buy-now" {
        match super::handoff::store_origins(tx).await? {
            Ok(o) => o,
            Err(why) => return Ok(Plan::Fallback(format!("recover: {why}"))),
        }
    } else {
        Origins::Same
    };
    let location = recover_location(go, &tx.store.to_string(), &cart, &origins, secret, now_ms as i64);
    Ok(Plan::Answer(json!({ "go": go, "cartId": if go == "home" { Value::Null } else { json!(cart) }, "location": location })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha512};

    const TOKEN: &str = "m_token";
    const KEY: &str = "m_key";
    const SECRET: &str = "settings-secret";
    const NOW: i64 = 1_767_225_600_000;

    fn snapmint() -> Keys {
        Keys::Snapmint { merchant_token: TOKEN.into(), merchant_key: KEY.into() }
    }

    fn velocity(api: &str) -> Keys {
        Keys::Velocity { webhook_secret: "wh".into(), api_secret: api.into() }
    }

    /// Snapmint's checksum as `snapmintChecksum` builds it.
    fn checksum(status: &str, order: &str, value: &str, name: &str, email: &str) -> String {
        let raw = [TOKEN, status, order, value, name, email, KEY].join("|");
        Sha512::digest(raw.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
    }

    fn post(status: &str, order: &str, value: &str, sum: &str) -> HashMap<String, String> {
        let mut f = HashMap::new();
        for (k, v) in [("status", status), ("order_id", order), ("order_value", value), ("full_name", "Asha R"), ("email", "a@x.in"), ("checksum_hash", sum)] {
            f.insert(k.to_string(), v.to_string());
        }
        f
    }

    fn signed(status: &str, order: &str, value: &str) -> HashMap<String, String> {
        post(status, order, value, &checksum(status, order, value, "Asha R", "a@x.in"))
    }

    fn outcome(verified: bool, paid: bool, waiting: bool) -> Outcome {
        Outcome { order_id: "0190aaaa-0000-7000-8000-000000000001".into(), number: 2441, verified, paid, waiting }
    }

    // ---- returnFields ----

    #[test]
    fn reads_the_query_then_a_form_body_over_it() {
        let f = return_fields("?order_id=q1&status=failure", true, "application/x-www-form-urlencoded", "status=success&full_name=Asha+R&x=%E2%82%B9");
        assert_eq!(f["order_id"], "q1");
        assert_eq!(f["status"], "success");
        assert_eq!(f["full_name"], "Asha R");
        assert_eq!(f["x"], "₹");
        // A GET never reads a body.
        let g = return_fields("order_id=q1", false, "application/x-www-form-urlencoded", "order_id=evil");
        assert_eq!(g["order_id"], "q1");
        // Only one leading `?` is the query's (URLSearchParams).
        assert!(return_fields("??a=1", false, "", "").contains_key("?a"));
    }

    #[test]
    fn reads_a_json_body_keeping_scalars_only() {
        let f = return_fields("", true, "application/json; charset=utf-8", r#"{"order_id":"o1","order_value":10000,"ok":true,"n":null,"a":[1],"o":{"x":1},"v":1.5}"#);
        assert_eq!(f["order_id"], "o1");
        assert_eq!(f["order_value"], "10000");
        assert_eq!(f["ok"], "true");
        assert_eq!(f["v"], "1.5");
        assert!(!f.contains_key("n") && !f.contains_key("a") && !f.contains_key("o"));
        // Not JSON after all, or not an object: nothing more is read (never the form reading).
        assert!(return_fields("", true, "application/json", "order_id=o1").is_empty());
        assert!(return_fields("", true, "application/json", "[1,2]").is_empty());
    }

    #[test]
    fn stops_reading_the_body_at_the_size_cap() {
        let body = format!("a={}&order_id=late", "x".repeat(MAX_BODY_CHARS));
        let f = return_fields("", true, "", &body);
        assert!(!f.contains_key("order_id"));
        assert_eq!(f["a"].len(), MAX_BODY_CHARS - 2);
        // UTF-16 units: a pair counts two, and one that would be cut is left out.
        assert_eq!(js_slice("a😀b", 2), "a");
        assert_eq!(js_slice("a😀b", 3), "a😀");
    }

    // ---- parseReturn: Snapmint ----

    #[test]
    fn snapmint_paid_return_is_signed_and_says_success() {
        let r = parse_return(&snapmint(), &signed("success", "SM-1", "2499.00")).unwrap();
        assert_eq!(r, Ret { provider_ref: "SM-1".into(), verified: true, succeeded: Some(true) });
        // Any case, spaces around it.
        let r = parse_return(&snapmint(), &signed(" SUCCESS ", "SM-1", "2499")).unwrap();
        assert_eq!(r.succeeded, Some(true));
    }

    #[test]
    fn snapmint_failed_or_cancelled_return_is_signed_but_not_succeeded() {
        for status in ["failure", "cancelled", "", "pending"] {
            let r = parse_return(&snapmint(), &signed(status, "SM-1", "2499")).unwrap();
            assert!(r.verified, "{status}");
            assert_eq!(r.succeeded, Some(false), "{status}");
        }
    }

    #[test]
    fn snapmint_tampered_return_is_not_verified() {
        // Status flipped after signing.
        let mut f = signed("failure", "SM-1", "2499");
        f.insert("status".into(), "success".into());
        assert_eq!(parse_return(&snapmint(), &f).unwrap(), Ret { provider_ref: "SM-1".into(), verified: false, succeeded: Some(false) });
        // Another order's id on a genuine checksum.
        let mut f = signed("success", "SM-1", "2499");
        f.insert("order_id".into(), "SM-2".into());
        assert!(!parse_return(&snapmint(), &f).unwrap().verified);
        // A checksum made with someone else's keys, a short one, none at all.
        let other = Keys::Snapmint { merchant_token: "other".into(), merchant_key: KEY.into() };
        assert!(!parse_return(&other, &signed("success", "SM-1", "2499")).unwrap().verified);
        let f = post("success", "SM-1", "2499", &checksum("success", "SM-1", "2499", "Asha R", "a@x.in")[..127]);
        assert!(!parse_return(&snapmint(), &f).unwrap().verified);
        let f = post("success", "SM-1", "2499", "");
        assert!(!parse_return(&snapmint(), &f).unwrap().verified);
    }

    #[test]
    fn snapmint_wrong_amount_breaks_the_checksum() {
        let mut f = signed("success", "SM-1", "2499.00");
        f.insert("order_value".into(), "1.00".into());
        let r = parse_return(&snapmint(), &f).unwrap();
        assert!(!r.verified);
        assert_eq!(r.succeeded, Some(false));
        // The same amount written another way still matches (`orderValueSpellings`).
        let f = post("success", "SM-1", "2499", &checksum("success", "SM-1", "2499.00", "Asha R", "a@x.in"));
        assert!(parse_return(&snapmint(), &f).unwrap().verified);
    }

    #[test]
    fn snapmint_return_without_an_order_id_names_nothing() {
        let mut f = signed("success", "SM-1", "2499");
        f.insert("order_id".into(), "  ".into());
        assert_eq!(parse_return(&snapmint(), &f), None);
        assert_eq!(parse_return(&snapmint(), &HashMap::new()), None);
    }

    // ---- parseReturn: Velocity and the others ----

    #[test]
    fn velocity_state_is_our_own_mac() {
        // Node: createHmac('sha256','api_s').update('velocity-return:vel_123').digest('hex').slice(0,32)
        let mac = velocity_state_mac("vel_123", "api_s");
        assert_eq!(mac, "6242007e6a3367df2876a9bd90f78de1");
        let mut f = HashMap::new();
        f.insert("state".to_string(), format!(" vel_123.{mac} "));
        assert_eq!(parse_return(&velocity("api_s"), &f), Some(Ret { provider_ref: "vel_123".into(), verified: true, succeeded: None }));
        // Another secret, a changed id, an empty secret: named but not verified.
        assert!(!parse_return(&velocity("other"), &f).unwrap().verified);
        assert!(!parse_return(&velocity(""), &f).unwrap().verified);
        f.insert("state".to_string(), format!("vel_124.{mac}"));
        assert_eq!(parse_return(&velocity("api_s"), &f).unwrap().provider_ref, "vel_124");
        assert!(!parse_return(&velocity("api_s"), &f).unwrap().verified);
        // The last dot splits: an id with dots keeps them.
        let mac2 = velocity_state_mac("a.b", "api_s");
        f.insert("state".to_string(), format!("a.b.{mac2}"));
        assert_eq!(parse_return(&velocity("api_s"), &f), Some(Ret { provider_ref: "a.b".into(), verified: true, succeeded: None }));
        // No dot, or nothing before it: names nothing.
        f.insert("state".to_string(), "novel".into());
        assert_eq!(parse_return(&velocity("api_s"), &f), None);
        f.insert("state".to_string(), ".abc".into());
        assert_eq!(parse_return(&velocity("api_s"), &f), None);
    }

    #[test]
    fn gateways_without_a_return_check_name_nothing() {
        let f = signed("success", "SM-1", "2499");
        assert_eq!(parse_return(&Keys::Razorpay { webhook_secret: "w".into(), key_secret: Some("k".into()) }, &f), None);
        assert_eq!(parse_return(&Keys::Cashfree { secret_key: "k".into() }, &f), None);
    }

    // ---- the redirect ----

    fn token_of(location: &str) -> String {
        let t = location.split("t=").nth(1).unwrap();
        t.split('&').next().unwrap().to_string()
    }

    #[test]
    fn nothing_found_goes_home() {
        assert_eq!(return_location(None, SECRET, NOW), ("home", "/".to_string()));
    }

    #[test]
    fn signed_and_paid_opens_the_order_page_with_a_fresh_token() {
        let (go, loc) = return_location(Some(&outcome(true, true, true)), SECRET, NOW);
        assert_eq!(go, "order-page-signed");
        assert!(loc.starts_with("/checkout/thank-you/2441?t="));
        assert!(!loc.contains("wait"));
        let t = token_of(&loc);
        assert_eq!(verify_order_token("order-view", &t, SECRET, NOW as f64).as_deref(), Some("0190aaaa-0000-7000-8000-000000000001"));
        // Valid for ten years, then not.
        assert!(verify_order_token("order-view", &t, SECRET, (NOW + ORDER_LINK_TTL_MS + 1) as f64).is_none());
        assert!(verify_order_token("order-view", &t, "other", NOW as f64).is_none());
    }

    #[test]
    fn signed_success_not_yet_recorded_waits_never_paid() {
        // The post says paid and the checksum holds, but the attempt is still open: wait.
        let (go, loc) = return_location(Some(&outcome(true, false, true)), SECRET, NOW);
        assert_eq!(go, "order-page-wait");
        assert!(loc.starts_with("/checkout/thank-you/2441?t=") && loc.ends_with("&wait=1"));
    }

    #[test]
    fn signed_failure_goes_back_to_checkout() {
        let (go, loc) = return_location(Some(&outcome(true, false, false)), SECRET, NOW);
        assert_eq!(go, "checkout-back");
        assert!(loc.starts_with("/checkout/back/2441?t="));
        assert!(verify_order_token("order-view", &token_of(&loc), SECRET, NOW as f64).is_some());
    }

    #[test]
    fn unsigned_return_never_mints_a_token() {
        let (go, loc) = return_location(Some(&outcome(false, false, false)), SECRET, NOW);
        assert_eq!((go, loc.as_str()), ("order-page-back", "/checkout/thank-you/2441?back=1"));
        // Paid by the webhook already: the order page, still only for the cookie's browser.
        let (go, loc) = return_location(Some(&outcome(false, true, false)), SECRET, NOW);
        assert_eq!((go, loc.as_str()), ("order-page", "/checkout/thank-you/2441"));
    }

    #[test]
    fn a_checkout_draft_reads_as_d_number() {
        let mut o = outcome(true, false, false);
        o.number = -57;
        assert!(return_location(Some(&o), SECRET, NOW).1.starts_with("/checkout/back/D57?t="));
        o.verified = false;
        assert_eq!(return_location(Some(&o), SECRET, NOW).1, "/checkout/thank-you/D57?back=1");
    }

    /// The whole return decision from a post and a stored status, as `return_plan` puts it
    /// together (without the database).
    fn decide(keys: &Keys, f: &HashMap<String, String>, stored: &str) -> &'static str {
        let Some(r) = parse_return(keys, f) else { return "home" };
        let o = Outcome { order_id: "0190aaaa-0000-7000-8000-000000000001".into(), number: 2441, verified: r.verified, paid: PAID.contains(&stored), waiting: r.succeeded == Some(true) };
        return_location(Some(&o), SECRET, NOW).0
    }

    #[test]
    fn the_stored_status_decides_paid_never_the_post() {
        let k = snapmint();
        // Paid: the webhook (or TS's status check) recorded it.
        assert_eq!(decide(&k, &signed("success", "SM-1", "2499"), "captured"), "order-page-signed");
        assert_eq!(decide(&k, &signed("success", "SM-1", "2499"), "authorized"), "order-page-signed");
        assert_eq!(decide(&k, &signed("success", "SM-1", "2499"), "refunded"), "order-page-signed");
        // Signed success, not recorded: wait, not paid.
        assert_eq!(decide(&k, &signed("success", "SM-1", "2499"), "created"), "order-page-wait");
        assert_eq!(decide(&k, &signed("success", "SM-1", "2499"), "pending"), "order-page-wait");
        // Failed / cancelled at Snapmint.
        assert_eq!(decide(&k, &signed("failure", "SM-1", "2499"), "failed"), "checkout-back");
        assert_eq!(decide(&k, &signed("cancelled", "SM-1", "2499"), "created"), "checkout-back");
        // Tampered to say success on an unpaid attempt: unsigned, back, no token.
        let mut f = signed("failure", "SM-1", "2499");
        f.insert("status".into(), "success".into());
        assert_eq!(decide(&k, &f, "created"), "order-page-back");
        // A wrong amount on a "success" post: unsigned, never paid by itself.
        let mut f = signed("success", "SM-1", "2499");
        f.insert("order_value".into(), "1".into());
        assert_eq!(decide(&k, &f, "pending"), "order-page-back");
    }

    #[test]
    fn a_duplicate_or_replayed_return_decides_the_same_and_changes_nothing() {
        // The plan only reads: the same signed post twice, before and after the capture lands.
        let k = snapmint();
        let f = signed("success", "SM-1", "2499");
        assert_eq!(decide(&k, &f, "pending"), decide(&k, &f, "pending"));
        assert_eq!(decide(&k, &f, "captured"), "order-page-signed");
        // Replayed days later after a failure was recorded: still back to checkout, fresh token.
        let f = signed("failure", "SM-1", "2499");
        let a = return_location(Some(&outcome(true, false, false)), SECRET, NOW);
        let b = return_location(Some(&outcome(true, false, false)), SECRET, NOW + 86_400_000);
        assert_eq!(decide(&k, &f, "failed"), "checkout-back");
        assert_eq!(a.0, b.0);
        assert_ne!(a.1, b.1);
    }

    // ---- recover ----

    #[test]
    fn recovery_token_is_checked_like_typescript() {
        let cart = "0190bbbb-0000-7000-8000-000000000002";
        let t = sign_order_token("recovery", cart, SECRET, 7 * 86_400_000, NOW);
        assert_eq!(verify_order_token("recovery", &t, SECRET, NOW as f64).as_deref(), Some(cart));
        // Expired, another secret, another purpose's token, a changed id, malformed.
        assert!(verify_order_token("recovery", &t, SECRET, (NOW + 8 * 86_400_000) as f64).is_none());
        assert!(verify_order_token("recovery", &t, "other", NOW as f64).is_none());
        let ov = sign_order_token("order-view", cart, SECRET, 7 * 86_400_000, NOW);
        assert!(verify_order_token("recovery", &ov, SECRET, NOW as f64).is_none());
        let swapped = t.replacen("0002", "0003", 1);
        assert!(verify_order_token("recovery", &swapped, SECRET, NOW as f64).is_none());
        assert!(verify_order_token("recovery", "a.b", SECRET, NOW as f64).is_none());
        assert!(verify_order_token("recovery", "", SECRET, NOW as f64).is_none());
    }

    #[test]
    fn reads_the_own_cart_cookie_like_read_cart_id() {
        assert_eq!(own_cart_cookie(Some("0190bbbb-0000-7000-8000-000000000002")), Some("0190bbbb-0000-7000-8000-000000000002"));
        assert_eq!(own_cart_cookie(Some("0190BBBB-0000-7000-8000-000000000002")), Some("0190BBBB-0000-7000-8000-000000000002"));
        assert_eq!(own_cart_cookie(Some("0190bbbb00007000800000000000000002xx")), None);
        assert_eq!(own_cart_cookie(Some("'; drop table cart; --")), None);
        assert_eq!(own_cart_cookie(None), None);
    }

    #[test]
    fn recover_locations() {
        let cart = "0190bbbb-0000-7000-8000-000000000002";
        let store = "0190cccc-0000-7000-8000-000000000003";
        assert_eq!(recover_location("home", store, cart, &Origins::Same, SECRET, NOW), "/");
        assert_eq!(recover_location("checkout", store, cart, &Origins::Same, SECRET, NOW), "/checkout");
        assert_eq!(recover_location("buy-now", store, cart, &Origins::Same, SECRET, NOW), "/checkout/now");
        let split = Origins::Split { store: "https://shop.in".into(), checkout: "https://checkout.shop.in".into() };
        let loc = recover_location("buy-now", store, cart, &split, SECRET, NOW);
        // The email link never carries a shopper: `customerId: null`.
        assert!(loc.starts_with(&format!("https://checkout.shop.in/c/{store}.{cart}.-.")), "{loc}");
        assert_eq!(loc, format!("https://checkout.shop.in/c/{}", super::super::handoff::sign_handoff_token(store, cart, None, SECRET, NOW)));
    }

    #[test]
    fn recover_goes_where_typescript_sends_it() {
        assert_eq!(recover_go(None, None), "home");
        assert_eq!(recover_go(Some(("converted", 2)), None), "home");
        assert_eq!(recover_go(Some(("abandoned", 2)), None), "home");
        assert_eq!(recover_go(Some(("open", 0)), Some(("open", 3))), "home");
        assert_eq!(recover_go(Some(("open", 2)), None), "checkout");
        assert_eq!(recover_go(Some(("open", 2)), Some(("open", 0))), "checkout");
        assert_eq!(recover_go(Some(("open", 2)), Some(("converted", 3))), "checkout");
        assert_eq!(recover_go(Some(("open", 2)), Some(("open", 1))), "buy-now");
    }
}
