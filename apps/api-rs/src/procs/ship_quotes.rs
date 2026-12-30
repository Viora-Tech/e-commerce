//! Courier quotes and the Delivery options admin reads (29 Dec, wave D): what step 1 and 2 of
//! Create shipment, the Delivery options app pages and Settings › Shipping's "Try a PIN" ask.
//!
//! Ported:
//! - `deliveryOptions.status`, `deliveryOptions.overview` (routers/delivery-options.ts with core
//!   delivery-options/admin.ts `deliveryOverview` = `loadDeliveryConfig` + `connectedApps` +
//!   `deliveryWarnings`, health.ts `deliveryHealth` read from the same Redis keys checkout writes,
//!   and `deliveryExpressShare`). No Redis: TS's health store is Redis too, so it hands back.
//! - `deliveryOptions.routeCatalogue`, `deliveryOptions.tryPin` (ship_quotes_pin.rs): the courier
//!   questions (quotes.ts `gatherProviderAnswers`, through checkout's answer cache like TS's
//!   read-only admin cache) and the engine (`quoteDelivery` → `resolveDeliveryOptions` with its
//!   trace), on a copy of storefront-rs's engine (sf_delivery/, sf_delivery_db.rs).
//! - `store.estimateDelivery` (`tryEstimate` → `estimateForStore` → `estimateDelivery`): the
//!   primary domestic courier's serviceability and the dispatch calendar.
//! - `shipments.prepare` (ship_quotes_prep.rs, `prepareShipments` + `savedCourierOrdersFor`).
//! - `shipments.quote` (ship_quotes_rate.rs, `quoteShipments`).
//!
//! Hands back (a read: nothing is written before it, so TS answers the call whole):
//! - any courier whose adapter (or one of its branches) is not in api-rs (`Port`);
//! - no Redis where TS reads its Redis store (health, the answer cache, the heavy budget);
//! - a store calendar that cannot give a date (TS's `ImpossibleCalendarError` words);
//! - the cases listed in ship_quotes_prep.rs and ship_quotes_rate.rs.
//!
//! Differences kept small on purpose: a live courier answer that misses the admin's 5 s deadline
//! is dropped here, where TS lets it finish in the background and caches it for the next shopper.
#[path = "sf_delivery/mod.rs"]
pub mod sf_delivery;
#[path = "sf_delivery_db.rs"]
pub mod sf_delivery_db;
#[path = "ship_quotes_pin.rs"]
mod pin;
#[path = "ship_quotes_prep.rs"]
mod prep;
#[path = "ship_quotes_rate.rs"]
pub(crate) mod rate;

use super::courier_core::{self as cc, Courier};
use super::{query_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{json, Value};

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

pub const ROUTES: &[(&str, Spec)] = &[
    // `prepare` is no read verb in the action catalogue: a write there (it saves nothing).
    ("shipments.prepare", spec("orders.read", true)),
    ("shipments.quote", spec("orders.read", false)),
    ("deliveryOptions.overview", spec("settings.read", false)),
    ("deliveryOptions.status", spec("settings.read", false)),
    ("deliveryOptions.routeCatalogue", spec("settings.read", true)),
    ("deliveryOptions.tryPin", spec("settings.read", true)),
    ("store.estimateDelivery", spec("settings.read", false)),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "shipments.prepare" => prep::prepare(ctx, i).await,
        "shipments.quote" => rate::quote(ctx, i).await,
        "deliveryOptions.overview" => overview(ctx).await,
        "deliveryOptions.status" => status(ctx).await,
        "deliveryOptions.routeCatalogue" => pin::route_catalogue(ctx).await,
        "deliveryOptions.tryPin" => pin::try_pin(ctx, i).await,
        "store.estimateDelivery" => estimate_delivery(ctx, i).await,
        _ => return None,
    })
}

pub(crate) fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

