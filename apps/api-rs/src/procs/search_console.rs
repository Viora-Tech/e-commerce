//! The Google Search Console app (`searchConsole.*`; packages/api/src/routers/search-console.ts,
//! packages/api/src/services/search-console{,-report}.service.ts and
//! packages/plugin-search-console/src/{google,server,settings}.ts): the connection (signed OAuth
//! `state` + PKCE, token exchange, revoke), the property picker, "Refresh now" (the same sync as
//! the worker's, inside the request's transaction), sitemaps, the report pages and the product
//! card. Google sits at fixed hosts (`plain_send`); `GOOGLE_OAUTH_BASE_URL` and
//! `SEARCH_CONSOLE_BASE_URL` move them (TS reads the same two), which is how the parity tool
//! points both sides at its local fake. Anything Google answers that TS would trip over (a
//! field of the wrong type) hands the call back.
use super::outside;
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Datelike, Duration, NaiveDate, TimeZone, Utc};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

const ID: &str = "google-search-console";
const COOLDOWN_MS: i64 = 15 * 60_000;
const STATE_TTL_MS: i64 = 30 * 60_000;
const PERIOD_DAYS: i64 = 28;
const DATA_LAG_DAYS: i64 = 3;
const AUTHORIZE_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const WEBMASTERS_SCOPE: &str = "https://www.googleapis.com/auth/webmasters";
const TIMEOUT_MS: u64 = 20_000;
const REACH: &str = "Could not reach Google. Try again in a minute.";
const AUTH_GONE: &str = "Google no longer accepts this connection. Connect Google Search Console again.";
const UNREADABLE: &str = "The saved Google access can no longer be read. Connect Google Search Console again.";
const LIST_MAX: usize = 100;
const OPPORTUNITY_MAX: usize = 50;
const PRODUCT_TOP_QUERIES: usize = 5;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad_request(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn num(n: f64) -> Value {
    super::zodish::num_value(n)
}

// ---------------------------------------------------------------- time

fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

/// `new Date(ms).toISOString()`.
fn iso(ms: i64) -> String {
    Utc.timestamp_millis_opt(ms).single().map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)).unwrap_or_default()
}

/// `Date.parse(s)` for what the app writes itself (ISO); None for '' (NaN), anything else hands back.
fn js_parse(s: &str) -> R<Option<i64>> {
    if s.is_empty() {
        return Ok(None);
    }
    DateTime::parse_from_rfc3339(s).map(|d| Some(d.timestamp_millis())).map_err(|_| hand_back("search console date that is not ISO"))
}

/// `dayKey(now, 'America/Los_Angeles')`: US Pacific (DST from the second Sunday of March 02:00
/// to the first Sunday of November 02:00, local).
fn pacific_day(ms: i64) -> NaiveDate {
    let t = Utc.timestamp_millis_opt(ms).single().unwrap_or_else(Utc::now);
    let y = t.year();
    let nth_sunday = |month: u32, n: i64| -> NaiveDate {
        let first = NaiveDate::from_ymd_opt(y, month, 1).unwrap_or_default();
        let off = (7 - i64::from(first.weekday().num_days_from_sunday())) % 7;
        first + Duration::days(off + 7 * (n - 1))
    };
    let start = nth_sunday(3, 2).and_hms_opt(10, 0, 0).unwrap_or_default().and_utc();
    let end = nth_sunday(11, 1).and_hms_opt(9, 0, 0).unwrap_or_default().and_utc();
    let off = if t >= start && t < end { -7 } else { -8 };
    (t + Duration::hours(off)).date_naive()
}

fn day(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

/// `searchRanges(now)`.
struct Ranges {
    cur: (String, String),
    prev: (String, String),
}

fn search_ranges(ms: i64) -> Ranges {
    let end = pacific_day(ms) - Duration::days(DATA_LAG_DAYS);
    let start = end - Duration::days(PERIOD_DAYS - 1);
    Ranges { cur: (day(start), day(end)), prev: (day(start - Duration::days(PERIOD_DAYS)), day(start - Duration::days(1))) }
}

impl Ranges {
    fn json(&self) -> Value {
        json!({ "current": { "start": self.cur.0, "end": self.cur.1 }, "previous": { "start": self.prev.0, "end": self.prev.1 } })
    }
}

// ---------------------------------------------------------------- settings

/// `SearchConsoleSettingsSchema` values.
#[derive(Clone, Default)]
struct Settings {
    refresh_token: String,
    email: String,
    property: String,
    connected_at: String,
    attempted_at: String,
    synced_at: String,
    refreshed_at: String,
    last_error: String,
    reconnect: bool,
    ranges: Option<Value>,
}

/// `parseSearchConsoleSettings`: any field of the wrong type gives the defaults.
fn parse_settings(raw: &Value) -> Settings {
    fn go(raw: &Value) -> Option<Settings> {
        let empty = Map::new();
        let o = match raw {
            Value::Null => &empty,
            Value::Object(o) => o,
            _ => return None,
        };
        let s = |k: &str| -> Option<String> {
            match o.get(k) {
                None => Some(String::new()),
                Some(Value::String(t)) => Some(t.clone()),
                Some(_) => None,
            }
        };
        let range = |v: &Value| -> Option<Value> {
            let start = v.get("start")?.as_str()?;
            let end = v.get("end")?.as_str()?;
            Some(json!({ "start": start, "end": end }))
        };
        let ranges = match o.get("ranges") {
            None | Some(Value::Null) => None,
            Some(v @ Value::Object(_)) => Some(json!({ "current": range(v.get("current")?)?, "previous": range(v.get("previous")?)? })),
            Some(_) => return None,
        };
        Some(Settings {
            refresh_token: s("refreshToken")?,
            email: s("email")?,
            property: s("property")?,
            connected_at: s("connectedAt")?,
            attempted_at: s("attemptedAt")?,
            synced_at: s("syncedAt")?,
            refreshed_at: s("refreshedAt")?,
            last_error: s("lastError")?,
            reconnect: match o.get("reconnect") {
                None => false,
                Some(Value::Bool(b)) => *b,
                Some(_) => return None,
            },
            ranges,
        })
    }
    go(raw).unwrap_or_default()
}

fn settings_json(s: &Settings) -> Value {
    json!({
        "refreshToken": s.refresh_token,
        "email": s.email,
        "property": s.property,
        "connectedAt": s.connected_at,
        "attemptedAt": s.attempted_at,
        "syncedAt": s.synced_at,
        "refreshedAt": s.refreshed_at,
        "lastError": s.last_error,
        "reconnect": s.reconnect,
        "ranges": s.ranges.clone().unwrap_or(Value::Null),
    })
}

/// `searchConsoleView(settings, available)`.
fn view(s: &Settings, available: bool) -> R<Value> {
    let next = js_parse(&s.refreshed_at)?.map_or(0, |l| l + COOLDOWN_MS);
    Ok(json!({
        "available": available,
        "connected": !s.refresh_token.is_empty(),
        "email": s.email,
        "property": s.property,
        "syncedAt": if s.synced_at.is_empty() { Value::Null } else { json!(s.synced_at) },
        "lastError": s.last_error,
        "reconnect": s.reconnect,
        "ranges": s.ranges.clone().unwrap_or(Value::Null),
        "refreshAfter": if next > now_ms() { json!(iso(next)) } else { Value::Null },
    }))
}

/// `loadSearchConsoleEntry`: installed, the raw entry and the store's live hosts.
async fn entry(ctx: &Ctx<'_>) -> R<(bool, Value, Vec<String>)> {
    let (installed, raw) = super::kit_batch4::app_entry(ctx, ID).await?;
    let rows = query_c(
        ctx,
        r#"select "hostname" from "store_domain" where ("store_domain"."store_id" = $1 and "store_domain"."status" = 'active') order by "store_domain"."is_primary" desc, "store_domain"."hostname""#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let hosts = rows.iter().map(|r| r.get::<_, String>(0).to_lowercase()).collect();
    Ok((installed, raw, hosts))
}

/// The service's `load`: installed (else 412), settings parsed.
async fn load(ctx: &Ctx<'_>) -> R<(Settings, Vec<String>)> {
    let (installed, raw, hosts) = entry(ctx).await?;
    if !installed {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Install Google Search Console first.")));
    }
    Ok((parse_settings(&raw), hosts))
}

/// `saveSearchConsoleEntry`.
async fn save(ctx: &Ctx<'_>, s: &Settings) -> R<()> {
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    super::kit_writes_apps1::put_app(ctx, apps, ID, settings_json(s)).await
}

/// `clearSearchConsoleRows`.
async fn clear_rows(ctx: &Ctx<'_>) -> R<()> {
    exec_c(ctx, r#"delete from "search_console_row" where "search_console_row"."store_id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    Ok(())
}

// ---------------------------------------------------------------- env

struct App {
    id: String,
    secret: String,
}

/// `searchConsoleOAuthApp(process.env)`.
fn oauth_app() -> Option<App> {
    let t = |k: &str| std::env::var(k).ok().map(|v| super::zodish::js_trim(&v).to_string()).filter(|v| !v.is_empty());
    let id = t("GOOGLE_SEARCH_CONSOLE_CLIENT_ID").or_else(|| t("GSC_GOOGLE_CLIENT_ID"));
    let secret = t("GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET").or_else(|| t("GSC_GOOGLE_CLIENT_SECRET"));
    match (id, secret) {
        (Some(id), Some(secret)) => Some(App { id, secret }),
        (None, None) => match (t("MERCHANT_GOOGLE_CLIENT_ID"), t("MERCHANT_GOOGLE_CLIENT_SECRET")) {
            (Some(id), Some(secret)) => Some(App { id, secret }),
            _ => None,
        },
        _ => None,
    }
}

fn require_app() -> R<App> {
    oauth_app().ok_or_else(|| bad_request("Google Search Console is not set up on this platform yet."))
}

fn secret(ctx: &Ctx<'_>) -> R<String> {
    ctx.keys.current.clone().ok_or_else(|| hand_back("no SETTINGS_SECRET"))
}

/// `searchConsoleRedirectUri(ADMIN_URL)`.
fn redirect_uri() -> R<String> {
    let admin = std::env::var("ADMIN_URL").unwrap_or_else(|_| "http://localhost:3200".into());
    if admin.trim().is_empty() {
        return Err(hand_back("ADMIN_URL is empty"));
    }
    Ok(format!("{}/api/apps/google-search-console/oauth/callback", admin.trim_end_matches('/')))
}

fn oauth_base() -> String {
    std::env::var("GOOGLE_OAUTH_BASE_URL").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| "https://oauth2.googleapis.com".into())
}

fn api_base() -> String {
    let b = std::env::var("SEARCH_CONSOLE_BASE_URL").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| "https://searchconsole.googleapis.com".into());
    format!("{b}/webmasters/v3")
}

// ---------------------------------------------------------------- encodings + signing

fn b64u(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// `Buffer.from(s, 'base64url')`: both alphabets, stops at '=', skips anything else.
fn b64u_lenient(s: &str) -> Vec<u8> {
    let (mut acc, mut bits, mut out) = (0u32, 0u32, Vec::new());
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => break,
            _ => continue,
        };
        acc = (acc << 6) | u32::from(v);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xff) as u8);
        }
    }
    out
}

