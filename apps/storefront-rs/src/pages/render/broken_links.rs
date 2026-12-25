//! The 404 log behind Content › Menus › URL redirects › Broken links, as Next's
//! `lib/broken-links.ts` keeps it: a 404 only adds to an in-memory count; one timer per process
//! writes the counts every 30 s as one upsert per store (`recordBrokenLinks`). The path never
//! carries a query and the referrer keeps origin and path only. Filters from
//! packages/core/src/redirects/broken-links.ts (`shouldLogBrokenLink`, `brokenLinkPath`,
//! `brokenLinkReferrer`).
use crate::pages::data::drops::percent_decode;
use deadpool_postgres::Pool;
use indexmap::IndexMap;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use uuid::Uuid;

/// `FLUSH_MS`.
const FLUSH: Duration = Duration::from_secs(30);
/// `BUFFER_MAX`: distinct paths buffered between flushes.
const BUFFER_MAX: usize = 2000;
/// `BROKEN_LINK_PATH_MAX`.
const PATH_MAX: usize = 300;
/// `BROKEN_LINKS_PER_STORE`: past it only known paths are counted.
const PER_STORE: i64 = 5000;

const SKIP_PREFIXES: [&str; 9] = ["/api/", "/_next/", "/-", "/cdn-cgi/", "/theme-assets/", "/theme-actions/", "/.well-known/", "/wp-", "/cart/"];

#[derive(Default)]
struct Buffer {
    pending: HashMap<Uuid, IndexMap<String, (i32, Option<String>)>>,
    size: usize,
    timer: bool,
}

fn buffer() -> &'static Mutex<Buffer> {
    static B: OnceLock<Mutex<Buffer>> = OnceLock::new();
    B.get_or_init(Default::default)
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `s.slice(0, n)` in UTF-16 units (a split surrogate pair is dropped).
fn utf16_slice(s: &str, n: usize) -> String {
    let mut used = 0;
    let mut out = String::new();
    for c in s.chars() {
        used += c.len_utf16();
        if used > n {
            break;
        }
        out.push(c);
    }
    out
}

/// `decodeURIComponent`, the segment as it came when malformed.
fn decode_segment(seg: &str) -> String {
    percent_decode(seg).unwrap_or_else(|| seg.to_string())
}

/// `tokenShaped`: 16+ characters mixing upper case, lower case and digits.
fn token_shaped(seg: &str) -> bool {
    utf16_len(seg) >= 16 && seg.bytes().any(|b| b.is_ascii_lowercase()) && seg.bytes().any(|b| b.is_ascii_uppercase()) && seg.bytes().any(|b| b.is_ascii_digit())
}

/// `shouldLogBrokenLink(rawPath)`.
pub fn should_log(raw: &str) -> bool {
    let path = raw.split(['?', '#']).next().unwrap_or("");
    if !path.starts_with('/') || path == "/" || utf16_len(path) > PATH_MAX {
        return false;
    }
    let lower = path.to_lowercase();
    if SKIP_PREFIXES.iter().any(|p| lower.starts_with(p)) {
        return false;
    }
    if path.chars().any(|c| "=+$`{}<>\\".contains(c)) || ["%24", "%7b", "%3d", "%2b"].iter().any(|e| lower.contains(e)) {
        return false;
    }
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    let last = segments.last().copied().unwrap_or("");
    // `/\.[a-z0-9]{1,8}$/i`
    if let Some(dot) = last.rfind('.') {
        let ext = &last[dot + 1..];
        if (1..=8).contains(&ext.len()) && ext.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return false;
        }
    }
    if segments.iter().any(|s| token_shaped(&decode_segment(s))) {
        return false;
    }
    !(segments.len() == 1 && utf16_len(last) < 3)
}

/// `decodeURI`: escapes of the URI's reserved characters stay; a malformed value stays whole.
fn decode_uri(s: &str) -> String {
    const RESERVED: &[u8] = b";/?:@&=+$,#";
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let Some(v) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) else { return s.to_string() };
            if v < 0x80 && RESERVED.contains(&v) {
                out.extend_from_slice(&b[i..i + 3]);
            } else {
                out.push(v);
            }
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

/// `brokenLinkPath`: `normaliseRedirectPath` (decoded, lower case, no trailing slash), capped.
pub fn link_path(raw: &str) -> String {
    let mut v = raw.trim().to_string();
    if v.len() >= 7 && (v[..7].eq_ignore_ascii_case("http://") || v.len() >= 8 && v[..8].eq_ignore_ascii_case("https://")) {
        match url::Url::parse(&v) {
            Ok(u) => v = u.path().to_string(),
            Err(_) => return String::new(),
        }
    }
    let v = v.split(['?', '#']).next().unwrap_or("").to_string();
    let mut v = decode_uri(&v);
    if !v.starts_with('/') {
        v.insert(0, '/');
    }
    let mut squeezed = String::with_capacity(v.len());
    for c in v.chars() {
        if c == '/' && squeezed.ends_with('/') {
            continue;
        }
        squeezed.push(c);
    }
    if squeezed.len() > 1 {
        squeezed = squeezed.trim_end_matches('/').to_string();
    }
    utf16_slice(&squeezed.to_lowercase(), PATH_MAX)
}