fn precondition(msg: &str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

/// A courier failure inside a read: a branch api-rs does not have hands the call back.
pub(crate) fn port_back(e: &cc::CourierErr) -> Option<Out> {
    match e {
        cc::CourierErr::Port(why) => Some(Out::Fallback(why.clone())),
        _ => None,
    }
}

// ---- providers ---------------------------------------------------------------------------------

/// `servesDestination(p, 'IN')`.
pub(crate) fn serves_india(p: &dyn Courier) -> bool {
    let cov = p.field("coverage");
    let cov = cov.as_ref().and_then(Value::as_str).unwrap_or("domestic");
    cov == "both" || cov == "domestic"
}

/// `servesDestination(p, 'IN') && !p.requiresTrackingNumber`: the apps checkout asks.
pub(crate) fn checkout_asks(p: &dyn Courier) -> bool {
    serves_india(p) && p.field("requiresTrackingNumber").and_then(|v| v.as_bool()) != Some(true)
}

const AGGREGATORS: [&str; 3] = ["shiprocket", "rapidshyp", "shipway"];
/// `COURIER_INSURANCE` keys.
const COURIER_INSURANCE_IDS: [&str; 3] = ["rapidshyp", "shiprocket", "shipway"];

/// `COURIER_INSURANCE` as TS writes it.
pub(crate) fn courier_insurance_json() -> Value {
    json!({
        "rapidshyp": { "bps": 89, "gstIncluded": false, "estimate": true },
        "shiprocket": { "bps": 105, "gstIncluded": true, "estimate": false },
        "shipway": { "bps": 75, "gstIncluded": false, "estimate": true, "freeUpToPaise": 250_000 },
    })
}

/// `connectedApps`.
fn connected_apps(providers: &[Box<dyn Courier>]) -> Vec<Value> {
    providers
        .iter()
        .filter(|p| checkout_asks(p.as_ref()))
        .map(|p| {
            json!({
                "id": p.id(),
                "label": p.label(),
                "channel": if AGGREGATORS.contains(&p.id()) { "aggregator" } else { "direct" },
                "prices": p.has("quoteOptions") || p.has("quoteRate"),
            })
        })
        .collect()
}

fn strs(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

/// `requireInstalled`.
async fn require_installed(ctx: &Ctx<'_>) -> R<()> {
    if super::kit::installed(ctx).await?.iter().any(|a| a == sf_delivery_db::DELIVERY_OPTIONS_APP_ID) {
        Ok(())
    } else {
        Err(precondition("Install the Delivery options app first"))
    }
}

/// `providersOf`: the active couriers (made), the settings, and the switched off ones by name.
pub(crate) struct Providers {
    pub list: Vec<Box<dyn Courier>>,
    pub settings: Value,
}

pub(crate) async fn providers_of(ctx: &Ctx<'_>) -> R<Providers> {
    let list = cc::providers(ctx, true).await?;
    let settings = cc::shipping_settings(ctx).await?;
    Ok(Providers { list, settings })
}

async fn off_apps(ctx: &Ctx<'_>, settings: &Value) -> R<Vec<Value>> {
    let reg = cc::registry(ctx).await?;
    let inactive = strs(settings.get("inactive"));
    Ok(strs(settings.get("enabled"))
        .into_iter()
        .filter(|id| inactive.contains(id))
        .map(|id| {
            let label = reg.get(&id).map(|(l, _)| l.to_string()).unwrap_or_else(|| id.clone());
            let carrier = if AGGREGATORS.contains(&id.as_str()) { Value::Null } else { Value::String(sf_delivery::routes::direct_carrier(&id, "").0) };
            json!({ "id": id, "label": label, "carrier": carrier })
        })
        .collect())
}

/// `deliveryWarnings`.
fn warnings(config: &Value, apps: &[Value]) -> Vec<&'static str> {
    let mut out = vec![];
    let options = config.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
    if options.is_empty() {
        out.push("no_options");
    }
    if apps.is_empty() {
        out.push("no_couriers");
    }
    let insures = options.iter().any(|o| o.get("enabled") == Some(&Value::Bool(true)) && o.pointer("/insurance/default").and_then(Value::as_str) == Some("on"));
    let unpriced = apps.iter().filter(|a| {
        let id = a["id"].as_str().unwrap_or("");
        !(id == "delhivery" && a["channel"] == "direct") && !COURIER_INSURANCE_IDS.contains(&id)
    });
    let route_priced = config
        .get("routeSettings")
        .and_then(Value::as_array)
        .is_some_and(|s| s.iter().any(|x| !x["insurancePercent"].is_null() || !x["insuranceMinPaise"].is_null()));
    let priced = unpriced.count() == 0 || route_priced;
    if insures && !priced {
        out.push("insurance_unpriced");
    }
    out
}

/// `deliveryOverview`: the config, the connected apps and the warnings, in TS's key order.
async fn delivery_overview(ctx: &Ctx<'_>, providers: &[Box<dyn Courier>]) -> R<(Value, Vec<String>)> {
    let tx = sf_delivery_db::WTx::of(ctx);
    let config = sf_delivery_db::load_delivery_config(&tx).await.map_err(|e| Out::Fallback(format!("delivery config: {e}")))?.to_value();
    let apps = connected_apps(providers);
    let ids = apps.iter().filter_map(|a| a["id"].as_str().map(str::to_string)).collect();
    let warn = warnings(&config, &apps);
    let mut out = match config {
        Value::Object(m) => m,
        _ => serde_json::Map::new(),
    };
    out.insert("apps".into(), Value::Array(apps));
    out.insert("warnings".into(), json!(warn));
    Ok((Value::Object(out), ids))
}

// ---- health (health.ts) ------------------------------------------------------------------------

fn calls_key(store: &str, provider: &str) -> String {
    format!("{{shipping}}:delivery-health:{store}:{provider}")
}
pub(crate) fn breaker_key(store: &str, provider: &str) -> String {
    format!("{{shipping}}:delivery-breaker:{store}:{provider}")
}
fn hour_key(kind: &str, store: &str, hour: i64) -> String {
    format!("{{shipping}}:delivery-{kind}:{store}:{hour}")
}

/// `median`.
fn median(values: &[f64]) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    let mut v = values.to_vec();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = v.len() / 2;
    Some(if v.len() % 2 == 1 { v[mid] } else { super::courier_js::js_round((v[mid - 1] + v[mid]) / 2.0) })
}

