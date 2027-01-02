//! The admin's plain Next route handlers (not oRPC) that api-rs can answer, each **off** until
//! its group is named in `API_RS_ROUTES` (comma-separated, on api-rs):
//!
//! | Group | Routes | TS |
//! | --- | --- | --- |
//! | `label` | `GET /api/shipments/{id}/label` | `apps/admin/src/app/api/shipments/[id]/label/route.ts` |
//! | `oauth` | `GET /api/apps/google-search-console/oauth/callback`, `GET /api/apps/razorpay/oauth/callback` | `apps/admin/src/app/api/apps/*/oauth/callback/route.ts` |
//! | `meta-deletion` | `GET /api/platform/meta/deletion` | `apps/admin/src/app/api/platform/meta/deletion/route.ts` |
//! | `uploads` | `PUT /api/uploads`, `GET /uploads/{*key}` | `apps/admin/src/app/api/uploads/route.ts`, `apps/admin/src/app/uploads/[...key]/route.ts` |
//! | `mcp` | `/api/mcp/{store}`: transport, auth, lists, catalogue tools, ported reads (`mcp.rs`, `mcp.json`); the two `/.well-known/oauth-*` metadata documents | `apps/admin/src/app/api/mcp/[store]/route.ts`, `apps/admin/src/app/.well-known/*/route.ts` |
//! | `v1-read` | `POST /api/v1/{*rest}`, the reads only (`v1.rs`, `v1_list.rs`) | `apps/admin/src/app/api/v1/[[...rest]]/route.ts` |
//! | `autopay` | `POST /api/billing/autopay-webhook` (`autopay.rs`, the work in `procs/billing2/autopay_hook.rs`) | `apps/admin/src/app/api/billing/autopay-webhook/route.ts` |
//! | `v1-write` | `/api/v1/{*rest}`: `apiTokenRefusal`'s 403s and the ported changes (`V1_WRITES`) | the same route |
//! | `channels` | `GET /api/channels/{provider}/callback`: every outcome before the partner call (`channels.rs`) | `apps/admin/src/app/api/channels/[provider]/callback/route.ts` |
//! | `github-webhook` | `POST /api/github/webhook`: signature, rate limit and seen ids in Redis, replies and status moves that need no outside call (`github.rs`) | `apps/admin/src/app/api/github/webhook/route.ts` |
//!
//!
//! The sensitive routes have their own switch each (exactly `1` turns it on; `API_RS_ROUTES=all`
//! does not): `RS_ADMIN_OAUTH` (`admin_oauth.rs`: `/api/oauth/register`, `/token`, `/revoke`),
//! `RS_ADMIN_MCP_DOWNLOAD` (`mcp_download.rs`: `GET /api/mcp/{store}/download`),
//! `RS_ADMIN_SHOPIFY_INSTALL` (`shopify_install.rs`: the Shopify app's launch, callback and claim routes,
//! plus the `completeAppInstall` / `claimAppInstall` procedures in `procs/shopify_app_install.rs`)),
//! `RS_ADMIN_API_WRITES` (`v1.rs`: MCP `runAction` writes and the listed reads api-rs files as writes;
//! `RS_ADMIN_API_WRITES_AREAS` narrows it to some MCP & API areas, e.g. `content,marketing`).
//!
//! A group that is off, and any request Rust cannot answer exactly like TS, gets the usual
//! hand-back (`501`, `x-api-rs: fallback`): the admin-spa server (`apps/admin-spa/scripts/serve.ts`)
//! replays it on the Next admin with the same body, and nothing was done here.
pub mod admin_oauth;
pub mod autopay;
pub mod channels;
pub mod github;
pub mod label;
pub mod mcp;
pub mod mcp_download;
pub mod meta_deletion;
pub mod oauth;
pub mod shopify_install;
pub mod uploads;
pub mod v1;
pub mod v1_list;

use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;

/// Whether `group` is listed in `API_RS_ROUTES` (read on every call: cheap, and a test can set it).
pub fn enabled(group: &str) -> bool {
    listed(&std::env::var("API_RS_ROUTES").unwrap_or_default(), group)
}

fn listed(list: &str, group: &str) -> bool {
    list.split(',').map(str::trim).any(|g| g == group || g == "all")
}

/// Whether a sensitive group's own env switch is exactly `1` (read on every call).
pub fn switch(var: &str) -> bool {
    std::env::var(var).is_ok_and(|v| v == "1")
}

/// The hand-back for a sensitive group whose switch is off.
pub fn off_switch(var: &str) -> Response {
    crate::rpc::fallback(&format!("{var} is not 1"))
}

