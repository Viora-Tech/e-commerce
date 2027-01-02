//! The local storage provider's two routes (the built-in default when a store has no storage
//! Connection):
//!
//! - `PUT /api/uploads?key=…` (`apps/admin/src/app/api/uploads/route.ts`): the browser sends the
//!   bytes of a pending media upload. Session (Better Auth cookie), the session's organization and
//!   its store, 60 uploads per organization per 5 minutes (the same Redis sliding window and key as
//!   `rateLimited('uploads:org', …)`, so Next and Rust share one budget), the key under
//!   `stores/<id>/`, an allowed type, the member may write content and the key is one of the
//!   store's pending uploads with the same type (`authorizeLocalUpload`), the size checked while
//!   reading (10 MB images, 100 MB mp4), then the file under the storage folder. Same statuses and
//!   bodies as TS.
//! - `GET /uploads/{*key}` (`apps/admin/src/app/uploads/[...key]/route.ts`): the file, public (keys
//!   are unguessable), the media types only, `nosniff`, `default-src 'none'; sandbox`, a year of
//!   caching, a legacy `.svg` as a download.
//!
//! The folder is `localStoragePath` (`packages/core/src/providers/local-storage.ts`):
//! `LOCAL_STORAGE_DIR` (default `./.data/uploads`), under `LOCAL_UPLOAD_ROOT` when relative. TS
//! resolves a relative folder against the admin's working folder, which api-rs cannot know: unless
//! the folder works out absolute, both routes hand back. api-rs must see the same disk as the
//! admin (same host or a shared volume) for this group to be switched on.
use super::{enabled, header, off, query_get};
use crate::rpc::Out;
use crate::AppState;
use axum::body::{Body, Bytes};
use axum::extract::{Path as UrlPath, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, Uri};
use axum::response::Response;
use futures_util::StreamExt;
use std::path::PathBuf;
use std::sync::Arc;

/// `UPLOAD_RULE`: 60 per 5 minutes per organization.
const UPLOAD_LIMIT: i64 = 60;
const UPLOAD_WINDOW_MS: i64 = 5 * 60_000;
/// `IMAGE_MAX_UPLOAD_BYTES` / `VIDEO_MAX_UPLOAD_BYTES` (`packages/storage/src/keys.ts`).
const IMAGE_MAX: u64 = 10 * 1024 * 1024;
const VIDEO_MAX: u64 = 100 * 1024 * 1024;
/// `ALLOWED_CONTENT_TYPES`.
const ALLOWED: [&str; 6] = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "video/mp4"];

fn is_allowed_content_type(ct: &str) -> bool {
    let l = ct.to_lowercase();
    ALLOWED.contains(&l.as_str())
}

/// `maxUploadBytesFor`.
fn max_upload_bytes_for(ct: &str) -> u64 {
    if ct.to_lowercase().starts_with("image/") { IMAGE_MAX } else { VIDEO_MAX }
}

/// `keyBelongsToStore`.
fn key_belongs_to_store(key: &str, store_id: &str) -> bool {
    key.starts_with(&format!("stores/{store_id}/")) && !key.contains("..")
}

// ---- localStoragePath ------------------------------------------------------------------------

/// JS `decodeURIComponent`: None where it throws (a bad escape, or bytes that are not UTF-8).
pub(super) fn decode_uri_component(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = |c: u8| (c as char).to_digit(16);
            let (Some(h), Some(l)) = (b.get(i + 1).copied().and_then(hex), b.get(i + 2).copied().and_then(hex)) else { return None };
            out.push((h * 16 + l) as u8);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Node's `path.isAbsolute` for the platform api-rs runs on (POSIX: a leading `/`; Windows also a
/// drive with a separator, or a leading `\`).
fn is_absolute(p: &str) -> bool {
    if p.starts_with('/') {
        return true;
    }
    if cfg!(windows) {
        let b = p.as_bytes();
        return p.starts_with('\\') || (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'/' || b[2] == b'\\'));
    }
    false
}

/// `assertSafeKey`: false where it throws.
fn safe_key(key: &str) -> bool {
    let decoded = decode_uri_component(key).unwrap_or_else(|| key.to_string());
    [key, decoded.as_str()].iter().all(|c| !c.contains('\0') && !c.contains('\\') && !is_absolute(c) && !c.split('/').any(|s| s == ".."))
}

