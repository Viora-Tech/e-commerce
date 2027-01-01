//! Leftovers round 4 (unswept): the store's sending channels and the calls built on them, plus
//! the WhatsApp Embedded Signup calls that never reach Meta.
//! - `store_channels` = `storeNotificationChannels` (core/src/sender-email/channels.ts): the store's
//!   enabled notification apps (from the installed registry, each config checked by its factory's
//!   `validateConfig` = `kit_batch15::provider_errors`), then the dev log channel or the platform
//!   email sender. Decrypted with `SETTINGS_SECRET` only: every caller here passes no previous keys.
//! - `customerAccounts.get` / `save` (`availableLoginMethods`, `loginReadiness`, `maskedOwnLoginApps`).
//! - `checkoutSettings.phoneCode` (`checkoutCodeReadiness`): a WhatsApp channel in template mode
//!   asks Meta for the template status through `whatsapp2::code_template_approved`.
//! - `marketing.setup` (`marketingChannels`, `storeSender`, segments), and
//!   `marketing.campaigns.whatsappTemplates` (with a WhatsApp channel, `whatsapp2::marketing_list`).
//! - `platformApps.whatsapp`, `platformApps.disconnectWhatsapp`, `platformApps.whatsappMessages`.
//!
//! `checkoutSettings.phoneCode`, `platformApps.whatsapp` and `platformApps.whatsappMessages` are
//! reads whose names are not read names, so TS logs them as changes (#1953): the row is written too.
use super::writes::record_change;
use super::zodish::{J, Z};
use super::{exec_c, query_c, query_opt_c, In, Spec, R};
use crate::crypto::{decrypt_secret, Keyring};
use crate::rpc::{iso, Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("customerAccounts.get", spec("settings.read", false)),
    ("customerAccounts.save", spec("settings.manage", true)),
    ("checkoutSettings.phoneCode", spec("settings.read", true)),
    ("marketing.setup", spec("marketing.read", false)),
    ("marketing.campaigns.whatsappTemplates", spec("marketing.read", false)),
    ("platformApps.whatsapp", spec("settings.read", true)),
    ("platformApps.disconnectWhatsapp", spec("settings.manage", true)),
    ("platformApps.whatsappMessages", spec("settings.read", true)),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "customerAccounts.get" => accounts_get(ctx).await,
        "customerAccounts.save" => accounts_save(ctx, i).await,
        "checkoutSettings.phoneCode" => phone_code(ctx, i).await,
        "marketing.setup" => marketing_setup(ctx).await,
        "marketing.campaigns.whatsappTemplates" => marketing_templates(ctx).await,
        "platformApps.whatsapp" => whatsapp(ctx, i).await,
        "platformApps.disconnectWhatsapp" => disconnect_whatsapp(ctx, i).await,
        "platformApps.whatsappMessages" => whatsapp_messages(ctx, i).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

fn node_env() -> String {
    std::env::var("NODE_ENV").unwrap_or_default()
}

/// `process.env.NODE_ENV !== 'production'`.
fn not_production() -> bool {
    node_env() != "production"
}

/// A key `loadEnv` declares `z.string().min(1).optional()`: unset is None, empty makes TS throw.
fn env_min1(k: &str) -> R<Option<String>> {
    match std::env::var(k) {
        Err(_) => Ok(None),
        Ok(v) if v.is_empty() => Err(back(format!("{k} is empty (TS's loadEnv refuses it)"))),
        Ok(v) => Ok(Some(v)),
    }
}

fn js_trim(s: &str) -> &str {
    super::zodish::js_trim(s)
}

// ---- the store's sending channels ---------------------------------------------------------------

/// One channel as these calls see it.
#[derive(Clone)]
struct Chan {
    id: String,
    /// `requires === 'email'`.
    email: bool,
    /// `channelMethod`: email, sms or whatsapp.
    method: &'static str,
    label: &'static str,
    /// `typeof sendMarketing === 'function'`.
    marketing: bool,
}

/// What each notification factory this deployment has makes (the classes' fixed fields).
fn chan_of(id: &str) -> R<Chan> {
    let (email, method, label, marketing) = match id {
        "log" => (true, "email", "Worker log (development only)", true),
        "log-sms" => (false, "sms", "SMS log (development only)", false),
        "ses" => (true, "email", "Email (Amazon SES)", true),
        "whatsapp" => (false, "whatsapp", "WhatsApp (Meta Cloud API)", true),
        other => return Err(back(format!("notification channel {other} is not known to Rust"))),
    };
    Ok(Chan { id: id.to_string(), email, method, label, marketing })
}

/// The platform sender (`transport.channel(..)`): SES or Resend under the platform's id and label.
fn platform_chan() -> Chan {
    Chan { id: "platform_email".into(), email: true, method: "email", label: "Email (sent by the platform)", marketing: true }
}

/// providers.json's notification factories: (plugin, id).
pub(super) fn notification_factories() -> &'static [(String, String)] {
    static F: OnceLock<Vec<(String, String)>> = OnceLock::new();
    F.get_or_init(|| {
        let all: Value = serde_json::from_str(include_str!("providers.json")).expect("providers.json");
        all["notifications"]
            .as_array()
            .map(|a| a.iter().map(|p| (p["plugin"].as_str().unwrap_or("").to_string(), p["id"].as_str().unwrap_or("").to_string())).collect())
            .unwrap_or_default()
    })
}

