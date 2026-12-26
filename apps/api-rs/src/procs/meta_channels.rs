//! Sales channels' changes (`salesChannels.saveControls`, `connect`, `cancel`, `syncNow`, `pause`,
//! `disconnect`, `saveOpenAiFeed`; packages/api/src/routers/sales-channels.ts over
//! core/src/sales-channels/{service,connect}.ts). The settings live in
//! `store.preferences.salesChannels` (written whole, as TS's `||` merge does); a sync is queued on
//! `{channels}-sync` after commit. Connect's WhatsApp re-link (a Meta call) hands back.
use super::bull_writer::{self, OwnedJob, P};
use super::kit_writes_a::parse_in;
use super::zparse::parse_or;
use super::{exec_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use aes_gcm::aead::rand_core::RngCore;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

const STATE_TTL_MS: i64 = 30 * 60_000;
const META_SCOPES: &str = "catalog_management,business_management,whatsapp_business_management";
const GOOGLE_AUTHORIZE: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_SCOPE: &str = "openid email https://www.googleapis.com/auth/content";

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn iso(d: &DateTime<Utc>) -> String {
    d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn env(k: &str) -> Option<String> {
    std::env::var(k).ok().map(|v| super::mo_values::js_trim(&v).to_string()).filter(|s| !s.is_empty())
}

/// `PROVIDER_OF[channel]`.
fn provider_of(channel: &str) -> Option<&'static str> {
    match channel {
        "instagram" | "facebook" | "whatsapp" => Some("meta"),
        "google" => Some("google"),
        "chatgpt" => Some("openai"),
        _ => None,
    }
}

/// `channelsOf(provider)`.
fn channels_of(provider: &str) -> Vec<&'static str> {
    ["instagram", "facebook", "whatsapp", "google", "chatgpt", "google_ai", "perplexity", "copilot"].into_iter().filter(|c| provider_of(c) == Some(provider)).collect()
}

/// `channelApps(env).meta`: (appId, loginConfigId).
fn meta_app() -> Option<(String, Option<String>)> {
    let id = env("META_APP_ID")?;
    env("META_APP_SECRET")?;
    Some((id, env("META_LOGIN_CONFIG_ID")))
}

/// `channelApps(env).google`: the client id.
fn google_app() -> Option<String> {
    let id = env("GMC_GOOGLE_CLIENT_ID").or_else(|| env("MERCHANT_GOOGLE_CLIENT_ID"))?;
    env("GMC_GOOGLE_CLIENT_SECRET").or_else(|| env("MERCHANT_GOOGLE_CLIENT_SECRET"))?;
    Some(id)
}

/// `canConnectNow(channel, channelApps(env))`.
pub(super) fn can_connect_now(channel: &str) -> bool {
    match provider_of(channel) {
        Some("meta") => meta_app().is_some(),
        Some("google") => google_app().is_some(),
        _ => false,
    }
}

fn not_connected() -> Value {
    json!({ "status": "not_connected", "requestedAt": null, "shares": [], "account": null, "catalog": "all", "sync": { "sent": null, "total": null, "startedAt": null, "lastTriedAt": null, "endedAt": null, "message": null, "rejected": null, "rejectedItems": [], "reconciledAt": null, "cleanedUp": null } })
}

/// `loadSettings` (`parseSalesChannels(store.preferences)`).
pub(super) async fn load_settings(ctx: &Ctx<'_>) -> R<Value> {
    let row = query_opt_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let prefs: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let raw = match prefs.get("salesChannels") {
        Some(v) if prefs.is_object() && !v.is_null() => v.clone(),
        _ => json!({}),
    };
    parse_or(zprog!("sales_channels"), &raw, &json!({})).map_err(hand_back)
}