fn hmac_b64u(key: &str, data: &[u8]) -> String {
    use hmac::{Hmac, Mac};
    let mut m = Hmac::<sha2::Sha256>::new_from_slice(key.as_bytes()).expect("hmac key");
    m.update(data);
    b64u(&m.finalize().into_bytes())
}

fn mac(payload: &str, secret: &str) -> String {
    hmac_b64u(&format!("search-console-oauth:{secret}"), payload.as_bytes())
}

/// `pkceVerifier(nonce, secret)`.
fn pkce_verifier(nonce: &str, secret: &str) -> String {
    hmac_b64u(&format!("search-console-pkce:{secret}"), nonce.as_bytes())
}

/// `pkceChallenge(verifier)`.
fn pkce_challenge(verifier: &str) -> String {
    use sha2::Digest;
    b64u(&sha2::Sha256::digest(verifier.as_bytes()))
}

/// `signSearchConsoleState(storeId, secret)`.
fn sign_state(store_id: &str, secret: &str, now: i64) -> R<(String, String)> {
    use ring::rand::SecureRandom;
    let mut raw = [0u8; 16];
    ring::rand::SystemRandom::new().fill(&mut raw).map_err(|_| hand_back("no randomness"))?;
    let nonce = b64u(&raw);
    let body = serde_json::to_string(&json!({ "storeId": store_id, "n": nonce, "exp": now + STATE_TTL_MS })).unwrap_or_default();
    let payload = b64u(body.as_bytes());
    let sig = mac(&payload, secret);
    Ok((format!("{payload}.{sig}"), nonce))
}

/// `verifySearchConsoleState(raw, secret)`: (storeId, nonce), or None when forged or expired.
fn verify_state(raw: &str, secret: &str, now: i64) -> Option<(String, String)> {
    use subtle::ConstantTimeEq;
    let mut it = raw.split('.');
    let payload = it.next().unwrap_or("");
    let given = it.next().unwrap_or("");
    if payload.is_empty() || given.is_empty() {
        return None;
    }
    let expected = mac(payload, secret);
    if expected.len() != given.len() || !bool::from(expected.as_bytes().ct_eq(given.as_bytes())) {
        return None;
    }
    let text = String::from_utf8_lossy(&b64u_lenient(payload)).into_owned();
    let s: Value = serde_json::from_str(&text).ok()?;
    let store = s.get("storeId")?.as_str()?.to_string();
    let n = s.get("n")?.as_str()?.to_string();
    let exp = s.get("exp")?.as_f64()?;
    if exp < now as f64 {
        return None;
    }
    Some((store, n))
}

/// `URLSearchParams(pairs).toString()`.
fn form(pairs: &[(&str, &str)]) -> String {
    let enc = |s: &str| -> String {
        let mut o = String::new();
        for b in s.bytes() {
            match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'*' | b'-' | b'.' | b'_' => o.push(b as char),
                b' ' => o.push('+'),
                _ => o.push_str(&format!("%{b:02X}")),
            }
        }
        o
    };
    pairs.iter().map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect::<Vec<_>>().join("&")
}

/// `encodeURIComponent`.
fn enc_component(s: &str) -> String {
    let mut o = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => o.push(b as char),
            _ => o.push_str(&format!("%{b:02X}")),
        }
    }
    o
}

