//! The Koomerce Shopify app's three install routes, off unless `RS_ADMIN_SHOPIFY_INSTALL=1`
//! (then the `shopifyImport.completeAppInstall` / `claimAppInstall` procedures answer in Rust
//! too, procs/shopify_app_install.rs):
//!
//! - `GET /api/apps/shopify-import/launch` (apps/admin/src/app/api/apps/shopify-import/launch/route.ts):
//!   Shopify's signed app URL → its authorize screen with a state for no store; anything else →
//!   the importer's Connect page.
//! - `GET /api/apps/shopify-import/oauth/callback` (…/oauth/callback/route.ts): no code/state →
//!   `connect=cancelled`; signed in → `completeAppInstall` through `crate::run` →
//!   `connect=connected|failed`; signed out → the code swapped here for an install Shopify
//!   started, sealed into the `shopify_install_grant` cookie, then sign-in with
//!   `next=/api/apps/shopify-import/oauth/claim`.
//! - `GET /api/apps/shopify-import/oauth/claim` (…/oauth/claim/route.ts): the cookie →
//!   `claimAppInstall` → `connect=connected|failed`, the cookie deleted.
//!
//! Hand-backs happen only before Shopify's one-time code is spent (the exchange hands back on a
//! redirect only). Other methods hand back (Next answers 405). Redirects are `NextResponse.redirect`
//! (307); cookies are written as Next's `ResponseCookies` writes them.
use super::{admin_url, off_switch, redirect, set_param};
use crate::procs::shopify_app_install as sai;
use crate::rpc::{fallback, Out};
use crate::AppState;
use axum::extract::State;
use axum::http::{header, HeaderMap, HeaderValue, Method, Uri};
use axum::response::Response;
use chrono::{DateTime, Duration, Utc};
use serde_json::json;
use std::sync::Arc;

/// `routes.apps.page('shopify-import', 'connect')`.
const CONNECT: &str = "/apps/shopify-import/connect";
/// `INSTALL_GRANT_COOKIE` / `INSTALL_GRANT_PATH` (apps/admin/src/lib/shopify-install.ts).
const GRANT_COOKIE: &str = "shopify_install_grant";
const GRANT_PATH: &str = "/api/apps/shopify-import";
/// `GRANT_MAX_AGE`: 30 minutes, as long as the seal.
const GRANT_MAX_AGE: i64 = 30 * 60;

fn gate(method: &Method) -> Option<Response> {
    if !sai::on() {
        return Some(off_switch(sai::SWITCH));
    }
    (method != Method::GET).then(|| fallback("not GET (Next answers 405)"))
}

fn connect_page() -> Result<url::Url, Response> {
    admin_url(CONNECT).ok_or_else(|| fallback("ADMIN_URL not set on api-rs"))
}

fn with_param(mut u: url::Url, k: &str, v: &str) -> Response {
    set_param(&mut u, k, v);
    redirect(u.as_str())
}

/// JS `Date.prototype.toUTCString`.
fn utc_string(d: DateTime<Utc>) -> String {
    d.format("%a, %d %b %Y %H:%M:%S GMT").to_string()
}

/// `stringifyCookie(normalizeCookie(...))` for the grant: Path, Expires, Max-Age, Secure, HttpOnly,
/// SameSite, in that order; the value `encodeURIComponent`d.
fn grant_cookie(value: &str, secure: bool, now: DateTime<Utc>) -> String {
    let expires = utc_string(now + Duration::seconds(GRANT_MAX_AGE));
    let secure = if secure { "; Secure" } else { "" };
    format!(
        "{GRANT_COOKIE}={}; Path={GRANT_PATH}; Expires={expires}; Max-Age={GRANT_MAX_AGE}{secure}; HttpOnly; SameSite=lax",
        crate::ba::cookies::encode_uri_component(value)
    )
}

/// `res.cookies.delete({ name, path })`: an empty value that expired at the epoch.
fn grant_cookie_deleted() -> String {
    format!("{GRANT_COOKIE}=; Path={GRANT_PATH}; Expires=Thu, 01 Jan 1970 00:00:00 GMT")
}

fn with_cookie(mut r: Response, cookie: &str) -> Response {
    match HeaderValue::from_str(cookie) {
        Ok(v) => {
            r.headers_mut().append(header::SET_COOKIE, v);
            r
        }
        Err(_) => fallback("cookie is not a header value"),
    }
}