/// The hand-back for a group that is off.
pub fn off(group: &str) -> Response {
    crate::rpc::fallback(&format!("route group {group} is off (API_RS_ROUTES)"))
}

/// A plain-text answer, `content-type: text/plain;charset=UTF-8` like `new Response('...')`.
pub fn text(status: u16, body: &str) -> Response {
    let mut r = Response::new(axum::body::Body::from(body.to_string()));
    *r.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    r.headers_mut().insert("content-type", HeaderValue::from_static("text/plain;charset=UTF-8"));
    r.headers_mut().insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

/// `NextResponse.redirect(url)`: 307 with `location`, no body.
pub fn redirect(url: &str) -> Response {
    let mut r = Response::new(axum::body::Body::empty());
    *r.status_mut() = StatusCode::TEMPORARY_REDIRECT;
    match HeaderValue::from_str(url) {
        Ok(v) => {
            r.headers_mut().insert("location", v);
        }
        Err(_) => return crate::rpc::fallback("redirect address is not a header value"),
    }
    r.headers_mut().insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

/// `new URL(request.url).searchParams.get(key)`: the first value, `+` as a space, percent
/// escapes decoded (bad UTF-8 as U+FFFD), like `URLSearchParams`.
pub fn query_get(query: Option<&str>, key: &str) -> Option<String> {
    let q = query?;
    url::form_urlencoded::parse(q.as_bytes()).find(|(k, _)| k == key).map(|(_, v)| v.into_owned())
}

/// A request header as `Headers.get` reads it: every value joined with `, `.
pub fn header(headers: &HeaderMap, name: &str) -> Option<String> {
    let vals: Vec<String> = headers.get_all(name).iter().map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned()).collect();
    if vals.is_empty() {
        None
    } else {
        Some(vals.join(", "))
    }
}

/// `adminUrl(path)` in `apps/admin/src/lib/admin-origin.ts`: `new URL(path, ADMIN_URL without
/// trailing slashes)`. None (hand back) when `ADMIN_URL` is not set on api-rs or does not parse:
/// TS's own default (`http://localhost:3200`) is only right on a developer's machine.
pub fn admin_url(path: &str) -> Option<url::Url> {
    let raw = std::env::var("ADMIN_URL").ok().filter(|s| !s.trim().is_empty())?;
    let base = url::Url::parse(raw.trim_end_matches('/')).ok()?;
    base.join(path).ok()
}

/// `url.searchParams.set(key, value)` on an address with no query of its own yet.
pub fn set_param(url: &mut url::Url, key: &str, value: &str) {
    let mut pairs: Vec<(String, String)> = url.query_pairs().into_owned().collect();
    match pairs.iter().position(|(k, _)| k == key) {
        Some(i) => {
            pairs[i].1 = value.to_string();
            let mut j = 0usize;
            pairs.retain(|(k, _)| {
                let keep = k != key || j == i;
                j += 1;
                keep
            });
        }
        None => pairs.push((key.to_string(), value.to_string())),
    }
    url.query_pairs_mut().clear().extend_pairs(pairs.iter());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn groups_are_off_unless_listed() {
        assert!(!listed("", "label"));
        assert!(listed("label", "label"));
        assert!(listed(" oauth , label ", "label"));
        assert!(!listed("labels", "label"));
        assert!(listed("all", "uploads"));
    }

    #[test]
    fn query_reads_like_url_search_params() {
        assert_eq!(query_get(Some("code=a%2Bb+c&state=x"), "code").as_deref(), Some("a+b c"));
        assert_eq!(query_get(Some("code=1&code=2"), "code").as_deref(), Some("1"));
        assert_eq!(query_get(Some("state=x"), "code"), None);
        assert_eq!(query_get(None, "code"), None);
        assert_eq!(query_get(Some("code="), "code").as_deref(), Some(""));
    }

    #[test]
    fn admin_url_and_params_like_js() {
        let mut u = url::Url::parse("https://admin.example.test/").unwrap().join("/settings/payments").unwrap();
        set_param(&mut u, "connect", "razorpay-webhook");
        assert_eq!(u.as_str(), "https://admin.example.test/settings/payments?connect=razorpay-webhook");
        set_param(&mut u, "connect", "failed");
        assert_eq!(u.as_str(), "https://admin.example.test/settings/payments?connect=failed");
        // A base with its own path: an absolute path replaces it, like `new URL('/x', base)`.
        let u = url::Url::parse("https://example.test/admin").unwrap().join("/apps/a/settings").unwrap();
        assert_eq!(u.as_str(), "https://example.test/apps/a/settings");
    }
}