fn iso_ms(ms: f64) -> String {
    chrono::DateTime::from_timestamp_millis(ms as i64).unwrap_or_default().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn num_json(x: f64) -> Value {
    sf_delivery::js_json(&x)
}

/// `cacheGet`: the JSON at a key, or null (missing, unreadable, or Redis failing).
pub(crate) async fn cache_get(ctx: &Ctx<'_>, keys: &[String]) -> Vec<Option<Value>> {
    let Some(rd) = ctx.redis else { return vec![None; keys.len()] };
    if keys.is_empty() {
        return vec![];
    }
    let cmds: Vec<Vec<String>> = keys.iter().map(|k| vec!["GET".to_string(), k.clone()]).collect();
    match rd.pipeline(&cmds).await {
        Ok(r) if r.len() == keys.len() => r
            .into_iter()
            .map(|x| match x {
                crate::redis::Reply::Str(Some(b)) if !b.is_empty() => serde_json::from_slice(&b).ok(),
                _ => None,
            })
            .collect(),
        _ => vec![None; keys.len()],
    }
}

/// `cacheSet` (failures ignored).
pub(crate) async fn cache_set(ctx: &Ctx<'_>, key: &str, value: &Value, ttl_seconds: u64) {
    let Some(rd) = ctx.redis else { return };
    let body = serde_json::to_string(value).unwrap_or_default();
    let _ = rd.pipeline(&[vec!["SET".into(), key.to_string(), body, "EX".into(), ttl_seconds.to_string()]]).await;
}

/// `cacheList`: every entry that parses, newest first.
async fn cache_list(ctx: &Ctx<'_>, key: &str) -> Vec<Value> {
    let Some(rd) = ctx.redis else { return vec![] };
    match rd.pipeline(&[vec!["LRANGE".into(), key.to_string(), "0".into(), "-1".into()]]).await {
        Ok(r) => match r.into_iter().next() {
            Some(crate::redis::Reply::Arr(Some(items))) => items
                .into_iter()
                .filter_map(|x| match x {
                    crate::redis::Reply::Str(Some(b)) => serde_json::from_slice(&b).ok(),
                    _ => None,
                })
                .collect(),
            _ => vec![],
        },
        Err(_) => vec![],
    }
}

/// `deliveryHealth(store, storeId, providerIds)`.
async fn delivery_health(ctx: &Ctx<'_>, provider_ids: &[String], now_ms: i64) -> Value {
    let store = ctx.scope.member.store_id.to_string();
    let mut answered: Vec<f64> = vec![];
    let mut apps = vec![];
    for pid in provider_ids {
        let calls = cache_list(ctx, &calls_key(&store, pid)).await;
        let open = cache_get(ctx, &[breaker_key(&store, pid)]).await.into_iter().next().flatten();
        let ok = |c: &Value| c.get("ok").and_then(Value::as_bool) == Some(true);
        let failed = calls.iter().find(|c| !ok(c));
        let ms: Vec<f64> = calls.iter().filter(|c| ok(c)).filter_map(|c| c.get("ms").and_then(Value::as_f64)).collect();
        answered.extend(&ms);
        let n = calls.len();
        let oks = calls.iter().filter(|c| ok(c)).count();
        apps.push(json!({
            "providerId": pid,
            "calls": n,
            "successRate": if n > 0 { num_json(oks as f64 / n as f64) } else { Value::Null },
            "typicalMs": median(&ms).map_or(Value::Null, num_json),
            "failures": n - oks,
            "lastError": failed.map_or(Value::Null, |f| json!({
                "at": iso_ms(f.get("at").and_then(Value::as_f64).unwrap_or(0.0)),
                "message": f.get("error").and_then(Value::as_str).unwrap_or(""),
            })),
            "skippedSince": open.as_ref().and_then(|o| o.get("since")).filter(|s| !s.is_null()).cloned().unwrap_or(Value::Null),
        }));
    }
    let hour = now_ms.div_euclid(3_600_000);
    let count = |kind: &str| (0..24).map(|i| hour_key(kind, &store, hour - i)).collect::<Vec<_>>();
    let sum = |vals: Vec<Option<Value>>| -> f64 {
        vals.into_iter()
            .map(|v| match v {
                Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
                Some(Value::String(s)) => s.trim().parse::<f64>().unwrap_or(0.0),
                Some(Value::Bool(true)) => 1.0,
                _ => 0.0,
            })
            .filter(|x| x.is_finite())
            .sum()
    };
    let checkouts = sum(cache_get(ctx, &count("quotes")).await);
    let backup = sum(cache_get(ctx, &count("backup")).await);
    json!({
        "apps": apps,
        "checkouts24h": num_json(checkouts),
        "backup24h": num_json(backup),
        "typicalMs": median(&answered).map_or(Value::Null, num_json),
    })
}

/// `deliveryExpressShare(tx, options)`: the last 30 days.
async fn express_share(ctx: &Ctx<'_>, config: &Value, now: chrono::DateTime<chrono::Utc>) -> R<Value> {
    let days = 30;
    let since = now - chrono::Duration::milliseconds(days * 86_400_000);
    let express: Vec<String> = config
        .get("options")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|o| o["speed"] == "express")
        .filter_map(|o| o["id"].as_str().map(str::to_string))
        .collect();
    let rows = query_c(
        ctx,
        r#"select count(*)::int,
                  (count(*) filter (where ("order"."shipping" -> 'delivery' ->> 'optionId') = any($2::text[])))::int,
                  (round(avg("order"."shipping_paise") filter (where ("order"."shipping" -> 'delivery' ->> 'optionId') = any($2::text[]))))::int
             from "order"
            where "order"."placed_at" >= $1 and "order"."status" <> 'cancelled' and "order"."status" <> 'draft'
              and "order"."is_test" = false and ("order"."shipping" -> 'delivery' ->> 'optionId') is not null"#,
        &[&since, &express],
    )
    .await?;
    let r = rows.first();
    let orders: i32 = r.and_then(|r| r.get::<_, Option<i32>>(0)).unwrap_or(0);
    let exp: i32 = r.and_then(|r| r.get::<_, Option<i32>>(1)).unwrap_or(0);
    let avg: Option<i32> = r.and_then(|r| r.get::<_, Option<i32>>(2));
    Ok(json!({ "orders": orders, "express": exp, "averagePaise": avg, "days": days }))
}

