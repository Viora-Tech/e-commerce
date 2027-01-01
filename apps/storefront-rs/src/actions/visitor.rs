//! The shopper's cookies that change what a cart write does, as Next reads them:
//! - `checkoutCartId` (lib/checkout-context.ts): Buy it now's `wc_buy_now`, the branded
//!   checkout's signed `wc_checkout` session (core checkout/handoff.ts), else `wc_cart`.
//! - `readAttribution` (lib/attribution-cookie.ts): `wc_attr` (`decodeAttribution`) with the
//!   affiliate referral `wc_ref` counted in (`decodeReferral`, `withReferral`), stamped on a new
//!   cart (`setCartAttribution`).
//! - `discoveryVisitor` (lib/discovery-events.ts): `wc_vid` only with a yes to analytics
//!   (`analyticsAllowed`), stamped on a new cart (`setCartVisitor`) and used for Search &
//!   discovery's "added after a click" (`recordDiscoveryAdd`).
//!
//! Where Node would read a value in a way not copied here (a date string that is not ISO 8601,
//! JSON that serde refuses but `JSON.parse` might take, base64 Node would read leniently), the
//! answer is `Unsure`, and the caller falls back to Next rather than guess.
use super::db::WTx;
use super::NEW_ID;
use crate::AnyErr;
use axum::http::HeaderMap;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{DateTime, NaiveDate, SecondsFormat, TimeZone, Utc};
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::Sha256;
use uuid::Uuid;

/// A cookie read Node might do differently: hand the request to Next.
#[derive(Debug)]
pub struct Unsure(pub &'static str);

/// `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i`
pub fn is_uuid_text(v: &str) -> bool {
    let b = v.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { *c == b'-' } else { c.is_ascii_hexdigit() })
}

fn uuid_cookie(headers: &HeaderMap, name: &str) -> Option<Uuid> {
    super::cookie(headers, name).filter(|v| is_uuid_text(v)).and_then(|v| Uuid::parse_str(v).ok())
}

// ---------- checkoutCartId ----------

fn session_mac(secret: &str, body: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(format!("checkout-session:{body}").as_bytes());
    URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
}

/// `verifyCheckoutSession`: the cart id of a valid, unexpired session token.
pub fn verify_session(token: &str, secret: &str, now_ms: i64) -> Option<String> {
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 5 {
        return None;
    }
    let (store, cart, customer, expires, got) = (parts[0], parts[1], parts[2], parts[3], parts[4]);
    let expires_ms = js_number(expires)?;
    if store.is_empty() || cart.is_empty() || customer.is_empty() {
        return None;
    }
    let want = session_mac(secret, &format!("{store}.{cart}.{customer}.{expires}"));
    let same = got.len() == want.len() && got.bytes().zip(want.bytes()).fold(0u8, |a, (x, y)| a | (x ^ y)) == 0;
    if !same || (now_ms as f64) > expires_ms {
        return None;
    }
    Some(cart.to_string())
}

/// `Number(s)` when finite (decimal forms only; anything else is not a number here).
fn js_number(s: &str) -> Option<f64> {
    let t = s.trim();
    if t.is_empty() {
        return Some(0.0);
    }
    t.parse::<f64>().ok().filter(|f| f.is_finite())
}

/// `checkoutCartId`. Err when the session names a cart that is not a UUID (Node sends it to
/// Postgres, which refuses it: a 500).
pub fn checkout_cart_id(headers: &HeaderMap, secret: &str) -> Result<Option<Uuid>, AnyErr> {
    if let Some(id) = uuid_cookie(headers, "wc_buy_now") {
        return Ok(Some(id));
    }
    if let Some(token) = super::cookie(headers, "wc_checkout").filter(|t| !t.is_empty()) {
        if !secret.is_empty() {
            if let Some(cart) = verify_session(token, secret, Utc::now().timestamp_millis()) {
                return Ok(Some(Uuid::parse_str(&cart).map_err(|_| "checkout session cart is not a uuid")?));
            }
        }
    }
    Ok(uuid_cookie(headers, "wc_cart"))
}

