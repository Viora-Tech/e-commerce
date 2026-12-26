//! Leftovers round 3 (unswept): Apps and the free-shipping line.
//! - `apps.list` (`listStoreApps`): the same list `store.shell` answers (`shell::list_store_apps`).
//! - `apps.connectForm` (`connectFormFor`): from `app_connect_forms.json`, written from the
//!   deployment's plugins by `tools/app_connect_forms.ts`.
//! - `apps.testConnection`: a courier through `kit_writes_store2::courier_test` on the deployment's
//!   registry with the `apps-test-connection` limit; a key-based gateway (Razorpay, Cashfree) hands
//!   back (gateway tests are the money helper's).
//! - `apps.install` (`accessForApp`, `installStoreApp`: `lockStoreApps`, `installApp`,
//!   `recordAppInstall`). Hands back for Loyalty points (its first-install seeding) and for an install
//!   that connects an account in the same call (provider settings are validated and encrypted).
//! - `shipping.freeAbove`: `activeDeliveryConfig` then `cartShippingHintFor(tx, null)`
//!   (`loadRateProfiles`, `profilesFreeShippingThreshold`, `freeShippingThreshold`).
//!
//! `apps.connectForm` and `shipping.freeAbove` are reads TS logs as changes (their names are not
//! read names), so the activity row is written here too.
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{Map, Value};
use std::sync::OnceLock;

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("apps.list", spec("settings.read", false)),
    ("apps.connectForm", spec("apps.manage", true)),
    // In READ_PATHS: never held for approval; a `test` name is never logged.
    ("apps.testConnection", spec("apps.manage", false)),
    ("apps.install", spec("apps.manage", true)),
    ("shipping.freeAbove", spec("settings.read", true)),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "apps.list" => apps_list(ctx).await,
        "apps.connectForm" => connect_form(ctx, i).await,
        "apps.testConnection" => test_connection(ctx, i).await,
        "apps.install" => install(ctx, i).await,
        "shipping.freeAbove" => free_above(ctx, i).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

fn u16len(s: &str) -> usize {
    s.encode_utf16().count()
}

// ---- the deployment's plugins ------------------------------------------------------------------

/// `getRegistries().plugins`: (id, connect form or null), in order.
fn plugins() -> &'static [(String, Value)] {
    static P: OnceLock<Vec<(String, Value)>> = OnceLock::new();
    P.get_or_init(|| {
        let list: Vec<Value> = serde_json::from_str(include_str!("app_connect_forms.json")).expect("app_connect_forms.json");
        list.into_iter().map(|p| (p["id"].as_str().unwrap_or("").to_string(), p["form"].clone())).collect()
    })
}

/// `requirePlugin(id)`: the plugin's connect form (Null when it connects on its own page).
fn require_plugin(id: &str) -> R<&'static Value> {
    let Some((_, form)) = plugins().iter().find(|(p, _)| p == id) else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, format!("No plugin \"{id}\" in commerce.config.ts"))));
    };
    if id == "core" {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "The built-in plugin is always installed")));
    }
    Ok(form)
}

/// `z.object({ id: z.string().min(1).max(64) })`'s id.
fn plugin_id(i: &In) -> R<String> {
    i.object(false)?;
    match i.raw().get("id") {
        Some(Value::String(s)) if !s.is_empty() && u16len(s) <= 64 => Ok(s.clone()),
        _ => Err(bad("id")),
    }
}

fn json_v(v: &Value) -> V {
    match v {
        Value::Object(m) => V::O(m.iter().map(|(k, x)| (k.clone(), json_v(x))).collect()),
        Value::Array(a) => V::A(a.iter().map(json_v).collect()),
        other => V::J(other.clone()),
    }
}

// ---- apps.list / apps.connectForm --------------------------------------------------------------

async fn apps_list(ctx: &Ctx<'_>) -> R<V> {
    Ok(super::shell::list_store_apps(ctx, chrono::Utc::now()).await?.list)
}