/// `decryptProviderSettings(s, secret, previous)` over every provider; one blob that does not open
/// throws in TS (a 500), so it hands back.
pub(super) fn decrypt_providers(providers: &Value, ring: &Keyring, what: &str) -> R<Map<String, Value>> {
    let mut out = Map::new();
    let Some(ps) = providers.as_object() else { return Ok(out) };
    for (id, cfg) in ps {
        let mut m = Map::new();
        if let Some(c) = cfg.as_object() {
            for (k, v) in c {
                let plain = match v {
                    Value::String(s) if s.starts_with("v1.") || s.starts_with("v2.") => match decrypt_secret(s, ring) {
                        Ok(Some(t)) => Value::String(t),
                        _ => return Err(back(format!("{what}: a stored secret does not decrypt"))),
                    },
                    other => other.clone(),
                };
                m.insert(k.clone(), plain);
            }
        }
        out.insert(id.clone(), Value::Object(m));
    }
    Ok(out)
}

struct Channels {
    list: Vec<Chan>,
    /// The decrypted provider configs (`decryptNotificationSettings(..).providers`).
    providers: Map<String, Value>,
}

/// `storeNotificationChannels(tx, storeId, { registry: storeRegistries(..).notifications, settingsSecret })`.
async fn store_channels(ctx: &Ctx<'_>) -> R<Channels> {
    let Some(secret) = ctx.keys.current.clone() else { return Err(back("no SETTINGS_SECRET")) };
    let ring = Keyring { current: Some(secret), previous: vec![] };
    let sid = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "apps", "notifications" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let apps: Option<Value> = row.as_ref().and_then(|r| r.get(0));
    let blob: Option<Value> = row.as_ref().and_then(|r| r.get(1));
    let installed = super::dashboard::apps_installed(apps.as_ref());
    let settings = super::settings_reads::parse_notifications(blob.as_ref()).to_value();
    let providers = decrypt_providers(&settings["providers"], &ring, "notification settings")?;
    let registered = |id: &str| notification_factories().iter().any(|(plugin, p)| p == id && (plugin == "core" || installed.iter().any(|x| x == plugin)));
    let empty = Map::new();
    let mut list = Vec::new();
    for id in settings["enabled"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        if !registered(id) {
            continue;
        }
        let cfg = providers.get(id).and_then(Value::as_object).unwrap_or(&empty);
        if super::kit_batch15::provider_errors(id, cfg)?.is_empty() {
            list.push(chan_of(id)?);
        }
    }
    let transport = super::sender_email::platform_sending()?;
    let dev = !matches!(node_env().as_str(), "production" | "test");
    if !transport && !list.iter().any(|c| c.email) && dev {
        list.push(chan_of("log")?);
    } else if transport && !list.iter().any(|c| c.email && c.id != "log") {
        list.push(platform_chan());
    }
    Ok(Channels { list, providers })
}

