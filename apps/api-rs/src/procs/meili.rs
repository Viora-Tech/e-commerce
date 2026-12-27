//! The Meilisearch app (`meilisearch.*`; packages/api/src/routers/meilisearch.ts,
//! packages/api/src/services/meilisearch.service.ts and packages/plugin-meilisearch/src/
//! {settings,client,server,documents}.ts): the app page with live index numbers, the settings
//! form, the connection test (index + search-only key) and "Reindex now" (an app job).
//! Meilisearch sits at the merchant's address: calls go through `outside::merchant_send`
//! (safe fetch unless the origin is in `MEILISEARCH_TRUSTED_ORIGINS`).
use super::bull_writer::{self, Job, P};
use super::outside;
use super::{In, R};
use crate::crypto::Keyring;
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use std::time::Duration;

const ID: &str = "meilisearch";
const MAX_BYTES: u64 = 5_000_000;
const TRUSTED_ENV: &str = "MEILISEARCH_TRUSTED_ORIGINS";
/// `REINDEX_STALE_MS`.
const REINDEX_STALE_MS: i64 = 30 * 60_000;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad_request(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

// ---- settings ----------------------------------------------------------------------------

/// `parseMeilisearchSettings`: `MeilisearchSettingsSchema.safeParse(raw ?? {})`, else the
/// defaults. Unknown keys are dropped (zod's object strips them).
pub(super) fn parse_settings(raw: &Value) -> Value {
    let defaults = || {
        json!({
            "host": "", "adminKey": "", "searchKey": "", "searchKeyUid": "", "synonyms": [],
            "lastSyncAt": null, "lastSyncCount": null, "lastError": null, "reindexRequestedAt": null,
        })
    };
    let empty = Map::new();
    let o = match raw {
        Value::Null => &empty,
        Value::Object(o) => o,
        _ => return defaults(),
    };
    let mut out = Map::new();
    for k in ["host", "adminKey", "searchKey", "searchKeyUid"] {
        match o.get(k) {
            None => out.insert(k.into(), json!("")),
            Some(Value::String(t)) => out.insert(k.into(), json!(t)),
            Some(_) => return defaults(),
        };
    }
    match o.get("synonyms") {
        None => {
            out.insert("synonyms".into(), json!([]));
        }
        Some(Value::Array(gs)) if gs.iter().all(|g| g.as_array().is_some_and(|ws| ws.iter().all(Value::is_string))) => {
            out.insert("synonyms".into(), Value::Array(gs.clone()));
        }
        Some(_) => return defaults(),
    }
    for k in ["lastSyncAt", "lastSyncCount", "lastError", "reindexRequestedAt"] {
        let v = o.get(k).cloned().unwrap_or(Value::Null);
        let ok = match (&v, k) {
            (Value::Null, _) => true,
            (Value::String(_), "lastSyncAt" | "lastError" | "reindexRequestedAt") => true,
            (Value::Number(n), "lastSyncCount") => n.as_f64().is_some_and(|f| f.is_finite() && f.fract() == 0.0 && f >= 0.0),
            _ => false,
        };
        if !ok {
            return defaults();
        }
        out.insert(k.into(), v);
    }
    Value::Object(out)
}

/// `normaliseMeilisearchHost`: origin plus any path, no trailing slash; None when not an
/// http(s) URL or it carries a username or password. Non-ASCII text hands back (IDNA).
pub(super) fn normalise_host(input: &str) -> R<Option<String>> {
    let value = super::mo_values::js_trim(input);
    if value.is_empty() {
        return Ok(None);
    }
    if !value.is_ascii() {
        return Err(hand_back("meilisearch address with non-ASCII text"));
    }
    let has_scheme = regex::Regex::new(r"(?i)^[a-z][a-z0-9+.-]*:").expect("scheme re").is_match(value);
    let text = if has_scheme { value.to_string() } else { format!("https://{value}") };
    let Ok(url) = url::Url::parse(&text) else { return Ok(None) };
    if url.scheme() != "https" && url.scheme() != "http" {
        return Ok(None);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Ok(None);
    }
    Ok(Some(format!("{}{}", url.origin().ascii_serialization(), url.path().trim_end_matches('/'))))
}

/// `meilisearchSettingsView`.
fn view(st: &Value) -> R<Value> {
    let live = normalise_host(s(st, "host"))?.is_some() && (!s(st, "searchKey").is_empty() || !s(st, "adminKey").is_empty()) && !st["lastSyncAt"].is_null();
    Ok(json!({
        "host": s(st, "host"),
        "hasAdminKey": !s(st, "adminKey").is_empty(),
        "hasSearchKey": !s(st, "searchKey").is_empty(),
        "synonyms": st["synonyms"],
        "lastSyncAt": st["lastSyncAt"],
        "lastSyncCount": st["lastSyncCount"],
        "lastError": st["lastError"],
        "reindexing": !st["reindexRequestedAt"].is_null(),
        "live": live,
    }))
}

/// `requireInstalled` then `loadMeilisearchEntry(...).settings`.
async fn settings(ctx: &Ctx<'_>) -> R<Value> {
    let (installed, raw) = super::kit_batch4::app_entry(ctx, ID).await?;
    if !installed {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Install the Meilisearch app first")));
    }
    Ok(parse_settings(&raw))
}

/// `updateMeilisearchEntry`: re-read under the row lock, change, save.
async fn update(ctx: &Ctx<'_>, change: impl FnOnce(&mut Value)) -> R<Value> {
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    let mut next = parse_settings(apps.get("settings").and_then(|s| s.get(ID)).unwrap_or(&Value::Null));
    change(&mut next);
    super::kit_writes_apps1::put_app(ctx, apps, ID, next.clone()).await?;
    Ok(next)
}

fn secret(ctx: &Ctx<'_>) -> R<String> {
    ctx.keys.current.clone().ok_or_else(|| hand_back("no SETTINGS_SECRET"))
}

// ---- the client --------------------------------------------------------------------------

/// A `MeiliError`: its message (with any detail).
#[derive(Debug)]
pub(super) struct MeiliErr {
    pub code: &'static str,
    pub message: String,
}

fn meili(code: &'static str, detail: Option<&str>) -> MeiliErr {
    let base = match code {
        "unauthorized" => "Meilisearch did not accept the key. Use the master key or an admin API key, and paste it again.",
        "not-found" => "Meilisearch has no such index yet. Run Reindex now.",
        "bad-request" => "Meilisearch refused the request. It may be an older version of Meilisearch.",
        "unreachable" => "Could not reach Meilisearch at that address. Check the address and that Meilisearch is running.",
        "bad-response" => "Meilisearch sent an answer we could not read. Check the address points at it.",
        _ => "Meilisearch could not finish the update.",
    };
    let message = match detail {
        Some(d) if !d.is_empty() => format!("{base} {d}"),
        _ => base.to_string(),
    };
    MeiliErr { code, message }
}

pub(super) struct Client {
    base: String,
    key: String,
    timeout_ms: u64,
}

/// `clientWith`: the normalised address and the decrypted key (`decryptSecret(blob, secret)`:
/// the current secret only), or None.
fn client_with(ctx: &Ctx<'_>, st: &Value, blob: &str, timeout_ms: u64) -> R<Option<Client>> {
    let Some(host) = normalise_host(s(st, "host"))? else { return Ok(None) };
    if blob.is_empty() {
        return Ok(None);
    }
    let ring = Keyring { current: Some(secret(ctx)?), previous: vec![] };
    let key = match crate::crypto::decrypt_secret(blob, &ring) {
        Ok(Some(k)) => k,
        _ => return Ok(None),
    };
    Ok(Some(Client { base: host.trim_end_matches('/').to_string(), key, timeout_ms }))
}

fn admin_client(ctx: &Ctx<'_>, st: &Value, timeout_ms: u64) -> R<Option<Client>> {
    client_with(ctx, st, s(st, "adminKey"), timeout_ms)
}

/// `encodeURIComponent`.
fn enc(v: &str) -> String {
    let mut out = String::new();
    for b in v.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn index_path(uid: &str) -> String {
    format!("/indexes/{}", enc(uid))
}

impl Client {
    /// `send(path, init)`: status mapping, capped body, JSON.
    async fn send(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, MeiliErr> {
        let url = format!("{}{path}", self.base);
        let mut headers = vec![("accept", "application/json".to_string()), ("authorization", format!("Bearer {}", self.key))];
        if body.is_some() {
            headers.push(("content-type", "application/json".to_string()));
        }
        let text = body.map(Value::to_string);
        let f = outside::merchant_send(method, &url, text.as_deref(), &headers, TRUSTED_ENV, self.timeout_ms).await.map_err(|_| meili("unreachable", None))?;
        let status = f.status;
        match status {
            401 | 403 => return Err(meili("unauthorized", None)),
            404 => return Err(meili("not-found", None)),
            _ => {}
        }
        let bytes = outside::read_capped(f, MAX_BYTES).await;
        let parsed = match bytes {
            Some(b) if !b.is_empty() => outside::json_of(&b).ok_or_else(|| meili("bad-response", None))?,
            _ => Value::Null,
        };
        if status == 400 {
            let msg = parsed.get("message").and_then(Value::as_str).unwrap_or("");
            let clipped: String = String::from_utf16_lossy(&msg.encode_utf16().take(300).collect::<Vec<u16>>());
            return Err(meili("bad-request", Some(&clipped)));
        }
        if !(200..300).contains(&status) {
            return Err(meili(if status >= 500 { "unreachable" } else { "bad-response" }, None));
        }
        Ok(parsed)
    }

    async fn task_of(&self, method: &str, path: &str, body: Option<&Value>) -> Result<i64, MeiliErr> {
        let raw = self.send(method, path, body).await?;
        match raw.get("taskUid") {
            // A uid that is not a whole number would make `/tasks/1.5`: left to TS.
            Some(Value::Number(n)) => n.as_i64().ok_or_else(|| meili("bad-response", None)),
            _ => Err(meili("bad-response", None)),
        }
    }

    async fn version(&self) -> Result<String, MeiliErr> {
        let raw = self.send("GET", "/version", None).await?;
        raw.get("pkgVersion").and_then(Value::as_str).map(str::to_string).ok_or_else(|| meili("bad-response", None))
    }

    /// `waitForTask`: polls every 250 ms for up to 120 s.
    async fn wait_for_task(&self, uid: i64) -> Result<(), MeiliErr> {
        let deadline = tokio::time::Instant::now() + Duration::from_millis(120_000);
        loop {
            let raw = self.send("GET", &format!("/tasks/{uid}"), None).await?;
            let Some(status) = raw.get("status").and_then(Value::as_str) else { return Err(meili("bad-response", None)) };
            let error = raw.get("error").and_then(|e| e.get("message")).and_then(Value::as_str).unwrap_or("");
            match status {
                "succeeded" => return Ok(()),
                "failed" | "canceled" => return Err(meili("task-failed", Some(error))),
                _ => {}
            }
            if tokio::time::Instant::now() > deadline {
                return Err(meili("unreachable", None));
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }

    async fn stats(&self, uid: &str) -> Result<(Value, bool), MeiliErr> {
        let raw = self.send("GET", &format!("{}/stats", index_path(uid)), None).await?;
        let Some(n @ Value::Number(_)) = raw.get("numberOfDocuments") else { return Err(meili("bad-response", None)) };
        Ok((n.clone(), raw.get("isIndexing") == Some(&Value::Bool(true))))
    }

    async fn update_settings(&self, uid: &str, synonyms: &Value) -> Result<(), MeiliErr> {
        let body = index_settings(synonyms);
        let t = self.task_of("PATCH", &format!("{}/settings", index_path(uid)), Some(&body)).await?;
        self.wait_for_task(t).await
    }

    /// `ensureIndex`: create it (a failed "already exists" task is fine), then the settings.
    async fn ensure_index(&self, uid: &str, synonyms: &Value) -> Result<(), MeiliErr> {
        let created = async {
            let t = self.task_of("POST", "/indexes", Some(&json!({ "uid": uid, "primaryKey": "id" }))).await?;
            self.wait_for_task(t).await
        }
        .await;
        if let Err(e) = created {
            if e.code != "task-failed" {
                return Err(e);
            }
        }
        self.update_settings(uid, synonyms).await
    }

    async fn create_search_key(&self, name: &str, indexes: &[String]) -> Result<(String, String), MeiliErr> {
        let body = json!({
            "name": name,
            "description": "Storefront search, created by the Meilisearch app",
            "actions": ["search"],
            "indexes": indexes,
            "expiresAt": null,
        });
        let raw = self.send("POST", "/keys", Some(&body)).await?;
        match (raw.get("key").and_then(Value::as_str), raw.get("uid").and_then(Value::as_str)) {
            (Some(k), Some(u)) => Ok((k.to_string(), u.to_string())),
            _ => Err(meili("bad-response", None)),
        }
    }

    async fn delete_key(&self, uid: &str) -> Result<(), MeiliErr> {
        self.send("DELETE", &format!("/keys/{}", enc(uid)), None).await.map(|_| ())
    }
}

/// `synonymsMap`: every word of a group maps to the others; a word in two groups gets both.
fn synonyms_map(groups: &Value) -> Value {
    let mut order: Vec<String> = Vec::new();
    let mut out: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    for g in groups.as_array().into_iter().flatten() {
        let words: Vec<&str> = g.as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        for w in &words {
            if !out.contains_key(*w) {
                order.push(w.to_string());
                out.insert(w.to_string(), Vec::new());
            }
            for o in &words {
                let others = out.get_mut(*w).expect("present");
                if o != w && !others.iter().any(|x| x == o) {
                    others.push(o.to_string());
                }
            }
        }
    }
    let mut m = Map::new();
    for w in order {
        let others = out.remove(&w).unwrap_or_default();
        m.insert(w, json!(others));
    }
    // JS `Object.fromEntries` puts integer-like keys first; hand that order to TS's shape.
    Value::Object(m)
}

/// `indexSettings(synonyms)` (documents.ts).
fn index_settings(synonyms: &Value) -> Value {
    json!({
        "searchableAttributes": ["title", "vendor", "type", "tags", "skus", "options", "handle", "collections", "description"],
        "displayedAttributes": ["id", "handle", "title"],
        "filterableAttributes": ["available", "min_price", "max_price", "vendor", "type", "tags", "collections"],
        "sortableAttributes": ["min_price", "created_at", "title"],
        "rankingRules": ["words", "typo", "proximity", "attribute", "sort", "exactness"],
        "typoTolerance": {
            "enabled": true,
            "minWordSizeForTypos": { "oneTypo": 4, "twoTypos": 8 },
            "disableOnAttributes": ["skus", "handle"],
        },
        "synonyms": synonyms_map(synonyms),
        // documents.ts: deep pages up to 1000 hits.
        "pagination": { "maxTotalHits": 1000 },
    })
}

/// A synonym word that JS would put first in an object (an array index): TS's key order then
/// differs from insertion order, so hand back.
fn synonyms_reorder(groups: &Value) -> bool {
    groups.as_array().into_iter().flatten().flat_map(|g| g.as_array().into_iter().flatten()).filter_map(Value::as_str).any(|w| {
        !w.is_empty() && w.bytes().all(|b| b.is_ascii_digit()) && (w == "0" || !w.starts_with('0')) && w.parse::<u64>().is_ok_and(|n| n < 4_294_967_295)
    })
}

fn products_index(ctx: &Ctx<'_>) -> String {
    format!("products_{}", ctx.scope.member.store_id)
}

// ---- procedures --------------------------------------------------------------------------

/// `meilisearch.get` (`getMeilisearchPage`).
pub async fn get(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let st = settings(ctx).await?;
    let mut out = view(&st)?;
    let o = out.as_object_mut().expect("view object");
    match admin_client(ctx, &st, 5_000)? {
        None => {
            o.insert("documents".into(), Value::Null);
            o.insert("indexing".into(), json!(false));
            o.insert("statsError".into(), Value::Null);
        }
        Some(c) => match c.stats(&products_index(ctx)).await {
            Ok((n, indexing)) => {
                o.insert("documents".into(), n);
                o.insert("indexing".into(), json!(indexing));
                o.insert("statsError".into(), Value::Null);
            }
            Err(e) => {
                o.insert("documents".into(), Value::Null);
                o.insert("indexing".into(), json!(false));
                o.insert("statsError".into(), json!(e.message));
            }
        },
    }
    Ok(V::J(out))
}

/// `meilisearch.save` (`saveMeilisearchSettings`).
pub async fn save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let patch = super::kit_writes_a::parse_in(zprog!("in_meili_save"), &i)?;
    let before = settings(ctx).await?;
    let p_host = patch.get("host").and_then(Value::as_str);
    let p_key = patch.get("adminKey").and_then(Value::as_str);
    let host: Option<String> = match p_host {
        Some("") => Some(String::new()),
        Some(h) => Some(normalise_host(h)?.ok_or_else(|| bad_request("That does not look like a web address."))?),
        None => None,
    };
    let moved = host.as_deref().is_some_and(|h| h != s(&before, "host")) || p_key.is_some_and(|k| !k.is_empty());
    let removing = p_key == Some("");
    if let Some(syn) = patch.get("synonyms") {
        if synonyms_reorder(syn) {
            return Err(hand_back("synonym word JS would order first"));
        }
    }
    if moved || removing {
        // `revokeSearchKey(before)`: failures are ignored.
        if !s(&before, "searchKeyUid").is_empty() {
            if let Some(c) = admin_client(ctx, &before, 15_000)? {
                let _ = c.delete_key(s(&before, "searchKeyUid")).await;
            }
        }
    }
    let enc_key = match p_key {
        Some(k) if !k.is_empty() => Some(crate::crypto::encrypt_secret(k, &secret(ctx)?)),
        _ => None,
    };
    let synonyms = patch.get("synonyms").map(|gs| Value::Array(gs.as_array().into_iter().flatten().filter(|g| g.as_array().is_some_and(|w| w.len() >= 2)).cloned().collect()));
    let next = update(ctx, |out| {
        if let Some(h) = &host {
            out["host"] = json!(h);
        }
        if p_key.is_some() {
            out["adminKey"] = json!(enc_key.clone().unwrap_or_default());
        }
        if moved || removing {
            out["searchKey"] = json!("");
            out["searchKeyUid"] = json!("");
            out["lastSyncAt"] = Value::Null;
            out["lastSyncCount"] = Value::Null;
            out["lastError"] = Value::Null;
        }
        if let Some(sy) = &synonyms {
            out["synonyms"] = sy.clone();
        }
    })
    .await?;
    if synonyms.is_some() && !moved && !next["lastSyncAt"].is_null() {
        if let Some(c) = admin_client(ctx, &next, 15_000)? {
            c.update_settings(&products_index(ctx), &next["synonyms"]).await.map_err(|e| bad_request(e.message))?;
        }
    }
    let out = V::J(view(&next)?);
    super::writes::record_change(ctx, "meilisearch.save", &i, &out).await;
    Ok(out)
}

/// `meilisearch.test` (`testMeilisearch` -> `connectMeilisearch`).
pub async fn test(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let st = settings(ctx).await?;
    if normalise_host(s(&st, "host"))?.is_none() {
        return Err(bad_request("Add your Meilisearch address first."));
    }
    if s(&st, "adminKey").is_empty() {
        return Err(bad_request("Add the Meilisearch admin key first."));
    }
    if synonyms_reorder(&st["synonyms"]) {
        return Err(hand_back("synonym word JS would order first"));
    }
    let Some(c) = admin_client(ctx, &st, 15_000)? else { return Err(bad_request(meili("unauthorized", None).message)) };
    let version = c.version().await.map_err(|e| bad_request(e.message))?;
    let index = products_index(ctx);
    c.ensure_index(&index, &st["synonyms"]).await.map_err(|e| bad_request(e.message))?;
    if !s(&st, "searchKey").is_empty() {
        return Ok(V::J(json!({ "version": version, "searchKey": true })));
    }
    let name = format!("storefront-{}", ctx.scope.member.store_id);
    match c.create_search_key(&name, std::slice::from_ref(&index)).await {
        Ok((key, uid)) => {
            let blob = crate::crypto::encrypt_secret(&key, &secret(ctx)?);
            update(ctx, |out| {
                out["searchKey"] = json!(blob);
                out["searchKeyUid"] = json!(uid);
            })
            .await?;
            Ok(V::J(json!({ "version": version, "searchKey": true })))
        }
        Err(e) if e.code == "unauthorized" => Ok(V::J(json!({ "version": version, "searchKey": false }))),
        Err(e) => Err(bad_request(e.message)),
    }
}

/// `meilisearch.reindex` (`requestReindex`): queues `meilisearch:reindex` on `{apps}-jobs`; a
/// second click while one waits (under 30 minutes old) is a no-op.
pub async fn reindex(ctx: &Ctx<'_>, i: In) -> R<V> {
    let st = settings(ctx).await?;
    if !bull_writer::configured() {
        return Err(hand_back("no BullMQ connection (TS queues the reindex job)"));
    }
    if normalise_host(s(&st, "host"))?.is_none() || s(&st, "adminKey").is_empty() {
        return Err(bad_request("Connect Meilisearch first."));
    }
    let now = chrono::Utc::now();
    let now_ms = now.timestamp_millis();
    // `Date.parse(reindexRequestedAt)`: only the ISO form TS itself writes is read here.
    let pending = match st["reindexRequestedAt"].as_str() {
        None => None,
        Some(t) => match chrono::DateTime::parse_from_rfc3339(t) {
            Ok(d) if t.len() == 24 && t.ends_with('Z') => Some(d.timestamp_millis()),
            _ => return Err(hand_back("reindexRequestedAt not in toISOString form")),
        },
    };
    let out = if pending.is_some_and(|p| now_ms - p < REINDEX_STALE_MS) {
        V::J(view(&st)?)
    } else {
        let at = now.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
        let next = update(ctx, |out| out["reindexRequestedAt"] = json!(at)).await?;
        let store = ctx.scope.member.store_id.to_string();
        let job_id = format!("{store}:{ID}:reindex-{now_ms}");
        let data_json = json!({ "storeId": store, "pluginId": ID, "name": "reindex", "data": {} }).to_string();
        let opts = vec![
            ("jobId", P::s(job_id.clone())),
            ("attempts", P::n(3.0)),
            ("backoff", P::Map(vec![("type".into(), P::s("exponential")), ("delay".into(), P::n(5000.0))])),
            ("removeOnComplete", P::Bool(true)),
        ];
        bull_writer::add(Job { queue: "{apps}-jobs", name: "meilisearch:reindex", data_json, job_id, delay: 0, opts }).await;
        V::J(view(&next)?)
    };
    super::writes::record_change(ctx, "meilisearch.reindex", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn settings_and_host() {
        let d = super::parse_settings(&json!({ "host": 3 }));
        assert_eq!(d["host"], json!(""));
        let p = super::parse_settings(&json!({ "host": "h", "x": 1, "lastSyncCount": 4 }));
        assert_eq!(p["host"], json!("h"));
        assert!(p.get("x").is_none());
        assert_eq!(super::normalise_host("search.example.test/").ok().flatten().as_deref(), Some("https://search.example.test"));
        assert_eq!(super::normalise_host("ftp://x.test").ok().flatten(), None);
        assert_eq!(super::normalise_host("https://u:p@x.test").ok().flatten(), None);
        assert_eq!(super::enc("products_a b"), "products_a%20b");
        let m = super::synonyms_map(&json!([["tee", "t-shirt"], ["tee", "top"]]));
        assert_eq!(m, json!({ "tee": ["t-shirt", "top"], "t-shirt": ["tee"], "top": ["tee"] }));
    }
}