/// Where the folder is, or why Rust cannot tell.
enum Folder {
    At(PathBuf),
    /// Relative to the admin's working folder: hand back.
    Relative,
}

/// `localStorageDir()` under `LOCAL_UPLOAD_ROOT` (`localStoragePath`'s `base`).
fn folder() -> Folder {
    let dir = std::env::var("LOCAL_STORAGE_DIR").ok().map(|d| d.trim().to_string()).filter(|d| !d.is_empty()).unwrap_or_else(|| "./.data/uploads".into());
    let root = std::env::var("LOCAL_UPLOAD_ROOT").ok().filter(|r| !r.is_empty());
    let base = match root {
        Some(r) if !is_absolute(&dir) => format!("{}/{}", r.trim_end_matches(['/', '\\']), dir),
        _ => dir,
    };
    if is_absolute(&base) {
        Folder::At(PathBuf::from(base))
    } else {
        Folder::Relative
    }
}

/// `localStoragePath(key)` under `base`: None where it throws. A safe key has no `..` and is not
/// absolute, so `resolve(root, key)` is the root plus its segments without empty and `.` ones.
fn storage_path(base: &std::path::Path, key: &str) -> Option<PathBuf> {
    if !safe_key(key) {
        return None;
    }
    let mut p = base.to_path_buf();
    for seg in key.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        p.push(seg);
    }
    Some(p)
}

// ---- PUT /api/uploads --------------------------------------------------------------------------

fn plain(status: u16, body: &'static str) -> Response {
    super::text(status, body)
}

pub async fn put(State(st): State<Arc<AppState>>, uri: Uri, headers: HeaderMap, body: Body) -> Response {
    if !enabled("uploads") {
        return off("uploads");
    }
    let Folder::At(base) = folder() else {
        return crate::rpc::fallback("LOCAL_STORAGE_DIR is relative to the admin's folder");
    };
    let mut client = match st.pool.get().await {
        Ok(c) => c,
        Err(e) => return crate::rpc::fallback(&format!("pool: {e}")),
    };
    // `auth().api.getSession`: Better Auth's cookie only (no bearer plugin on the admin).
    let mut cookie_only = headers.clone();
    cookie_only.remove(axum::http::header::AUTHORIZATION);
    let session = match crate::auth::session(&client, &cookie_only, &st.secret, chrono::Utc::now()).await {
        Ok(s) => s,
        Err(Out::Fallback(r)) => return crate::rpc::fallback(&r),
        Err(_) => return plain(401, "Unauthorized"),
    };
    let Some(org) = session.active_organization_id.clone().filter(|o| !o.is_empty()) else {
        return plain(401, "Unauthorized");
    };
    let store: Option<uuid::Uuid> = match client.query_one("select resolve_store_for_organization($1) as id", &[&org]).await {
        Ok(r) => r.get(0),
        Err(e) => return crate::rpc::fallback(&format!("db: {e}")),
    };
    let Some(store_id) = store else { return plain(403, "No store") };
    let sid = store_id.to_string();
    let key = query_get(uri.query(), "key").unwrap_or_default();
    let content_type = header(&headers, "content-type").unwrap_or_default();
    // TS would throw (500) writing a key `localStoragePath` refuses: handed back before anything
    // is counted, so the replay does not count the upload twice.
    if key_belongs_to_store(&key, &sid) && is_allowed_content_type(&content_type) && storage_path(&base, &key).is_none() {
        return crate::rpc::fallback("unsafe key (TS throws)");
    }
    let Some(redis) = st.redis.as_ref() else { return crate::rpc::fallback("no REDIS_URL (upload rate limit)") };
    match crate::ba::limit::sliding(redis, &format!("ratelimit:uploads:org:{org}"), UPLOAD_LIMIT, UPLOAD_WINDOW_MS).await {
        Ok(None) => {}
        Ok(Some(_)) => return plain(429, "Too many uploads"),
        Err(e) => return crate::rpc::fallback(&format!("upload rate limit: {e}")),
    }
    if !key_belongs_to_store(&key, &sid) {
        return plain(403, "Forbidden key");
    }
    if !is_allowed_content_type(&content_type) {
        return plain(415, "Unsupported type");
    }
    let max = match authorize(&mut client, &sid, &session.user_id, &key, &content_type).await {
        Ok(Ok(max)) => max,
        Ok(Err(status)) => return plain(status, "Not allowed"),
        Err(e) => return crate::rpc::fallback(&format!("db: {e}")),
    };
    drop(client);
    let Some(bytes) = read_capped(&headers, body, max).await else { return plain(413, "Bad size") };
    let Some(path) = storage_path(&base, &key) else { return crate::rpc::fallback("unsafe key (TS throws)") };
    let written = tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(&path, &bytes)
    })
    .await;
    match written {
        Ok(Ok(())) => {
            let mut r = Response::new(Body::empty());
            *r.status_mut() = StatusCode::NO_CONTENT;
            r.headers_mut().insert("x-api-rs", HeaderValue::from_static("1"));
            r
        }
        // TS's `writeFile` throws: Next answers 500.
        _ => {
            let mut r = Response::new(Body::from("Internal Server Error"));
            *r.status_mut() = StatusCode::INTERNAL_SERVER_ERROR;
            r
        }
    }
}