/// `deliveryOptions.overview`.
async fn overview(ctx: &Ctx<'_>) -> R<V> {
    require_installed(ctx).await?;
    if ctx.redis.is_none() {
        return Err(Out::Fallback("no REDIS_URL (delivery health store)".into()));
    }
    let p = providers_of(ctx).await?;
    let off = off_apps(ctx, &p.settings).await?;
    let (ov, ids) = delivery_overview(ctx, &p.list).await?;
    let now = chrono::Utc::now();
    let health = delivery_health(ctx, &ids, now.timestamp_millis()).await;
    let express = express_share(ctx, &ov, now).await?;
    let mut m = match ov {
        Value::Object(m) => m,
        _ => serde_json::Map::new(),
    };
    m.insert("offApps".into(), Value::Array(off));
    m.insert("health".into(), health);
    m.insert("express".into(), express);
    Ok(V::J(Value::Object(m)))
}

/// `deliveryOptions.status`: the app bar's pill.
async fn status(ctx: &Ctx<'_>) -> R<V> {
    require_installed(ctx).await?;
    if ctx.redis.is_none() {
        return Err(Out::Fallback("no REDIS_URL (delivery health store)".into()));
    }
    let p = providers_of(ctx).await?;
    let (_, ids) = delivery_overview(ctx, &p.list).await?;
    let health = delivery_health(ctx, &[], chrono::Utc::now().timestamp_millis()).await;
    Ok(V::J(json!({ "apps": ids.len(), "checkouts24h": health["checkouts24h"], "backup24h": health["backup24h"] })))
}