// ---------- attribution ----------

const CHANNELS: [&str; 12] = [
    "direct", "organic_search", "paid_search", "social", "paid_social", "email", "whatsapp", "sms", "ai_assistant", "referral", "affiliate",
    "other_paid",
];

/// `new Date(s).getTime()` for the ISO 8601 forms our own code writes; Unsure for the rest.
fn js_date_ms(s: &str) -> Result<i64, Unsure> {
    if let Ok(d) = DateTime::parse_from_rfc3339(s) {
        let ms = d.timestamp_millis();
        // JS dates reach ±8.64e15 ms only.
        if ms.abs() <= 8_640_000_000_000_000 {
            return Ok(ms);
        }
    }
    if s.len() == 10 {
        if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
            return Ok(Utc.from_utc_datetime(&d.and_hms_opt(0, 0, 0).unwrap()).timestamp_millis());
        }
    }
    Err(Unsure("attribution date"))
}

fn iso(ms: i64) -> String {
    Utc.timestamp_millis_opt(ms).single().map(|d| d.to_rfc3339_opts(SecondsFormat::Millis, true)).unwrap_or_default()
}

/// `s.slice(0, max)` in UTF-16 units; Unsure when the cut falls inside a surrogate pair.
fn js_slice(s: &str, max: usize) -> Result<String, Unsure> {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        let w = c.len_utf16();
        if units + w > max {
            if units < max {
                return Err(Unsure("cut inside a surrogate pair"));
            }
            return Ok(s[..i].to_string());
        }
        units += w;
    }
    Ok(s.to_string())
}

/// `str(x, max)` of `decodeAttribution`.
fn str_field(v: Option<&Value>, max: usize) -> Result<Option<String>, Unsure> {
    match v {
        Some(Value::String(s)) if !s.is_empty() => js_slice(s, max).map(Some),
        _ => Ok(None),
    }
}

/// `refCodeOf`.
pub fn ref_code_of(raw: Option<&str>) -> Option<String> {
    let v = raw?.trim().to_lowercase();
    let b = v.as_bytes();
    let alnum = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    let ok = (3..=32).contains(&b.len())
        && alnum(&b[0])
        && alnum(&b[b.len() - 1])
        && b[1..b.len() - 1].iter().all(|c| alnum(c) || *c == b'-');
    ok.then_some(v)
}

/// `name()` of ad-click.ts: trimmed, at most 80 units.
fn name_field(v: Option<&Value>) -> Result<Option<String>, Unsure> {
    match v {
        Some(Value::String(s)) if !s.trim().is_empty() => js_slice(s.trim(), 80).map(Some),
        _ => Ok(None),
    }
}

/// `parseAdClickTouch`.
fn ad_click(raw: Option<&Value>) -> Result<Option<Value>, Unsure> {
    let Some(Value::Object(v)) = raw else { return Ok(None) };
    let Some(Value::String(at)) = v.get("at") else { return Ok(None) };
    let ms = js_date_ms(at)?;
    let mut o = Map::new();
    o.insert("channel".into(), json!(if v.get("channel").and_then(Value::as_str) == Some("paid_search") { "paid_search" } else { "paid_social" }));
    for (k, val) in [("source", name_field(v.get("source"))?), ("campaign", name_field(v.get("campaign"))?), ("ad", name_field(v.get("ad"))?), ("adSet", name_field(v.get("adSet"))?)] {
        if let Some(val) = val {
            o.insert(k.into(), json!(val));
        }
    }
    o.insert("at".into(), json!(iso(ms)));
    if v.get("matchedBy").and_then(Value::as_str) == Some("contact") {
        o.insert("matchedBy".into(), json!("contact"));
    }
    Ok(Some(Value::Object(o)))
}

