//! The Shopify token sweep (`shopify-token-sweep`, daily): `createShopifyTokenSweep`
//! (apps/worker/src/shopify-token-sweep.ts) with `migrateSavedAppToken` and `migrateAppToken`
//! (packages/plugin-shopify-import/src/connection.ts, app-install.ts). Every store whose Koomerce
//! app connection still holds a non-expiring offline token has it swapped for an expiring one
//! (Shopify's token exchange) and the new credential saved, encrypted.
//!
//! `SHOPIFY_OAUTH_BASE` sends the exchange to `<base>/<shop>/admin/oauth/access_token` (tests: a
//! fake server); unset, it is `https://<shop>/admin/oauth/access_token`.

use crate::db::Cached;
use super::Ctx;
use chrono::{SecondsFormat, TimeZone, Utc};
use serde_json::{json, Map, Value as Json};
use std::time::Duration;
use deadpool_postgres::Transaction;

/// `URLSearchParams.toString()`: application/x-www-form-urlencoded.
pub fn form_encode(pairs: &[(&str, &str)]) -> String {
    let enc = |s: &str| {
        let mut out = String::new();
        for b in s.bytes() {
            match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'*' | b'-' | b'.' | b'_' => out.push(b as char),
                b' ' => out.push('+'),
                _ => out.push_str(&format!("%{b:02X}")),
            }
        }
        out
    };
    pairs.iter().map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect::<Vec<_>>().join("&")
}

/// `inSeconds`: an ISO time `s` seconds from `now_ms`, for a positive number; else null.
fn in_seconds(s: &Json, now_ms: i64) -> Json {
    match s.as_f64() {
        Some(n) if n > 0.0 => {
            let ms = (now_ms as f64 + n * 1000.0).trunc() as i64;
            match Utc.timestamp_millis_opt(ms).single() {
                Some(t) => json!(t.to_rfc3339_opts(SecondsFormat::Millis, true)),
                None => Json::Null,
            }
        }
        _ => Json::Null,
    }
}