/// `loginChannels(ctx, method, { allowDevChannels })` over already made channels.
fn login_channels<'a>(chans: &'a [Chan], method: &str, allow_dev: bool) -> Vec<&'a Chan> {
    chans.iter().filter(|c| c.method == method && (allow_dev || !matches!(c.id.as_str(), "log" | "log-sms"))).collect()
}

/// `availableLoginMethods`: the methods with a channel, in form order.
fn available_methods(chans: &[Chan], allow_dev: bool) -> Vec<&'static str> {
    ["email", "sms", "whatsapp"].into_iter().filter(|m| !login_channels(chans, m, allow_dev).is_empty()).collect()
}

// ---- customer account settings ------------------------------------------------------------------

const LOGIN_METHODS: &[&str] = &["email", "sms", "whatsapp"];
const LOGIN_PROVIDERS: &[&str] = &["google", "apple", "facebook", "truecaller"];

fn switch_default() -> J {
    J::Obj(vec![("enabled".into(), J::Bool(false)), ("credentials".into(), J::Str("platform".into()))])
}

fn switch() -> Z {
    Z::obj(vec![("enabled", Z::Bool.def(|| J::Bool(false))), ("credentials", Z::Enum(&["platform", "own"]).def(|| J::Str("platform".into())))]).def(switch_default)
}

fn providers_default() -> J {
    J::Obj(LOGIN_PROVIDERS.iter().map(|p| ((*p).to_string(), switch_default())).collect())
}

/// `CustomerAccountSettingsSchema` (before `loginMethods`' transform; see `parse_settings`).
fn settings_schema() -> Z {
    Z::obj(vec![
        ("checkout", Z::Enum(&["guest", "account_required"]).def(|| J::Str("guest".into()))),
        ("loginMethods", Z::arr(Z::Enum(LOGIN_METHODS), 1, usize::MAX).def(|| J::Arr(vec![J::Str("email".into())]))),
        ("providers", Z::obj(vec![("google", switch()), ("apple", switch()), ("facebook", switch()), ("truecaller", switch())]).def(providers_default)),
        ("googleOneTap", Z::Bool.def(|| J::Bool(false))),
        ("magicLink", Z::Bool.def(|| J::Bool(false))),
        ("passkeys", Z::Bool.def(|| J::Bool(false))),
        ("rememberDevice", Z::Bool.def(|| J::Bool(false))),
    ])
}

/// `CustomerAccountSettingsSchema.safeParse(raw)`, with `loginMethods` put in form order (and
/// deduplicated) as its `.transform` does.
fn parse_settings(raw: &Value) -> Option<Value> {
    let parsed = settings_schema().parse(Some(&J::from_value(raw))).ok().flatten()?;
    let mut v = parsed.to_value();
    let list: Vec<String> = v["loginMethods"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    v["loginMethods"] = Value::Array(LOGIN_METHODS.iter().filter(|m| list.iter().any(|x| x == *m)).map(|m| Value::String((*m).into())).collect());
    Some(v)
}

/// `parseCustomerAccountSettings(preferences)`.
fn settings_from_prefs(prefs: Option<&Value>) -> Value {
    let raw = match prefs {
        Some(Value::Object(o)) => o.get("customerAccounts").filter(|v| !v.is_null()).cloned(),
        _ => None,
    };
    parse_settings(&raw.unwrap_or_else(|| json!({}))).unwrap_or_else(|| parse_settings(&json!({})).expect("defaults parse"))
}

/// `loadCustomerAccountSettings`.
async fn load_settings(ctx: &Ctx<'_>) -> R<Value> {
    let row = query_opt_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let prefs: Option<Value> = row.and_then(|r| r.get(0));
    Ok(settings_from_prefs(prefs.as_ref()))
}

/// `LOGIN_APP_FIELDS`: (key, secret, multiline).
fn login_fields(provider: &str) -> &'static [(&'static str, bool, bool)] {
    match provider {
        "google" => &[("clientId", false, false), ("clientSecret", true, false)],
        "apple" => &[("servicesId", false, false), ("teamId", false, false), ("keyId", false, false), ("privateKey", true, true)],
        "facebook" => &[("appId", false, false), ("appSecret", true, false)],
        "truecaller" => &[("partnerKey", false, false), ("partnerName", false, false)],
        _ => &[],
    }
}