/// `decodeAttribution`: the touch (already `compactAttribution`ed: no empty keys), or None.
pub fn decode_attribution(raw: Option<&str>) -> Result<Option<Map<String, Value>>, Unsure> {
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return Ok(None) };
    let bytes = URL_SAFE_NO_PAD.decode(raw.trim_end_matches('=')).map_err(|_| Unsure("attribution base64"))?;
    let text = String::from_utf8_lossy(&bytes);
    let v: Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        // `JSON.parse` takes a few things serde refuses (lone surrogate escapes, numbers past
        // f64, very deep nesting); anything else fails in both, and the touch is absent.
        Err(_) if text.contains("\\u") || has_exponent(&text) || text.matches(['[', '{']).count() > 100 => {
            return Err(Unsure("attribution json"))
        }
        Err(_) => return Ok(None),
    };
    let Value::Object(v) = v else { return Ok(None) };
    let Some(channel) = v.get("channel").and_then(Value::as_str).filter(|c| CHANNELS.contains(c)) else { return Ok(None) };
    let Some(at) = v.get("at").and_then(Value::as_str) else { return Ok(None) };
    js_date_ms(at)?;
    let mut o = Map::new();
    o.insert("channel".into(), json!(channel));
    for (k, max) in [("source", 200), ("medium", 200), ("campaign", 200), ("content", 200), ("term", 200), ("referrer", 200), ("landing", 200), ("messageId", 40), ("campaignId", 40), ("automationId", 40), ("linkId", 40)] {
        if let Some(s) = str_field(v.get(k), max)? {
            o.insert(k.into(), json!(s));
        }
    }
    if let Some(r) = ref_code_of(str_field(v.get("ref"), 40)?.as_deref()) {
        o.insert("ref".into(), json!(r));
    }
    if let Some(a) = ad_click(v.get("adClick"))? {
        o.insert("adClick".into(), a);
    }
    o.insert("at".into(), json!(at));
    Ok(Some(o))
}

fn has_exponent(t: &str) -> bool {
    let b = t.as_bytes();
    (1..b.len()).any(|i| matches!(b[i], b'e' | b'E') && b[i - 1].is_ascii_digit())
}

/// `decodeReferral`: (code, click time in ms).
pub fn decode_referral(raw: Option<&str>) -> Option<(String, i64)> {
    let raw = raw.filter(|r| !r.is_empty())?;
    let dot = raw.rfind('.')?;
    let code = ref_code_of(Some(&raw[..dot]))?;
    let s = js_number(&raw[dot + 1..])?;
    (s.fract() == 0.0 && s > 0.0 && s * 1000.0 <= 8.64e15).then(|| (code, (s * 1000.0) as i64))
}

/// `withReferral`.
pub fn with_referral(a: Option<Map<String, Value>>, referral: Option<(String, i64)>) -> Result<Option<Map<String, Value>>, Unsure> {
    let Some((code, at)) = referral else { return Ok(a) };
    if let Some(a) = &a {
        if a.get("channel").and_then(Value::as_str) != Some("direct") {
            let t = js_date_ms(a.get("at").and_then(Value::as_str).unwrap_or(""))?;
            if t >= at {
                return Ok(Some(a.clone()));
            }
        }
    }
    let mut o = Map::new();
    o.insert("channel".into(), json!("affiliate"));
    o.insert("ref".into(), json!(code));
    o.insert("at".into(), json!(iso(at)));
    if let Some(ad) = a.as_ref().and_then(|a| a.get("adClick")) {
        o.insert("adClick".into(), ad.clone());
    }
    Ok(Some(o))
}

/// `readAttribution`.
pub fn read_attribution(headers: &HeaderMap) -> Result<Option<Map<String, Value>>, Unsure> {
    with_referral(decode_attribution(super::cookie(headers, "wc_attr"))?, decode_referral(super::cookie(headers, "wc_ref")))
}

