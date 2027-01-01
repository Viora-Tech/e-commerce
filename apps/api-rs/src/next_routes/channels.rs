//! `GET /api/channels/{provider}/callback`: back from "Connect" at Meta or Google (sales
//! channels) or from "Allow in Facebook" (Meta ads results). Group `channels`.
//! TS: `apps/admin/src/app/api/channels/[provider]/callback/route.ts`.
//!
//! api-rs answers every outcome that needs no partner call, exactly like TS:
//! - an Ads results state (`ads.<payload>.<mac>`, `meta-ads-oauth:` key) on `meta`: no `code`
//!   → `/sales-channels/social/meta/ads?connect=cancelled`; not signed in → `/login`; the member
//!   is not on the state's store → `connect=failed`;
//! - otherwise the channel state (`<payload>.<mac>`, `channel-oauth:` key, `verifyChannelState`):
//!   a bad, forged or expired state → the Social page with `connect=failed`; a good state on a
//!   provider that is not `meta`/`google` → that channel's page with `connect=failed`; no `code`
//!   → the channel's page with `connect=cancelled`; not signed in → `/login`; not a member of the
//!   store → `connect=failed`.
//!
//! With a code and a member, TS exchanges the code and talks to the partner
//! (`completeChannelConnect`: Meta Graph / Merchant Center discovery, catalog creation, the
//! WhatsApp link, `linkPlatformAccount`, the channel states, then the BullMQ `channel-sync` job;
//! `completeMetaAdsConnect`: token, ad accounts, the `meta-ads` sync job). None of those clients or
//! jobs are in Rust, and the partner's refusal text goes into the redirect, so that step hands
//! back (`501 x-api-rs: fallback`) before anything is written; TS replays the whole request.
use super::{admin_url, enabled, off, query_get, redirect, set_param};
use crate::AppState;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, Uri};
use axum::response::Response;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::Sha256;
use std::sync::Arc;
use subtle::ConstantTimeEq;

pub const GROUP: &str = "channels";

const AI_AGENTS: &[&str] = &["chatgpt", "google_ai", "perplexity", "copilot"];
const META_SURFACES: &[&str] = &["facebook", "instagram", "whatsapp"];

fn mac(key: &str, payload: &str) -> String {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key.as_bytes()).expect("hmac key");
    m.update(payload.as_bytes());
    URL_SAFE_NO_PAD.encode(m.finalize().into_bytes())
}

/// The payload of `<payload>.<mac>` (JS `raw.split('.')`: the first two parts, the rest ignored)
/// when the mac matches; Err to hand back when the payload cannot be read like `JSON.parse`.
fn signed_payload(raw: &str, key: &str) -> Result<Option<Value>, String> {
    let mut parts = raw.split('.');
    let (Some(payload), Some(given)) = (parts.next(), parts.next()) else { return Ok(None) };
    if payload.is_empty() || given.is_empty() {
        return Ok(None);
    }
    let want = mac(key, payload);
    if want.len() != given.len() || !bool::from(want.as_bytes().ct_eq(given.as_bytes())) {
        return Ok(None);
    }
    // Signed by us: plain base64url JSON. Anything else (only with the secret) goes to TS.
    let bytes = URL_SAFE_NO_PAD.decode(payload).map_err(|_| "channels: signed state that is not plain base64url".to_string())?;
    serde_json::from_slice::<Value>(&bytes).map(Some).map_err(|_| "channels: signed state that is not JSON serde reads".to_string())
}

/// `typeof exp === 'number' && exp < now` is expired; a missing `exp` never expires in JS.
fn expired(s: &Value, now: i64) -> Result<bool, String> {
    match s.get("exp") {
        None => Ok(false),
        Some(Value::Number(n)) => Ok(n.as_f64().is_some_and(|e| e < now as f64)),
        Some(_) => Err("channels: a signed state whose exp is not a number".into()),
    }
}

/// `verifyMetaAdsState`: the store id.
fn ads_state(raw: &str, secret: &str, now: i64) -> Result<Option<String>, String> {
    let Some(rest) = raw.strip_prefix("ads.") else { return Ok(None) };
    let Some(s) = signed_payload(rest, &format!("meta-ads-oauth:{secret}"))? else { return Ok(None) };
    let (Some(store), Some(Value::Number(exp))) = (s.get("storeId").and_then(Value::as_str), s.get("exp")) else { return Ok(None) };
    if exp.as_f64().is_none_or(|e| e < now as f64) {
        return Ok(None);
    }
    Ok(Some(store.to_string()))
}

/// `verifyChannelState`: (store id, channel).
fn channel_state(raw: &str, secret: &str, now: i64) -> Result<Option<(String, String)>, String> {
    let Some(s) = signed_payload(raw, &format!("channel-oauth:{secret}"))? else { return Ok(None) };
    let (Some(store), Some(channel)) = (s.get("storeId").and_then(Value::as_str), s.get("channel").and_then(Value::as_str)) else { return Ok(None) };
    if expired(&s, now)? {
        return Ok(None);
    }
    Ok(Some((store.to_string(), channel.to_string())))
}

/// `routes.salesChannels.socialChannel(channel)` / `agentic()`.
fn channel_page(channel: &str) -> String {
    if AI_AGENTS.contains(&channel) {
        "/sales-channels/agentic".into()
    } else if META_SURFACES.contains(&channel) {
        format!("/sales-channels/social/meta?surface={}", crate::ba::cookies::encode_uri_component(channel))
    } else {
        format!("/sales-channels/social/{}", crate::ba::cookies::encode_uri_component(channel))
    }
}

enum Who {
    Member,
    NotMember,
    SignedOut,
}