/// `googleAuthorizeUrl`.
fn authorize_url(client_id: &str, redirect: &str, state: &str, verifier: &str) -> String {
    let challenge = pkce_challenge(verifier);
    let q = form(&[
        ("client_id", client_id),
        ("redirect_uri", redirect),
        ("response_type", "code"),
        ("scope", "openid email https://www.googleapis.com/auth/webmasters"),
        ("access_type", "offline"),
        ("prompt", "consent"),
        ("include_granted_scopes", "true"),
        ("state", state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
    ]);
    format!("{AUTHORIZE_URL}?{q}")
}

// ---------------------------------------------------------------- Google calls

/// `SearchConsoleError` (`GOOGLE_AUTH` / `GOOGLE_API`), or an answer only TS can judge.
enum G {
    Auth(String),
    Api(String),
    Back(String),
}

fn g_out(g: G) -> Out {
    match g {
        G::Auth(m) | G::Api(m) => bad_request(m),
        G::Back(w) => hand_back(w),
    }
}

/// One request; the status and `res.json().catch(() => ({}))` (None when not JSON).
async fn http(method: &str, url: &str, headers: &[(&str, String)], body: Option<&str>) -> Result<(u16, Option<Value>), G> {
    let opts = outside::Opts { headers, timeout: std::time::Duration::from_millis(TIMEOUT_MS), max_redirects: 0, allow_http: true };
    let f = outside::plain_send(method, url, body, &opts).await.map_err(|_| G::Api(REACH.into()))?;
    let status = f.status;
    let bytes = outside::read_capped(f, 256 << 20).await;
    Ok((status, bytes.and_then(|b| outside::json_of(&b))))
}

/// The JSON answer as TS reads fields off it: `null` throws in TS, other non-objects read as empty.
fn obj(v: Option<Value>) -> Result<Map<String, Value>, G> {
    match v {
        None => Ok(Map::new()),
        Some(Value::Null) => Err(G::Back("google answered null".into())),
        Some(Value::Object(m)) => Ok(m),
        Some(_) => Ok(Map::new()),
    }
}

fn ostr(m: &Map<String, Value>, k: &str) -> Result<Option<String>, G> {
    match m.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(G::Back(format!("google field {k} is not text"))),
    }
}

/// `tokenRequest`.
async fn token_request(pairs: &[(&str, &str)]) -> Result<Map<String, Value>, G> {
    let headers = [("accept", "*/*".to_string()), ("content-type", "application/x-www-form-urlencoded".to_string())];
    let (status, body) = http("POST", &format!("{}/token", oauth_base()), &headers, Some(&form(pairs))).await?;
    let m = obj(body)?;
    let truthy = match m.get("access_token") {
        None | Some(Value::Null) => false,
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => return Err(G::Back("access_token is not text".into())),
    };
    if (200..300).contains(&status) && truthy {
        return Ok(m);
    }
    if m.get("error").and_then(Value::as_str) == Some("invalid_grant") {
        return Err(G::Auth(AUTH_GONE.into()));
    }
    let desc = ostr(&m, "error_description")?;
    let desc = match desc {
        Some(d) => Some(d),
        None => ostr(&m, "error")?,
    };
    Err(G::Api(desc.unwrap_or_else(|| format!("Google answered {status}"))))
}

/// `emailOf(idToken)`.
fn email_of(id_token: Option<&str>) -> String {
    let Some(payload) = id_token.and_then(|t| t.split('.').nth(1)).filter(|p| !p.is_empty()) else { return String::new() };
    let text = String::from_utf8_lossy(&b64u_lenient(payload)).into_owned();
    serde_json::from_str::<Value>(&text).ok().and_then(|v| v.get("email").and_then(Value::as_str).map(str::to_string)).unwrap_or_default()
}

/// `exchangeGoogleCode`: (refresh token, email).
async fn exchange(app: &App, code: &str, redirect: &str, verifier: &str) -> Result<(String, String), G> {
    let m = token_request(&[
        ("grant_type", "authorization_code"),
        ("code", code),
        ("redirect_uri", redirect),
        ("client_id", &app.id),
        ("client_secret", &app.secret),
        ("code_verifier", verifier),
    ])
    .await?;
    let scope = ostr(&m, "scope")?;
    if !scope.is_some_and(|s| s.split(' ').any(|x| x == WEBMASTERS_SCOPE)) {
        return Err(G::Auth("Search Console access was not ticked on Google. Connect again and allow it.".into()));
    }
    let refresh = match m.get("refresh_token") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if s.is_empty() => None,
        Some(Value::String(s)) => Some(s.clone()),
        Some(_) => return Err(G::Back("refresh_token is not text".into())),
    };
    let Some(refresh) = refresh else { return Err(G::Api("Google did not hand over lasting access. Try again.".into())) };
    let id_token = ostr(&m, "id_token")?;
    Ok((refresh, email_of(id_token.as_deref())))
}

/// `refreshGoogleAccessToken`.
async fn refresh_access(app: &App, refresh: &str) -> Result<String, G> {
    let m = token_request(&[("grant_type", "refresh_token"), ("refresh_token", refresh), ("client_id", &app.id), ("client_secret", &app.secret)]).await?;
    Ok(m.get("access_token").and_then(Value::as_str).unwrap_or("").to_string())
}

/// `revokeGoogleToken`: best effort, the answer ignored.
async fn revoke(token: &str) {
    let headers = [("accept", "*/*".to_string()), ("content-type", "application/x-www-form-urlencoded".to_string())];
    let _ = http("POST", &format!("{}/revoke", oauth_base()), &headers, Some(&form(&[("token", token)]))).await;
}

/// `searchConsoleClient(accessToken).call`.
async fn api(token: &str, method: &str, path: &str, body: Option<Value>) -> Result<Map<String, Value>, G> {
    let mut headers = vec![("accept", "*/*".to_string()), ("authorization", format!("Bearer {token}"))];
    if body.is_some() {
        headers.push(("content-type", "application/json".to_string()));
    }
    let text = body.map(|b| b.to_string());
    let (status, v) = http(method, &format!("{}{}", api_base(), path), &headers, text.as_deref()).await?;
    let m = obj(v)?;
    if status == 401 {
        return Err(G::Auth(AUTH_GONE.into()));
    }
    if !(200..300).contains(&status) {
        let msg = match m.get("error") {
            Some(Value::Object(e)) => ostr(e, "message")?,
            _ => None,
        };
        return Err(G::Api(msg.unwrap_or_else(|| format!("Google Search Console answered {status}"))));
    }
    Ok(m)
}

fn site_path(site: &str) -> String {
    format!("/sites/{}", enc_component(site))
}

struct Site {
    url: String,
    level: String,
}

/// `client.sites()`.
async fn sites(token: &str) -> Result<Vec<Site>, G> {
    let m = api(token, "GET", "/sites", None).await?;
    let list = match m.get("siteEntry") {
        None | Some(Value::Null) => return Ok(vec![]),
        Some(Value::Array(a)) => a.clone(),
        Some(_) => return Err(G::Back("siteEntry is not a list".into())),
    };
    let mut out = Vec::new();
    for s in &list {
        let o = match s {
            Value::Null => return Err(G::Back("null site entry".into())),
            Value::Object(o) => o.clone(),
            _ => continue,
        };
        let url = match o.get("siteUrl") {
            None | Some(Value::Null) => continue,
            Some(Value::String(u)) if u.is_empty() => continue,
            Some(Value::String(u)) => u.clone(),
            Some(_) => return Err(G::Back("siteUrl is not text".into())),
        };
        out.push(Site { url, level: ostr(&o, "permissionLevel")?.unwrap_or_default() });
    }
    Ok(out)
}

/// `isUsableSite`.
fn usable(s: &Site) -> bool {
    s.level != "siteUnverifiedUser"
}

/// One stored Search Analytics row (`SearchRow`).
struct Row {
    period: String,
    dimension: String,
    page: Option<String>,
    path: Option<String>,
    query: Option<String>,
    segment: Option<String>,
    clicks: f64,
    impressions: f64,
    position: f64,
}

fn gnum(o: &Map<String, Value>, k: &str) -> Result<f64, G> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(0.0),
        Some(Value::Number(n)) => Ok(n.as_f64().unwrap_or(0.0)),
        Some(_) => Err(G::Back(format!("row {k} is not a number"))),
    }
}