/// `setCartAttribution`: the touch on an open cart, keeping a newer ad click already there.
pub async fn set_cart_attribution(tx: &WTx<'_>, cart: Uuid, a: Option<&Map<String, Value>>) -> Result<(), AnyErr> {
    let Some(a) = a else { return Ok(()) };
    let at = a.get("adClick").and_then(|c| c.get("at")).and_then(Value::as_str).unwrap_or("").to_string();
    let text = Value::Object(a.clone()).to_string();
    tx.execute(
        "update cart set attribution = $2::text::jsonb || case when cart.attribution->'adClick'->>'at' > $3::text \
           then jsonb_build_object('adClick', cart.attribution->'adClick') else '{}'::jsonb end \
         where (cart.id = $1 and cart.status = 'open')",
        &[&cart, &text, &at],
    )
    .await?;
    Ok(())
}

// ---------- visitor id and consent ----------

/// `consentRegion` (copy of the page renderer's `region`).
fn region(pending: bool, regions: &str, country: Option<&str>) -> &'static str {
    const REQUIRED: [&str; 32] = [
        "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI",
        "ES", "SE", "IS", "LI", "NO", "GB", "CH",
    ];
    if pending {
        return "pending";
    }
    let c = country.map(|c| c.trim().to_uppercase()).filter(|c| c.len() == 2 && c.bytes().all(|b| b.is_ascii_uppercase()));
    if regions == "everyone" || c.is_some_and(|c| REQUIRED.contains(&c.as_str())) {
        "ask"
    } else {
        "open"
    }
}

/// `decodeConsent`: (analytics, marketing, version).
fn decode_consent(raw: Option<&str>) -> Option<(bool, bool, u64)> {
    let raw = raw?;
    let b = raw.as_bytes();
    if b.len() < 4 || b[0] != b'a' || b[2] != b'm' || !matches!(b[1], b'0' | b'1') || !matches!(b[3], b'0' | b'1') {
        return None;
    }
    let rest = &raw[4..];
    let version = if rest.is_empty() {
        0
    } else {
        let r = rest.strip_prefix(".v")?;
        let (v, t) = r.split_once(".t")?;
        let digits = |s: &str, max: usize| !s.is_empty() && s.len() <= max && s.bytes().all(|c| c.is_ascii_digit());
        if !digits(v, 6) || !digits(t, 12) {
            return None;
        }
        v.parse().unwrap_or(0)
    };
    Some((b[1] == b'1', b[3] == b'1', version))
}

