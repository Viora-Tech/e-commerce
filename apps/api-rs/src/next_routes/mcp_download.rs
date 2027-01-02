//! `GET /api/mcp/{store}/download?t=…`, switch `RS_ADMIN_MCP_DOWNLOAD=1` (off by default: hands
//! back to the Next admin). TS: `apps/admin/src/app/api/mcp/[store]/download/route.ts` →
//! `handleMcpDownload` (packages/api/src/mcp/download-link.ts).
//!
//! The link `runAction` answered with (TS mints it; `mcp.rs` hands a file result back): base64url
//! JSON `{g,s,p,i,e}` + `.` + base64url HMAC-SHA256 keyed `mcp-download:<SETTINGS_SECRET>`,
//! compared in constant time; the Zod shape (`i` must be present) and the expiry (`e <= now`).
//! Any of those wrong → 410. Then `principalForGrant` (`v1::principal_for_grant`: revoked or
//! lapsed → none) and the address's slug → else 403; the catalogue's kind must be `read` and the
//! grant must hold the area → else 403. Then the read procedure runs as the grant (`v1::run`, no
//! headers, the read row folded like TS's `logTokenCall`) and its `File` is sent as an attachment
//! (`private, no-store`); a result that is not a file → 404 `Not a file.`.
//!
//! Handed back (nothing written, or only the folded read row TS would fold again): no
//! `SETTINGS_SECRET` on api-rs (TS has a development default), a signed body that does not decode
//! strictly (only TS or we can sign, so this never happens for a real link), grant or store ids
//! that are not uuids (TS's database throws), a store segment that is not plain, a path the
//! catalogue does not list, a procedure not ported or not a `/api/v1` read, any procedure error
//! (TS answers 404 `Not found` itself: a Rust refusal may word or order it differently), and a
//! file name TS's headers would refuse or write differently (control characters).
use super::v1;
use crate::rpc::{Out, V};
use crate::AppState;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderValue, Method, Uri};
use axum::response::Response;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::Sha256;
use std::sync::Arc;
use subtle::ConstantTimeEq;

pub const SWITCH: &str = "RS_ADMIN_MCP_DOWNLOAD";

const EXPIRED: &str = "This download link expired. Ask for the file again.";
const NO_ACCESS: &str = "This client no longer has access.";

/// What a verified link carries (the input is the procedure's, the rest ids and a path).
pub(crate) struct Link {
    pub g: String,
    pub s: String,
    pub p: String,
    pub i: Value,
}

/// `mac(body)`: base64url HMAC-SHA256 keyed `mcp-download:<secret>`.
fn mac(body: &str, secret: &str) -> String {
    let mut m = Hmac::<Sha256>::new_from_slice(format!("mcp-download:{secret}").as_bytes()).expect("hmac takes any key");
    m.update(body.as_bytes());
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(m.finalize().into_bytes())
}

/// `verify(token, now)`: Ok(None) is TS's `null` (410); Err hands back.
fn verify(token: &str, secret: &str, now_ms: i64) -> Result<Option<Link>, String> {
    // `token.split('.')`: the first two pieces, whatever follows.
    let mut parts = token.split('.');
    let body = parts.next().unwrap_or("");
    let sig = parts.next().unwrap_or("");
    if body.is_empty() || sig.is_empty() {
        return Ok(None);
    }
    let want = mac(body, secret);
    if want.len() != sig.len() || !bool::from(want.as_bytes().ct_eq(sig.as_bytes())) {
        return Ok(None);
    }
    // Signed by us or by TS: always strict base64url JSON. Anything else is TS's to read.
    let raw = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(body).map_err(|_| "signed body not strict base64url".to_string())?;
    let text = String::from_utf8(raw).map_err(|_| "signed body not UTF-8".to_string())?;
    let v: Value = serde_json::from_str(&text).map_err(|_| "signed body serde cannot read".to_string())?;
    // `Payload.safeParse`: g, s, p strings, `i` present (zod's unknown is not optional here), e a number.
    let Value::Object(o) = v else { return Ok(None) };
    let (Some(Value::String(g)), Some(Value::String(s)), Some(Value::String(p)), Some(i), Some(Value::Number(e))) = (o.get("g"), o.get("s"), o.get("p"), o.get("i"), o.get("e")) else {
        return Ok(None);
    };
    let Some(e) = e.as_f64() else { return Ok(None) };
    if e <= now_ms as f64 {
        return Ok(None);
    }
    Ok(Some(Link { g: g.clone(), s: s.clone(), p: p.clone(), i: i.clone() }))
}

/// `refuse(status, message)`: plain text, `no-store`.
fn refuse(status: u16, message: &str) -> Response {
    let mut r = super::text(status, message);
    r.headers_mut().insert("cache-control", HeaderValue::from_static("no-store"));
    r
}

fn back(why: &str) -> Response {
    crate::rpc::fallback(&format!("mcp download: {why}"))
}