/// `getSession()` then `memberAccess(tx, storeId, userId)`.
async fn who(st: &AppState, headers: &HeaderMap, store: &str) -> Result<Who, String> {
    let client = st.pool.get().await.map_err(|e| format!("channels pool: {e}"))?;
    let session = match crate::auth::session(&client, headers, &st.secret, chrono::Utc::now()).await {
        Ok(s) => s,
        Err(crate::rpc::Out::Err(e)) if e.code == "UNAUTHORIZED" => return Ok(Who::SignedOut),
        Err(_) => return Err("channels: session check handed back".into()),
    };
    let Ok(store_id) = uuid::Uuid::parse_str(store) else {
        return Err("channels: a signed store id that is not a uuid".into());
    };
    let mut client = client;
    let tx = client.transaction().await.map_err(|e| format!("channels db: {e}"))?;
    tx.query("select set_config('app.store_id', $1, true)", &[&store_id.to_string()]).await.map_err(|e| format!("channels db: {e}"))?;
    let row = tx
        .query_opt(
            "select sm.id from store_member sm join role r on r.id = sm.role_id where sm.store_id = $1 and sm.user_id = $2 limit 1",
            &[&store_id, &session.user_id],
        )
        .await
        .map_err(|e| format!("channels db: {e}"))?;
    Ok(if row.is_some() { Who::Member } else { Who::NotMember })
}

fn back_to(page: &str, result: &str) -> Response {
    let Some(mut u) = admin_url(page) else { return crate::rpc::fallback("ADMIN_URL not set on api-rs") };
    set_param(&mut u, "connect", result);
    redirect(u.as_str())
}

fn login() -> Response {
    match admin_url("/login") {
        Some(u) => redirect(u.as_str()),
        None => crate::rpc::fallback("ADMIN_URL not set on api-rs"),
    }
}

pub async fn get(State(st): State<Arc<AppState>>, Path(provider): Path<String>, uri: Uri, headers: HeaderMap) -> Response {
    if !enabled(GROUP) {
        return off(GROUP);
    }
    if admin_url("/").is_none() {
        return crate::rpc::fallback("ADMIN_URL not set on api-rs");
    }
    let Some(secret) = std::env::var("SETTINGS_SECRET").ok().filter(|s| !s.is_empty()) else {
        return crate::rpc::fallback("channels: no SETTINGS_SECRET on api-rs");
    };
    let code = query_get(uri.query(), "code").filter(|c| !c.is_empty());
    let raw = query_get(uri.query(), "state").unwrap_or_default();
    let now = chrono::Utc::now().timestamp_millis();
    let outcome = async {
        if provider == "meta" {
            if let Some(store) = ads_state(&raw, &secret, now)? {
                let page = "/sales-channels/social/meta/ads";
                if code.is_none() {
                    return Ok(back_to(page, "cancelled"));
                }
                return Ok(match who(&st, &headers, &store).await? {
                    Who::SignedOut => login(),
                    Who::NotMember => back_to(page, "failed"),
                    Who::Member => crate::rpc::fallback("channels: Meta ads connect (token, ad accounts and the sync job are TS's)"),
                });
            }
        }
        // TS picks the page from the state first: a good state on another provider still lands
        // on that channel's page (with `connect=failed`), only a bad state on the Social page.
        let s = channel_state(&raw, &secret, now)?;
        let page = s.as_ref().map_or_else(|| "/sales-channels/social".to_string(), |(_, c)| channel_page(c));
        let Some((store, _)) = s.filter(|_| provider == "meta" || provider == "google") else {
            return Ok(back_to(&page, "failed"));
        };
        if code.is_none() {
            return Ok(back_to(&page, "cancelled"));
        }
        Ok::<Response, String>(match who(&st, &headers, &store).await? {
            Who::SignedOut => login(),
            Who::NotMember => back_to(&page, "failed"),
            Who::Member => crate::rpc::fallback("channels: sales channel connect (partner discovery, catalog, WhatsApp link, sync job are TS's)"),
        })
    }
    .await;
    outcome.unwrap_or_else(|r| crate::rpc::fallback(&r))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sign(key: &str, payload: &Value) -> String {
        let p = URL_SAFE_NO_PAD.encode(payload.to_string());
        format!("{p}.{}", mac(key, &p))
    }

    #[test]
    fn states_like_ts() {
        let now = 1_000_000;
        let ok = sign("channel-oauth:s3cret", &serde_json::json!({"storeId":"a","channel":"instagram","n":"x","exp": now + 1}));
        assert_eq!(channel_state(&ok, "s3cret", now).unwrap(), Some(("a".into(), "instagram".into())));
        assert_eq!(channel_state(&format!("{ok}.extra"), "s3cret", now).unwrap(), Some(("a".into(), "instagram".into())));
        assert_eq!(channel_state(&ok, "other", now).unwrap(), None);
        let old = sign("channel-oauth:s3cret", &serde_json::json!({"storeId":"a","channel":"x","exp": now - 1}));
        assert_eq!(channel_state(&old, "s3cret", now).unwrap(), None);
        let ads = format!("ads.{}", sign("meta-ads-oauth:s3cret", &serde_json::json!({"storeId":"b","exp": now + 5})));
        assert_eq!(ads_state(&ads, "s3cret", now).unwrap(), Some("b".into()));
        assert_eq!(ads_state(&ok, "s3cret", now).unwrap(), None);
        assert_eq!(channel_state("", "s3cret", now).unwrap(), None);
    }

    #[test]
    fn pages_like_routes() {
        assert_eq!(channel_page("chatgpt"), "/sales-channels/agentic");
        assert_eq!(channel_page("instagram"), "/sales-channels/social/meta?surface=instagram");
        assert_eq!(channel_page("google"), "/sales-channels/social/google");
    }
}