/// `client.query` + `toSearchRow` for each row.
async fn query(token: &str, site: &str, period: &str, dimension: &str, dims: &[&str], range: &(String, String), limit: Option<u32>) -> Result<Vec<Row>, G> {
    let mut body = json!({ "startDate": range.0, "endDate": range.1, "dimensions": dims, "type": "web", "dataState": "final" });
    if let Some(l) = limit {
        body["rowLimit"] = json!(l);
    }
    let m = api(token, "POST", &format!("{}/searchAnalytics/query", site_path(site)), Some(body)).await?;
    let rows = match m.get("rows") {
        None | Some(Value::Null) => return Ok(vec![]),
        Some(Value::Array(a)) => a.clone(),
        Some(_) => return Err(G::Back("rows is not a list".into())),
    };
    let mut out = Vec::new();
    for r in &rows {
        let o = match r {
            Value::Null => return Err(G::Back("null row".into())),
            Value::Object(o) => o.clone(),
            _ => Map::new(),
        };
        let keys: Vec<Value> = match o.get("keys") {
            None | Some(Value::Null) => vec![],
            Some(Value::Array(a)) => a.clone(),
            Some(_) => return Err(G::Back("row keys is not a list".into())),
        };
        let key = |name: &str| -> Result<Option<String>, G> {
            let Some(i) = dims.iter().position(|d| *d == name) else { return Ok(None) };
            match keys.get(i) {
                None | Some(Value::Null) => Ok(None),
                Some(Value::String(s)) => Ok(Some(s.clone())),
                Some(_) => Err(G::Back("row key is not text".into())),
            }
        };
        let page = key("page")?;
        let segment = match key("device")? {
            Some(d) => Some(d),
            None => key("country")?,
        };
        out.push(Row {
            period: period.into(),
            dimension: dimension.into(),
            path: page.as_deref().and_then(search_path),
            page,
            query: key("query")?,
            segment,
            clicks: gnum(&o, "clicks")?,
            impressions: gnum(&o, "impressions")?,
            position: gnum(&o, "position")?,
        });
    }
    Ok(out)
}

/// `fetchSearchRows`: every pull is sent (TS sends them all at once); the first failure in order wins.
async fn fetch_rows(token: &str, site: &str, r: &Ranges) -> Result<Vec<Row>, G> {
    let pulls: [(&str, &[&str], Option<u32>, bool); 6] = [
        ("total", &[], None, true),
        ("page", &["page"], Some(1000), true),
        ("query", &["query"], Some(1000), true),
        ("page_query", &["page", "query"], Some(5000), false),
        ("device", &["device"], Some(10), true),
        ("country", &["country"], Some(250), true),
    ];
    let mut answers = Vec::new();
    for (dimension, dims, limit, both) in pulls {
        answers.push(query(token, site, "current", dimension, dims, &r.cur, limit).await);
        if both {
            answers.push(query(token, site, "previous", dimension, dims, &r.prev, limit).await);
        }
    }
    let mut out = Vec::new();
    for a in answers {
        out.extend(a?);
    }
    Ok(out)
}

