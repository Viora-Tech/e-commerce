//! `GET /api/shipments/{id}/label` (`apps/admin/src/app/api/shipments/[id]/label/route.ts`):
//! every shipment's "Print label". It runs `shipments.label` exactly as an `/api/rpc` call would
//! (`crate::run`: session, membership, permission, store transaction; already ported in
//! `procs/courier_flows3.rs`) and turns its file into a PDF the browser shows inline. Refusals
//! become `labelProblemPage` (`apps/admin/src/lib/label-problem-page.ts`): HTML for a browser tab,
//! JSON for a fetch, never a 5xx. A hand-back from the procedure hands the whole route back.
use super::{enabled, header, off};
use crate::rpc::{Out, RpcError, V};
use crate::AppState;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use std::sync::Arc;

pub async fn get(State(st): State<Arc<AppState>>, Path(id): Path<String>, headers: HeaderMap) -> Response {
    if !enabled("label") {
        return off("label");
    }
    let out = crate::run(&st, "shipments.label", &headers, serde_json::json!({ "id": id })).await;
    let accept = header(&headers, "accept").unwrap_or_default();
    let hindi = locale_is_hindi(&headers);
    answer(out, &accept, hindi, &id)
}

/// The route's `try`/`catch`, given the procedure's outcome.
fn answer(out: Out, accept: &str, hindi: bool, id: &str) -> Response {
    match out {
        Out::Fallback(r) => crate::rpc::fallback(&r),
        Out::Ok(V::File(f)) => match pdf(&f.name, f.bytes.clone()) {
            Some(r) => r,
            // `new Response(...)` throws on a header value outside Latin-1: the route's catch.
            None => {
                println!("route /api/shipments/{id}/label unknown (file name is not a header value)");
                problem(Problem::Unknown, None, accept, hindi)
            }
        },
        Out::Ok(_) => crate::rpc::fallback("shipments.label answered something that is not a file"),
        Out::Err(e) => refusal(&e, accept, hindi, id),
    }
}

fn refusal(e: &RpcError, accept: &str, hindi: bool, id: &str) -> Response {
    match e.code {
        "UNAUTHORIZED" => super::text(401, "Unauthorized"),
        "FORBIDDEN" => super::text(403, "Forbidden"),
        "BAD_REQUEST" => {
            let not_ready = e.data.as_ref().and_then(|d| d.get("code")).and_then(|c| c.as_str()) == Some("label_not_ready");
            problem(if not_ready { Problem::NotReady } else { Problem::Courier }, Some(&e.message), accept, hindi)
        }
        "NOT_FOUND" => problem(Problem::NotFound, Some(&e.message), accept, hindi),
        _ => {
            // Our own failure: logged with its words, answered with ours.
            println!("shipment label route failed shipmentId={id} error={}", e.message);
            problem(Problem::Unknown, None, accept, hindi)
        }
    }
}

/// The PDF: `Content-Type`, `Content-Disposition: inline; filename="<name>"`, no caching.
fn pdf(name: &str, bytes: Vec<u8>) -> Option<Response> {
    let disposition = latin1_header(&format!("inline; filename=\"{name}\""))?;
    let mut r = Response::new(axum::body::Body::from(bytes));
    let h = r.headers_mut();
    h.insert("content-type", HeaderValue::from_static("application/pdf"));
    h.insert("content-disposition", disposition);
    h.insert("cache-control", HeaderValue::from_static("private, no-store"));
    h.insert("x-api-rs", HeaderValue::from_static("1"));
    Some(r)
}

/// A JS string as a header value the way undici sends it: each code unit up to U+00FF as one
/// byte; anything above, or CR/LF/NUL, makes `new Headers` throw (None).
fn latin1_header(s: &str) -> Option<HeaderValue> {
    let mut bytes = Vec::with_capacity(s.len());
    for c in s.chars() {
        let n = c as u32;
        if n > 0xff || n == 0 || n == 0x0a || n == 0x0d {
            return None;
        }
        bytes.push(n as u8);
    }
    HeaderValue::from_bytes(&bytes).ok()
}

