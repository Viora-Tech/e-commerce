//! Merchant sign-in (`/api/auth/*`) in Rust, compatible with Better Auth 1.7.14
//! (`packages/auth/src/merchant.ts` → `createMerchantAuth`). Same tables (`user`, `session`,
//! `verification`, `passkey`, `member`, `organization`), the same signed
//! `better-auth.session_token` cookie and the same `session_data` cookie cache, so a session
//! made by TS works here and one made here works in TS, and both can run during the move.
//!
//! Answered here (see `docs/auth-port.md`): get-session, sign-out, sending and checking the
//! sign-in code, organization/list, organization/set-active, passkeys (list, rename, delete, both
//! ceremonies), Google sign-in, and the app-store reviewer's password sign-in; plus the step-up
//! procedures (`reauth.*`, oRPC) in `stepup.rs`. Anything else answers `501 x-api-rs: fallback`
//! before it writes anything, and the caller sends the same request to TS.
//!
//! Order of checks, like Better Auth: rate limit → origin check (POST with a cookie, or a
//! sign-in form) → callback URLs → body shape (anything Zod would refuse is a fallback) →
//! session middleware → handler.
pub mod account_more;
mod cbor;
pub(crate) mod cookies;
pub mod devotp;
mod google;
pub mod invites;
pub(crate) mod limit;
pub mod mail;
pub mod oauth_consent;
pub mod onboarding;
pub mod people;
pub mod people_auth;
mod routes;
pub mod stepup;
mod store;
mod webauthn;

use axum::{
    body::Bytes,
    extract::{Path, RawQuery, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode},
    response::Response,
};
use serde_json::{json, Value};
use std::sync::{Arc, OnceLock};
use std::time::Instant;

use crate::AppState;

/// `createMerchantAuth` settings, from the same env the admin reads.
pub struct Config {
    /// `ADMIN_URL` without a trailing slash (Better Auth `baseURL`).
    pub base_url: String,
    /// `${ADMIN_URL}/api/auth` (`ctx.context.baseURL`: the Google redirect, the error page).
    pub auth_base: String,
    /// `ADMIN_URL`'s origin: the pinned passkey origin.
    pub origin: String,
    /// `https://` base URL: cookies carry the `__Secure-` prefix and `Secure`.
    pub secure: bool,
    /// The base URL's origin plus `AUTH_TRUSTED_ORIGINS` (comma separated, exact origins).
    pub trusted: Vec<String>,
    /// Passkey relying party: the admin's host name and the brand name (`PASSKEY_RP_NAME`,
    /// `siteConfig.brand.name`; unset: register options fall back to TS).
    pub rp_id: String,
    pub rp_name: Option<String>,
    /// `REVIEWER_LOGIN_EMAIL` (lowercased) and `REVIEWER_LOGIN_PASSWORD`, both or neither.
    pub reviewer: Option<(String, String)>,
    /// `TRUSTED_PROXY=cloudflare`: `cf-connecting-ip` is the client IP (session IP, rate limits).
    pub cloudflare: bool,
    /// Better Auth's own rate limiter is on in production only.
    pub rate_limit: bool,
    /// `MERCHANT_GOOGLE_CLIENT_ID` / `_SECRET`, both or neither (`merchantGoogleSignIn`).
    pub google: Option<(String, String)>,
}

static CONFIG: OnceLock<Option<Config>> = OnceLock::new();

/// The session cookie's name for this admin (`__Secure-better-auth.session_token` on https).
pub fn session_cookie_name() -> Option<String> {
    config().map(|c| cookies::name(c, cookies::SESSION_TOKEN))
}