async fn connect_form(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = plugin_id(&i)?;
    let form = require_plugin(&id)?;
    let out = json_v(form);
    record_change(ctx, "apps.connectForm", &i, &out).await;
    Ok(out)
}

// ---- apps.testConnection -----------------------------------------------------------------------

/// `pluginId.extend(ConnectInput.shape)`: (id, providerId, fields).
fn connect_input(raw: &Value) -> R<(String, String, Map<String, Value>)> {
    let Value::Object(o) = raw else { return Err(bad("not an object")) };
    let id = match o.get("id") {
        Some(Value::String(s)) if !s.is_empty() && u16len(s) <= 64 => s.clone(),
        _ => return Err(bad("id")),
    };
    let provider = match o.get("providerId") {
        Some(Value::String(s)) if !s.is_empty() && u16len(s) <= 64 => s.clone(),
        _ => return Err(bad("providerId")),
    };
    let Some(Value::Object(fields)) = o.get("fields") else { return Err(bad("fields")) };
    for (k, v) in fields {
        if u16len(k) > 64 || !matches!(v, Value::String(s) if u16len(s) <= 4000) {
            return Err(bad("fields"));
        }
    }
    Ok((id, provider, fields.clone()))
}

async fn test_connection(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (id, provider, fields) = connect_input(i.raw())?;
    let form = require_plugin(&id)?;
    let matches = form.get("providerId").and_then(Value::as_str) == Some(provider.as_str());
    let kind = form.get("kind").and_then(Value::as_str).unwrap_or("");
    if matches && kind != "shipping" {
        return Err(back("gateway test connection (the money helper's)"));
    }
    if !matches {
        // TS counts the try before `formOrThrow` refuses.
        if let Some(m) = super::kit_writes_store2::rate_limit(ctx, "apps-test-connection", &ctx.scope.member.store_id.to_string(), 5, 5 * 60_000).await? {
            return Err(Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, format!("Too many attempts. Try again in about {m} minute(s)."))));
        }
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "This app connects on its own page.")));
    }
    // The deployment's registry: the app is not installed yet.
    let reg = super::orders_get::Registry(vec![id.clone()]);
    let out = super::kit_writes_store2::courier_test(ctx, &fields, &provider, "apps-test-connection", Some(reg)).await?;
    // `{ ok: r.ok, message: r.message }`: the pickup places a courier lists are dropped.
    let V::O(o) = &out else { return Err(back("courier test answer shape")) };
    let ok = super::field(o, "ok").clone();
    let message = super::field(o, "message").clone();
    Ok(V::obj().set("ok", ok).set("message", message).build())
}

// ---- apps.install ------------------------------------------------------------------------------

/// The `apps` record as `parseAppsSettings` gives it back: `{ installed, settings? }`.
fn apps_v(installed: &[String], settings: &Option<Map<String, Value>>) -> Value {
    let mut o = Map::new();
    o.insert("installed".into(), Value::Array(installed.iter().map(|s| Value::String(s.clone())).collect()));
    if let Some(s) = settings {
        o.insert("settings".into(), Value::Object(s.clone()));
    }
    Value::Object(o)
}