/// The store zone's UTC offset now, from Postgres, for the engine's calendar
/// (`sf_delivery::dates::set_offset`). An unknown zone stays unset (the engine's `Err`).
pub(crate) async fn zone_offset(ctx: &Ctx<'_>, tz: &str) -> R<()> {
    let rows = query_c(ctx, "select extract(epoch from utc_offset)::bigint from pg_timezone_names where lower(name) = lower($1) limit 1", &[&tz]).await?;
    if let Some(r) = rows.first() {
        sf_delivery::dates::set_offset(tz, r.get::<_, i64>(0));
    }
    Ok(())
}

// ---- store.estimateDelivery (estimate.ts) ------------------------------------------------------

/// `parsePincode`: the pincode, or the shopper-facing message.
pub(crate) fn parse_pincode(input: Option<&Value>) -> Result<String, &'static str> {
    let Some(Value::String(s)) = input else { return Err("Enter your 6-digit PIN code.") };
    let cleaned: String = s.chars().filter(|c| !(c.is_whitespace() || *c == '-' || *c == '\u{feff}')).collect();
    if cleaned.is_empty() {
        return Err("Enter your 6-digit PIN code.");
    }
    if cleaned.len() != 6 || !cleaned.bytes().all(|b| b.is_ascii_digit()) {
        return Err("A PIN code is 6 digits, like 110001.");
    }
    if cleaned.starts_with('0') {
        return Err("That doesn't look like an Indian PIN code - none start with 0.");
    }
    Ok(cleaned)
}