/// `saveSettings`: `preferences || { salesChannels: next }`.
async fn save_settings(ctx: &Ctx<'_>, next: &Value) -> R<()> {
    let patch = json!({ "salesChannels": next });
    exec_c(ctx, r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || $1::jsonb where "store"."id" = $2"#, &[&patch, &ctx.scope.member.store_id]).await?;
    Ok(())
}

/// `channelState(settings, id)`.
pub(super) fn channel_state(settings: &Value, id: &str) -> Value {
    settings.get("channels").and_then(|c| c.get(id)).cloned().unwrap_or_else(not_connected)
}

/// `patchChannelStates(ctx, { [id]: state })`.
async fn patch_state(ctx: &Ctx<'_>, id: &str, state: &Value) -> R<()> {
    let mut settings = load_settings(ctx).await?;
    let mut channels = settings.get("channels").and_then(Value::as_object).cloned().unwrap_or_default();
    channels.insert(id.to_string(), state.clone());
    settings["channels"] = Value::Object(channels);
    save_settings(ctx, &settings).await
}

/// `isLive(state)`.
fn is_live(s: &Value) -> bool {
    !matches!(s.get("status").and_then(Value::as_str), Some("not_connected") | Some("requested"))
}

fn status_of(s: &Value) -> &str {
    s.get("status").and_then(Value::as_str).unwrap_or("")
}

/// `queueChannelSync(queue, storeId, channel)`, after commit; nothing for a channel without a platform.
fn queue_sync(store_id: &str, channel: &str) {
    let Some(provider) = provider_of(channel) else { return };
    let job_id = format!("channel-sync:{store_id}:{provider}-{}", Utc::now().timestamp_millis());
    bull_writer::after_commit(OwnedJob {
        queue: "{channels}-sync",
        name: "sync",
        data_json: json!({ "storeId": store_id, "provider": provider }).to_string(),
        job_id: job_id.clone(),
        delay: 0,
        opts: vec![("attempts", P::n(0)), ("jobId", P::s(job_id)), ("removeOnComplete", P::Bool(true))],
    });
}

/// A call that queues needs a queue (TS's admin always has one): hand back before any write.
fn need_queue(channel: &str) -> R<()> {
    if provider_of(channel).is_some() && !bull_writer::configured() {
        return Err(hand_back("no queue configured (TS queues the sync)"));
    }
    Ok(())
}

fn str_at<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

async fn logged(ctx: &Ctx<'_>, path: &str, i: &In, out: V) -> R<V> {
    super::writes::record_change(ctx, path, i, &out).await;
    Ok(out)
}

/// `salesChannels.saveControls` (`saveAgentControls`): connect requests stay as they are.
pub async fn save_controls(ctx: &Ctx<'_>, i: In) -> R<V> {
    let controls = parse_in(zprog!("in_sc_save_controls"), &i)?;
    let mut settings = load_settings(ctx).await?;
    settings["agents"] = controls;
    save_settings(ctx, &settings).await?;
    let out = super::kit_batch3::sales_channel_controls(ctx, In::new(Value::Null)).await?;
    logged(ctx, "salesChannels.saveControls", &i, out).await
}

/// `requestChannel`: the channel waits for approval with what the merchant chose to share.
async fn request_channel(ctx: &Ctx<'_>, req: &Value, now: &DateTime<Utc>) -> R<Value> {
    let mut state = not_connected();
    state["status"] = json!("requested");
    state["requestedAt"] = json!(iso(now));
    state["shares"] = req.get("shares").cloned().unwrap_or(json!([]));
    state["account"] = req.get("account").cloned().unwrap_or(Value::Null);
    state["catalog"] = req.get("catalog").cloned().unwrap_or(json!("all"));
    patch_state(ctx, str_at(req, "channel"), &state).await?;
    Ok(state)
}

/// `firstSync(account, catalog, now)`.
fn first_sync(account: Value, catalog: &str, now: &DateTime<Utc>) -> Value {
    let mut s = not_connected();
    s["status"] = json!("first_sync");
    s["requestedAt"] = json!(iso(now));
    s["shares"] = json!(["catalog", "prices"]);
    s["account"] = account;
    s["catalog"] = json!(catalog);
    s
}

fn b64_hmac(key: &str, data: &str) -> String {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key.as_bytes()).expect("hmac key");
    mac.update(data.as_bytes());
    URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
}

