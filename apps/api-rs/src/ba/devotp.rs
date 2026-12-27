//! Development-only sign-in codes, as the admin's `lib/dev-otp.ts` and `app/api/dev/otp`.
//!
//! With no platform email account (`SENDER_EMAIL_PROVIDER=dev`) TS prints the code to its log
//! and, when `DEV_LOGIN_OTP=1`, the login page reads it back from `/api/dev/otp`. The same here,
//! so the React admin can sign in against api-rs alone. Never in production: there a missing
//! email account refuses, as `mayPrintCodes()` does.
use axum::extract::Query;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

fn codes() -> &'static Mutex<HashMap<String, String>> {
    static C: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

/// `NODE_ENV === 'production'`.
pub fn production() -> bool {
    std::env::var("NODE_ENV").map(|v| v == "production").unwrap_or(false)
}

/// `mayPrintCodes()`.
pub fn may_print_codes() -> bool {
    !production()
}

/// `devOtpEnabled()`: not production and `DEV_LOGIN_OTP=1` on purpose.
fn enabled() -> bool {
    !production() && std::env::var("DEV_LOGIN_OTP").map(|v| v == "1").unwrap_or(false)
}

/// `devOtpHostAllowed(host)`.
fn host_allowed(host: Option<&str>) -> bool {
    let host = host.unwrap_or("").trim();
    if host.is_empty() {
        return false;
    }
    let name = if let Some(rest) = host.strip_prefix('[') {
        rest.split(']').next().unwrap_or("").to_lowercase()
    } else {
        host.split(':').next().unwrap_or("").to_lowercase()
    };
    if name.is_empty() {
        return false;
    }
    if ["localhost", "127.0.0.1", "::1"].contains(&name.as_str()) {
        return true;
    }
    std::env::var("DEV_OTP_ALLOWED_HOSTS")
        .unwrap_or_default()
        .split(',')
        .map(|h| h.trim().to_lowercase())
        .any(|h| !h.is_empty() && h == name)
}

/// `rememberDevOtp(email, otp)`.
pub fn remember(email: &str, otp: &str) {
    if !enabled() {
        return;
    }
    if let Ok(mut m) = codes().lock() {
        m.insert(email.trim().to_lowercase(), otp.to_string());
    }
}

/// `GET /api/dev/otp?email=`: the last printed code, or 404.
pub async fn handle(headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    let host = headers.get("host").and_then(|h| h.to_str().ok());
    if production() || !enabled() || !host_allowed(host) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let email = q.get("email").map(|e| e.trim().to_lowercase()).unwrap_or_default();
    let otp = codes().lock().ok().and_then(|m| m.get(&email).cloned());
    match otp {
        Some(otp) => ([("cache-control", "no-store")], axum::Json(serde_json::json!({ "otp": otp }))).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}