/// `remoteExtraDays`.
fn remote_extra_days(pin: &str) -> f64 {
    const R: [(&str, f64); 5] = [("744", 4.0), ("68255", 5.0), ("737", 2.0), ("79", 2.0), ("194", 3.0)];
    R.iter().find(|(p, _)| pin.starts_with(p)).map_or(0.0, |r| r.1)
}

/// `formatShortDate` (en-IN: "Tue, 18 Aug").
fn short_date(civil: &str) -> String {
    let Ok(d) = chrono::NaiveDate::parse_from_str(civil, "%Y-%m-%d") else { return civil.to_string() };
    use chrono::Datelike;
    let wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][d.weekday().num_days_from_monday() as usize];
    format!("{wd}, {} {}", d.day(), super::askai_kit::SHORT_MONTHS[d.month0() as usize])
}

/// `estimateDelivery` for a store (`estimateForStore`): `now_ms` is the clock.
async fn estimate_for_store(ctx: &Ctx<'_>, pincode: Option<&Value>, now_ms: i64) -> R<Value> {
    let pin = match parse_pincode(pincode) {
        Ok(p) => p,
        Err(m) => return Ok(json!({ "ok": false, "error": m })),
    };
    let settings = cc::shipping_settings(ctx).await?;
    let policy_j = sf_delivery_db::shipping_policy(&crate::procs::zodish::J::from_value(&settings)).to_value();
    let policy: sf_delivery::Policy = serde_json::from_value(policy_j.clone()).map_err(|e| Out::Fallback(format!("policy: {e}")))?;
    // `domesticShippingProvider`: the primary courier (first active domestic one, else the first).
    let list = cc::providers(ctx, true).await?;
    let primary = list.iter().position(|p| serves_india(p.as_ref())).or(if list.is_empty() { None } else { Some(0) });
    let provider = primary.map(|i| &list[i]).filter(|p| serves_india(p.as_ref()));
    let mut answer: Option<Value> = None;
    let mut fallback = provider.is_none();
    if let Some(p) = provider {
        let origin = policy_j["originPincode"].as_str().unwrap_or("").to_string();
        let q = json!({ "originPincode": origin, "destinationPincode": pin });
        match p.check_serviceability(&q).await {
            Ok(a) => answer = Some(a),
            Err(e) => {
                if let Some(o) = port_back(&e) {
                    return Err(o);
                }
                fallback = true;
            }
        }
    }
    if let Some(a) = &answer {
        if a.get("serviceable").and_then(Value::as_bool) != Some(true) {
            let reason = a.get("reason").and_then(Value::as_str).unwrap_or("We do not deliver to this PIN code yet.");
            return Ok(json!({ "ok": true, "serviceable": false, "pincode": pin, "reason": reason }));
        }
    }
    let num = |k: &str| answer.as_ref().and_then(|a| a.get(k)).and_then(Value::as_f64);
    let extra = if num("minTransitDays").is_none() && num("maxTransitDays").is_none() { remote_extra_days(&pin) } else { 0.0 };
    let min = num("minTransitDays").unwrap_or(policy.default_min_transit_days + extra);
    let max = num("maxTransitDays").unwrap_or(policy.default_max_transit_days + extra);
    zone_offset(ctx, &policy.time_zone).await?;
    let Ok((dispatch, today, earliest, latest)) = sf_delivery::dates::estimate_full(now_ms, min, max, &policy) else {
        return Err(Out::Fallback("store calendar gives no date (TS words the ImpossibleCalendarError)".into()));
    };
    let range = if earliest == latest { short_date(&earliest) } else { format!("{} - {}", short_date(&earliest), short_date(&latest)) };
    let cod = policy.cod_allowed && answer.as_ref().and_then(|a| a.get("codAvailable")).and_then(Value::as_bool).unwrap_or(true);
    let from = answer
        .as_ref()
        .and_then(|a| a.get("provider"))
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| provider.map(|p| p.id().to_string()))
        .unwrap_or_else(|| "policy".into());
    Ok(json!({
        "ok": true,
        "serviceable": true,
        "pincode": pin,
        "codAvailable": cod,
        "dateRange": range,
        "earliestDate": earliest,
        "latestDate": latest,
        "dispatchDate": dispatch,
        "dispatchLabel": short_date(&dispatch),
        "dispatchesToday": today,
        "fallback": fallback,
        "remoteExtraDays": num_json(extra),
        "provider": from,
    }))
}