/// JS truthiness of a JSON value (`if (!t.access_token)`, `cred.expiresAt`).
fn truthy(v: &Json) -> bool {
    match v {
        Json::Null => false,
        Json::Bool(b) => *b,
        Json::Number(n) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(true),
        Json::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// `migrateAppToken` (`tokenCall`): the new token's fields, or an error (any refusal).
async fn exchange(http: &reqwest::Client, client_id: &str, client_secret: &str, shop: &str, token: &str) -> anyhow::Result<Map<String, Json>> {
    let url = match std::env::var("SHOPIFY_OAUTH_BASE").ok().filter(|b| !b.is_empty()) {
        Some(base) => format!("{}/{shop}/admin/oauth/access_token", base.trim_end_matches('/')),
        None => format!("https://{shop}/admin/oauth/access_token"),
    };
    let body = form_encode(&[
        ("client_id", client_id),
        ("client_secret", client_secret),
        ("grant_type", "urn:ietf:params:oauth:grant-type:token-exchange"),
        ("subject_token", token),
        ("subject_token_type", "urn:shopify:params:oauth:token-type:offline-access-token"),
        ("requested_token_type", "urn:shopify:params:oauth:token-type:offline-access-token"),
        ("expiring", "1"),
    ]);
    let res = http
        .post(url)
        .header("content-type", "application/x-www-form-urlencoded")
        .header("accept", "application/json")
        .timeout(Duration::from_secs(30))
        .body(body)
        .send()
        .await
        .map_err(|_| anyhow::anyhow!("Could not reach Shopify. Try again in a moment."))?;
    let status = res.status().as_u16();
    if status == 400 || status == 401 {
        anyhow::bail!("Shopify refused the app’s access. Install the app again.");
    }
    if !(200..300).contains(&status) {
        anyhow::bail!("Shopify could not issue access ({status}).");
    }
    let t: Json = res.json().await.unwrap_or_else(|_| json!({}));
    if !truthy(&t["access_token"]) {
        anyhow::bail!("Shopify did not return an access token.");
    }
    let now = Utc::now().timestamp_millis();
    let mut out = Map::new();
    out.insert("accessToken".into(), t["access_token"].clone());
    out.insert("expiresAt".into(), in_seconds(&t["expires_in"], now));
    out.insert("refreshToken".into(), if t["refresh_token"].is_null() { Json::Null } else { t["refresh_token"].clone() });
    out.insert("refreshExpiresAt".into(), in_seconds(&t["refresh_token_expires_in"], now));
    Ok(out)
}

/// `migrateSavedAppToken`: "migrated", "not_needed" or "failed".
async fn migrate(tx: &Transaction<'_>, http: &reqwest::Client, secret: &str, app: Option<&(String, String)>) -> anyhow::Result<&'static str> {
    let Some(row) = tx.q_opt("select id, shop_domain, access_token from shopify_import_connection limit 1", &[]).await? else { return Ok("not_needed") };
    let Some((client_id, client_secret)) = app else { return Ok("not_needed") };
    let id: uuid::Uuid = row.get(0);
    let shop: String = row.get(1);
    let blob: String = row.get(2);
    // `decodeCredential` with the current key only; a blob it cannot open fails the store.
    let plain = crate::secrets::decrypt(&blob, &[secret.to_string()])?;
    let cred: Json = serde_json::from_str(&plain).unwrap_or(Json::Null);
    let mode = cred["mode"].as_str();
    let cred = if matches!(mode, Some("legacy" | "client_credentials" | "app")) { cred } else { json!({ "mode": "legacy" }) };
    if cred["mode"] != "app" || truthy(&cred["expiresAt"]) {
        return Ok("not_needed");
    }
    // `cred.accessToken` as JS reads it: a missing one goes out as "undefined".
    let old = match &cred["accessToken"] {
        Json::String(s) => s.clone(),
        Json::Null => "undefined".into(),
        v => v.to_string(),
    };
    let token = match exchange(http, client_id, client_secret, &shop, &old).await {
        Ok(t) => t,
        Err(_) => return Ok("failed"),
    };
    if !truthy(&token["expiresAt"]) || !truthy(&token["refreshToken"]) {
        return Ok("failed");
    }
    let mut next = Map::new();
    next.insert("mode".into(), json!("app"));
    for k in ["accessToken", "expiresAt", "refreshToken", "refreshExpiresAt"] {
        next.insert(k.into(), token[k].clone());
    }
    let sealed = crate::secrets::encrypt(&serde_json::to_string(&Json::Object(next))?, secret)?;
    let now = Utc::now();
    tx.exec("update shopify_import_connection set access_token = $2, updated_at = $3 where id = $1", &[&id, &sealed, &now]).await?;
    Ok("migrated")
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let secret = std::env::var("SETTINGS_SECRET").unwrap_or_default();
    let env = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let app = match (env("SHOPIFY_APP_CLIENT_ID"), env("SHOPIFY_APP_CLIENT_SECRET")) {
        (Some(i), Some(s)) => Some((i, s)),
        _ => None,
    };
    let (mut migrated, mut failed) = (0, 0);
    for store in crate::db::store_ids(&ctx.pool, "select stores_with_shopify_connections()", &[]).await? {
        let r: anyhow::Result<&'static str> = async {
            let mut client = ctx.pool.get().await?;
            let tx = client.transaction().await?;
            // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
            tx.exec("select set_config('app.store_id', $1, true)", &[&store]).await?;
            let out = migrate(&tx, &ctx.http, &secret, app.as_ref()).await?;
            tx.commit().await?;
            Ok(out)
        }
        .await;
        match r.unwrap_or("failed") {
            "migrated" => migrated += 1,
            "failed" => {
                failed += 1;
                eprintln!("shopify token migration failed (store {store})");
            }
            _ => {}
        }
    }
    Ok(json!({ "migrated": migrated, "failed": failed }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn form_like_url_search_params() {
        assert_eq!(form_encode(&[("a b", "x:y/z~*'!"), ("e", "")]), "a+b=x%3Ay%2Fz%7E*%27%21&e=");
        assert_eq!(in_seconds(&json!(86399.5), 0), json!("1970-01-01T23:59:59.500Z"));
        assert_eq!(in_seconds(&json!(0), 0), Json::Null);
    }
}