/// The `content-disposition` TS writes for a file name (`"`, CR, LF dropped); None when TS's
/// headers would refuse it (a character above U+00FF: `new Response` throws inside the `try`,
/// which answers 404) — Some(Err) when Node would write it differently (hand back).
fn disposition(name: &str) -> Result<Option<HeaderValue>, String> {
    let clean: String = name.chars().filter(|c| !matches!(c, '"' | '\r' | '\n')).collect();
    if clean.chars().any(|c| (c as u32) > 0xff) {
        return Ok(None);
    }
    if clean.chars().any(|c| (c < ' ' && c != '\t') || c == '\u{7f}') {
        return Err("a file name with control characters".into());
    }
    if clean.chars().any(|c| (c as u32) >= 0x80) {
        return Err("a Latin-1 file name (Node writes its bytes)".into());
    }
    HeaderValue::from_str(&format!("attachment; filename=\"{clean}\"")).map(Some).map_err(|_| "file name is not a header value".into())
}

/// `classifyAction(p) === 'read'`, `areaOf(p)` and `principal.scopes[area]` (any truthy value:
/// a read needs only the area).
fn readable(entry: &Value, scopes: &Value) -> bool {
    let area = entry["area"].as_str().unwrap_or_default();
    let held = match scopes {
        Value::Object(m) => m.get(area).is_some_and(v1::truthy),
        _ => false,
    };
    entry["kind"].as_str() == Some("read") && !area.is_empty() && held
}