/// `store.estimateDelivery` `{ pincode: string.trim().max(10) }`.
async fn estimate_delivery(ctx: &Ctx<'_>, i: In) -> R<V> {
    let raw = i.raw();
    let Some(Value::String(p)) = raw.get("pincode") else { return Err(bad("pincode")) };
    let p = super::input::js_trim(p).to_string();
    if p.encode_utf16().count() > 10 {
        return Err(bad("pincode"));
    }
    let out = estimate_for_store(ctx, Some(&Value::String(p)), chrono::Utc::now().timestamp_millis()).await?;
    Ok(V::J(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pincode_words_match_ts() {
        assert_eq!(parse_pincode(None), Err("Enter your 6-digit PIN code."));
        assert_eq!(parse_pincode(Some(&json!("  "))), Err("Enter your 6-digit PIN code."));
        assert_eq!(parse_pincode(Some(&json!("12345"))), Err("A PIN code is 6 digits, like 110001."));
        assert_eq!(parse_pincode(Some(&json!("012345"))), Err("That doesn't look like an Indian PIN code - none start with 0."));
        assert_eq!(parse_pincode(Some(&json!("110 001"))), Ok("110001".into()));
        assert_eq!(parse_pincode(Some(&json!("560-001"))), Ok("560001".into()));
    }

    #[test]
    fn remote_days_and_short_dates() {
        assert_eq!(remote_extra_days("744101"), 4.0);
        assert_eq!(remote_extra_days("682553"), 5.0);
        assert_eq!(remote_extra_days("795001"), 2.0);
        assert_eq!(remote_extra_days("110001"), 0.0);
        assert_eq!(short_date("2026-08-18"), "Tue, 18 Aug");
        assert_eq!(short_date("2026-09-03"), "Thu, 3 Sept");
    }

    #[test]
    fn median_rounds_like_ts() {
        assert_eq!(median(&[]), None);
        assert_eq!(median(&[3.0, 1.0, 2.0]), Some(2.0));
        assert_eq!(median(&[1.0, 2.0]), Some(2.0));
        assert_eq!(median(&[100.0, 300.0, 200.0, 400.0]), Some(250.0));
    }

    #[test]
    fn warnings_follow_ts() {
        let config = json!({ "options": [], "routeSettings": [] });
        assert_eq!(warnings(&config, &[]), vec!["no_options", "no_couriers"]);
        let insured = json!({ "options": [{ "enabled": true, "insurance": { "default": "on" } }], "routeSettings": [] });
        let ekart = vec![json!({ "id": "ekart", "channel": "direct" })];
        assert_eq!(warnings(&insured, &ekart), vec!["insurance_unpriced"]);
        let delhivery = vec![json!({ "id": "delhivery", "channel": "direct" }), json!({ "id": "shiprocket", "channel": "aggregator" })];
        assert!(warnings(&insured, &delhivery).is_empty());
        let priced = json!({ "options": [{ "enabled": true, "insurance": { "default": "on" } }], "routeSettings": [{ "insurancePercent": 1, "insuranceMinPaise": null }] });
        assert!(warnings(&priced, &ekart).is_empty());
    }
}
