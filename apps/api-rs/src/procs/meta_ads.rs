//! Sales channels › Facebook › Ads results (`metaAds.state`, `connect`, `pickAccount`, `syncNow`,
//! `disconnect`; packages/api/src/routers/meta-ads.ts over core/src/meta-ads/{connect,report}.ts).
//! None of these calls Meta: `connect` only signs the Facebook sign-in address, and the numbers
//! come from the worker's copy. `report` and `campaign` (the figures) stay on TS.
use super::tables::META_ADS_ACCOUNT;
use super::bull_writer::{self, OwnedJob, P};
use super::kit_writes_a::parse_in;
use super::{exec_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use aes_gcm::aead::rand_core::RngCore;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;

const STATE_TTL_MS: i64 = 30 * 60_000;
const SCOPE: &str = "ads_read";

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn env(k: &str) -> Option<String> {
    std::env::var(k).ok().map(|v| super::mo_values::js_trim(&v).to_string())
}

/// `metaAdsApp(env)`: (appId, loginConfigId) when the platform's app keys are set.
pub(super) fn ads_app() -> Option<(String, Option<String>)> {
    let id = env("META_APP_ID").filter(|s| !s.is_empty())?;
    env("META_APP_SECRET").filter(|s| !s.is_empty())?;
    Some((id, env("META_ADS_LOGIN_CONFIG_ID").filter(|s| !s.is_empty())))
}

/// `metaAdsReadOn(env)`.
fn read_on() -> bool {
    env("META_ADS_READ").as_deref() == Some("on") && ads_app().is_some()
}

/// `metaAdsReviewAsked(env)`.
fn asked_on() -> Option<String> {
    let v = env("META_ADS_REVIEW_ASKED")?;
    let re = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}$").expect("day re");
    re.is_match(&v).then_some(v)
}

/// `loadEnv(process.env).ADMIN_URL` (default `http://localhost:3200`); an odd value hands back.
pub(super) fn admin_url() -> R<String> {
    match std::env::var("ADMIN_URL") {
        Err(_) => Ok("http://localhost:3200".into()),
        Ok(v) if url::Url::parse(&v).is_ok() => Ok(v),
        Ok(_) => Err(hand_back("ADMIN_URL is not a URL (TS loadEnv throws)")),
    }
}

/// `metaAdsState`'s activity row: TS logs every call whose name is not a read verb.
async fn logged(ctx: &Ctx<'_>, path: &str, i: &In, out: V) -> R<V> {
    super::writes::record_change(ctx, path, i, &out).await;
    Ok(out)
}