/// The `admin_locale` cookie as Next's `cookies()` reads it (the last pair of that name wins).
fn locale_is_hindi(headers: &HeaderMap) -> bool {
    let mut found: Option<String> = None;
    for h in headers.get_all(axum::http::header::COOKIE) {
        let s = String::from_utf8_lossy(h.as_bytes());
        for pair in s.split(';') {
            let pair = pair.trim_start_matches(' ');
            if let Some((k, v)) = pair.split_once('=') {
                if k == "admin_locale" {
                    found = Some(percent_encoding::percent_decode_str(v).decode_utf8_lossy().into_owned());
                }
            }
        }
    }
    found.as_deref() == Some("hi")
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Problem {
    NotReady,
    Courier,
    NotFound,
    Unknown,
}

impl Problem {
    fn code(self) -> &'static str {
        match self {
            Problem::NotReady => "not_ready",
            Problem::Courier => "courier",
            Problem::NotFound => "not_found",
            Problem::Unknown => "unknown",
        }
    }
    /// 409 not made yet, 424 the courier refused, 404 none on file, 422 our failure.
    fn status(self) -> u16 {
        match self {
            Problem::NotReady => 409,
            Problem::Courier => 424,
            Problem::NotFound => 404,
            Problem::Unknown => 422,
        }
    }
}

/// `labelPageContent` (`apps/admin/src/data/label-sheet.ts`) and its Hindi overlay
/// (`apps/admin/src/data/hi/label-sheet.ts`).
struct Copy {
    title: &'static str,
    failed_title: &'static str,
    unknown: &'static str,
    close: &'static str,
}

const EN: Copy = Copy {
    title: "Label not ready",
    failed_title: "Could not get the label",
    unknown: "Something went wrong getting this label. Try again in a minute.",
    close: "Close this tab and try again from the order.",
};

const HI: Copy = Copy {
    title: "लेबल तैयार नहीं",
    failed_title: "लेबल नहीं मिल पाया",
    unknown: "यह लेबल लाने में कुछ गड़बड़ हुई। एक मिनट बाद फिर कोशिश करें।",
    close: "यह टैब बंद करें और ऑर्डर से फिर कोशिश करें।",
};

/// JS `String.prototype.trim` whitespace (WhiteSpace + LineTerminator).
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| {
        matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
    })
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}