/// `authorizeLocalUpload` inside `withStore`: Ok(Ok(max bytes)) or Ok(Err(403 | 415)).
async fn authorize(
    client: &mut deadpool_postgres::Object,
    store_id: &str,
    user_id: &str,
    key: &str,
    content_type: &str,
) -> Result<Result<u64, u16>, tokio_postgres::Error> {
    let tx = client.transaction().await?;
    tx.query("select set_config('app.store_id', $1, true)", &[&store_id]).await?;
    let sid: uuid::Uuid = store_id.parse().expect("store id from the database");
    let member = tx
        .query_opt(
            "select r.id as role_id, r.slug from store_member sm join role r on r.id = sm.role_id
             where sm.store_id = $1 and sm.user_id = $2",
            &[&sid, &user_id],
        )
        .await?;
    let Some(m) = member else { return Ok(Err(403)) };
    let role_id: uuid::Uuid = m.get("role_id");
    let slug: String = m.get("slug");
    let may = slug == "owner"
        || tx
            .query_opt("select 1 from role_permission where role_id = $1 and permission = 'content.write'", &[&role_id])
            .await?
            .is_some();
    if !may {
        return Ok(Err(403));
    }
    let row = tx.query_opt("select content_type from media where key = $1 and status = 'pending' limit 1", &[&key]).await?;
    let Some(row) = row else { return Ok(Err(403)) };
    let announced = row.get::<_, Option<String>>(0).unwrap_or_default().to_lowercase();
    let sent = content_type.split(';').next().unwrap_or("").trim().to_lowercase();
    if announced != sent {
        return Ok(Err(415));
    }
    tx.commit().await?;
    Ok(Ok(max_upload_bytes_for(&announced)))
}

/// `readCappedBody`: refused on the declared `content-length`, then while reading; an empty body
/// is refused too.
async fn read_capped(headers: &HeaderMap, body: Body, max: u64) -> Option<Vec<u8>> {
    let declared = header(headers, "content-length").map(|v| js_number(&v)).unwrap_or(0.0);
    if declared.is_finite() && declared > max as f64 {
        return None;
    }
    let mut stream = body.into_data_stream();
    let mut out: Vec<u8> = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk: Bytes = chunk.ok()?;
        if (out.len() + chunk.len()) as u64 > max {
            return None;
        }
        out.extend_from_slice(&chunk);
    }
    if out.is_empty() {
        return None;
    }
    Some(out)
}

/// JS `Number(text)` for a decimal header value: blank is 0, anything unreadable NaN.
fn js_number(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() {
        return 0.0;
    }
    if !t.bytes().all(|c| c.is_ascii_digit() || matches!(c, b'.' | b'e' | b'E' | b'+' | b'-')) {
        return f64::NAN;
    }
    t.parse().unwrap_or(f64::NAN)
}

// ---- GET /uploads/{*key} ------------------------------------------------------------------------

