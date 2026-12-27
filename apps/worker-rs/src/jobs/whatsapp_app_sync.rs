//! `whatsapp-app-sync` (apps/worker/src/whatsapp-app-sync.ts, packages/core/src/platform-apps/
//! whatsapp-app-sync.ts): after a WhatsApp Business app number connects (coexistence), ask Meta
//! for its contacts and chat history (`smb_app_data`) within 24 hours, up to 6 tries. Needs
//! `META_APP_SECRET` (the `appsecret_proof`); without it the sweep is `{ skipped: 1 }`, as in TS.
//! `WHATSAPP_GRAPH_URL` points Graph elsewhere (tests: a fake server).

use crate::db::Cached;
use super::Ctx;
use crate::jobs::back_in_stock::encode_uri_component;
use crate::jobs::member_alerts::{at, now_ms};
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value as Json};
use sha2::Sha256;
use deadpool_postgres::Transaction;
use uuid::Uuid;

const WINDOW_MS: i64 = 24 * 60 * 60_000;
const MAX_ATTEMPTS: f64 = 6.0;

fn graph() -> String {
    std::env::var("WHATSAPP_GRAPH_URL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "https://graph.facebook.com/v26.0".into()).trim_end_matches('/').to_string()
}

fn get<'a>(d: &'a Map<String, Json>, k: &str) -> Option<&'a str> {
    d.get(k).and_then(Json::as_str)
}

/// JS `Number(s ?? 0)`: blank is 0, junk is NaN.
fn js_number(s: Option<&str>) -> f64 {
    match s.map(str::trim) {
        None | Some("") => 0.0,
        Some(t) => t.parse::<f64>().unwrap_or(f64::NAN),
    }
}

/// JS `String(n)` for the attempt counter.
fn js_string(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{}", n as i64)
    } else {
        n.to_string()
    }
}

fn needs(d: &Map<String, Json>) -> Vec<&'static str> {
    let retry = |k: &str| matches!(get(d, k), Some("pending") | Some("failed"));
    let mut out = Vec::new();
    if retry("contactsSync") {
        out.push("smb_app_state_sync");
    }
    if retry("historySync") {
        out.push("history");
    }
    out
}

/// `appSyncDue(detail, now)`.
pub fn due(d: &Map<String, Json>, now: i64) -> bool {
    if get(d, "coexistence") != Some("yes") || needs(d).is_empty() {
        return false;
    }
    let Some(since) = get(d, "appSyncSince").and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok()) else { return false };
    if now - since.timestamp_millis() >= WINDOW_MS {
        return false;
    }
    js_number(get(d, "appSyncAttempts")) < MAX_ATTEMPTS
}

fn iso(ms: i64) -> String {
    at(ms).format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// JS `s.slice(0, n)` (UTF-16 units).
fn cut(s: &str, n: usize) -> String {
    let units: Vec<u16> = s.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&units)
}

/// `requestSmbAppData`: the request id, or the error message TS throws.
async fn request(http: &reqwest::Client, app_secret: &str, token: &str, phone_number_id: &str, sync_type: &str) -> Result<String, String> {
    let mut mac = Hmac::<Sha256>::new_from_slice(app_secret.as_bytes()).map_err(|e| e.to_string())?;
    mac.update(token.as_bytes());
    let proof = hex::encode(mac.finalize().into_bytes());
    let url = format!("{}/{}/smb_app_data?appsecret_proof={proof}", graph(), encode_uri_component(phone_number_id));
    let body = format!(r#"{{"messaging_product":"whatsapp","sync_type":"{sync_type}"}}"#);
    let res = http
        .post(url)
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .timeout(std::time::Duration::from_secs(30))
        .body(body)
        .send()
        .await
        .map_err(|_| "Could not reach Meta.".to_string())?;
    let ok = res.status().is_success();
    let body: Json = res.json().await.unwrap_or_else(|_| json!({}));
    if !ok {
        let err = body.get("error");
        let code = match err.and_then(|e| e.get("code")).and_then(Json::as_f64) {
            Some(c) if c != 0.0 => format!(" ({})", js_string(c)),
            _ => String::new(),
        };
        let msg = err.and_then(|e| e.get("message")).and_then(Json::as_str).map(|m| cut(m, 200)).unwrap_or_else(|| "Meta refused the request.".into());
        return Err(format!("{msg}{code}"));
    }
    Ok(body.get("request_id").and_then(Json::as_str).map(|s| cut(s, 100)).unwrap_or_default())
}

/// `runWhatsappAppSync`: the detail patch.
async fn run_sync(http: &reqwest::Client, app_secret: &str, token: &str, phone_number_id: &str, d: &Map<String, Json>, now: i64) -> Map<String, Json> {
    let attempts = js_number(get(d, "appSyncAttempts")) + 1.0;
    let mut patch = Map::new();
    patch.insert("appSyncAttempts".into(), json!(js_string(attempts)));
    patch.insert("appSyncAt".into(), json!(iso(now)));
    for sync_type in needs(d) {
        let (key, id_key) = if sync_type == "history" { ("historySync", "historyRequestId") } else { ("contactsSync", "contactsRequestId") };
        match request(http, app_secret, token, phone_number_id, sync_type).await {
            Ok(id) => {
                patch.insert(key.into(), json!("requested"));
                if !id.is_empty() {
                    patch.insert(id_key.into(), json!(id));
                }
            }
            Err(e) => {
                patch.insert(key.into(), json!(if attempts >= MAX_ATTEMPTS { "gave_up" } else { "failed" }));
                patch.insert("appSyncError".into(), json!(cut(&e, 200)));
                break;
            }
        }
    }
    if !patch.contains_key("appSyncError") {
        patch.insert("appSyncError".into(), json!(""));
    }
    patch
}

/// `savedToken`: the store's WhatsApp access token, every provider secret opened first.
async fn saved_token(tx: &Transaction<'_>, store: Uuid) -> anyhow::Result<Option<String>> {
    let raw: Option<Json> = tx.q_opt("select notifications from store where id = $1", &[&store]).await?.and_then(|r| r.get(0));
    let parsed = crate::deliver::parse_settings(raw.as_ref());
    let providers = match parsed {
        Some(_) => raw.as_ref().and_then(|n| n.get("providers")).and_then(Json::as_object).cloned().unwrap_or_default(),
        None => Map::new(),
    };
    let keyring = crate::secrets::keyring_from_env();
    let mut token = None;
    for (id, cfg) in &providers {
        for (k, v) in cfg.as_object().into_iter().flatten() {
            let v = v.as_str().unwrap_or_default();
            let v = if crate::secrets::is_encrypted(v) { crate::secrets::decrypt(v, &keyring)? } else { v.to_string() };
            if id == "whatsapp" && k == "accessToken" {
                token = Some(v);
            }
        }
    }
    Ok(token.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()))
}