/// `signChannelState`: (state, nonce).
fn sign_state(store_id: &str, channel: &str, catalog: &str, secret: &str, now_ms: i64) -> (String, String) {
    let mut n = [0u8; 16];
    aes_gcm::aead::OsRng.fill_bytes(&mut n);
    let nonce = URL_SAFE_NO_PAD.encode(n);
    let payload = URL_SAFE_NO_PAD.encode(json!({ "storeId": store_id, "channel": channel, "catalog": catalog, "n": nonce, "exp": now_ms + STATE_TTL_MS }).to_string());
    let mac = b64_hmac(&format!("channel-oauth:{secret}"), &payload);
    (format!("{payload}.{mac}"), nonce)
}

/// `salesChannels.connect` (`startChannelConnect`): sign in at Meta or Google, join a platform
/// the store already connected, or (no platform app) a request.
pub async fn connect(ctx: &Ctx<'_>, i: In) -> R<V> {
    let req = parse_in(zprog!("in_sc_connect"), &i)?;
    let channel = str_at(&req, "channel").to_string();
    let catalog = str_at(&req, "catalog").to_string();
    let now = Utc::now();
    let provider = provider_of(&channel);
    let out = if !can_connect_now(&channel) || !matches!(provider, Some("meta") | Some("google")) {
        let state = request_channel(ctx, &req, &now).await?;
        V::obj().set("kind", "requested").set("state", V::J(state)).build()
    } else {
        let provider = provider.unwrap_or_default();
        let existing = query_opt_c(
            ctx,
            r#"select "expires_at", "refresh_token", "account_name", "extra", "target" from "channel_connection" where ("channel_connection"."store_id" = $1 and "channel_connection"."provider" = $2)"#,
            &[&ctx.scope.member.store_id, &provider],
        )
        .await?;
        let usable = existing.as_ref().is_some_and(|r| {
            let exp: Option<DateTime<Utc>> = r.get(0);
            let refresh: Option<String> = r.get(1);
            exp.is_none_or(|e| e > now) || refresh.is_some_and(|t| !t.is_empty())
        });
        if let (true, Some(r)) = (usable, existing.as_ref()) {
            let extra: Value = r.get::<_, Option<Value>>(3).unwrap_or(Value::Null);
            let target: Option<String> = r.get(4);
            let waba = extra.get("wabaId").is_some_and(|w| super::meta_graph::truthy(Some(w)));
            if channel == "whatsapp" && provider == "meta" && meta_app().is_some() && waba && target.is_some_and(|t| !t.is_empty()) {
                return Err(hand_back("WhatsApp re-link calls Meta (stays on TS)"));
            }
            need_queue(&channel)?;
            let account: Option<String> = r.get(2);
            let state = first_sync(account.map(Value::String).unwrap_or(Value::Null), &catalog, &now);
            patch_state(ctx, &channel, &state).await?;
            queue_sync(&ctx.scope.member.store_id.to_string(), &channel);
            V::obj().set("kind", "connected").set("state", V::J(state)).build()
        } else {
            let secret = ctx.keys.current.clone().ok_or_else(|| hand_back("no SETTINGS_SECRET"))?;
            let admin = super::meta_ads::admin_url()?;
            let redirect = format!("{}/api/channels/{provider}/callback", admin.trim_end_matches('/'));
            let (state, nonce) = sign_state(&ctx.scope.member.store_id.to_string(), &channel, &catalog, &secret, now.timestamp_millis());
            let form = super::meta_graph::form;
            let url = if provider == "meta" {
                let (app_id, config) = meta_app().ok_or_else(|| hand_back("no Meta app"))?;
                let last = match config.as_deref() {
                    Some(c) => ("config_id", c),
                    None => ("scope", META_SCOPES),
                };
                let q = form(&[("client_id", &app_id), ("redirect_uri", &redirect), ("state", &state), ("response_type", "code"), last]);
                format!("https://www.facebook.com/{}/dialog/oauth?{q}", super::meta_graph::VERSION)
            } else {
                let client = google_app().ok_or_else(|| hand_back("no Google app"))?;
                let verifier = b64_hmac(&format!("channel-pkce:{secret}"), &nonce);
                let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
                let q = form(&[
                    ("client_id", &client),
                    ("redirect_uri", &redirect),
                    ("response_type", "code"),
                    ("scope", GOOGLE_SCOPE),
                    ("access_type", "offline"),
                    ("prompt", "consent"),
                    ("include_granted_scopes", "true"),
                    ("state", &state),
                    ("code_challenge", &challenge),
                    ("code_challenge_method", "S256"),
                ]);
                format!("{GOOGLE_AUTHORIZE}?{q}")
            };
            V::obj().set("kind", "redirect").set("url", url).build()
        }
    };
    logged(ctx, "salesChannels.connect", &i, out).await
}