/// `analyticsAllowed` for this request (store preferences' customer privacy settings).
pub async fn analytics_allowed(tx: &WTx<'_>, headers: &HeaderMap) -> Result<bool, AnyErr> {
    let prefs: Option<Value> = tx.query("select preferences from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    Ok(analytics_allowed_by(prefs.as_ref(), headers))
}

/// `analyticsAllowed` from the store's preferences already read.
pub fn analytics_allowed_by(prefs: Option<&Value>, headers: &HeaderMap) -> bool {
    let c = prefs.and_then(|p| p.get("customerPrivacy"));
    let version = c.and_then(|c| c.get("bannerVersion")).and_then(Value::as_u64).filter(|v| *v >= 1).unwrap_or(1);
    let regions = c.and_then(|c| c.get("bannerRegions")).and_then(Value::as_str).filter(|r| *r == "everyone").unwrap_or("consent_required");
    let pending = headers.get("x-consent-pending").and_then(|v| v.to_str().ok()) == Some("1");
    let country = headers.get("cf-ipcountry").and_then(|v| v.to_str().ok());
    let region = region(pending, regions, country);
    let stored = if region == "pending" { None } else { decode_consent(super::cookie(headers, "wc_consent")) };
    let effective = if region == "open" { Some(stored.map(|s| s.0).unwrap_or(true)) } else { stored.filter(|s| s.2 >= version).map(|s| s.0) };
    effective == Some(true)
}

/// `discoveryVisitor` from the store's preferences already read (the product page).
pub fn discovery_visitor_by(prefs: Option<&Value>, headers: &HeaderMap) -> Option<String> {
    let v = super::cookie(headers, "wc_vid").filter(|v| is_uuid_text(v))?;
    analytics_allowed_by(prefs, headers).then(|| v.to_string())
}

/// `isBotUserAgent` (core marketing/short-links.ts): a bot, a link preview or a script, or no
/// User-Agent at all.
pub fn is_bot_user_agent(ua: Option<&str>) -> bool {
    static BOT: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let Some(ua) = ua.map(str::trim).filter(|u| !u.is_empty()) else { return true };
    BOT.get_or_init(|| {
        regex::Regex::new(
            "(?i)(?:^|[^a-z])bot|bot(?:[^a-z]|$)|crawler|spider|crawling|preview|facebookexternalhit|facebookcatalog|whatsapp/|slack-imgproxy|embedly|vkshare|quora link|headlesschrome|lighthouse|curl/|wget/|python-requests|python-urllib|httpclient|okhttp|go-http-client|axios/|node-fetch|java/|libwww|scrapy|feedfetcher|google-read-aloud|apple-pubsub|uptime|pingdom",
        )
        .expect("bot pattern")
    })
    .is_match(ua)
}

/// `measuredVisitor` (lib/rollout-ab.ts): the visitor id A/B rollouts count, only with a yes to
/// analytics, not a crawler, and the test marker `wc_ab=1` (`testVisitorId`).
pub async fn measured_visitor(tx: &WTx<'_>, headers: &HeaderMap) -> Result<Option<String>, AnyErr> {
    if !analytics_allowed(tx, headers).await? {
        return Ok(None);
    }
    let ua = headers.get(axum::http::header::USER_AGENT).and_then(|v| v.to_str().ok());
    if is_bot_user_agent(ua) {
        return Ok(None);
    }
    if super::cookie(headers, "wc_ab") != Some("1") {
        return Ok(None);
    }
    Ok(super::cookie(headers, "wc_vid").filter(|v| is_uuid_text(v)).map(str::to_string))
}

/// `noteAbAddToCart`'s write (`recordAbAddToCart`): the visitor's first add to cart in every
/// running A/B rollout they were drawn in. Nothing while no rollout test runs.
pub async fn note_ab_add_to_cart(tx: &WTx<'_>, headers: &HeaderMap) -> Result<(), AnyErr> {
    // `activeAbTests`: an active rollout with an audience and a theme change.
    let running = tx
        .query(
            "select 1 from rollout r inner join rollout_change c on c.rollout_id = r.id and c.kind = 'theme' \
             where r.status = 'active' and r.audience is not null and r.audience <> 'null'::jsonb and c.target_id is not null limit 1",
            &[],
        )
        .await?;
    if running.is_empty() {
        return Ok(());
    }
    let Some(visitor) = measured_visitor(tx, headers).await? else { return Ok(()) };
    // A UUID (36 characters): `visitorId.slice(0, 64)` keeps it whole.
    tx.execute(
        &format!(
            "insert into rollout_ab_event (id, store_id, rollout_id, visitor_id, arm, kind) \
             select {NEW_ID}, $1::uuid, e.rollout_id, e.visitor_id, e.arm, 'add_to_cart' \
             from rollout_ab_event e join rollout r on r.id = e.rollout_id and r.status = 'active' \
             where e.visitor_id = $2 and e.kind = 'exposure' \
             on conflict do nothing"
        ),
        &[&tx.store, &visitor],
    )
    .await?;
    Ok(())
}

/// `discoveryVisitor`: `wc_vid` with a yes to analytics, else None.
pub async fn discovery_visitor(tx: &WTx<'_>, headers: &HeaderMap) -> Result<Option<String>, AnyErr> {
    let Some(v) = super::cookie(headers, "wc_vid").filter(|v| is_uuid_text(v)) else { return Ok(None) };
    if !analytics_allowed(tx, headers).await? {
        return Ok(None);
    }
    Ok(Some(v.to_string()))
}

/// `setCartVisitor`.
pub async fn set_cart_visitor(tx: &WTx<'_>, cart: Uuid, visitor: Option<&str>) -> Result<(), AnyErr> {
    let Some(v) = visitor else { return Ok(()) };
    let v: String = v.chars().take(64).collect();
    tx.execute("update cart set visitor_id = $2 where (cart.id = $1 and cart.status = 'open')", &[&cart, &v]).await?;
    Ok(())
}

/// `discoverySessionKey` (discovery/service.ts).
fn discovery_session_key(store: Uuid, visitor: &str) -> String {
    use sha2::Digest;
    let d = Sha256::digest(format!("discovery:{store}:{visitor}").as_bytes());
    d.iter().map(|b| format!("{b:02x}")).collect::<String>()[..32].to_string()
}

/// `recordDiscoveryAdd`: an add after a search or recommendation click in the last 30 minutes.
pub async fn record_discovery_add(tx: &WTx<'_>, visitor: &str, variant: Uuid) -> Result<(), AnyErr> {
    let key = discovery_session_key(tx.store, visitor);
    tx.execute(
        &format!(
            "insert into discovery_event (id, store_id, session_key, source, kind, product_id) \
             select {NEW_ID}, $1::uuid, $2::text, e.source, 'add', v.product_id \
             from discovery_event e join variant v on v.id = $3::uuid \
             where e.session_key = $2 and e.kind = 'click' and e.created_at > now() - interval '30 minutes' \
             order by (e.product_id = v.product_id) desc, e.created_at desc limit 1"
        ),
        &[&tx.store, &key, &variant],
    )
    .await?;
    Ok(())
}

/// `recordDiscoveryCheckout`: an order placed by a session that added from search or a
/// recommendation in the last 30 minutes, once per window (the thank-you page's `after()`).
pub async fn record_discovery_checkout(tx: &WTx<'_>, visitor: &str) -> Result<(), AnyErr> {
    let key = discovery_session_key(tx.store, visitor);
    tx.execute(
        &format!(
            "insert into discovery_event (id, store_id, session_key, source, kind) \
             select {NEW_ID}, $1::uuid, $2::text, e.source, 'checkout' \
             from discovery_event e \
             where e.session_key = $2 and e.kind = 'add' and e.created_at > now() - interval '30 minutes' \
             and not exists (select 1 from discovery_event k where k.session_key = $2 and k.kind = 'checkout' and k.created_at > now() - interval '30 minutes') \
             order by e.created_at desc limit 1"
        ),
        &[&tx.store, &key],
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn referral_and_codes() {
        assert_eq!(ref_code_of(Some(" Ravi-01 ")).as_deref(), Some("ravi-01"));
        assert_eq!(ref_code_of(Some("ab")), None);
        assert_eq!(ref_code_of(Some("-ab")), None);
        assert_eq!(decode_referral(Some("ravi.1700000000")), Some(("ravi".into(), 1_700_000_000_000)));
        assert_eq!(decode_referral(Some("ravi.0")), None);
        assert_eq!(decode_referral(Some("ravi.1.5")), None);
    }

    #[test]
    fn consent_cookie() {
        assert_eq!(decode_consent(Some("a1m0")), Some((true, false, 0)));
        assert_eq!(decode_consent(Some("a1m1.v3.t1700000000")), Some((true, true, 3)));
        assert_eq!(decode_consent(Some("a1m1.v3")), None);
        assert_eq!(decode_consent(Some("a2m1")), None);
    }

    #[test]
    fn slices() {
        assert_eq!(js_slice("abc", 2).unwrap(), "ab");
        assert!(js_slice("a😀", 2).is_err());
        assert_eq!(js_slice("a😀", 3).unwrap(), "a😀");
    }

    #[test]
    fn session_token() {
        let body = "s.0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a0b.-.2000";
        let t = format!("{body}.{}", session_mac("k", body));
        assert_eq!(verify_session(&t, "k", 1000).as_deref(), Some("0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a0b"));
        assert_eq!(verify_session(&t, "k", 3000), None);
        assert_eq!(verify_session(&t, "x", 1000), None);
    }
}