fn login_fields_json() -> Value {
    let mut out = Map::new();
    for p in LOGIN_PROVIDERS {
        let list: Vec<Value> = login_fields(p)
            .iter()
            .map(|(k, secret, multi)| {
                let mut f = Map::new();
                f.insert("key".into(), Value::String((*k).into()));
                if *secret {
                    f.insert("secret".into(), Value::Bool(true));
                }
                if *multi {
                    f.insert("multiline".into(), Value::Bool(true));
                }
                Value::Object(f)
            })
            .collect();
        out.insert((*p).to_string(), Value::Array(list));
    }
    Value::Object(out)
}

/// `platformLoginApps(env)`: which providers have every key set.
fn platform_apps() -> R<Vec<&'static str>> {
    let mut out = Vec::new();
    let all = |keys: &[&str]| -> R<bool> {
        let mut ok = true;
        for k in keys {
            ok &= env_min1(k)?.is_some();
        }
        Ok(ok)
    };
    if all(&["SHOPPER_GOOGLE_CLIENT_ID", "SHOPPER_GOOGLE_CLIENT_SECRET"])? {
        out.push("google");
    }
    if all(&["SHOPPER_APPLE_SERVICES_ID", "SHOPPER_APPLE_TEAM_ID", "SHOPPER_APPLE_KEY_ID", "SHOPPER_APPLE_PRIVATE_KEY"])? {
        out.push("apple");
    }
    if all(&["SHOPPER_FACEBOOK_APP_ID", "SHOPPER_FACEBOOK_APP_SECRET"])? {
        out.push("facebook");
    }
    if all(&["SHOPPER_TRUECALLER_PARTNER_KEY", "SHOPPER_TRUECALLER_PARTNER_NAME"])? {
        out.push("truecaller");
    }
    Ok(out)
}

/// `store.login_providers` decrypted (`parseStored` + `decryptProviderSettings`, previous keys too).
async fn own_login_plain(ctx: &Ctx<'_>) -> R<Map<String, Value>> {
    if ctx.keys.current.is_none() {
        return Err(back("no SETTINGS_SECRET"));
    }
    let raw: Option<Value> = query_opt_c(ctx, r#"select "login_providers" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let (_, providers) = super::kit_writes_wave_o2::stored_login(raw.filter(|v| !v.is_null()));
    decrypt_providers(&Value::Object(providers), ctx.keys, "login apps")
}

/// `loadOwnLoginApps`: the providers whose every field is filled (after trim).
fn own_apps(plain: &Map<String, Value>) -> Vec<&'static str> {
    LOGIN_PROVIDERS
        .iter()
        .copied()
        .filter(|p| {
            plain.get(*p).and_then(Value::as_object).is_some_and(|f| login_fields(p).iter().all(|(k, _, _)| f.get(*k).and_then(Value::as_str).is_some_and(|v| !js_trim(v).is_empty())))
        })
        .collect()
}