pub fn config() -> Option<&'static Config> {
    CONFIG
        .get_or_init(|| {
            let base = std::env::var("ADMIN_URL").ok().filter(|s| !s.trim().is_empty())?;
            let base = base.trim().trim_end_matches('/').to_string();
            let url = url::Url::parse(&base).ok()?;
            let origin = url.origin().ascii_serialization();
            let mut trusted = vec![origin.clone()];
            for o in std::env::var("AUTH_TRUSTED_ORIGINS").unwrap_or_default().split(',') {
                let o = o.trim();
                if !o.is_empty() && !trusted.iter().any(|t| t == o) {
                    trusted.push(o.to_string());
                }
            }
            let reviewer = match (std::env::var("REVIEWER_LOGIN_EMAIL"), std::env::var("REVIEWER_LOGIN_PASSWORD")) {
                (Ok(e), Ok(p)) if !e.trim().is_empty() && p.chars().count() >= 20 => Some((e.trim().to_lowercase(), p)),
                _ => None,
            };
            let env = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
            let google = match (env("MERCHANT_GOOGLE_CLIENT_ID"), env("MERCHANT_GOOGLE_CLIENT_SECRET")) {
                (Some(id), Some(secret)) => Some((id, secret)),
                _ => None,
            };
            let production = std::env::var("NODE_ENV").map(|v| v == "production").unwrap_or(false);
            Some(Config {
                auth_base: format!("{base}/api/auth"),
                base_url: base.clone(),
                origin,
                google,
                secure: base.starts_with("https://"),
                rp_id: url.host_str().unwrap_or("localhost").to_string(),
                rp_name: std::env::var("PASSKEY_RP_NAME").ok().filter(|s| !s.is_empty()),
                trusted,
                reviewer,
                cloudflare: std::env::var("TRUSTED_PROXY").map(|v| v.trim().eq_ignore_ascii_case("cloudflare")).unwrap_or(false),
                rate_limit: production,
            })
        })
        .as_ref()
}

/// One answer: status, JSON body (or none), Set-Cookie lines in order, extra headers.
pub struct Reply {
    pub status: u16,
    /// `None`: an empty body (Better Auth's bare `new APIError(status)`).
    pub body: Option<Value>,
    pub cookies: Vec<String>,
    pub headers: Vec<(&'static str, String)>,
    /// better-call's own router 404 (`new Response(null)`): no content-type.
    pub bare: bool,
}

impl Reply {
    pub fn new() -> Self {
        Reply { status: 200, body: Some(Value::Null), cookies: Vec::new(), headers: Vec::new(), bare: false }
    }
    pub fn json(mut self, v: Value) -> Self {
        self.body = Some(v);
        self
    }
    /// `APIError.from(status, { code, message })`: `{"message","code"}`.
    pub fn error(mut self, status: u16, code: &str, message: &str) -> Self {
        self.status = status;
        self.body = Some(json!({ "message": message, "code": code }));
        self
    }
    /// `ctx.redirect(url)`: 302 with `Location` and no body.
    pub fn redirect(mut self, url: &str) -> Self {
        self.status = 302;
        self.body = None;
        self.headers.push(("location", url.to_string()));
        self
    }
    /// A Set-Cookie line, after dropping earlier ones for the same cookie (`removeSetCookieEntries`).
    pub fn replace_cookie(&mut self, name: &str, line: String) {
        let exact = format!("{name}=");
        let chunk = format!("{name}.");
        self.cookies.retain(|c| !c.starts_with(&exact) && !c.starts_with(&chunk));
        self.cookies.push(line);
    }
}

/// What a handler gets: the parsed request.
pub struct Req {
    pub method: Method,
    pub path: String,
    pub query: Vec<(String, String)>,
    pub headers: HeaderMap,
    pub body: Option<Value>,
    pub cookies: Vec<(String, String)>,
}

impl Req {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|v| v.to_str().ok())
    }
    pub fn cookie(&self, name: &str) -> Option<&str> {
        self.cookies.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
    pub fn query(&self, name: &str) -> Option<&str> {
        self.query.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
}

/// A handler's outcome: an answer, or "TS answers this one" (nothing was written).
pub enum Out {
    Done(Reply),
    Fallback(String),
    /// A fallback after the admin route's limits were counted in Rust (`x-api-rs-limits: counted`).
    Counted(String),
}

pub fn fallback(reason: impl Into<String>) -> Out {
    Out::Fallback(reason.into())
}

/// One HTTP client for the process (Google's token endpoint, SES, Resend).
pub fn http() -> &'static reqwest::Client {
    static HTTP: OnceLock<reqwest::Client> = OnceLock::new();
    HTTP.get_or_init(|| {
        reqwest::Client::builder()
            // `fetchRefusingRedirects`: a token endpoint that redirects is an error.
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .unwrap_or_default()
    })
}