/// `decodeURIComponent`, None where it throws.
fn decode_component(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(h, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `searchPath(pageUrl)`.
fn search_path(page: &str) -> Option<String> {
    let url = url::Url::parse(page).ok()?;
    let raw = url.path();
    let path = decode_component(raw).unwrap_or_else(|| raw.to_string());
    let lower = path.to_lowercase();
    let trimmed = lower.trim_end_matches('/');
    let path = if trimmed.is_empty() { "/".to_string() } else { trimmed.to_string() };
    let re = regex::Regex::new(r"^/collections/[^/]+(/products/[^/]+)$").expect("nested re");
    Some(re.captures(&path).and_then(|c| c.get(1)).map_or(path.clone(), |m| m.as_str().to_string()))
}

/// `replaceSearchConsoleRows`.
async fn replace_rows(ctx: &Ctx<'_>, rows: &[Row]) -> R<()> {
    clear_rows(ctx).await?;
    if rows.is_empty() {
        return Ok(());
    }
    let fetched = Utc.timestamp_millis_opt(now_ms()).single().unwrap_or_else(Utc::now);
    let round = |x: f64| (x + 0.5).floor() as i32;
    let periods: Vec<String> = rows.iter().map(|r| r.period.clone()).collect();
    let dims: Vec<String> = rows.iter().map(|r| r.dimension.clone()).collect();
    let pages: Vec<Option<String>> = rows.iter().map(|r| r.page.clone()).collect();
    let paths: Vec<Option<String>> = rows.iter().map(|r| r.path.clone()).collect();
    let queries: Vec<Option<String>> = rows.iter().map(|r| r.query.clone()).collect();
    let segments: Vec<Option<String>> = rows.iter().map(|r| r.segment.clone()).collect();
    let clicks: Vec<i32> = rows.iter().map(|r| round(r.clicks)).collect();
    let impressions: Vec<i32> = rows.iter().map(|r| round(r.impressions)).collect();
    let positions: Vec<f64> = rows.iter().map(|r| r.position).collect();
    exec_c(
        ctx,
        &format!( // rust-api-ok: fixed SQL fragment (NEW_ID_SQL); values are $n
            r#"insert into "search_console_row" ("id", "store_id", "period", "dimension", "page", "path", "query", "segment", "clicks", "impressions", "position", "fetched_at")
               select {}, $1, t.pe, t.di, t.pg, t.pa, t.qu, t.se, t.cl, t.im, t.po, $11
               from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::int4[], $9::int4[], $10::float8[]) as t(pe, di, pg, pa, qu, se, cl, im, po)"#,
            super::writes::NEW_ID_SQL
        ),
        &[&ctx.scope.member.store_id, &periods, &dims, &pages, &paths, &queries, &segments, &clicks, &impressions, &positions, &fetched],
    )
    .await?;
    Ok(())
}

/// `syncSearchConsole` inside the request's transaction: a Google failure is saved on the app.
async fn sync(ctx: &Ctx<'_>) -> R<()> {
    let now = now_ms();
    let (installed, raw) = super::kit_batch4::app_entry(ctx, ID).await?;
    let started = parse_settings(&raw);
    if !installed || started.refresh_token.is_empty() || started.property.is_empty() {
        return Ok(());
    }
    let attempted = iso(now);
    let pulled: Result<(Vec<Row>, Ranges), G> = async {
        let Some(app) = oauth_app() else { return Err(G::Api("Google Search Console is not set up on this platform any more.".into())) };
        let rt = match crate::crypto::decrypt_secret(&started.refresh_token, ctx.keys) {
            Ok(Some(t)) => t,
            Ok(None) => return Err(G::Auth(UNREADABLE.into())),
            Err(w) => return Err(G::Back(w.into())),
        };
        let at = refresh_access(&app, &rt).await?;
        let ranges = search_ranges(now);
        let rows = fetch_rows(&at, &started.property, &ranges).await?;
        Ok((rows, ranges))
    }
    .await;
    let fresh = |raw: &Value| parse_settings(raw);
    let same = |a: &Settings| a.refresh_token == started.refresh_token && a.property == started.property;
    match pulled {
        Ok((rows, ranges)) => {
            let now_raw = super::kit_batch4::app_entry(ctx, ID).await?.1;
            let f = fresh(&now_raw);
            if !same(&f) {
                return Ok(());
            }
            replace_rows(ctx, &rows).await?;
            let next = Settings { attempted_at: attempted.clone(), synced_at: attempted, last_error: String::new(), reconnect: false, ranges: Some(ranges.json()), ..f };
            save(ctx, &next).await
        }
        Err(G::Back(w)) => Err(hand_back(w)),
        Err(g) => {
            let (message, reconnect) = match g {
                G::Auth(m) => (m, true),
                G::Api(m) => (m, false),
                G::Back(_) => unreachable!(),
            };
            let now_raw = super::kit_batch4::app_entry(ctx, ID).await?.1;
            let f = fresh(&now_raw);
            if !same(&f) {
                return Ok(());
            }
            save(ctx, &Settings { attempted_at: attempted, last_error: message, reconnect, ..f }).await
        }
    }
}

/// `liveClient`: a fresh access token, or the admin's error.
async fn live_token(ctx: &Ctx<'_>, s: &Settings) -> R<String> {
    let app = require_app()?;
    if s.refresh_token.is_empty() {
        return Err(bad_request("Connect Google Search Console first."));
    }
    let rt = match crate::crypto::decrypt_secret(&s.refresh_token, ctx.keys) {
        Ok(Some(t)) => t,
        Ok(None) => return Err(bad_request(UNREADABLE)),
        Err(w) => return Err(hand_back(w)),
    };
    refresh_access(&app, &rt).await.map_err(g_out)
}

/// The saved token to revoke: decrypted before any call, so a hand-back never follows one.
fn saved_token(ctx: &Ctx<'_>, s: &Settings) -> R<Option<String>> {
    if s.refresh_token.is_empty() {
        return Ok(None);
    }
    match crate::crypto::decrypt_secret(&s.refresh_token, ctx.keys) {
        Ok(t) => Ok(t),
        Err(w) => Err(hand_back(w)),
    }
}

// ---------------------------------------------------------------- properties + sitemaps

/// `prefixHost`.
fn prefix_host(site: &str) -> Option<String> {
    let re = regex::Regex::new(r"(?i)^https?://").expect("prefix re");
    if !re.is_match(site) {
        return None;
    }
    url::Url::parse(site).ok().and_then(|u| u.host_str().map(str::to_lowercase))
}

/// `propertyCovers`.
fn covers(site: &str, host: &str) -> bool {
    let host = host.to_lowercase();
    if let Some(d) = site.strip_prefix("sc-domain:") {
        let d = d.to_lowercase();
        return host == d || host.ends_with(&format!(".{d}"));
    }
    prefix_host(site).as_deref() == Some(host.as_str())
}

/// `suggestProperty`.
fn suggest(sites: &[Site], hosts: &[String]) -> Option<String> {
    for host in hosts {
        let mut covering: Vec<&Site> = sites.iter().filter(|s| usable(s) && covers(&s.url, host)).collect();
        let rank = |s: &Site| if s.url.starts_with("sc-domain:") { 0 } else if s.url.starts_with("https:") { 1 } else { 2 };
        covering.sort_by_key(|s| rank(s));
        if let Some(b) = covering.first() {
            return Some(b.url.clone());
        }
    }
    None
}

/// `sitemapUrlFor`.
fn sitemap_url_for(property: &str, hosts: &[String], origin: &str) -> String {
    if let Some(h) = prefix_host(property) {
        if hosts.contains(&h) {
            if let Ok(u) = url::Url::parse(property) {
                return format!("{}/sitemap.xml", u.origin().ascii_serialization());
            }
        }
    }
    format!("{}/sitemap.xml", origin.trim_end_matches('/'))
}

/// `Number(s)` for a string.
fn js_number_str(s: &str) -> f64 {
    let t = super::zodish::js_trim(s);
    if t.is_empty() {
        return 0.0;
    }
    let dec = regex::Regex::new(r"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$").expect("num re");
    if dec.is_match(t) {
        return t.parse().unwrap_or(f64::NAN);
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    let radix = |p: &str, r: u32| t.get(2..).filter(|_| t.len() > 2 && t[..2].eq_ignore_ascii_case(p)).and_then(|d| u64::from_str_radix(d, r).ok()).map(|n| n as f64);
    radix("0x", 16).or_else(|| radix("0o", 8)).or_else(|| radix("0b", 2)).unwrap_or(f64::NAN)
}

/// `count(value)`: `Number(value ?? 0) || 0`.
fn count(v: Option<&Value>) -> R<f64> {
    let n = match v {
        None | Some(Value::Null) => 0.0,
        Some(Value::String(s)) => js_number_str(s),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(_) => return Err(hand_back("sitemap count of an odd type")),
    };
    if n.is_infinite() {
        return Err(hand_back("infinite sitemap count"));
    }
    Ok(if n.is_nan() { 0.0 } else { n })
}

/// `toSitemap`.
fn to_sitemap(s: &Value) -> R<Value> {
    let empty = Map::new();
    let o = match s {
        Value::Null => return Err(hand_back("null sitemap")),
        Value::Object(o) => o,
        _ => &empty,
    };
    let url = match o.get("path") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(p)) => p.clone(),
        Some(_) => return Err(hand_back("sitemap path is not text")),
    };
    let pass = |k: &str| match o.get(k) {
        None => Value::Null,
        Some(v) => v.clone(),
    };
    let contents = match o.get("contents") {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.clone(),
        Some(_) => return Err(hand_back("sitemap contents is not a list")),
    };
    let mut submitted = 0.0;
    for c in &contents {
        match c {
            Value::Null => return Err(hand_back("null sitemap content")),
            Value::Object(m) => submitted += count(m.get("submitted"))?,
            _ => {}
        }
    }
    Ok(json!({
        "url": url,
        "lastSubmitted": pass("lastSubmitted"),
        "lastDownloaded": pass("lastDownloaded"),
        "pending": o.get("isPending") == Some(&Value::Bool(true)),
        "warnings": num(count(o.get("warnings"))?),
        "errors": num(count(o.get("errors"))?),
        "submitted": num(submitted),
    }))
}

// ---------------------------------------------------------------- procedures

/// `searchConsole.view`.
pub async fn view_proc(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (s, _) = load(ctx).await?;
    Ok(V::J(view(&s, oauth_app().is_some())?))
}

/// `searchConsole.connectStart`.
pub async fn connect_start(ctx: &Ctx<'_>, i: In) -> R<V> {
    load(ctx).await?;
    let app = require_app()?;
    let secret = secret(ctx)?;
    let redirect = redirect_uri()?;
    let (state, nonce) = sign_state(&ctx.scope.member.store_id.to_string(), &secret, now_ms())?;
    let out = V::J(json!({ "url": authorize_url(&app.id, &redirect, &state, &pkce_verifier(&nonce, &secret)) }));
    super::writes::record_change(ctx, "searchConsole.connectStart", &i, &out).await;
    Ok(out)
}

/// `searchConsole.connectComplete`.
pub async fn connect_complete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = super::kit_writes_a::parse_in(zprog!("in_gsc_complete"), &i)?;
    let code = input.get("code").and_then(Value::as_str).unwrap_or("").to_string();
    let raw_state = input.get("state").and_then(Value::as_str).unwrap_or("").to_string();
    let app = require_app()?;
    let secret = secret(ctx)?;
    let redirect = redirect_uri()?;
    let store = ctx.scope.member.store_id.to_string();
    let Some((sid, nonce)) = verify_state(&raw_state, &secret, now_ms()).filter(|(s, _)| *s == store) else {
        return Err(bad_request("This link has expired. Try Connect again."));
    };
    let _ = sid;
    let (settings, _) = load(ctx).await?;
    let old = saved_token(ctx, &settings)?;
    let (refresh, email) = exchange(&app, &code, &redirect, &pkce_verifier(&nonce, &secret)).await.map_err(g_out)?;
    if let Some(t) = old {
        revoke(&t).await;
    }
    let next = Settings { refresh_token: crate::crypto::encrypt_secret(&refresh, &secret), email, connected_at: iso(now_ms()), ..Settings::default() };
    clear_rows(ctx).await?;
    save(ctx, &next).await?;
    let out = V::J(view(&next, true)?);
    super::writes::record_change(ctx, "searchConsole.connectComplete", &i, &out).await;
    Ok(out)
}

