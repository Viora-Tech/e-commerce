//! indexnow: a copy of `createIndexNowSweep` / `runIndexNowStore` (apps/worker/src/indexnow.ts) and
//! the rules in `@commerce/core` seo/indexnow.ts + indexnow-service.ts. One batched POST per store
//! to IndexNow. Production only in TS (`enabled: NODE_ENV === 'production'`); the endpoint can be
//! pointed at a fake server with `INDEXNOW_ENDPOINT` (tests only).

use crate::db::Cached;
use super::Ctx;
use crate::db::with_store;
use futures_util::FutureExt;
use redis::AsyncCommands;
use serde_json::{json, Value as Json};
use uuid::Uuid;

pub const INDEXNOW_ENDPOINT: &str = "https://api.indexnow.org/indexnow";
const INDEXNOW_MAX_URLS: i64 = 10_000;
const KEEP_SECONDS: u64 = 24 * 60 * 60;

fn removed_key(store: &str) -> String {
    format!("indexnow:removed:{store}")
}
fn cursor_key(store: &str) -> String {
    format!("indexnow:since:{store}")
}

/// JS `encodeURIComponent`.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        let c = b as char;
        if c.is_ascii_alphanumeric() || "-_.!~*'()".contains(c) {
            out.push(c);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `readIndexNowKey`: `preferences.indexNow.key` when it is 32 lowercase hex characters.
fn read_key(prefs: Option<&Json>) -> Option<String> {
    let k = prefs?.get("indexNow")?.get("key")?.as_str()?;
    (k.len() == 32 && k.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))).then(|| k.to_string())
}

/// `searchIndexable(parsePreferences(p))`: no password page and search engines allowed. Same
/// per-part fallback as storefront-rs `seo.rs` `lock_from_preferences` (copied; to be shared).
fn indexable(prefs: Option<&Json>) -> bool {
    let obj = prefs.and_then(|v| v.as_object());
    let part = |k: &str| obj.and_then(|o| o.get(k));
    let enabled = match part("password") {
        Some(Json::Object(p)) => {
            let en = match p.get("enabled") {
                None => Some(false),
                Some(Json::Bool(b)) => Some(*b),
                _ => None,
            };
            let pw = match p.get("password") {
                None => Some(String::new()),
                Some(Json::String(s)) if s.chars().count() <= 100 => Some(s.clone()),
                _ => None,
            };
            let msg_ok = matches!(p.get("message"), None | Some(Json::String(_)));
            match (en, pw) {
                (Some(en), Some(pw)) if msg_ok && (!en || pw.trim().chars().count() >= 4) => en,
                _ => false,
            }
        }
        _ => false,
    };
    let search_engines = match part("indexing") {
        Some(Json::Object(i)) => {
            let se = match i.get("searchEngines") {
                None => Some(true),
                Some(Json::Bool(b)) => Some(*b),
                _ => None,
            };
            let ai_ok = matches!(i.get("aiCrawlers"), None | Some(Json::Bool(_)));
            match se {
                Some(v) if ai_ok => v,
                _ => true,
            }
        }
        _ => true,
    };
    !enabled && search_engines
}

/// `indexNowTarget`: the host to ping (live custom primary domain, indexable) and the key.
async fn target(ctx: &Ctx, store: &str) -> anyhow::Result<(Option<String>, Option<String>)> {
    let sid: Uuid = store.parse()?;
    with_store(&ctx.pool, store, |tx| {
        async move {
            let prefs: Option<Json> = tx.q_opt("select preferences from store where id = $1", &[&sid]).await?.and_then(|r| r.get(0));
            let domain = tx
                .q_opt("select hostname, kind, status, ssl_status from store_domain where is_primary = true", &[])
                .await?;
            let host = match domain {
                Some(d) if indexable(prefs.as_ref()) => {
                    let (h, kind, status, ssl): (String, String, String, String) = (d.get(0), d.get(1), d.get(2), d.get(3));
                    let h = h.to_lowercase();
                    let local = h == "localhost" || h.ends_with(".localhost");
                    (kind == "custom" && status == "active" && ssl == "active" && !local).then_some(h)
                }
                _ => None,
            };
            Ok((host, read_key(prefs.as_ref())))
        }
        .boxed()
    })
    .await
}

/// `indexNowChangedPaths`.
async fn changed_paths(ctx: &Ctx, store: &str, since: chrono::DateTime<chrono::Utc>) -> anyhow::Result<Vec<String>> {
    with_store(&ctx.pool, store, |tx| {
        async move {
            let mut out = Vec::new();
            for (sql, prefix) in [
                ("select handle from product where updated_at > $1 and status in ('active','archived') and is_system_test = false limit $2", "products"),
                ("select handle from collection where updated_at > $1 and status = 'active' limit $2", "collections"),
                ("select handle from page where updated_at > $1 and published_at is not null limit $2", "pages"),
            ] {
                // rust-api-ok: three fixed queries (products, collections, pages), not one per row
                for r in tx.q(sql, &[&since, &INDEXNOW_MAX_URLS]).await? {
                    out.push(format!("/{prefix}/{}", encode_uri_component(r.get::<_, &str>(0))));
                }
            }
            Ok(out)
        }
        .boxed()
    })
    .await
}

