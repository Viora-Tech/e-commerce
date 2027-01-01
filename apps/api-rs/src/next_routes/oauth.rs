//! The OAuth callbacks that only finish a procedure already ported to Rust:
//!
//! - `GET /api/apps/google-search-console/oauth/callback`
//!   (`apps/admin/src/app/api/apps/google-search-console/oauth/callback/route.ts`):
//!   `searchConsole.connectComplete` (`procs/search_console.rs`), then the app's Settings with
//!   `connect=cancelled|connected|failed`.
//! - `GET /api/apps/razorpay/oauth/callback` (`apps/admin/src/app/api/apps/razorpay/oauth/callback/route.ts`):
//!   `payments.razorpayOAuthComplete` (`procs/pay_oauth.rs` + `procs/pay_rzp.rs`), then
//!   Settings → Payments with `connect=cancelled|razorpay|razorpay-webhook|failed`.
//!
//! The state check (signed, this store's, fresh), the code exchange request and the saved rows are
//! the procedures' own: the same code `/api/rpc` runs, through `crate::run` (session, membership,
//! permission, approval queue, store transaction). A procedure hand-back hands the whole route
//! back to TS. Not here: `/api/channels/{provider}/callback` (Meta/Google sales channels and Meta
//! ads: discovery, catalogs and the first-sync queue are not in Rust yet).
use super::{admin_url, enabled, off, query_get, redirect, set_param};
use crate::rpc::{Out, V};
use crate::AppState;
use axum::extract::State;
use axum::http::{HeaderMap, Uri};
use axum::response::Response;
use std::sync::Arc;

/// `SEARCH_CONSOLE_APP_ID` → `routes.apps.settings(id)`.
const GSC_SETTINGS: &str = "/apps/google-search-console/settings";
const PAYMENTS: &str = "/settings/payments";

pub async fn search_console(State(st): State<Arc<AppState>>, uri: Uri, headers: HeaderMap) -> Response {
    if !enabled("oauth") {
        return off("oauth");
    }
    let Some(mut back) = admin_url(GSC_SETTINGS) else { return crate::rpc::fallback("ADMIN_URL not set on api-rs") };
    let Some((code, state)) = code_and_state(&uri) else {
        set_param(&mut back, "connect", "cancelled");
        return redirect(back.as_str());
    };
    let out = crate::run(&st, "searchConsole.connectComplete", &headers, serde_json::json!({ "code": code, "state": state })).await;
    let Some(result) = search_console_result(&out) else {
        return crate::rpc::fallback(&reason(&out));
    };
    set_param(&mut back, "connect", result);
    redirect(back.as_str())
}

pub async fn razorpay(State(st): State<Arc<AppState>>, uri: Uri, headers: HeaderMap) -> Response {
    if !enabled("oauth") {
        return off("oauth");
    }
    let Some(mut back) = admin_url(PAYMENTS) else { return crate::rpc::fallback("ADMIN_URL not set on api-rs") };
    let Some((code, state)) = code_and_state(&uri) else {
        set_param(&mut back, "connect", "cancelled");
        return redirect(back.as_str());
    };
    let out = crate::run(&st, "payments.razorpayOAuthComplete", &headers, serde_json::json!({ "code": code, "state": state })).await;
    let Some(result) = razorpay_result(&out) else {
        return crate::rpc::fallback(&reason(&out));
    };
    set_param(&mut back, "connect", result);
    redirect(back.as_str())
}

/// `code` and `state` from the query, both non-empty (`!code || !state` is "cancelled").
fn code_and_state(uri: &Uri) -> Option<(String, String)> {
    let code = query_get(uri.query(), "code").filter(|c| !c.is_empty())?;
    let state = query_get(uri.query(), "state").filter(|s| !s.is_empty())?;
    Some((code, state))
}

fn reason(out: &Out) -> String {
    match out {
        Out::Fallback(r) => r.clone(),
        _ => "unexpected".into(),
    }
}

/// None: hand back. Any thrown error (refusal, sign-in, permission) is "failed", like the
/// route's bare `catch`.
fn search_console_result(out: &Out) -> Option<&'static str> {
    match out {
        Out::Fallback(_) => None,
        Out::Ok(_) => Some("connected"),
        Out::Err(_) => Some("failed"),
    }
}

/// `result.webhook === 'registered' ? 'razorpay' : 'razorpay-webhook'`.
fn razorpay_result(out: &Out) -> Option<&'static str> {
    match out {
        Out::Fallback(_) => None,
        Out::Ok(v) => Some(if field(v, "webhook").as_deref() == Some("registered") { "razorpay" } else { "razorpay-webhook" }),
        Out::Err(_) => Some("failed"),
    }
}

/// A text field of an object output, whichever way the procedure built it.
fn field(v: &V, key: &str) -> Option<String> {
    match v {
        V::O(pairs) => pairs.iter().find(|(k, _)| k == key).and_then(|(_, v)| match v {
            V::S(s) => Some(s.clone()),
            V::J(serde_json::Value::String(s)) => Some(s.clone()),
            _ => None,
        }),
        V::J(j) => j.get(key).and_then(|x| x.as_str()).map(str::to_string),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rpc::RpcError;

    #[test]
    fn code_and_state_need_both() {
        let u: Uri = "/cb?code=abc&state=s.t".parse().unwrap();
        assert_eq!(code_and_state(&u), Some(("abc".into(), "s.t".into())));
        assert_eq!(code_and_state(&"/cb?state=s".parse().unwrap()), None);
        assert_eq!(code_and_state(&"/cb?code=&state=s".parse().unwrap()), None);
        assert_eq!(code_and_state(&"/cb?error=access_denied&state=s".parse().unwrap()), None);
        assert_eq!(code_and_state(&"/cb".parse().unwrap()), None);
    }

    #[test]
    fn outcomes() {
        let err = || Out::Err(RpcError::new("BAD_REQUEST", 400, "This link has expired. Try Connect again."));
        assert_eq!(search_console_result(&Out::Ok(V::Null)), Some("connected"));
        assert_eq!(search_console_result(&err()), Some("failed"));
        assert_eq!(search_console_result(&Out::Err(RpcError::unauthorized("Sign in required"))), Some("failed"));
        assert_eq!(search_console_result(&Out::Fallback("session refresh due".into())), None);
        let ok = |w: &str| Out::Ok(V::obj().set("webhook", V::S(w.into())).build());
        assert_eq!(razorpay_result(&ok("registered")), Some("razorpay"));
        assert_eq!(razorpay_result(&ok("failed")), Some("razorpay-webhook"));
        assert_eq!(razorpay_result(&Out::Ok(V::J(serde_json::json!({ "webhook": "registered" })))), Some("razorpay"));
        assert_eq!(razorpay_result(&Out::Ok(V::J(serde_json::json!({})))), Some("razorpay-webhook"));
        assert_eq!(razorpay_result(&err()), Some("failed"));
        assert_eq!(razorpay_result(&Out::Fallback("x".into())), None);
    }

    #[tokio::test]
    async fn redirect_shape() {
        let mut u = url::Url::parse("https://admin.example.test").unwrap().join(GSC_SETTINGS).unwrap();
        set_param(&mut u, "connect", "connected");
        let r = redirect(u.as_str());
        assert_eq!(r.status().as_u16(), 307);
        assert_eq!(r.headers()["location"], "https://admin.example.test/apps/google-search-console/settings?connect=connected");
        let b = axum::body::to_bytes(r.into_body(), usize::MAX).await.unwrap();
        assert!(b.is_empty());
    }
}