/// `GET /api/apps/shopify-import/launch`.
pub async fn launch(State(st): State<Arc<AppState>>, method: Method, uri: Uri) -> Response {
    if let Some(r) = gate(&method) {
        return r;
    }
    let back = match connect_page() {
        Ok(u) => u,
        Err(r) => return r,
    };
    let Some((client_id, client_secret)) = sai::app() else { return redirect(back.as_str()) };
    let Some(secret) = st.keys.current.clone() else { return fallback("no SETTINGS_SECRET on api-rs") };
    let admin = match sai::admin() {
        Ok(a) => a,
        Err(_) => return fallback("ADMIN_URL (TS validates)"),
    };
    let pairs = sai::parse_query(uri.query().unwrap_or(""));
    match sai::launch_url(&client_id, &client_secret, &pairs, &admin, &secret) {
        Ok(Some(u)) => redirect(&u),
        Ok(None) => redirect(back.as_str()),
        Err(o) => fallback(&reason(&o)),
    }
}

fn reason(o: &Out) -> String {
    match o {
        Out::Fallback(r) => r.clone(),
        _ => "unexpected answer".into(),
    }
}

/// Better Auth's cookie cache, which `getSession` may answer from after the row is gone.
fn has_session_cache(headers: &HeaderMap) -> bool {
    ["better-auth.session_data", "__Secure-better-auth.session_data"].iter().any(|n| crate::auth::cookie(headers, n).is_some())
}

/// `GET /api/apps/shopify-import/oauth/callback`.
pub async fn callback(State(st): State<Arc<AppState>>, method: Method, uri: Uri, headers: HeaderMap) -> Response {
    if let Some(r) = gate(&method) {
        return r;
    }
    let back = match connect_page() {
        Ok(u) => u,
        Err(r) => return r,
    };
    let pairs = sai::parse_query(uri.query().unwrap_or(""));
    let filled = |k: &str| sai::get(&pairs, k).is_some_and(|v| !v.is_empty());
    if !filled("code") || !filled("state") {
        return with_param(back, "connect", "cancelled");
    }
    // `getSession()` reads the Better Auth cookie only; api-rs's resolver also takes the app's
    // bearer token, so a request carrying one stays on TS.
    if headers.contains_key(header::AUTHORIZATION) {
        return fallback("Authorization header (TS's getSession reads only the cookie)");
    }
    let signed_in = {
        let client = match st.pool.get().await {
            Ok(c) => c,
            Err(e) => return fallback(&format!("pool: {e}")),
        };
        match crate::auth::session(&client, &headers, &st.secret, Utc::now()).await {
            Ok(_) => true,
            Err(Out::Err(_)) if has_session_cache(&headers) => return fallback("no session row but a cookie cache (TS may still answer from it)"),
            Err(Out::Err(_)) => false,
            Err(o) => return fallback(&reason(&o)),
        }
    };
    if !signed_in {
        return hold_for_sign_in(&st, &pairs, back).await;
    }
    let out = crate::run(&st, "shopifyImport.completeAppInstall", &headers, json!({ "callback": sai::serialize_query(&pairs) })).await;
    match out {
        Out::Ok(_) => with_param(back, "connect", "connected"),
        Out::Err(_) => with_param(back, "connect", "failed"),
        Out::Fallback(r) => fallback(&r),
    }
}

/// `holdForSignIn(query, back)`: only an install Shopify started (no store in the state).
async fn hold_for_sign_in(st: &AppState, pairs: &[(String, String)], back: url::Url) -> Response {
    let failed = |b: url::Url| with_param(b, "connect", "failed");
    let Some((client_id, client_secret)) = sai::app() else { return failed(back) };
    let Some(secret) = st.keys.current.clone() else { return fallback("no SETTINGS_SECRET on api-rs") };
    let (state, code) = match sai::check_install_callback(pairs, &client_secret, &secret, Utc::now().timestamp_millis()) {
        Ok(Ok(x)) => x,
        Ok(Err(_)) => return failed(back),
        Err(o) => return fallback(&reason(&o)),
    };
    if state.store_id != sai::LAUNCH_STORE {
        return failed(back);
    }
    let Some(mut login) = admin_url("/login") else { return fallback("ADMIN_URL not set on api-rs") };
    let token = match sai::exchange_install_code(&sai::exchange_base(&state.shop), &client_id, &client_secret, &code).await {
        Ok(t) => t,
        Err(sai::ExFail::Back(why)) => return fallback(why),
        Err(_) => return failed(back),
    };
    // The code is spent from here: no hand-back.
    set_param(&mut login, "next", &format!("{GRANT_PATH}/oauth/claim"));
    let now = Utc::now();
    let seal = sai::seal_install_grant(&state.shop, &token, &secret, now.timestamp_millis());
    let cookie = grant_cookie(&seal, login.scheme() == "https", now);
    let r = redirect(login.as_str());
    if !r.status().is_redirection() {
        return failed(back);
    }
    match HeaderValue::from_str(&cookie) {
        Ok(v) => {
            let mut r = r;
            r.headers_mut().append(header::SET_COOKIE, v);
            r
        }
        Err(_) => failed(back),
    }
}