/// `loginReadiness(platform, own)`.
fn readiness(platform: &[&str], own: &[&str]) -> Value {
    let mut out = Map::new();
    for p in LOGIN_PROVIDERS {
        out.insert((*p).to_string(), json!({ "platform": platform.contains(p), "own": own.contains(p) }));
    }
    Value::Object(out)
}

/// `providersNeedingSetup(settings, readiness)`.
fn needing_setup(settings: &Value, ready: &Value) -> Vec<&'static str> {
    LOGIN_PROVIDERS
        .iter()
        .copied()
        .filter(|p| {
            let s = &settings["providers"][*p];
            if s["enabled"] != Value::Bool(true) {
                return false;
            }
            let src = if s["credentials"] == "own" { "own" } else { "platform" };
            ready[*p][src] != Value::Bool(true)
        })
        .collect()
}

/// `unavailableLoginMethods(settings, available)`.
fn unavailable(settings: &Value, available: &[&str]) -> Vec<String> {
    settings["loginMethods"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|m| !available.contains(m)).map(String::from).collect()
}

/// `••••` + the last 4 UTF-16 units.
fn mask(v: &str) -> R<String> {
    let units: Vec<u16> = v.encode_utf16().collect();
    let tail = String::from_utf16(&units[units.len().saturating_sub(4)..]).map_err(|_| back("secret tail splits a character"))?;
    Ok(format!("••••{tail}"))
}

/// `maskProviderSettings(plain, secretFieldsOf).providers`.
fn masked_own(plain: &Map<String, Value>) -> R<Value> {
    let mut out = Map::new();
    for (id, cfg) in plain {
        let mut m = Map::new();
        for (k, v) in cfg.as_object().into_iter().flatten() {
            let s = v.as_str().unwrap_or_default();
            let lower = k.to_lowercase();
            let secret = login_fields(id).iter().any(|(f, sec, _)| *f == k.as_str() && *sec) || lower.contains("secret") || lower.contains("token") || lower.contains("password");
            m.insert(k.clone(), Value::String(if secret && !s.is_empty() { mask(s)? } else { s.to_string() }));
        }
        out.insert(id.clone(), Value::Object(m));
    }
    Ok(Value::Object(out))
}