/// `searchConsole.disconnect`.
pub async fn disconnect(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (settings, _) = load(ctx).await?;
    if let Some(t) = saved_token(ctx, &settings)? {
        revoke(&t).await;
    }
    clear_rows(ctx).await?;
    let blank = Settings::default();
    save(ctx, &blank).await?;
    let out = V::J(view(&blank, oauth_app().is_some())?);
    super::writes::record_change(ctx, "searchConsole.disconnect", &i, &out).await;
    Ok(out)
}

/// `searchConsole.properties`.
pub async fn properties(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (settings, hosts) = load(ctx).await?;
    let token = live_token(ctx, &settings).await?;
    let mut list = sites(&token).await.map_err(g_out)?;
    let suggested = suggest(&list, &hosts);
    list.sort_by(|a, b| crate::collate::locale_cmp(&a.url, &b.url));
    let props: Vec<Value> = list.iter().map(|s| json!({ "siteUrl": s.url, "permissionLevel": s.level, "usable": usable(s) })).collect();
    Ok(V::J(json!({ "properties": props, "suggested": suggested, "hostnames": hosts })))
}

/// `searchConsole.chooseProperty`.
pub async fn choose_property(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = super::kit_writes_a::parse_in(zprog!("in_gsc_choose"), &i)?;
    let property = input.get("property").and_then(Value::as_str).unwrap_or("").to_string();
    let (settings, _) = load(ctx).await?;
    let token = live_token(ctx, &settings).await?;
    let list = sites(&token).await.map_err(g_out)?;
    if !list.iter().find(|s| s.url == property).is_some_and(usable) {
        return Err(bad_request("This Google account cannot read that property. Pick another one."));
    }
    let next = Settings { property, synced_at: String::new(), attempted_at: String::new(), last_error: String::new(), ranges: None, ..settings };
    clear_rows(ctx).await?;
    save(ctx, &next).await?;
    sync(ctx).await?;
    let (after, _) = load(ctx).await?;
    let out = V::J(view(&after, oauth_app().is_some())?);
    super::writes::record_change(ctx, "searchConsole.chooseProperty", &i, &out).await;
    Ok(out)
}

/// `searchConsole.refresh`.
pub async fn refresh(ctx: &Ctx<'_>, i: In) -> R<V> {
    let now = now_ms();
    let (settings, _) = load(ctx).await?;
    if settings.refresh_token.is_empty() || settings.property.is_empty() {
        return Err(bad_request("Connect Google Search Console and pick a property first."));
    }
    if let Some(last) = js_parse(&settings.refreshed_at)? {
        if now - last < COOLDOWN_MS {
            let minutes = (last + COOLDOWN_MS - now + 59_999).div_euclid(60_000);
            return Err(Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, format!("Refreshed a moment ago. Try again in about {minutes} minute(s)."))));
        }
    }
    save(ctx, &Settings { refreshed_at: iso(now), ..settings }).await?;
    sync(ctx).await?;
    let (after, _) = load(ctx).await?;
    let out = V::J(view(&after, oauth_app().is_some())?);
    super::writes::record_change(ctx, "searchConsole.refresh", &i, &out).await;
    Ok(out)
}

/// `searchConsole.sitemaps`.
pub async fn sitemaps(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (settings, hosts) = load(ctx).await?;
    if settings.property.is_empty() {
        return Err(bad_request("Pick a Search Console property first."));
    }
    let token = live_token(ctx, &settings).await?;
    let m = api(&token, "GET", &format!("{}/sitemaps", site_path(&settings.property)), None).await.map_err(g_out)?;
    let listed = match m.get("sitemap") {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.clone(),
        Some(_) => return Err(hand_back("sitemap is not a list")),
    };
    let mut out = Vec::new();
    for s in &listed {
        let x = to_sitemap(s)?;
        if x.get("url").and_then(Value::as_str).is_some_and(|u| !u.is_empty()) {
            out.push(x);
        }
    }
    let origin = super::drafts::storefront_origin(ctx).await?;
    Ok(V::J(json!({ "sitemaps": out, "ours": sitemap_url_for(&settings.property, &hosts, &origin), "property": settings.property })))
}

/// `searchConsole.submitSitemap`.
pub async fn submit_sitemap(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (settings, hosts) = load(ctx).await?;
    if settings.property.is_empty() {
        return Err(bad_request("Pick a Search Console property first."));
    }
    let token = live_token(ctx, &settings).await?;
    let origin = super::drafts::storefront_origin(ctx).await?;
    let url = sitemap_url_for(&settings.property, &hosts, &origin);
    api(&token, "PUT", &format!("{}/sitemaps/{}", site_path(&settings.property), enc_component(&url)), None).await.map_err(g_out)?;
    let out = V::J(json!({ "url": url }));
    super::writes::record_change(ctx, "searchConsole.submitSitemap", &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- report

#[derive(Clone, Copy, Default)]
struct Stats {
    clicks: f64,
    impressions: f64,
    ctr: f64,
    position: f64,
}

impl Stats {
    fn json(&self) -> Value {
        json!({ "clicks": num(self.clicks), "impressions": num(self.impressions), "ctr": num(self.ctr), "position": num(self.position) })
    }
}

/// `sumStats`.
fn sum_stats<'a>(rows: impl Iterator<Item = &'a Row>) -> Stats {
    let (mut c, mut i, mut w) = (0.0, 0.0, 0.0);
    for r in rows {
        c += r.clicks;
        i += r.impressions;
        w += r.position * r.impressions;
    }
    if i == 0.0 {
        return Stats { clicks: c, ..Stats::default() };
    }
    Stats { clicks: c, impressions: i, ctr: c / i, position: w / i }
}

/// `percentChange`.
fn percent_change(now: f64, before: f64) -> Value {
    if before == 0.0 {
        return if now == 0.0 { json!(0) } else { Value::Null };
    }
    num((((now - before) / before) * 1000.0 + 0.5).floor() / 10.0)
}

/// An insertion-ordered `Map<string, SearchStats>`.
#[derive(Default)]
struct OMap {
    keys: Vec<String>,
    vals: HashMap<String, Stats>,
}

impl OMap {
    fn get(&self, k: &str) -> Option<Stats> {
        self.vals.get(k).copied()
    }
    fn iter(&self) -> impl Iterator<Item = (&String, Stats)> {
        self.keys.iter().map(|k| (k, self.vals[k]))
    }
}

/// `statsBy(rows, key)`.
fn stats_by<'a>(rows: impl Iterator<Item = &'a Row>, key: impl Fn(&Row) -> Option<String>) -> OMap {
    let mut order: Vec<String> = Vec::new();
    let mut groups: HashMap<String, Vec<&Row>> = HashMap::new();
    for r in rows {
        let Some(k) = key(r) else { continue };
        if !groups.contains_key(&k) {
            order.push(k.clone());
        }
        groups.entry(k).or_default().push(r);
    }
    let vals = order.iter().map(|k| (k.clone(), sum_stats(groups[k].iter().copied()))).collect();
    OMap { keys: order, vals }
}

struct Compare {
    key: String,
    cur: Stats,
    prev: Stats,
    delta: f64,
}

fn by_clicks(a: &Stats, b: &Stats) -> std::cmp::Ordering {
    (b.clicks - a.clicks).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal).then((b.impressions - a.impressions).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal))
}

/// `compareStats`.
fn compare_stats(cur: &OMap, prev: &OMap) -> Vec<Compare> {
    let mut out: Vec<Compare> = cur
        .iter()
        .map(|(k, now)| {
            let before = prev.get(k).unwrap_or_default();
            Compare { key: k.clone(), cur: now, prev: before, delta: now.clicks - before.clicks }
        })
        .collect();
    out.sort_by(|a, b| by_clicks(&a.cur, &b.cur));
    out
}