/// `ensureIndexNowKey`: made and saved once.
async fn ensure_key(ctx: &Ctx, store: &str) -> anyhow::Result<String> {
    let sid: Uuid = store.parse()?;
    with_store(&ctx.pool, store, |tx| {
        async move {
            let prefs: Option<Json> = tx.q_opt("select preferences from store where id = $1", &[&sid]).await?.and_then(|r| r.get(0));
            if let Some(k) = read_key(prefs.as_ref()) {
                return Ok(k);
            }
            let key = format!("{:032x}", Uuid::new_v4().as_u128());
            let patch = json!({ "indexNow": { "key": key } }).to_string();
            tx.exec("update store set preferences = coalesce(preferences, '{}'::jsonb) || $1::text::jsonb where id = $2", &[&patch, &sid]).await?;
            Ok(key)
        }
        .boxed()
    })
    .await
}

/// `indexNowPayloads`.
pub fn payloads(host: &str, key: &str, paths: &[String]) -> Vec<Json> {
    let origin = format!("https://{host}");
    let mut seen = std::collections::HashSet::new();
    let urls: Vec<String> = paths
        .iter()
        .map(|p| p.trim())
        .filter(|p| p.starts_with('/') && !p.starts_with("//"))
        .map(|p| format!("{origin}{p}"))
        .filter(|u| seen.insert(u.clone()))
        .collect();
    urls.chunks(INDEXNOW_MAX_URLS as usize)
        .map(|c| json!({ "host": host, "key": key, "keyLocation": format!("{origin}/{key}.txt"), "urlList": c }))
        .collect()
}

/// `runIndexNowStore`: returns the number of URLs sent.
async fn run_store(ctx: &Ctx, http: &reqwest::Client, endpoint: &str, store: &str, now: &str) -> anyhow::Result<usize> {
    let mut r = ctx.redis.clone();
    let (host, key) = target(ctx, store).await?;
    let Some(host) = host else {
        let _: () = r.del(cursor_key(store)).await?;
        return Ok(0);
    };
    let since: Option<String> = r.get(cursor_key(store)).await?;
    let _: () = r.set_ex(cursor_key(store), now, KEEP_SECONDS).await?;
    let Some(since) = since else { return Ok(0) };
    let since = chrono::DateTime::parse_from_rfc3339(&since)?.with_timezone(&chrono::Utc);
    let mut paths = changed_paths(ctx, store, since).await?;
    let (removed, _): (Vec<String>, i64) = redis::pipe().atomic().lrange(removed_key(store), 0, -1).del(removed_key(store)).query_async(&mut r).await?;
    paths.extend(removed);
    if paths.is_empty() {
        return Ok(0);
    }
    let key = match key {
        Some(k) => k,
        None => ensure_key(ctx, store).await?,
    };
    let mut urls = 0;
    let mut statuses = Vec::new();
    for body in payloads(&host, &key, &paths) {
        urls += body["urlList"].as_array().map(|a| a.len()).unwrap_or(0);
        let res = http
            .post(endpoint)
            .header("content-type", "application/json; charset=utf-8")
            .body(body.to_string())
            .timeout(std::time::Duration::from_secs(10))
            .send()
            .await;
        statuses.push(res.map(|r| r.status().as_u16().to_string()).unwrap_or_else(|_| "error".into()));
    }
    println!("indexnow {store} {host} urls={urls} statuses={statuses:?}");
    Ok(urls)
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let endpoint = std::env::var("INDEXNOW_ENDPOINT").unwrap_or_else(|_| INDEXNOW_ENDPOINT.into());
    let http = reqwest::Client::new();
    // `now.toISOString()`.
    let now = super::prune::js_now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
    let client = ctx.pool.get().await?;
    let hosts: Vec<String> = client.q("select live_storefront_hosts() as host", &[]).await?.iter().map(|r| r.get(0)).collect();
    drop(client);
    let (mut stores, mut sent) = (0, 0);
    for hostname in hosts {
        let route = {
            let c = ctx.pool.get().await?;
            // rust-api-ok: resolve_host() takes one host and returns one row; one call per live host, as TS
            c.q_opt("select store_id, redirect from resolve_host($1)", &[&hostname.to_lowercase()]).await?
        };
        let Some(route) = route else { continue };
        let (store, redirect): (Option<Uuid>, Option<bool>) = (route.get(0), route.get(1));
        let Some(store) = store else { continue };
        if redirect == Some(true) {
            continue;
        }
        match run_store(ctx, &http, &endpoint, &store.to_string(), &now).await {
            Ok(n) if n > 0 => {
                stores += 1;
                sent += n;
            }
            Ok(_) => {}
            Err(e) => eprintln!("indexnow run failed {hostname}: {e:#}"),
        }
    }
    Ok(json!({ "stores": stores, "sent": sent }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_like_js() {
        assert_eq!(encode_uri_component("key board/é?'x'"), "key%20board%2F%C3%A9%3F'x'");
    }

    #[test]
    fn payload_dedupes_and_orders() {
        let p = payloads("shop.in", "k", &["/a".into(), " /a ".into(), "//x".into(), "/b".into()]);
        assert_eq!(p[0].to_string(), r#"{"host":"shop.in","key":"k","keyLocation":"https://shop.in/k.txt","urlList":["https://shop.in/a","https://shop.in/b"]}"#);
    }
}