/// `loginDomain()`.
fn login_domain() -> R<(String, Value)> {
    let base = match std::env::var("ACCOUNTS_URL") {
        Ok(u) => u,
        Err(_) => {
            let d = std::env::var("PLATFORM_STORE_DOMAIN").unwrap_or_else(|_| "waimers.store".into());
            if d.is_empty() {
                return Err(back("PLATFORM_STORE_DOMAIN is empty (TS's loadEnv refuses it)"));
            }
            format!("https://accounts.{d}")
        }
    };
    if !base.is_ascii() {
        return Err(back("accounts URL with non-ASCII text"));
    }
    let url = url::Url::parse(&base).map_err(|_| back("accounts URL the url crate cannot parse"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(back("accounts URL with a scheme whose origin may differ"));
    }
    let o = url.origin().ascii_serialization();
    let callbacks = json!({
        "google": format!("{o}/oauth/google/callback"),
        "apple": format!("{o}/oauth/apple/callback"),
        "facebook": format!("{o}/oauth/facebook/callback"),
        "truecaller": format!("{o}/truecaller/callback"),
    });
    Ok((o, callbacks))
}

fn str_list(v: &[impl AsRef<str>]) -> Value {
    Value::Array(v.iter().map(|s| Value::String(s.as_ref().to_string())).collect())
}

async fn accounts_get(ctx: &Ctx<'_>) -> R<V> {
    let settings = load_settings(ctx).await?;
    let chans = store_channels(ctx).await?;
    let methods = available_methods(&chans.list, not_production());
    let platform = platform_apps()?;
    let plain = own_login_plain(ctx).await?;
    let ready = readiness(&platform, &own_apps(&plain));
    let owned = masked_own(&plain)?;
    let (accounts, callbacks) = login_domain()?;
    let unavail = unavailable(&settings, &methods);
    let needs = needing_setup(&settings, &ready);
    Ok(V::obj()
        .set("settings", V::J(settings))
        .set("available", V::J(str_list(&methods)))
        .set("unavailable", V::J(str_list(&unavail)))
        .set("readiness", V::J(ready))
        .set("needsSetup", V::J(str_list(&needs)))
        .set("ownApps", V::J(owned))
        .set("fields", V::J(login_fields_json()))
        .set("accountsUrl", V::S(accounts))
        .set("callbacks", V::J(callbacks))
        .build())
}

async fn accounts_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    // `.input(CustomerAccountSettingsSchema)`: an object (undefined is a Zod error).
    i.object(false)?;
    let Some(settings) = parse_settings(i.raw()) else { return Err(bad("customer account settings")) };
    let chans = store_channels(ctx).await?;
    let methods = available_methods(&chans.list, not_production());
    let platform = platform_apps()?;
    let plain = own_login_plain(ctx).await?;
    let ready = readiness(&platform, &own_apps(&plain));
    let missing = unavailable(&settings, &methods);
    if !missing.is_empty() {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, format!("These sign-in methods need an app that can send them: {}", missing.join(", ")))));
    }
    let need = needing_setup(&settings, &ready);
    if !need.is_empty() {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, format!("These sign-in options need their app set up first: {}", need.join(", ")))));
    }
    let patch = json!({ "customerAccounts": settings.clone() }).to_string();
    exec_c(
        ctx,
        r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || $1::text::jsonb where "store"."id" = $2"#,
        &[&patch, &ctx.scope.member.store_id],
    )
    .await?;
    let out = V::J(settings);
    record_change(ctx, "customerAccounts.save", &i, &out).await;
    Ok(out)
}

// ---- checkoutSettings.phoneCode -----------------------------------------------------------------

async fn phone_code(ctx: &Ctx<'_>, i: In) -> R<V> {
    let settings = load_settings(ctx).await?;
    let account_required = settings["checkout"] == "account_required";
    let (whatsapp, sms) = if not_production() && std::env::var("DEV_LOGIN_OTP").as_deref() == Ok("1") {
        ("ready", true)
    } else {
        let chans = store_channels(ctx).await?;
        let allow_dev = not_production();
        let sms = !login_channels(&chans.list, "sms", allow_dev).is_empty();
        let wa = login_channels(&chans.list, "whatsapp", allow_dev);
        if wa.is_empty() {
            ("not_connected", sms)
        } else {
            let mut state = "no_template";
            let empty = Map::new();
            for c in &wa {
                let cfg = chans.providers.get(&c.id).and_then(Value::as_object).unwrap_or(&empty);
                let text_mode = cfg.get("useTextMessages").and_then(Value::as_str) == Some("true");
                if text_mode {
                    continue;
                }
                // `templateStatuses()` asks Meta (whatsapp2.rs) whether `login_code` is approved.
                if super::whatsapp2::code_template_approved(cfg).await? {
                    state = "ready";
                    break;
                }
            }
            (state, sms)
        }
    };
    let out = V::obj().set("whatsapp", whatsapp).set("sms", sms).set("accountRequired", account_required).build();
    record_change(ctx, "checkoutSettings.phoneCode", &i, &out).await;
    Ok(out)
}

// ---- marketing ----------------------------------------------------------------------------------

/// `marketingChannels`: the first marketing-capable email and phone channels.
fn marketing_channels(chans: &[Chan]) -> (Option<&Chan>, Option<&Chan>) {
    (chans.iter().find(|c| c.marketing && c.email), chans.iter().find(|c| c.marketing && !c.email))
}