/// `losingTraffic`.
fn losing(cur: &OMap, prev: &OMap) -> Vec<Compare> {
    let mut out: Vec<Compare> = prev
        .iter()
        .map(|(k, before)| {
            let now = cur.get(k).unwrap_or_default();
            Compare { key: k.clone(), cur: now, prev: before, delta: now.clicks - before.clicks }
        })
        .filter(|c| c.delta < 0.0)
        .collect();
    out.sort_by(|a, b| a.delta.partial_cmp(&b.delta).unwrap_or(std::cmp::Ordering::Equal));
    out
}

fn almost_page_one(s: &Stats) -> bool {
    s.impressions >= 100.0 && s.position >= 8.0 && s.position <= 20.0
}

fn entry_json(c: &Compare) -> Value {
    json!({ "key": c.key, "current": c.cur.json(), "previous": c.prev.json(), "clickDelta": num(c.delta), "clickChange": percent_change(c.cur.clicks, c.prev.clicks) })
}

/// `loadSearchConsoleRows`.
async fn load_rows(ctx: &Ctx<'_>, dims: &[&str]) -> R<Vec<Row>> {
    let dims: Vec<String> = dims.iter().map(|d| d.to_string()).collect();
    let rows = query_c(
        ctx,
        r#"select "period", "dimension", "page", "path", "query", "segment", "clicks", "impressions", "position" from "search_console_row" where ("search_console_row"."store_id" = $1 and "search_console_row"."dimension" = any($2))"#,
        &[&ctx.scope.member.store_id, &dims],
    )
    .await?;
    Ok(rows
        .iter()
        .map(|r| Row {
            period: r.get(0),
            dimension: r.get(1),
            page: r.get(2),
            path: r.get(3),
            query: r.get(4),
            segment: r.get(5),
            clicks: f64::from(r.get::<_, i32>(6)),
            impressions: f64::from(r.get::<_, i32>(7)),
            position: r.get(8),
        })
        .collect())
}

/// `searchItemsByPath`.
async fn items_by_path(ctx: &Ctx<'_>, paths: &[String]) -> R<HashMap<String, Value>> {
    let re = regex::Regex::new(r"^/(products|collections|pages)/([^/]+)$").expect("kind re");
    let (mut p, mut c, mut g) = (Vec::<String>::new(), Vec::<String>::new(), Vec::<String>::new());
    for path in paths {
        if let Some(m) = re.captures(path) {
            let h = m[2].to_string();
            let list = match &m[1] {
                "products" => &mut p,
                "collections" => &mut c,
                _ => &mut g,
            };
            if !list.contains(&h) {
                list.push(h);
            }
        }
    }
    let sid = ctx.scope.member.store_id;
    let mut out = HashMap::new();
    if !p.is_empty() {
        for r in query_c(ctx, r#"select "id"::text, "title", "handle" from "product" where "product"."store_id" = $1 and "product"."handle" = any($2)"#, &[&sid, &p]).await? {
            out.insert(format!("/products/{}", r.get::<_, String>(2).to_lowercase()), json!({ "resource": "product", "id": r.get::<_, String>(0), "title": r.get::<_, String>(1) }));
        }
    }
    if !c.is_empty() {
        for r in query_c(ctx, r#"select "id"::text, "title", "handle" from "collection" where "collection"."store_id" = $1 and "collection"."handle" = any($2)"#, &[&sid, &c]).await? {
            out.insert(format!("/collections/{}", r.get::<_, String>(2).to_lowercase()), json!({ "resource": "collection", "id": r.get::<_, String>(0), "title": r.get::<_, String>(1) }));
        }
    }
    if !g.is_empty() {
        for r in query_c(ctx, r#"select "id"::text, "title", "handle" from "page" where "page"."store_id" = $1 and "page"."handle" = any($2) and "page"."published_at" is not null"#, &[&sid, &g]).await? {
            out.insert(format!("/pages/{}", r.get::<_, String>(2).to_lowercase()), json!({ "resource": "page", "id": r.get::<_, String>(0), "title": r.get::<_, String>(1) }));
        }
    }
    Ok(out)
}

/// The most-impressions value per path (`pageDetails`).
fn best_by_path<'a>(rows: impl Iterator<Item = &'a Row>, val: impl Fn(&Row) -> Option<String>) -> HashMap<String, (String, f64)> {
    let mut m: HashMap<String, (String, f64)> = HashMap::new();
    for r in rows {
        let (Some(path), Some(v)) = (r.path.clone(), val(r)) else { continue };
        match m.get(&path) {
            Some((_, imp)) if r.impressions <= *imp => {}
            _ => {
                m.insert(path, (v, r.impressions));
            }
        }
    }
    m
}

/// `searchConsole.report`.
pub async fn report(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (installed, raw) = super::kit_batch4::app_entry(ctx, ID).await?;
    if !installed {
        return Ok(V::J(json!({ "state": "not-installed" })));
    }
    let s = parse_settings(&raw);
    let available = oauth_app().is_some();
    if s.refresh_token.is_empty() {
        return Ok(V::J(json!({ "state": "not-connected", "available": available })));
    }
    if s.property.is_empty() {
        return Ok(V::J(json!({ "state": "no-property", "reconnect": s.reconnect })));
    }
    let rows = load_rows(ctx, &["total", "page", "query", "page_query", "device", "country"]).await?;
    if rows.is_empty() {
        return Ok(V::J(json!({ "state": "pending", "lastError": s.last_error, "reconnect": s.reconnect })));
    }
    let of = |d: &'static str, p: &'static str| rows.iter().filter(move |r| r.dimension == d && r.period == p);
    let pages_now = stats_by(of("page", "current"), |r| r.path.clone());
    let pages_before = stats_by(of("page", "previous"), |r| r.path.clone());
    let q_now = stats_by(of("query", "current"), |r| r.query.clone());
    let q_before = stats_by(of("query", "previous"), |r| r.query.clone());
    let urls = best_by_path(of("page", "current"), |r| r.page.clone());
    let tops = best_by_path(of("page_query", "current"), |r| r.query.clone());
    let mut paths: Vec<String> = pages_now.keys.clone();
    for k in &pages_before.keys {
        if !paths.contains(k) {
            paths.push(k.clone());
        }
    }
    let items = items_by_path(ctx, &paths).await?;
    let page = |c: &Compare| -> Value {
        let mut e = entry_json(c);
        e["url"] = json!(urls.get(&c.key).map_or(c.key.clone(), |u| u.0.clone()));
        e["item"] = items.get(&c.key).cloned().unwrap_or(Value::Null);
        e["topQuery"] = tops.get(&c.key).map_or(Value::Null, |t| json!(t.0));
        e
    };
    let mut almost: Vec<(String, Stats)> = pages_now.iter().filter(|(_, st)| almost_page_one(st)).map(|(k, st)| (k.clone(), st)).collect();
    almost.sort_by(|a, b| b.1.impressions.partial_cmp(&a.1.impressions).unwrap_or(std::cmp::Ordering::Equal));
    let segments = |d: &'static str| -> Vec<Value> {
        let m = stats_by(of(d, "current"), |r| r.segment.clone());
        let mut v: Vec<(String, Stats)> = m.iter().map(|(k, st)| (k.clone(), st)).collect();
        v.sort_by(|a, b| by_clicks(&a.1, &b.1));
        v.iter().map(|(k, st)| json!({ "key": k, "stats": st.json() })).collect()
    };
    Ok(V::J(json!({
        "state": "ready",
        "view": view(&s, available)?,
        "totals": { "current": sum_stats(of("total", "current")).json(), "previous": sum_stats(of("total", "previous")).json() },
        "queries": compare_stats(&q_now, &q_before).iter().take(LIST_MAX).map(entry_json).collect::<Vec<_>>(),
        "pages": compare_stats(&pages_now, &pages_before).iter().take(LIST_MAX).map(page).collect::<Vec<_>>(),
        "almostPageOne": almost.iter().take(OPPORTUNITY_MAX).map(|(k, cur)| {
            let prev = pages_before.get(k).unwrap_or_default();
            page(&Compare { key: k.clone(), cur: *cur, prev, delta: cur.clicks - prev.clicks })
        }).collect::<Vec<_>>(),
        "losingPages": losing(&pages_now, &pages_before).iter().take(OPPORTUNITY_MAX).map(page).collect::<Vec<_>>(),
        "losingQueries": losing(&q_now, &q_before).iter().take(OPPORTUNITY_MAX).map(entry_json).collect::<Vec<_>>(),
        "devices": segments("device"),
        "countries": segments("country"),
    })))
}