/// `salesChannels.cancel` (`cancelChannel`): the request is withdrawn.
pub async fn cancel(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_sc_channel"), &i)?;
    let channel = str_at(&input, "channel");
    let mut settings = load_settings(ctx).await?;
    let mut channels: Map<String, Value> = settings.get("channels").and_then(Value::as_object).cloned().unwrap_or_default();
    channels.shift_remove(channel);
    settings["channels"] = Value::Object(channels);
    save_settings(ctx, &settings).await?;
    logged(ctx, "salesChannels.cancel", &i, V::J(not_connected())).await
}

/// `salesChannels.syncNow`: the platform gets the catalog again within a minute.
pub async fn sync_now(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_sc_channel"), &i)?;
    let channel = str_at(&input, "channel");
    if provider_of(channel).is_none() {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "This channel does not sync yet.")));
    }
    need_queue(channel)?;
    queue_sync(&ctx.scope.member.store_id.to_string(), channel);
    logged(ctx, "salesChannels.syncNow", &i, V::obj().set("queued", true).build()).await
}

/// `salesChannels.pause` (`setChannelPaused`): pause stops syncing; resume syncs again.
pub async fn pause(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_sc_pause"), &i)?;
    let channel = str_at(&input, "channel").to_string();
    let paused = input.get("paused").and_then(Value::as_bool).unwrap_or(false);
    if !paused {
        need_queue(&channel)?;
    }
    let now = Utc::now();
    let settings = load_settings(ctx).await?;
    let current = channel_state(&settings, &channel);
    let state = if !is_live(&current) {
        current
    } else {
        let mut next = current.clone();
        let mut sync = next.get("sync").and_then(Value::as_object).cloned().unwrap_or_default();
        if paused {
            next["status"] = json!("paused");
            sync.insert("endedAt".into(), json!(iso(&now)));
        } else {
            next["status"] = json!("first_sync");
            sync.insert("endedAt".into(), Value::Null);
            sync.insert("message".into(), Value::Null);
        }
        next["sync"] = Value::Object(sync);
        patch_state(ctx, &channel, &next).await?;
        next
    };
    if !paused {
        queue_sync(&ctx.scope.member.store_id.to_string(), &channel);
    }
    logged(ctx, "salesChannels.pause", &i, V::J(state)).await
}