async fn marketing_setup(ctx: &Ctx<'_>) -> R<V> {
    let storefront = super::drafts::storefront_origin(ctx).await?;
    let chans = store_channels(ctx).await?;
    let (email, whatsapp) = marketing_channels(&chans.list);
    let name: Option<String> = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.map(|r| r.get(0));
    let rows = query_c(ctx, r#"select "id"::text, "name" from "customer_segment" order by "customer_segment"."name" asc"#, &[]).await?;
    let segments: Vec<V> = rows.iter().map(|r| V::obj().set("id", r.get::<_, String>(0)).set("name", r.get::<_, String>(1)).build()).collect();
    let label = |c: Option<&Chan>| c.map(|c| V::S(c.label.into())).unwrap_or(V::Null);
    Ok(V::obj()
        .set("email", label(email))
        .set("whatsapp", label(whatsapp))
        .set("storeName", name.unwrap_or_default())
        .set("storefrontUrl", storefront)
        .set("segments", V::A(segments))
        .build())
}

/// `whatsappTemplates(tx, storeId, marketingDeps(..))`; also `inbox.whatsappTemplates`' list.
pub(super) async fn marketing_templates(ctx: &Ctx<'_>) -> R<V> {
    super::drafts::storefront_origin(ctx).await?;
    let chans = store_channels(ctx).await?;
    let (_, whatsapp) = marketing_channels(&chans.list);
    if let Some(c) = whatsapp {
        if c.id != "whatsapp" {
            return Err(back(format!("whatsappTemplates: channel {} is not known to Rust", c.id)));
        }
        // `listTemplates()` asks Meta (whatsapp2.rs).
        let empty = Map::new();
        let cfg = chans.providers.get(&c.id).and_then(Value::as_object).unwrap_or(&empty);
        return super::whatsapp2::marketing_list(cfg).await;
    }
    Ok(V::obj().set("ok", false).set("reason", "no_channel").build())
}

// ---- platformApps (WhatsApp Embedded Signup) ----------------------------------------------------

/// `accountView(loadPlatformAccount(ctx, 'whatsapp'))`.
pub(super) async fn account_view(ctx: &Ctx<'_>) -> R<V> {
    let row = query_opt_c(
        ctx,
        r#"select "external_id", "status", "detail", "created_at", "last_event_at" from "platform_account" where ("platform_account"."store_id" = $1 and "platform_account"."platform" = 'whatsapp')"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let Some(r) = row else { return Ok(V::Null) };
    let mut detail: Value = r.get(2);
    if let Value::Object(m) = &mut detail {
        m.remove("pin");
    }
    let created: DateTime<Utc> = r.get(3);
    let last: Option<DateTime<Utc>> = r.get(4);
    Ok(V::obj()
        .set("wabaId", r.get::<_, String>(0))
        .set("status", r.get::<_, String>(1))
        .set("detail", V::J(detail))
        .set("connectedAt", iso(&created))
        .set("lastEventAt", last.map(|d| V::S(iso(&d))).unwrap_or(V::Null))
        .build())
}

async fn whatsapp(ctx: &Ctx<'_>, i: In) -> R<V> {
    let get = |k: &str| std::env::var(k).ok().map(|v| js_trim(&v).to_string()).filter(|v| !v.is_empty());
    let signup = match (get("META_APP_ID"), get("META_APP_SECRET"), get("META_WHATSAPP_CONFIG_ID")) {
        (Some(app_id), Some(_), Some(config_id)) => V::obj().set("appId", app_id).set("configId", config_id).set("version", super::meta_graph::VERSION).build(),
        _ => V::Null,
    };
    let account = account_view(ctx).await?;
    let out = V::obj().set("signup", signup).set("account", account).build();
    // The sweep shows TS writes no activity row for this one (whatsappMessages does).
    let _ = &i;
    Ok(out)
}

async fn disconnect_whatsapp(ctx: &Ctx<'_>, i: In) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let blob: Option<Value> = query_opt_c(ctx, r#"select "notifications" from "store" where "store"."id" = $1"#, &[&sid]).await?.and_then(|r| r.get(0));
    let mut current = super::settings_reads::parse_notifications(blob.as_ref()).to_value();
    if let Some(Value::Object(ps)) = current.get_mut("providers") {
        ps.remove("whatsapp");
    }
    if let Some(Value::Array(en)) = current.get_mut("enabled") {
        en.retain(|x| x != "whatsapp");
    }
    exec_c(ctx, r#"update "store" set "notifications" = $1 where "store"."id" = $2"#, &[&current, &sid]).await?;
    exec_c(ctx, r#"delete from "platform_account" where ("platform_account"."store_id" = $1 and "platform_account"."platform" = 'whatsapp')"#, &[&sid]).await?;
    let out = V::Bool(true);
    record_change(ctx, "platformApps.disconnectWhatsapp", &i, &out).await;
    Ok(out)
}

/// `z.iso.datetime()` (UTC `Z` only, any fraction), as `new Date(..)` reads it (milliseconds).
fn iso_input(s: &str) -> R<DateTime<Utc>> {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$").expect("iso re"));
    if !re.is_match(s) {
        return Err(bad("before"));
    }
    // Only the plain shape with seconds is answered here; Zod's date checks on odd ones are TS's.
    let t = DateTime::parse_from_rfc3339(s).map_err(|_| back("before: a datetime chrono reads differently"))?.with_timezone(&Utc);
    let ms = t.timestamp_millis();
    DateTime::from_timestamp_millis(ms).ok_or_else(|| back("before: out of range"))
}

async fn whatsapp_messages(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?; // z.object() (not optional): no input is a 400 in TS
    let raw = i.raw();
    let before = match raw.get("before") {
        None => None,
        Some(Value::String(s)) => Some(iso_input(s)?),
        Some(_) => return Err(bad("before")),
    };
    let status = match raw.get("status") {
        None => None,
        Some(Value::String(s)) if ["queued", "sent", "failed"].contains(&s.as_str()) => Some(s.clone()),
        Some(_) => return Err(bad("status")),
    };
    let rows = query_c(
        ctx,
        r#"select "notification"."id"::text, "notification"."template", "notification"."to", "notification"."status", "notification"."error", "notification"."order_id"::text, "order"."number", "notification"."provider_ref", "notification"."delivery_status", "notification"."created_at" from "notification" left join "order" on "order"."id" = "notification"."order_id" where ("notification"."channel" = 'whatsapp' and ($1::text is null or "notification"."status" = $1) and ($2::timestamptz is null or "notification"."created_at" < $2)) order by "notification"."created_at" desc limit 51"#,
        &[&status, &before],
    )
    .await?;
    let opt_s = |v: Option<String>| v.map(V::S).unwrap_or(V::Null);
    let page: Vec<V> = rows
        .iter()
        .take(50)
        .map(|r| {
            let created: DateTime<Utc> = r.get(9);
            V::obj()
                .set("id", r.get::<_, String>(0))
                .set("template", r.get::<_, String>(1))
                .set("to", r.get::<_, String>(2))
                .set("status", r.get::<_, String>(3))
                .set("error", opt_s(r.get(4)))
                .set("orderId", opt_s(r.get(5)))
                .set("orderNumber", r.get::<_, Option<i32>>(6).map(V::from).unwrap_or(V::Null))
                .set("providerRef", opt_s(r.get(7)))
                .set("deliveryStatus", opt_s(r.get(8)))
                .set("createdAt", iso(&created))
                .build()
        })
        .collect();
    let next = if rows.len() > 50 { rows.get(49).map(|r| V::S(iso(&r.get::<_, DateTime<Utc>>(9)))).unwrap_or(V::Null) } else { V::Null };
    let out = V::obj().set("rows", V::A(page)).set("next", next).build();
    record_change(ctx, "platformApps.whatsappMessages", &i, &out).await;
    Ok(out)
}