/// `labelProblemPage(request, problem, message)`.
fn problem(p: Problem, message: Option<&str>, accept: &str, hindi: bool) -> Response {
    let copy = if hindi { &HI } else { &EN };
    let words = message.map(js_trim).filter(|m| !m.is_empty()).unwrap_or(copy.unknown);
    let status = StatusCode::from_u16(p.status()).unwrap_or(StatusCode::UNPROCESSABLE_ENTITY);
    let (ctype, body) = if !accept.contains("text/html") {
        ("application/json", serde_json::json!({ "error": { "code": p.code(), "message": words } }).to_string())
    } else {
        let title = if p == Problem::NotReady { copy.title } else { copy.failed_title };
        let html = format!(
            "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>{}</title></head><body style=\"font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;line-height:1.5;color:#1a1a1a;background:#fff\"><h1 style=\"font-size:1.25rem\">{}</h1><p>{}</p><p style=\"color:#666\">{}</p></body></html>",
            escape_html(title),
            escape_html(title),
            escape_html(words),
            escape_html(copy.close)
        );
        ("text/html; charset=utf-8", html)
    };
    let mut r = Response::new(axum::body::Body::from(body));
    *r.status_mut() = status;
    let h = r.headers_mut();
    h.insert("cache-control", HeaderValue::from_static("no-store"));
    h.insert("content-type", HeaderValue::from_static(ctype));
    h.insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn body(r: Response) -> (u16, String, String) {
        let status = r.status().as_u16();
        let ct = r.headers().get("content-type").map(|v| v.to_str().unwrap().to_string()).unwrap_or_default();
        let b = axum::body::to_bytes(r.into_body(), usize::MAX).await.unwrap();
        (status, ct, String::from_utf8(b.to_vec()).unwrap())
    }

    fn err(code: &'static str, status: u16, msg: &str, data: Option<serde_json::Value>) -> Out {
        let mut e = RpcError::new(code, status, msg);
        e.data = data;
        Out::Err(e)
    }

    #[tokio::test]
    async fn pdf_answer() {
        let r = answer(Out::Ok(V::file("label-AWB1.pdf", "application/pdf", b"%PDF-1.4".to_vec())), "", false, "x");
        assert_eq!(r.headers()["content-disposition"], "inline; filename=\"label-AWB1.pdf\"");
        assert_eq!(r.headers()["cache-control"], "private, no-store");
        let (s, ct, b) = body(r).await;
        assert_eq!((s, ct.as_str(), b.as_str()), (200, "application/pdf", "%PDF-1.4"));
        // A Latin-1 name goes as its bytes; one above U+00FF fails like `new Headers`.
        let r = answer(Out::Ok(V::file("é.pdf", "application/pdf", vec![])), "", false, "x");
        assert_eq!(r.headers()["content-disposition"].as_bytes(), b"inline; filename=\"\xe9.pdf\"");
        let (s, _, b) = body(answer(Out::Ok(V::file("लेबल.pdf", "application/pdf", vec![])), "", false, "x")).await;
        assert_eq!(s, 422);
        assert_eq!(b, r#"{"error":{"code":"unknown","message":"Something went wrong getting this label. Try again in a minute."}}"#);
    }

    #[tokio::test]
    async fn refusals_like_the_route() {
        let (s, ct, b) = body(answer(err("UNAUTHORIZED", 401, "Sign in required", None), "text/html", false, "x")).await;
        assert_eq!((s, ct.as_str(), b.as_str()), (401, "text/plain;charset=UTF-8", "Unauthorized"));
        let (s, _, b) = body(answer(err("FORBIDDEN", 403, "Your role does not allow read orders", None), "", false, "x")).await;
        assert_eq!((s, b.as_str()), (403, "Forbidden"));
        let nr = Some(serde_json::json!({ "code": "label_not_ready" }));
        let (s, ct, b) = body(answer(err("BAD_REQUEST", 400, " Not made yet ", nr), "*/*", false, "x")).await;
        assert_eq!((s, ct.as_str()), (409, "application/json"));
        assert_eq!(b, r#"{"error":{"code":"not_ready","message":"Not made yet"}}"#);
        let (s, _, b) = body(answer(err("BAD_REQUEST", 400, "Delhivery said <no>", None), "*/*", false, "x")).await;
        assert_eq!(s, 424);
        assert_eq!(b, r#"{"error":{"code":"courier","message":"Delhivery said <no>"}}"#);
        let (s, _, _) = body(answer(err("NOT_FOUND", 404, "No label", None), "", false, "x")).await;
        assert_eq!(s, 404);
        let (s, _, b) = body(answer(err("PRECONDITION_FAILED", 412, "Pick a store first", None), "", false, "x")).await;
        assert_eq!(s, 422);
        assert!(b.contains("Something went wrong"));
        let r = answer(Out::Fallback("x".into()), "", false, "x");
        assert_eq!(r.status().as_u16(), 501);
        assert_eq!(r.headers()["x-api-rs"], "fallback");
    }

    #[tokio::test]
    async fn html_page_and_hindi() {
        let r = answer(err("BAD_REQUEST", 400, "Delhivery: \"busy\" & 'later'", None), "text/html,application/xhtml+xml", false, "x");
        assert_eq!(r.headers()["cache-control"], "no-store");
        let (s, ct, b) = body(r).await;
        assert_eq!((s, ct.as_str()), (424, "text/html; charset=utf-8"));
        assert_eq!(
            b,
            "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Could not get the label</title></head><body style=\"font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;line-height:1.5;color:#1a1a1a;background:#fff\"><h1 style=\"font-size:1.25rem\">Could not get the label</h1><p>Delhivery: &quot;busy&quot; &amp; &#39;later&#39;</p><p style=\"color:#666\">Close this tab and try again from the order.</p></body></html>"
        );
        let nr = Some(serde_json::json!({ "code": "label_not_ready" }));
        let (_, _, b) = body(answer(err("BAD_REQUEST", 400, "", nr), "text/html", true, "x")).await;
        assert!(b.contains("<title>लेबल तैयार नहीं</title>"));
        assert!(b.contains("<p>यह लेबल लाने में कुछ गड़बड़ हुई। एक मिनट बाद फिर कोशिश करें।</p>"));
    }

    #[test]
    fn locale_cookie_last_wins() {
        let mut h = HeaderMap::new();
        h.insert("cookie", HeaderValue::from_static("admin_locale=en; a=1; admin_locale=hi"));
        assert!(locale_is_hindi(&h));
        h.insert("cookie", HeaderValue::from_static("admin_locale=hi; admin_locale=en"));
        assert!(!locale_is_hindi(&h));
        h.insert("cookie", HeaderValue::from_static(" admin_locale=hi"));
        assert!(locale_is_hindi(&h));
    }
}