/// `GET|POST /api/auth/<rest>`.
pub async fn handle(
    State(st): State<Arc<AppState>>,
    method: Method,
    Path(rest): Path<String>,
    RawQuery(raw): RawQuery,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let started = Instant::now();
    let path = format!("/{}", rest.trim_start_matches('/'));
    let out = match config() {
        None => fallback("ADMIN_URL not set"),
        Some(cfg) => dispatch(&st, cfg, method, path.clone(), raw, headers, body).await,
    };
    let tag = match &out {
        Out::Done(r) => r.status.to_string(),
        Out::Fallback(r) | Out::Counted(r) => format!("fallback ({r})"),
    };
    println!("auth {path} {tag} {:.1}ms", started.elapsed().as_secs_f64() * 1000.0);
    match out {
        Out::Fallback(r) => crate::rpc::fallback(&r),
        Out::Counted(r) => {
            let mut res = crate::rpc::fallback(&r);
            res.headers_mut().insert("x-api-rs-limits", HeaderValue::from_static("counted"));
            res
        }
        Out::Done(r) => into_response(r),
    }
}

async fn dispatch(
    st: &AppState,
    cfg: &Config,
    method: Method,
    path: String,
    raw: Option<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Out {
    // better-call 404s a trailing slash (routes.rs answers that); anything odder goes to TS.
    if path.contains("//") || path.contains("..") || path.contains('%') {
        return fallback("unusual path");
    }
    let query = parse_query(raw.as_deref().unwrap_or(""));
    let body = if method == Method::POST {
        if body.is_empty() {
            None
        } else {
            match serde_json::from_slice::<Value>(&body) {
                Ok(v) => Some(v),
                Err(_) => return fallback("body is not JSON"),
            }
        }
    } else {
        None
    };
    let cookies = cookies::parse(&headers);
    let req = Req { method, path, query, headers, body, cookies };
    routes::route(st, cfg, &req).await
}

fn parse_query(q: &str) -> Vec<(String, String)> {
    let dec = |s: &str| percent_encoding::percent_decode_str(&s.replace('+', " ")).decode_utf8_lossy().into_owned();
    q.split('&')
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            (dec(k), dec(v))
        })
        .collect()
}

fn into_response(r: Reply) -> Response {
    // better-call labels every answer JSON, an empty body or a redirect too.
    let (bytes, ctype) = match &r.body {
        None if r.bare => (Vec::new(), None),
        None => (Vec::new(), Some("application/json")),
        Some(v) => (serde_json::to_vec(v).unwrap_or_else(|_| b"null".to_vec()), Some("application/json")),
    };
    let mut res = Response::new(axum::body::Body::from(bytes));
    *res.status_mut() = StatusCode::from_u16(r.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let h = res.headers_mut();
    if let Some(c) = ctype {
        h.insert(axum::http::header::CONTENT_TYPE, HeaderValue::from_static(c));
    }
    for (k, v) in &r.headers {
        if let Ok(v) = HeaderValue::from_str(v) {
            h.insert(*k, v);
        }
    }
    for c in &r.cookies {
        if let Ok(v) = HeaderValue::from_str(c) {
            h.append(axum::http::header::SET_COOKIE, v);
        }
    }
    h.insert("x-api-rs", HeaderValue::from_static("1"));
    res
}