/// `syncWhatsappAppData`: "synced", "failed" or "skipped".
async fn sync_store(tx: &Transaction<'_>, http: &reqwest::Client, store: Uuid, app_secret: &str, now: i64) -> anyhow::Result<&'static str> {
    let Some(row) = tx.q_opt("select id, detail from platform_account where store_id = $1 and platform = 'whatsapp'", &[&store]).await? else { return Ok("skipped") };
    let id: Uuid = row.get(0);
    let detail: Json = row.get(1);
    let d = detail.as_object().cloned().unwrap_or_default();
    if !due(&d, now) {
        return Ok("skipped");
    }
    let phone = get(&d, "phoneNumberId").unwrap_or("").to_string();
    let token = saved_token(tx, store).await?;
    let patch = match token {
        Some(t) if !phone.is_empty() => run_sync(http, app_secret, &t, &phone, &d, now).await,
        _ => {
            let mut p = Map::new();
            p.insert("appSyncAttempts".into(), json!(js_string(js_number(get(&d, "appSyncAttempts")) + 1.0)));
            p.insert("appSyncError".into(), json!("The WhatsApp access token or number is missing. Connect again."));
            p
        }
    };
    let failed = patch.get("appSyncError").and_then(Json::as_str).is_some_and(|e| !e.is_empty());
    let mut next = d;
    for (k, v) in patch {
        next.insert(k, v);
    }
    tx.exec("update platform_account set detail = $1, updated_at = $2 where id = $3", &[&Json::Object(next), &at(now), &id]).await?;
    Ok(if failed { "failed" } else { "synced" })
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let Some(app_secret) = std::env::var("META_APP_SECRET").ok().filter(|s| !s.is_empty()) else { return Ok(json!({ "skipped": 1 })) };
    let stores = crate::db::store_ids(&ctx.pool, "select stores_with_whatsapp_app_sync_due() as id", &[]).await?;
    let (mut synced, mut failed) = (0, 0);
    let now = now_ms();
    for store in &stores {
        let out: anyhow::Result<&'static str> = async {
            let sid: Uuid = store.parse()?;
            let mut client = ctx.pool.get().await?;
            let tx = client.transaction().await?;
            // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
            tx.exec("select set_config('app.store_id', $1, true)", &[&store]).await?;
            let r = sync_store(&tx, &ctx.http, sid, &app_secret, now).await?;
            tx.commit().await?;
            Ok(r)
        }
        .await;
        match out.unwrap_or("failed") {
            "synced" => synced += 1,
            "failed" => failed += 1,
            _ => {}
        }
    }
    if failed > 0 {
        eprintln!("whatsapp app sync failed synced {synced} failed {failed}");
    }
    Ok(json!({ "synced": synced, "failed": failed }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn due_like_ts() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-12-07T05:00:00Z").unwrap().timestamp_millis();
        let d = |v: Json| v.as_object().unwrap().clone();
        assert!(due(&d(json!({ "coexistence": "yes", "contactsSync": "pending", "appSyncSince": "2026-12-07T01:00:00.000Z", "appSyncAttempts": "5" })), now));
        assert!(!due(&d(json!({ "coexistence": "yes", "contactsSync": "pending", "appSyncSince": "2026-12-07T01:00:00.000Z", "appSyncAttempts": "6" })), now));
        assert!(!due(&d(json!({ "coexistence": "yes", "contactsSync": "requested", "historySync": "gave_up", "appSyncSince": "2026-12-07T01:00:00.000Z" })), now));
        assert!(!due(&d(json!({ "coexistence": "yes", "historySync": "failed", "appSyncSince": "2026-12-06T05:00:00.000Z" })), now));
        assert_eq!(js_string(js_number(Some("x")) + 1.0), "NaN");
        assert_eq!(cut("abcdef", 3), "abc");
    }
}