/// `/api/mcp/{store}/download`, every method.
pub async fn handle(
    State(st): State<Arc<AppState>>,
    method: Method,
    slug: Result<Path<String>, axum::extract::rejection::PathRejection>,
    uri: Uri,
) -> Response {
    if !super::switch(SWITCH) {
        return super::off_switch(SWITCH);
    }
    if method != Method::GET {
        return back("Next answers this method itself");
    }
    let Ok(Path(slug)) = slug else { return back("store segment does not decode") };
    if slug.is_empty() || !slug.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b)) {
        return back("a store segment that is not plain");
    }
    let Some(secret) = st.keys.current.clone() else { return back("no SETTINGS_SECRET on api-rs") };
    let now = v1::now_ms();
    let t = super::query_get(uri.query(), "t").unwrap_or_default();
    let link = match verify(&t, &secret, now.timestamp_millis()) {
        Ok(Some(l)) => l,
        Ok(None) => return refuse(410, EXPIRED),
        Err(why) => return back(&why),
    };
    let (Ok(store_id), Ok(grant_id)) = (uuid::Uuid::parse_str(&link.s), uuid::Uuid::parse_str(&link.g)) else {
        return back("grant or store id not a uuid (TS's database throws)");
    };
    let principal = match v1::principal_for_grant(&st, store_id, grant_id, now).await {
        Ok(Some(p)) if p.store_slug == slug.to_ascii_lowercase() => p,
        Ok(_) => return refuse(403, NO_ACCESS),
        Err(why) => return back(&why),
    };
    // `areaOf`, `procedureAt`, `classifyAction(p) === 'read'`, the grant's area.
    let Some(entry) = super::mcp::entry(&link.p) else { return back("a path the catalogue does not list") };
    if !readable(entry, &principal.scopes) {
        return refuse(403, NO_ACCESS);
    }
    if super::v1_list::V1_READS.binary_search(&link.p.as_str()).is_err() {
        return back("not a read /api/v1 answers");
    }
    let Some(spec) = crate::procs::spec(&link.p) else { return back("not ported") };
    if spec.write {
        return back("api-rs has it as a write");
    }
    let started = std::time::Instant::now();
    let out = v1::run(&st, &link.p, spec, &principal, &HeaderMap::new(), link.i).await;
    let r = match out {
        Out::Ok(V::File(f)) => match disposition(&f.name) {
            Ok(Some(cd)) => {
                let mut r = Response::new(axum::body::Body::from(f.bytes.clone()));
                let h = r.headers_mut();
                let ct = if f.mime.is_empty() { "application/octet-stream" } else { f.mime.as_str() };
                match HeaderValue::from_str(ct) {
                    Ok(v) => h.insert("content-type", v),
                    Err(_) => return back("file type is not a header value"),
                };
                h.insert("content-disposition", cd);
                h.insert("cache-control", HeaderValue::from_static("private, no-store"));
                h.insert("x-api-rs", HeaderValue::from_static("1"));
                r
            }
            Ok(None) => refuse(404, "Not found"),
            Err(why) => return back(&why),
        },
        Out::Ok(_) => refuse(404, "Not a file."),
        Out::Err(_) => return back("the procedure refused (TS answers its own 404)"),
        Out::Fallback(why) => return back(&why),
    };
    println!("mcp download {} {} {:.1}ms", link.p, r.status().as_u16(), started.elapsed().as_secs_f64() * 1000.0);
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "test-settings-secret-0123456789";

    /// `downloadUrl`'s token for a payload (the way TS signs it).
    fn sign(payload: &str, secret: &str) -> String {
        let body = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(payload);
        format!("{body}.{}", mac(&body, secret))
    }

    #[test]
    fn good_link_verifies() {
        let t = sign(r#"{"g":"0190","s":"0191","p":"shipments.label","i":{"id":"x"},"e":2000}"#, SECRET);
        let l = verify(&t, SECRET, 1999).unwrap().unwrap();
        assert_eq!((l.g.as_str(), l.s.as_str(), l.p.as_str()), ("0190", "0191", "shipments.label"));
        assert_eq!(l.i, serde_json::json!({ "id": "x" }));
        // A third piece is ignored, like `split('.')` destructuring.
        assert!(verify(&format!("{t}.extra"), SECRET, 1999).unwrap().is_some());
    }

    #[test]
    fn expired_tampered_or_foreign_links_are_410() {
        let payload = r#"{"g":"a","s":"b","p":"shipments.label","i":null,"e":2000}"#;
        let t = sign(payload, SECRET);
        // Expired: exactly at `e` counts as expired (`e <= now`).
        assert!(verify(&t, SECRET, 2000).unwrap().is_none());
        // Signed with another secret.
        assert!(verify(&sign(payload, "another-secret-0123456789"), SECRET, 0).unwrap().is_none());
        // Tampered body (a later expiry) with the old signature.
        let (_, sig) = t.split_once('.').unwrap();
        let forged = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(payload.replace("2000", "9999999999999"));
        assert!(verify(&format!("{forged}.{sig}"), SECRET, 0).unwrap().is_none());
        // Tampered signature (one character), short signature, missing pieces.
        let mut bad_sig = sig.to_string();
        bad_sig.replace_range(0..1, if sig.starts_with('A') { "B" } else { "A" });
        assert!(verify(&format!("{}.{bad_sig}", t.split_once('.').unwrap().0), SECRET, 0).unwrap().is_none());
        assert!(verify(&format!("{}.{}", t.split_once('.').unwrap().0, &sig[..10]), SECRET, 0).unwrap().is_none());
        assert!(verify("", SECRET, 0).unwrap().is_none());
        assert!(verify("abc", SECRET, 0).unwrap().is_none());
        assert!(verify(".sig", SECRET, 0).unwrap().is_none());
        // A signed payload the Zod shape refuses: no `i`, `e` a string, `g` a number.
        for p in [r#"{"g":"a","s":"b","p":"x","e":2000}"#, r#"{"g":"a","s":"b","p":"x","i":1,"e":"2000"}"#, r#"{"g":1,"s":"b","p":"x","i":1,"e":2000}"#, "[1]"] {
            assert!(verify(&sign(p, SECRET), SECRET, 0).unwrap().is_none(), "{p}");
        }
    }

    #[test]
    fn signed_but_not_json_hands_back() {
        let body = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode("not json");
        assert!(verify(&format!("{body}.{}", mac(&body, SECRET)), SECRET, 0).is_err());
    }

    #[test]
    fn scope_and_kind_checks() {
        let label = super::super::mcp::entry("shipments.label").expect("catalogue lists shipments.label");
        assert_eq!(label["kind"], "read");
        let area = label["area"].as_str().unwrap().to_string();
        assert!(readable(label, &serde_json::json!({ area.clone(): "read" })));
        assert!(readable(label, &serde_json::json!({ area.clone(): "write" })));
        // The area missing, empty, or scopes not an object: refused.
        assert!(!readable(label, &serde_json::json!({ "content": "write" })));
        assert!(!readable(label, &serde_json::json!({ area.clone(): "" })));
        assert!(!readable(label, &serde_json::json!([area.clone()])));
        // A change is never a download, whatever the grant holds.
        let change = serde_json::json!({ "kind": "write", "area": area.clone() });
        assert!(!readable(&change, &serde_json::json!({ area: "write" })));
    }

    #[tokio::test]
    async fn refusals_and_file_headers() {
        let r = refuse(410, EXPIRED);
        assert_eq!(r.status().as_u16(), 410);
        assert_eq!(r.headers()["cache-control"], "no-store");
        assert_eq!(r.headers()["content-type"], "text/plain;charset=UTF-8");
        let b = axum::body::to_bytes(r.into_body(), usize::MAX).await.unwrap();
        assert_eq!(&b[..], EXPIRED.as_bytes());
        assert_eq!(disposition("label \"1\".pdf").unwrap().unwrap(), "attachment; filename=\"label 1.pdf\"");
        assert_eq!(disposition("a\r\nb.pdf").unwrap().unwrap(), "attachment; filename=\"ab.pdf\"");
        assert!(disposition("लेबल.pdf").unwrap().is_none());
        assert!(disposition("a\u{1}b").is_err());
        assert!(disposition("café.pdf").is_err());
    }
}