/// `req.headers.get('cookie')?.split(/;\s*/).find(c => c.startsWith('shopify_install_grant='))`.
/// Err hands back (a header `Headers.get` would join, or one that is not text).
fn grant_of(headers: &HeaderMap) -> Result<Option<String>, &'static str> {
    let mut all = headers.get_all(header::COOKIE).iter();
    let Some(first) = all.next() else { return Ok(None) };
    if all.next().is_some() {
        return Err("several cookie headers (Headers.get joins them with a comma)");
    }
    let text = first.to_str().map_err(|_| "cookie header is not visible ASCII")?;
    let split = regex::Regex::new(r";[\t\n\x0B\x0C\r ]*").expect("static regex");
    let prefix = format!("{GRANT_COOKIE}=");
    let found = split.split(text).find(|c| c.starts_with(&prefix)).map(|c| c[prefix.len()..].to_string());
    Ok(found)
}

/// `GET /api/apps/shopify-import/oauth/claim`.
pub async fn claim(State(st): State<Arc<AppState>>, method: Method, headers: HeaderMap) -> Response {
    if let Some(r) = gate(&method) {
        return r;
    }
    let back = match connect_page() {
        Ok(u) => u,
        Err(r) => return r,
    };
    let grant = match grant_of(&headers) {
        Ok(g) => g,
        Err(why) => return fallback(why),
    };
    let Some(grant) = grant.filter(|g| !g.is_empty()) else { return redirect(back.as_str()) };
    let result = match super::uploads::decode_uri_component(&grant) {
        // `decodeURIComponent` throws inside the try: failed.
        None => "failed",
        Some(g) => match crate::run(&st, "shopifyImport.claimAppInstall", &headers, json!({ "grant": g })).await {
            Out::Ok(_) => "connected",
            Out::Err(_) => "failed",
            Out::Fallback(r) => return fallback(&r),
        },
    };
    with_cookie(with_param(back, "connect", result), &grant_cookie_deleted())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut m = HeaderMap::new();
        for (k, v) in pairs {
            m.append(axum::http::HeaderName::from_bytes(k.as_bytes()).unwrap(), HeaderValue::from_str(v).unwrap());
        }
        m
    }

    #[test]
    fn cookies_like_next() {
        let now = DateTime::parse_from_rfc3339("2027-01-02T10:00:00Z").unwrap().with_timezone(&Utc);
        assert_eq!(
            grant_cookie("v2.k.n.t.c", true, now),
            "shopify_install_grant=v2.k.n.t.c; Path=/api/apps/shopify-import; Expires=Sat, 02 Jan 2027 10:30:00 GMT; Max-Age=1800; Secure; HttpOnly; SameSite=lax"
        );
        assert_eq!(
            grant_cookie("a+b/c", false, now),
            "shopify_install_grant=a%2Bb%2Fc; Path=/api/apps/shopify-import; Expires=Sat, 02 Jan 2027 10:30:00 GMT; Max-Age=1800; HttpOnly; SameSite=lax"
        );
        assert_eq!(grant_cookie_deleted(), "shopify_install_grant=; Path=/api/apps/shopify-import; Expires=Thu, 01 Jan 1970 00:00:00 GMT");
    }

    #[test]
    fn grant_from_the_cookie_header() {
        assert_eq!(grant_of(&h(&[])).unwrap(), None);
        assert_eq!(grant_of(&h(&[("cookie", "a=1; shopify_install_grant=v2.x%2Ey; b=2")])).unwrap().as_deref(), Some("v2.x%2Ey"));
        assert_eq!(grant_of(&h(&[("cookie", "a=1;shopify_install_grant=z")])).unwrap().as_deref(), Some("z"));
        // A name that only ends with ours, and a missing one.
        assert_eq!(grant_of(&h(&[("cookie", "xshopify_install_grant=z")])).unwrap(), None);
        // The first match wins, like `Array.find`.
        assert_eq!(grant_of(&h(&[("cookie", "shopify_install_grant=1; shopify_install_grant=2")])).unwrap().as_deref(), Some("1"));
        assert!(grant_of(&h(&[("cookie", "a=1"), ("cookie", "shopify_install_grant=z")])).is_err());
    }

    #[test]
    fn utc_string_like_js() {
        let d = DateTime::parse_from_rfc3339("2027-03-07T04:05:06Z").unwrap().with_timezone(&Utc);
        assert_eq!(utc_string(d), "Sun, 07 Mar 2027 04:05:06 GMT");
    }
}