/// `salesChannels.disconnect` (`disconnectChannel`): the channel ends; once no channel uses the
/// platform, its access and listing records go too.
pub async fn disconnect(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_sc_channel"), &i)?;
    let channel = str_at(&input, "channel").to_string();
    let now = Utc::now();
    let settings = load_settings(ctx).await?;
    let mut next = channel_state(&settings, &channel);
    let mut sync = next.get("sync").and_then(Value::as_object).cloned().unwrap_or_default();
    sync.insert("endedAt".into(), json!(iso(&now)));
    sync.insert("message".into(), Value::Null);
    next["status"] = json!("disconnected");
    next["sync"] = Value::Object(sync);
    patch_state(ctx, &channel, &next).await?;
    if let Some(provider) = provider_of(&channel) {
        let others = channels_of(provider).into_iter().filter(|c| {
            let s = channel_state(&settings, c);
            *c != channel && is_live(&s) && status_of(&s) != "disconnected"
        });
        if others.count() == 0 {
            let store = ctx.scope.member.store_id;
            exec_c(ctx, r#"delete from "channel_listing" where ("channel_listing"."store_id" = $1 and "channel_listing"."provider" = $2)"#, &[&store, &provider]).await?;
            exec_c(ctx, r#"delete from "channel_connection" where ("channel_connection"."store_id" = $1 and "channel_connection"."provider" = $2)"#, &[&store, &provider]).await?;
            if provider == "meta" {
                exec_c(ctx, r#"delete from "platform_account" where ("platform_account"."store_id" = $1 and "platform_account"."platform" = 'meta')"#, &[&store]).await?;
            }
        }
    }
    logged(ctx, "salesChannels.disconnect", &i, V::J(next)).await
}

/// `new URL(endpoint).host` for a plain https address; anything zod or WHATWG might read
/// differently (IDNA, odd hosts, spaces) hands back.
fn feed_host(endpoint: &str) -> R<String> {
    if !endpoint.starts_with("https://") || !endpoint.is_ascii() || endpoint.chars().any(|c| c.is_ascii_whitespace() || c == '\\') {
        return Err(hand_back("feed address zod may read differently"));
    }
    let u = url::Url::parse(endpoint).map_err(|_| hand_back("feed address does not parse"))?;
    let host = match u.host() {
        Some(url::Host::Domain(d)) if d.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.') && d.contains('.') => d.to_string(),
        _ => return Err(hand_back("feed host zod may read differently")),
    };
    if !u.username().is_empty() || u.password().is_some() {
        return Err(hand_back("feed address with credentials"));
    }
    Ok(match u.port() {
        Some(p) => format!("{host}:{p}"),
        None => host,
    })
}

/// `salesChannels.saveOpenAiFeed` (`saveOpenAiFeed` + a sync): ChatGPT's feed address and key.
pub async fn save_openai_feed(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_sc_openai_feed"), &i)?;
    let endpoint = str_at(&input, "endpoint").to_string();
    let key = str_at(&input, "apiKey").to_string();
    let host = feed_host(&endpoint)?;
    need_queue("chatgpt")?;
    let secret = ctx.keys.current.clone().ok_or_else(|| hand_back("no SETTINGS_SECRET"))?;
    let now = Utc::now();
    let enc = crate::crypto::encrypt_secret(&key, &secret);
    let extra = json!({});
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: saveConnection's upsert, NEW_ID_SQL is a fixed expression
            r#"insert into "channel_connection" ("id", "store_id", "provider", "access_token", "refresh_token", "expires_at", "account_id", "account_name", "target", "extra", "updated_at", "created_at") values ({}, $1, 'openai', $2, null, null, null, $3, $4, $5, $6, $6) on conflict ("store_id", "provider") do update set "access_token" = $2, "refresh_token" = null, "expires_at" = null, "account_id" = null, "account_name" = $3, "target" = $4, "extra" = $5, "updated_at" = $6"#,
            super::writes::NEW_ID_SQL
        ),
        &[&ctx.scope.member.store_id, &enc, &host, &endpoint, &extra, &now],
    )
    .await?;
    let settings = load_settings(ctx).await?;
    let before = channel_state(&settings, "chatgpt");
    let mut state = first_sync(json!(host), "all", &now);
    if before.get("shares").and_then(Value::as_array).is_some_and(|a| !a.is_empty()) {
        state["shares"] = before["shares"].clone();
    }
    patch_state(ctx, "chatgpt", &state).await?;
    queue_sync(&ctx.scope.member.store_id.to_string(), "chatgpt");
    logged(ctx, "salesChannels.saveOpenAiFeed", &i, V::J(state)).await
}