/// `EXTENSION_CONTENT_TYPE` + `contentTypeFor`.
fn content_type_for(key: &str) -> Option<&'static str> {
    let ext = key.rsplit('.').next().unwrap_or("").to_lowercase();
    let t = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "mp4" => "video/mp4",
        _ => return None,
    };
    (t == "image/svg+xml" || is_allowed_content_type(t)).then_some(t)
}

fn not_found() -> Response {
    plain(404, "Not found")
}

pub async fn get(UrlPath(key): UrlPath<String>) -> Response {
    if !enabled("uploads") {
        return off("uploads");
    }
    let Some(content_type) = content_type_for(&key) else { return not_found() };
    let Folder::At(base) = folder() else {
        return crate::rpc::fallback("LOCAL_STORAGE_DIR is relative to the admin's folder");
    };
    let Some(path) = storage_path(&base, &key) else { return not_found() };
    let meta = match std::fs::metadata(&path) {
        Ok(m) => m,
        Err(_) => return not_found(),
    };
    // TS `stat` passes a folder too, then its read stream fails mid-answer: TS answers that.
    if !meta.is_file() {
        return crate::rpc::fallback("not a file");
    }
    let size = meta.len();
    let Ok(file) = std::fs::File::open(&path) else { return crate::rpc::fallback("could not open the file") };
    let mut r = Response::new(Body::from_stream(file_stream(file)));
    let h = r.headers_mut();
    h.insert("content-type", HeaderValue::from_static(content_type));
    h.insert("content-length", HeaderValue::from(size));
    h.insert("cache-control", HeaderValue::from_static("public, max-age=31536000, immutable"));
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert("content-security-policy", HeaderValue::from_static("default-src 'none'; sandbox"));
    if content_type == "image/svg+xml" {
        h.insert("content-disposition", HeaderValue::from_static("attachment"));
    }
    h.insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

/// The file in 64 KiB pieces, read on a blocking thread, never whole in memory.
fn file_stream(mut file: std::fs::File) -> impl futures_util::Stream<Item = std::io::Result<Bytes>> {
    let (tx, rx) = tokio::sync::mpsc::channel::<std::io::Result<Bytes>>(4);
    tokio::task::spawn_blocking(move || {
        use std::io::Read;
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            match file.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if tx.blocking_send(Ok(Bytes::copy_from_slice(&buf[..n]))).is_err() {
                        break;
                    }
                }
                Err(e) => {
                    let _ = tx.blocking_send(Err(e));
                    break;
                }
            }
        }
    });
    futures_util::stream::unfold(rx, |mut rx| async move { rx.recv().await.map(|item| (item, rx)) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_and_types() {
        let s = "0b0e8f0e-0000-4000-8000-000000000001";
        assert!(key_belongs_to_store(&format!("stores/{s}/media/a.png"), s));
        assert!(!key_belongs_to_store(&format!("stores/{s}/../x/a.png"), s));
        assert!(!key_belongs_to_store("stores/other/a.png", s));
        assert!(is_allowed_content_type("IMAGE/PNG"));
        assert!(!is_allowed_content_type("image/png; charset=binary"));
        assert!(!is_allowed_content_type("image/svg+xml"));
        assert_eq!(max_upload_bytes_for("image/webp"), 10 * 1024 * 1024);
        assert_eq!(max_upload_bytes_for("video/mp4"), 100 * 1024 * 1024);
    }

    #[test]
    fn safe_keys_like_assert_safe_key() {
        assert!(safe_key("stores/a/media/b.png"));
        assert!(!safe_key("stores/a/../b.png"));
        assert!(!safe_key("stores/a/%2e%2e/b.png"));
        // Decoded once only, like TS: a double escape is a plain name here.
        assert!(safe_key("stores/a/%252e%252e/b.png"));
        assert!(!safe_key("stores\\a\\b.png"));
        assert!(!safe_key("stores/a/%5C/b.png"));
        assert!(!safe_key("/etc/passwd"));
        assert!(!safe_key("%2Fetc/passwd"));
        assert!(!safe_key("stores/a/\0.png"));
        assert!(!safe_key("stores/a/%00.png"));
        // A bad escape: the raw key is checked alone.
        assert!(safe_key("stores/a/100%.png"));
        assert!(!safe_key("stores/a/100%/../b.png"));
    }

    #[test]
    fn decode_like_js() {
        assert_eq!(decode_uri_component("a%20b").as_deref(), Some("a b"));
        assert_eq!(decode_uri_component("%E0%A4%B2").as_deref(), Some("ल"));
        assert_eq!(decode_uri_component("a+b").as_deref(), Some("a+b"));
        assert_eq!(decode_uri_component("%zz"), None);
        assert_eq!(decode_uri_component("%"), None);
        assert_eq!(decode_uri_component("%C3"), None);
    }

    #[test]
    fn content_types() {
        assert_eq!(content_type_for("stores/a/b.JPG"), Some("image/jpeg"));
        assert_eq!(content_type_for("stores/a/b.svg"), Some("image/svg+xml"));
        assert_eq!(content_type_for("stores/a/b.mp4"), Some("video/mp4"));
        assert_eq!(content_type_for("stores/a/b.html"), None);
        assert_eq!(content_type_for("stores/a/png"), None);
        assert_eq!(content_type_for("png"), Some("image/png"));
    }

    #[test]
    fn paths_under_the_folder() {
        let base = std::env::temp_dir().join("api-rs-uploads-test");
        assert_eq!(storage_path(&base, "stores/a//./b.png"), Some(base.join("stores").join("a").join("b.png")));
        assert_eq!(storage_path(&base, "stores/../b.png"), None);
    }

    #[test]
    fn numbers_like_js() {
        assert_eq!(js_number(""), 0.0);
        assert_eq!(js_number(" 12 "), 12.0);
        assert!(js_number("abc").is_nan());
        assert!(js_number("inf").is_nan());
        assert_eq!(js_number("1e3"), 1000.0);
    }

    #[tokio::test]
    async fn capped_reads() {
        let h = HeaderMap::new();
        assert_eq!(read_capped(&h, Body::from("abc"), 3).await, Some(b"abc".to_vec()));
        assert_eq!(read_capped(&h, Body::from("abcd"), 3).await, None);
        assert_eq!(read_capped(&h, Body::empty(), 3).await, None);
        let mut h = HeaderMap::new();
        h.insert("content-length", HeaderValue::from_static("4"));
        assert_eq!(read_capped(&h, Body::from("ab"), 3).await, None);
    }

    #[tokio::test]
    async fn serves_a_file_with_the_headers() {
        let dir = std::env::temp_dir().join(format!("api-rs-uploads-{}", std::process::id()));
        let file = dir.join("stores").join("s1").join("a.svg");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, b"<svg/>").unwrap();
        std::env::set_var("API_RS_ROUTES", "uploads");
        std::env::set_var("LOCAL_STORAGE_DIR", dir.to_str().unwrap());
        let r = get(UrlPath("stores/s1/a.svg".into())).await;
        assert_eq!(r.status().as_u16(), 200);
        let h = r.headers();
        assert_eq!(h["content-type"], "image/svg+xml");
        assert_eq!(h["content-length"], "6");
        assert_eq!(h["cache-control"], "public, max-age=31536000, immutable");
        assert_eq!(h["x-content-type-options"], "nosniff");
        assert_eq!(h["content-security-policy"], "default-src 'none'; sandbox");
        assert_eq!(h["content-disposition"], "attachment");
        let b = axum::body::to_bytes(r.into_body(), usize::MAX).await.unwrap();
        assert_eq!(&b[..], b"<svg/>");
        let r = get(UrlPath("stores/s1/missing.png".into())).await;
        assert_eq!(r.status().as_u16(), 404);
        let r = get(UrlPath("stores/s1/a.txt".into())).await;
        assert_eq!(r.status().as_u16(), 404);
        let r = get(UrlPath("stores/s1/%2e%2e/a.png".into())).await;
        assert_eq!(r.status().as_u16(), 404);
        // A folder: TS's stream fails mid-answer, so TS answers it.
        std::fs::create_dir_all(dir.join("stores").join("s1").join("d.png")).unwrap();
        let r = get(UrlPath("stores/s1/d.png".into())).await;
        assert_eq!(r.status().as_u16(), 501);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