async fn install(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = plugin_id(&i)?;
    if i.raw().get("connect").is_some() {
        return Err(back("install with an account to connect (provider settings are validated and encrypted in TS)"));
    }
    require_plugin(&id)?;
    if id == "loyalty" {
        return Err(back("Loyalty points seeds its rules and rewards on install (TS)"));
    }
    let now = chrono::Utc::now();
    let access = super::shell::access_for_app(ctx, &id, now).await?;
    if let V::O(a) = &access {
        if matches!(super::field(a, "state"), V::S(s) if s == "buy") {
            let mut data = vec![("reason".to_string(), V::from("app_not_in_plan"))];
            data.extend(a.iter().cloned());
            // A `buy` access holds no dates (state, pricePaise, includedFrom).
            let data = crate::rpc::encode(&V::O(data), &mut Vec::new(), &mut Vec::new());
            return Err(Out::Err(
                RpcError::new("FORBIDDEN", 403, "This app is not in your plan. Buy it, or move to a plan that includes it.").with_data(data),
            ));
        }
    }
    // lockStoreApps
    let row = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1 for update"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Option<Value> = row.and_then(|r| r.get(0));
    let (mut installed, settings) = super::shell::apps_settings(raw.as_ref());
    if !installed.contains(&id) {
        installed.push(id.clone());
    }
    let next = apps_v(&installed, &settings);
    exec_c(ctx, r#"update "store" set "apps" = $1 where "store"."id" = $2"#, &[&next, &ctx.scope.member.store_id]).await?;
    // recordAppInstall: the first install's date and installer stay.
    let at = chrono::DateTime::from_timestamp_millis(now.timestamp_millis()).unwrap_or(now);
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
            r#"insert into "app_installation" ("id", "store_id", "plugin_id", "installed_at", "installed_by") values ({}, $1, $2, $3, $4) on conflict ("store_id", "plugin_id") do update set "installed_at" = coalesce("app_installation"."installed_at", excluded.installed_at), "installed_by" = coalesce("app_installation"."installed_by", excluded.installed_by)"#,
            NEW_ID_SQL
        ),
        &[&ctx.scope.member.store_id, &id, &at, &ctx.scope.member.user_id],
    )
    .await?;
    let out = json_v(&next);
    record_change(ctx, "apps.install", &i, &out).await;
    Ok(out)
}

// ---- shipping.freeAbove ------------------------------------------------------------------------

const HOME: &str = "IN";
const REST_OF_WORLD: &str = "*";