/// `brokenLinkReferrer`: origin and path of a web URL, else none.
pub fn referrer(referer: Option<&str>) -> Option<String> {
    let u = url::Url::parse(referer.filter(|r| !r.is_empty())?).ok()?;
    if u.scheme() != "http" && u.scheme() != "https" {
        return None;
    }
    Some(utf16_slice(&format!("{}{}", u.origin().ascii_serialization(), u.path()), 500))
}

/// `noteBrokenLink`: count one 404 for `raw_path` when it looks like a page someone expected.
pub fn note(pool: &Pool, store: Uuid, raw_path: &str, referer: Option<&str>) {
    if !should_log(raw_path) {
        return;
    }
    let path = link_path(raw_path);
    if path.is_empty() || path == "/" {
        return;
    }
    let from = referrer(referer);
    let mut b = buffer().lock().unwrap();
    let state = &mut *b;
    if let Some(known) = state.pending.get_mut(&store).and_then(|p| p.get_mut(&path)) {
        known.0 += 1;
        if from.is_some() {
            known.1 = from;
        }
    } else {
        if state.size >= BUFFER_MAX {
            return;
        }
        state.pending.entry(store).or_default().insert(path, (1, from));
        state.size += 1;
    }
    if !state.timer {
        state.timer = true;
        let pool = pool.clone();
        tokio::spawn(async move {
            tokio::time::sleep(FLUSH).await;
            flush(&pool).await;
        });
    }
}

/// `flushBrokenLinks`: write and clear the buffer, one upsert per store.
async fn flush(pool: &Pool) {
    let pending = {
        let mut b = buffer().lock().unwrap();
        b.timer = false;
        b.size = 0;
        std::mem::take(&mut b.pending)
    };
    for (store, paths) in pending {
        if let Err(e) = record(pool, store, &paths).await {
            eprintln!("could not record broken links for {store}: {e}");
        }
    }
}

/// `recordBrokenLinks`: past the store's cap only paths already logged are counted.
async fn record(pool: &Pool, store: Uuid, hits: &IndexMap<String, (i32, Option<String>)>) -> Result<(), crate::AnyErr> {
    if hits.is_empty() {
        return Ok(());
    }
    let c = pool.get().await?;
    c.batch_execute("begin").await?;
    let out: Result<(), crate::AnyErr> = async {
        let set = c.prepare_cached("select set_config('app.store_id', $1, true)").await?;
        c.query(&set, &[&store.to_string()]).await?;
        let mut paths: Vec<String> = hits.keys().cloned().collect();
        // Only whether the store is at its cap matters: count no further than the cap.
        let capped = c.prepare_cached("select count(*) from (select 1 from broken_link limit 5000) t").await?;
        let total: i64 = c.query_one(&capped, &[]).await?.get(0);
        if total >= PER_STORE {
            let known_sql = c.prepare_cached("select path from broken_link where path = any($1) limit 2000").await?;
            let known = c.query(&known_sql, &[&paths]).await?;
            let keep: std::collections::HashSet<String> = known.iter().map(|r| r.get(0)).collect();
            paths.retain(|p| keep.contains(p));
            if paths.is_empty() {
                return Ok(());
            }
        }
        let counts: Vec<i32> = paths.iter().map(|p| hits[p].0).collect();
        let refs: Vec<Option<String>> = paths.iter().map(|p| hits[p].1.clone()).collect();
        let upsert = c
            .prepare_cached(
                "insert into broken_link (id, store_id, path, hits, referrer) \
             select gen_random_uuid(), $1, t.path, t.hits, t.referrer from unnest($2::text[], $3::int4[], $4::text[]) as t(path, hits, referrer) \
             on conflict (store_id, path) do update set hits = broken_link.hits + excluded.hits, last_seen = now(), \
             referrer = coalesce(excluded.referrer, broken_link.referrer)",
            )
            .await?;
        c.execute(&upsert, &[&store, &paths, &counts, &refs]).await?;
        Ok(())
    }
    .await;
    c.batch_execute(if out.is_ok() { "commit" } else { "rollback" }).await?;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_like_core() {
        assert!(should_log("/products/old-mouse"));
        assert!(should_log("/collections/glass%20pads/"));
        assert!(!should_log("/"));
        assert!(!should_log("/b"));
        assert!(!should_log("/x.png"));
        assert!(!should_log("/_next/static/a"));
        assert!(!should_log("/a=b"));
        assert!(!should_log("/products/PcFBwC3x4Fcl7SdViaL5nW"));
        assert!(!should_log("/%7Bx%7D"));
    }

    #[test]
    fn paths_like_core() {
        assert_eq!(link_path("/Products//Old-Mouse/"), "/products/old-mouse");
        assert_eq!(link_path("/caf%C3%A9?x=1"), "/café");
        assert_eq!(link_path("/a%2Fb"), "/a%2fb");
        assert_eq!(link_path("/bad%E0%A4"), "/bad%e0%a4");
        assert_eq!(referrer(Some("https://www.google.com/search?q=x#y")), Some("https://www.google.com/search".into()));
        assert_eq!(referrer(Some("android-app://x")), None);
        assert_eq!(referrer(None), None);
    }
}
