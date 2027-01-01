//! `GET /api/platform/meta/deletion?code=…` (`apps/admin/src/app/api/platform/meta/deletion/route.ts`):
//! the status page Meta links a person to after asking for their data to be deleted. A code we
//! signed (`deletionCode` in `packages/core/src/platform-apps/meta-callbacks.ts`) reads as done;
//! anything else is 404. No database. The check is `isDeletionCode` byte for byte: split at the
//! first `-`, HMAC-SHA256 keyed `meta-deletion:<SETTINGS_SECRET>` over the body, base64url, first
//! 16 characters, compared in constant time. Without `SETTINGS_SECRET` on api-rs: hand back.
use super::{enabled, off, query_get};
use crate::AppState;
use axum::extract::State;
use axum::http::{HeaderValue, StatusCode, Uri};
use axum::response::Response;
use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use std::sync::Arc;
use subtle::ConstantTimeEq;

pub async fn get(State(st): State<Arc<AppState>>, uri: Uri) -> Response {
    if !enabled("meta-deletion") {
        return off("meta-deletion");
    }
    let Some(secret) = st.keys.current.as_deref() else {
        return crate::rpc::fallback("SETTINGS_SECRET not set on api-rs");
    };
    let code = query_get(uri.query(), "code").unwrap_or_default();
    answer(&code, secret)
}

fn answer(code: &str, secret: &str) -> Response {
    // `code.length < 100`: UTF-16 code units.
    let known = code.encode_utf16().count() < 100 && is_deletion_code(code, secret);
    let body = if known {
        format!("Deletion request {code}: completed. The Facebook access and catalog records this platform held for you have been removed.")
    } else {
        "We do not recognise this deletion request code.".to_string()
    };
    let mut r = Response::new(axum::body::Body::from(body));
    *r.status_mut() = if known { StatusCode::OK } else { StatusCode::NOT_FOUND };
    let h = r.headers_mut();
    h.insert("content-type", HeaderValue::from_static("text/plain; charset=utf-8"));
    h.insert("cache-control", HeaderValue::from_static("no-store"));
    h.insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

/// `codeMac(body, secret)`.
fn code_mac(body: &str, secret: &str) -> String {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(format!("meta-deletion:{secret}").as_bytes()).expect("hmac key");
    m.update(body.as_bytes());
    let full = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(m.finalize().into_bytes());
    full[..16].to_string()
}

/// `isDeletionCode(code, secret)`.
fn is_deletion_code(code: &str, secret: &str) -> bool {
    // `indexOf('-') > 0`: a code starting with '-' has no body.
    let Some(cut) = code.find('-').filter(|&c| c > 0) else { return false };
    let (body, mac) = (&code[..cut], &code[cut + 1..]);
    if body.is_empty() || mac.is_empty() {
        return false;
    }
    let expected = code_mac(body, secret);
    // `Buffer.from(mac)` (UTF-8) against the expected; lengths first, then timingSafeEqual.
    mac.len() == expected.len() && bool::from(mac.as_bytes().ct_eq(expected.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "dev-only-settings-secret";

    /// `deletionCode` for a fixed body.
    fn signed(body: &str) -> String {
        format!("{body}-{}", code_mac(body, SECRET))
    }

    async fn read(r: Response) -> (u16, String) {
        let s = r.status().as_u16();
        let b = axum::body::to_bytes(r.into_body(), usize::MAX).await.unwrap();
        (s, String::from_utf8(b.to_vec()).unwrap())
    }

    #[test]
    fn mac_matches_node() {
        // createHmac('sha256', 'meta-deletion:dev-only-settings-secret').update('m4x1abcd1234')
        //   .digest('base64url').slice(0, 16), computed with Bun (node:crypto).
        assert_eq!(code_mac("m4x1abcd1234", SECRET), "O6Qhjbj7YBYBnrGq");
    }

    #[tokio::test]
    async fn known_and_unknown() {
        let code = signed("m4x1abcd1234");
        let r = answer(&code, SECRET);
        assert_eq!(r.headers()["content-type"], "text/plain; charset=utf-8");
        assert_eq!(r.headers()["cache-control"], "no-store");
        let (s, b) = read(r).await;
        assert_eq!(s, 200);
        assert_eq!(b, format!("Deletion request {code}: completed. The Facebook access and catalog records this platform held for you have been removed."));
        for bad in ["", "-abc", "m4x1abcd1234-", "m4x1abcd1234", &format!("{code}x"), &signed("other").replace("other", "m4x1abcd1234")] {
            let (s, b) = read(answer(bad, SECRET)).await;
            assert_eq!((s, b.as_str()), (404, "We do not recognise this deletion request code."), "{bad}");
        }
        // Another secret does not recognise it.
        assert_eq!(answer(&code, "another-secret-value").status().as_u16(), 404);
        // 100 UTF-16 units or more: refused before the check.
        let long = signed(&"a".repeat(83));
        assert_eq!(long.encode_utf16().count(), 100);
        assert_eq!(answer(&long, SECRET).status().as_u16(), 404);
        let short = signed(&"a".repeat(82));
        assert_eq!(answer(&short, SECRET).status().as_u16(), 200);
    }
}