/// `sellingCountries`: India plus every enabled market's countries; None with no markets at all.
async fn selling_countries(ctx: &Ctx<'_>) -> R<Option<Vec<String>>> {
    let rows = query_c(ctx, r#"select "market_region"."country_code", "market"."enabled" from "market" left join "market_region" on "market_region"."market_id" = "market"."id""#, &[]).await?;
    if rows.is_empty() {
        return Ok(None);
    }
    let mut set = vec![HOME.to_string()];
    for r in &rows {
        let (c, on): (Option<String>, bool) = (r.get(0), r.get(1));
        if let Some(c) = c.filter(|c| on && !c.is_empty()) {
            if !set.contains(&c) {
                set.push(c);
            }
        }
    }
    Ok(Some(set))
}

/// One zone as the threshold needs it: its countries after `zonesForMarkets`, its rates'
/// (condition, freeAbovePaise).
struct Zone {
    profile: Option<String>,
    countries: Vec<String>,
    rates: Vec<(String, Option<i32>)>,
}

/// `freeShippingThreshold(zones)`: domestic zones only; each must have a free-above rate (not by
/// weight); the highest of their lowest.
fn zones_threshold(zones: &[&Zone]) -> Option<i64> {
    let domestic: Vec<&&Zone> = zones.iter().filter(|z| if z.countries.is_empty() { true } else { z.countries.iter().any(|c| c == HOME) }).collect();
    if domestic.is_empty() {
        return None;
    }
    let mut threshold = 0i64;
    for z in domestic {
        let lowest = z.rates.iter().filter(|(c, f)| c != "weight" && f.is_some()).filter_map(|(_, f)| f.map(i64::from)).min()?;
        threshold = threshold.max(lowest);
    }
    Some(threshold)
}

async fn free_above(ctx: &Ctx<'_>, i: In) -> R<V> {
    let answer = |paise: Option<i64>, by_app: bool| V::obj().set("paise", paise.map(V::I).unwrap_or(V::Null)).set("byApp", by_app).build();
    // activeDeliveryConfig: the Delivery options app installed with an option switched on.
    let apps: Option<Value> = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let out = if super::dashboard::apps_installed(apps.as_ref()).iter().any(|a| a == "delivery-options")
        && super::kit_writes_store::delivery_options(ctx).await?.iter().any(|o| o.get("enabled") == Some(&Value::Bool(true)))
    {
        answer(None, true)
    } else {
        // loadRateProfiles: the stored profiles (General made up when none is the default).
        let prows = query_c(ctx, r#"select "id"::text, "is_default" from "shipping_profile""#, &[]).await?;
        let general = prows.iter().find(|r| r.get::<_, bool>(1)).map(|r| r.get::<_, String>(0)).unwrap_or_default();
        let mut ids: Vec<String> = prows.iter().map(|r| r.get::<_, String>(0)).collect();
        if !prows.iter().any(|r| r.get::<_, bool>(1)) {
            ids.insert(0, String::new());
        }
        let selling = selling_countries(ctx).await?;
        let zrows = query_c(ctx, r#"select "id", "profile_id"::text, "country_codes" from "shipping_zone""#, &[]).await?;
        let rrows = query_c(ctx, r#"select "zone_id", "condition", "free_above_paise" from "shipping_rate""#, &[]).await?;
        let mut zones: Vec<Zone> = Vec::new();
        for z in &zrows {
            let zid: uuid::Uuid = z.get(0);
            let codes: Vec<String> = z.get(2);
            let countries = match &selling {
                None => codes,
                Some(sell) if codes.iter().any(|c| c == REST_OF_WORLD) => sell.clone(),
                Some(sell) => codes.into_iter().filter(|c| sell.contains(&super::input::js_trim(c).to_uppercase())).collect(),
            };
            if selling.is_some() && countries.is_empty() {
                continue;
            }
            let rates = rrows.iter().filter(|r| r.get::<_, uuid::Uuid>(0) == zid).map(|r| (r.get::<_, String>(1), r.get::<_, Option<i32>>(2))).collect();
            zones.push(Zone { profile: z.get(1), countries, rates });
        }
        let of = |pid: &str| -> Vec<&Zone> { zones.iter().filter(|z| z.profile.clone().unwrap_or_else(|| general.clone()) == pid).collect() };
        let charged = ids.iter().any(|p| !of(p).is_empty());
        if !charged {
            answer(None, false)
        } else {
            // No cart: General's threshold (`profilesFreeShippingThreshold(profiles, [])`).
            answer(zones_threshold(&of(&general)), false)
        }
    };
    record_change(ctx, "shipping.freeAbove", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn z(countries: &[&str], rates: &[(&str, Option<i32>)]) -> Zone {
        Zone { profile: None, countries: countries.iter().map(|s| s.to_string()).collect(), rates: rates.iter().map(|(c, f)| (c.to_string(), *f)).collect() }
    }

    #[test]
    fn threshold_like_ts() {
        let a = z(&["IN"], &[("none", Some(50_000)), ("order_value", Some(30_000)), ("weight", Some(1))]);
        let b = z(&[], &[("none", Some(70_000))]);
        let abroad = z(&["US"], &[("none", None)]);
        assert_eq!(zones_threshold(&[&a, &b, &abroad]), Some(70_000));
        assert_eq!(zones_threshold(&[&abroad]), None);
        let no_free = z(&["IN"], &[("none", None), ("weight", Some(10))]);
        assert_eq!(zones_threshold(&[&a, &no_free]), None);
        assert_eq!(zones_threshold(&[]), None);
    }

    #[test]
    fn plugins_load_and_refuse() {
        assert!(plugins().iter().any(|(p, _)| p == "core"));
        assert!(require_plugin("core").is_err());
        assert!(require_plugin("no-such-app").is_err());
        assert!(require_plugin("delhivery").is_ok_and(|f| f["kind"] == "shipping"));
    }

    #[test]
    fn connect_input_like_zod() {
        let ok = serde_json::json!({ "id": "delhivery", "providerId": "delhivery", "fields": { "apiToken": "x" } });
        assert!(connect_input(&ok).is_ok());
        let long_key = serde_json::json!({ "id": "a", "providerId": "b", "fields": { "k".repeat(65): "x" } });
        assert!(connect_input(&long_key).is_err());
        let not_text = serde_json::json!({ "id": "a", "providerId": "b", "fields": { "k": 1 } });
        assert!(connect_input(&not_text).is_err());
        assert!(connect_input(&serde_json::json!({ "id": "", "providerId": "b", "fields": {} })).is_err());
    }
}