/// `marketing.searchSummary` (`searchConsoleSummary`): the Growth page's Google Search card, the
/// stored 28 days against the 28 before and the top five searches; never a call to Google.
pub async fn summary(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (installed, raw) = super::kit_batch4::app_entry(ctx, ID).await?;
    if !installed {
        return Ok(V::J(json!({ "state": "not-installed" })));
    }
    let s = parse_settings(&raw);
    let available = oauth_app().is_some();
    if s.refresh_token.is_empty() {
        return Ok(V::J(json!({ "state": "not-connected", "available": available })));
    }
    if s.property.is_empty() {
        return Ok(V::J(json!({ "state": "no-property", "reconnect": s.reconnect })));
    }
    let rows = load_rows(ctx, &["total", "query"]).await?;
    if rows.is_empty() {
        return Ok(V::J(json!({ "state": "pending", "lastError": s.last_error, "reconnect": s.reconnect })));
    }
    let of = |d: &'static str, p: &'static str| rows.iter().filter(move |r| r.dimension == d && r.period == p);
    let current = sum_stats(of("total", "current"));
    let previous = sum_stats(of("total", "previous"));
    let q_now = stats_by(of("query", "current"), |r| r.query.clone());
    let q_before = stats_by(of("query", "previous"), |r| r.query.clone());
    let synced = view(&s, available)?["syncedAt"].clone();
    Ok(V::J(json!({
        "state": "ready",
        "days": PERIOD_DAYS,
        "syncedAt": synced,
        "totals": { "current": current.json(), "previous": previous.json() },
        "clickChange": percent_change(current.clicks, previous.clicks),
        "impressionChange": percent_change(current.impressions, previous.impressions),
        "queries": compare_stats(&q_now, &q_before).iter().take(5).map(entry_json).collect::<Vec<_>>(),
    })))
}

/// `searchConsole.product` (`productSearchCard` + `searchStatsForProduct`).
pub async fn product(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = super::kit_writes_a::parse_in(zprog!("in_gsc_product"), &i)?;
    let pid = super::kit_writes_d::uid(input.get("productId").and_then(Value::as_str).unwrap_or(""))?;
    let (installed, raw) = super::kit_batch4::app_entry(ctx, ID).await?;
    if !installed {
        return Ok(V::J(json!({ "state": "hidden" })));
    }
    let s = parse_settings(&raw);
    let sid = ctx.scope.member.store_id;
    let any = query_opt_c(ctx, r#"select "id" from "search_console_row" where "search_console_row"."store_id" = $1 limit 1"#, &[&sid]).await?;
    let handle: Option<String> = if any.is_some() {
        query_opt_c(ctx, r#"select "handle" from "product" where "product"."store_id" = $1 and "product"."id" = $2"#, &[&sid, &pid]).await?.map(|r| r.get(0))
    } else {
        None
    };
    let Some(handle) = handle else {
        return Ok(V::J(json!({ "state": if s.refresh_token.is_empty() { "not-connected" } else { "hidden" } })));
    };
    let path = format!("/products/{}", handle.to_lowercase());
    let rows: Vec<Row> = query_c(
        ctx,
        r#"select "period", "dimension", "query", "clicks", "impressions", "position" from "search_console_row" where ("search_console_row"."store_id" = $1 and "search_console_row"."path" = $2)"#,
        &[&sid, &path],
    )
    .await?
    .iter()
    .map(|r| Row {
        period: r.get(0),
        dimension: r.get(1),
        page: None,
        path: None,
        query: r.get(2),
        segment: None,
        clicks: f64::from(r.get::<_, i32>(3)),
        impressions: f64::from(r.get::<_, i32>(4)),
        position: r.get(5),
    })
    .collect();
    let pages = |p: &'static str| rows.iter().filter(move |r| r.dimension == "page" && r.period == p);
    let by_q = stats_by(rows.iter().filter(|r| r.dimension == "page_query" && r.period == "current"), |r| r.query.clone());
    let mut qs: Vec<(String, Stats)> = by_q.iter().map(|(k, st)| (k.clone(), st)).collect();
    qs.sort_by(|a, b| by_clicks(&a.1, &b.1));
    let queries: Vec<Value> = qs
        .iter()
        .take(PRODUCT_TOP_QUERIES)
        .map(|(q, st)| json!({ "query": q, "clicks": num(st.clicks), "impressions": num(st.impressions), "ctr": num(st.ctr), "position": num(st.position) }))
        .collect();
    let cur = sum_stats(pages("current"));
    let prev = sum_stats(pages("previous"));
    Ok(V::J(json!({
        "state": "ready",
        "stats": { "current": cur.json(), "previous": prev.json(), "queries": queries },
        "clickChange": percent_change(cur.clicks, prev.clicks),
        "syncedAt": if s.synced_at.is_empty() { Value::Null } else { json!(s.synced_at) },
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn like_ts() {
        assert_eq!(form(&[("scope", "openid email https://x.test/a"), ("s", "a.b-c_d*~")]), "scope=openid+email+https%3A%2F%2Fx.test%2Fa&s=a.b-c_d*%7E");
        assert_eq!(enc_component("sc-domain:x.test/?a b"), "sc-domain%3Ax.test%2F%3Fa%20b");
        assert_eq!(search_path("https://x.test/Collections/Tees/products/Blue-Tee/"), Some("/products/blue-tee".into()));
        assert_eq!(search_path("https://x.test/"), Some("/".into()));
        assert_eq!(search_path("not a url"), None);
        let (state, nonce) = sign_state("s1", "k", 1_000).unwrap_or_default();
        assert_eq!(verify_state(&state, "k", 2_000), Some(("s1".into(), nonce)));
        assert_eq!(verify_state(&state, "other", 2_000), None);
        assert_eq!(verify_state(&state, "k", 1_000 + STATE_TTL_MS + 1), None);
        assert_eq!(js_number_str(" 12 "), 12.0);
        assert!(js_number_str("x").is_nan());
        assert_eq!(js_number_str("0x10"), 16.0);
        // 26 Dec 2026 12:00 UTC is 04:00 PST, same day; 1 Jul 2026 03:00 UTC is 30 Jun PDT.
        assert_eq!(day(pacific_day(1_798_286_400_000)), "2026-12-26");
        assert_eq!(day(pacific_day(1_782_874_800_000)), "2026-06-30");
        assert_eq!(sitemap_url_for("https://www.x.test/", &["www.x.test".into()], "http://localhost:3100"), "https://www.x.test/sitemap.xml");
        assert_eq!(sitemap_url_for("sc-domain:x.test", &[], "http://localhost:3100/"), "http://localhost:3100/sitemap.xml");
        assert_eq!(percent_change(3.0, 2.0), json!(50));
        assert_eq!(percent_change(1.0, 0.0), Value::Null);
    }
}