/// `metaAds.state` (`loadAdsPageState`): waiting for Meta, connect (pick an account), or ready.
pub async fn state(ctx: &Ctx<'_>, i: In) -> R<V> {
    if !read_on() {
        let out = V::obj().set("kind", "waiting").set("askedOn", asked_on().map(V::S).unwrap_or(V::Null)).build();
        return logged(ctx, "metaAds.state", &i, out).await;
    }
    let store = ctx.scope.member.store_id;
    // rust-api-ok: the generated meta_ads_account column list
    let sql = format!(r#"{} where "meta_ads_account"."store_id" = $1"#, META_ADS_ACCOUNT.select());
    let account = query_opt_c(ctx, &sql, &[&store]).await?;
    let f = account.as_ref().map(|r| META_ADS_ACCOUNT.fields(r));
    let g = |k: &str| f.as_ref().map(|f| super::field(f, k).clone()).unwrap_or(V::Null);
    let ad_id = matches!(g("adAccountId"), V::S(ref s) if !s.is_empty());
    let status = g("status");
    if ad_id && !matches!(status, V::S(ref s) if s == "pick_account") {
        let acct = V::obj()
            .set("name", g("adAccountName"))
            .set("id", g("adAccountId"))
            .set("currency", g("currency"))
            .set("status", status)
            .set("lastSyncAt", g("lastSyncAt"))
            .set("lastSyncError", g("lastSyncError"))
            .build();
        let out = V::obj().set("kind", "ready").set("account", acct).build();
        return logged(ctx, "metaAds.state", &i, out).await;
    }
    let catalog = query_opt_c(ctx, r#"select "created_at", "account_name" from "channel_connection" where ("channel_connection"."store_id" = $1 and "channel_connection"."provider" = 'meta')"#, &[&store]).await?;
    let choices = match g("choices") {
        V::Null => V::A(vec![]),
        v => v,
    };
    let out = V::obj()
        .set("kind", "connect")
        .set("catalogSince", catalog.as_ref().map(|r| super::cell(r, 0)).unwrap_or(V::Null))
        .set("catalogName", catalog.as_ref().map(|r| super::cell(r, 1)).unwrap_or(V::Null))
        .set("choices", choices)
        .build();
    logged(ctx, "metaAds.state", &i, out).await
}

/// `signMetaAdsState(storeId, secret, now)`: `ads.<payload>.<mac>`.
fn sign_state(store_id: &str, secret: &str, now_ms: i64) -> String {
    let mut n = [0u8; 12];
    aes_gcm::aead::OsRng.fill_bytes(&mut n);
    let payload = URL_SAFE_NO_PAD.encode(json!({ "storeId": store_id, "n": URL_SAFE_NO_PAD.encode(n), "exp": now_ms + STATE_TTL_MS }).to_string());
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(format!("meta-ads-oauth:{secret}").as_bytes()).expect("hmac key");
    mac.update(payload.as_bytes());
    format!("ads.{payload}.{}", URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

/// `metaAds.connect` (`metaAdsAuthorizeUrl`): the Facebook sign-in that asks for `ads_read`.
pub async fn connect(ctx: &Ctx<'_>, i: In) -> R<V> {
    if !read_on() {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Meta has not allowed this yet.")));
    }
    let (app_id, config) = ads_app().ok_or_else(|| hand_back("no Meta app"))?;
    let secret = ctx.keys.current.clone().ok_or_else(|| hand_back("no SETTINGS_SECRET"))?;
    let admin = admin_url()?;
    let redirect = format!("{}/api/channels/meta/callback", admin.trim_end_matches('/'));
    let state = sign_state(&ctx.scope.member.store_id.to_string(), &secret, Utc::now().timestamp_millis());
    let last = match config.as_deref() {
        Some(c) => ("config_id", c),
        None => ("scope", SCOPE),
    };
    let q = super::meta_graph::form(&[("client_id", &app_id), ("redirect_uri", &redirect), ("state", &state), ("response_type", "code"), last]);
    let url = format!("https://www.facebook.com/{}/dialog/oauth?{q}", super::meta_graph::VERSION);
    logged(ctx, "metaAds.connect", &i, V::obj().set("url", url).build()).await
}

/// `queueMetaAdsSync`: one store's insights sync on the sales channel queue, after commit.
fn queue_sync(store_id: &str) {
    let job_id = format!("meta-ads:{store_id}:now-{}", Utc::now().timestamp_millis());
    bull_writer::after_commit(OwnedJob {
        queue: "{channels}-sync",
        name: "meta-ads",
        data_json: json!({ "storeId": store_id, "metaAds": true }).to_string(),
        job_id: job_id.clone(),
        delay: 0,
        opts: vec![("attempts", P::n(0)), ("jobId", P::s(job_id)), ("removeOnComplete", P::Bool(true))],
    });
}

/// `clearCopiedNumbers`: another ad account's numbers must not mix with this one's.
async fn clear_numbers(ctx: &Ctx<'_>) -> R<()> {
    let store = ctx.scope.member.store_id;
    exec_c(ctx, r#"delete from "meta_ads_insight" where "meta_ads_insight"."store_id" = $1"#, &[&store]).await?;
    exec_c(ctx, r#"delete from "meta_ads_campaign" where "meta_ads_campaign"."store_id" = $1"#, &[&store]).await?;
    Ok(())
}

/// `metaAds.pickAccount` (`pickMetaAdAccount` + the first sync).
pub async fn pick_account(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_meta_pick"), &i)?;
    let wanted = input.get("adAccountId").and_then(Value::as_str).unwrap_or_default().to_string();
    if !bull_writer::configured() {
        return Err(hand_back("no queue configured (TS queues the first sync)"));
    }
    let store = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "choices" from "meta_ads_account" where "meta_ads_account"."store_id" = $1"#, &[&store]).await?;
    let choices: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let picked = choices.as_array().and_then(|a| a.iter().find(|c| c.get("id").and_then(Value::as_str) == Some(wanted.as_str())));
    // No such account: TS throws a CommerceError, which oRPC answers as a 500.
    let picked = picked.ok_or_else(|| hand_back("not one of the shared ad accounts (TS answers 500)"))?;
    let s = |k: &str| picked.get(k).and_then(Value::as_str).map(str::to_string);
    let (Some(id), Some(name), Some(currency), Some(tz)) = (s("id"), s("name"), s("currency"), s("timezone")) else {
        return Err(hand_back("an ad account choice with a missing field"));
    };
    let now = Utc::now();
    exec_c(
        ctx,
        r#"update "meta_ads_account" set "ad_account_id" = $2, "ad_account_name" = $3, "currency" = $4, "timezone" = $5, "status" = 'connected', "last_sync_error" = null, "updated_at" = $6 where "meta_ads_account"."store_id" = $1"#,
        &[&store, &id, &name, &currency, &tz, &now],
    )
    .await?;
    clear_numbers(ctx).await?;
    queue_sync(&store.to_string());
    logged(ctx, "metaAds.pickAccount", &i, V::obj().set("ok", true).build()).await
}

/// `metaAds.syncNow`: the ad account's last week again within a minute.
pub async fn sync_now(ctx: &Ctx<'_>, i: In) -> R<V> {
    if !bull_writer::configured() {
        return Err(hand_back("no queue configured"));
    }
    queue_sync(&ctx.scope.member.store_id.to_string());
    logged(ctx, "metaAds.syncNow", &i, V::obj().set("queued", true).build()).await
}

/// `metaAds.disconnect` (`disconnectMetaAds`): the token and every copied number go.
pub async fn disconnect(ctx: &Ctx<'_>, i: In) -> R<V> {
    clear_numbers(ctx).await?;
    exec_c(ctx, r#"delete from "meta_ads_account" where "meta_ads_account"."store_id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    logged(ctx, "metaAds.disconnect", &i, V::obj().set("ok", true).build()).await
}
