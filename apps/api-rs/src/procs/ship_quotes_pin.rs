//! `deliveryOptions.tryPin` and `deliveryOptions.routeCatalogue` (core delivery-options/admin.ts
//! `tryDeliveryPin`, `deliveryRouteCatalogue`), with quotes.ts `gatherProviderAnswers` /
//! `askProvider` asking the store's couriers through the adapters in courier_*.rs.
//!
//! The answer cache is checkout's (`{shipping}:delivery-quote:v4:...`, 6 h fresh, kept 7 days),
//! read and written like TS's read-only admin cache: the breaker is read, never counted, and no
//! health entry is pushed (a slow preview must not trip the breaker shoppers depend on). Try a
//! PIN uses it only with `cached: true`; the Routes list always does.
use super::sf_delivery::{self as engine, routes::routes_from_answers, Base, Cart, CartItem, DeliveryConfig, ProviderAnswer};
use super::sf_delivery_db as db;
use super::{bad, breaker_key, cache_get, cache_set, checkout_asks, courier_insurance_json, port_back, providers_of, require_installed};
use crate::procs::courier_core::{self as cc, CResult, Courier, CourierErr};
use crate::procs::courier_js::js_num_str;
use crate::procs::sf_zone;
use crate::procs::zodish::J;
use crate::procs::{In, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::time::Duration;
use uuid::Uuid;

/// `ADMIN_DEADLINE_MS`.
const ADMIN_DEADLINE_MS: u64 = 5000;
/// `DELIVERY_QUOTE_FRESH_MS`.
const FRESH_MS: f64 = 6.0 * 3600.0 * 1000.0;
/// `DELIVERY_QUOTE_TTL_SECONDS`.
const QUOTE_TTL_SECONDS: u64 = 7 * 24 * 3600;
const ASSUMED_WEIGHT_GRAMS: f64 = 500.0;
/// `BULK_MAX`.
const BULK_MAX: usize = 200;
/// `CATALOGUE_LANES`, `CATALOGUE_PARCEL`.
const CATALOGUE_LANES: [&str; 2] = ["110001", "560001"];

/// `CheckoutQuoteQuery`.
pub(crate) struct Query {
    pub origin: String,
    pub dest: String,
    pub weight: f64,
    /// `(lengthCm, widthCm, heightCm)`.
    pub dims: Option<(f64, f64, f64)>,
    pub value: f64,
    pub want_cod: bool,
}

fn num(x: f64) -> Value {
    engine::js_json(&x)
}
fn js(x: f64) -> String {
    js_num_str(x).unwrap_or_default()
}

/// `courierSettingsFingerprint`.
fn fingerprint(settings: Option<&Value>) -> String {
    let text = J::from_value(settings.unwrap_or(&Value::Null)).stringify();
    Sha256::digest(text.as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// `valueBucket`.
fn value_bucket(v: f64) -> &'static str {
    if v < 200_000.0 {
        "0-2k"
    } else if v < 500_000.0 {
        "2-5k"
    } else {
        "5k+"
    }
}

/// `deliveryQuoteKey`.
pub(crate) fn quote_key(store: &str, provider: &str, settings: Option<&Value>, q: &Query) -> String {
    let boxk = q.dims.map(|(l, w, h)| format!(":{}x{}x{}cm", js(l), js(w), js(h))).unwrap_or_default();
    format!(
        "{{shipping}}:delivery-quote:v4:{store}:{provider}:{}:{}>{}:{}g:{}{boxk}",
        fingerprint(settings),
        q.origin,
        q.dest,
        js(engine::routes::half_kg_steps(q.weight) * 500.0),
        value_bucket(q.value)
    )
}

fn rate_query(q: &Query, mode: &str) -> Value {
    let mut m = Map::new();
    m.insert("originPincode".into(), json!(q.origin));
    m.insert("destinationPincode".into(), json!(q.dest));
    m.insert("weightGrams".into(), num(if q.weight == 0.0 || q.weight.is_nan() { ASSUMED_WEIGHT_GRAMS } else { q.weight }));
    m.insert("declaredValuePaise".into(), num(q.value));
    m.insert("paymentMode".into(), json!(mode));
    if let Some((l, w, h)) = q.dims {
        m.insert("dimensionsCm".into(), json!({ "length": num(l), "width": num(w), "height": num(h) }));
    }
    Value::Object(m)
}

fn port_of<T>(r: &CResult<T>) -> Option<CourierErr> {
    match r {
        Err(e @ CourierErr::Port(_)) => Some(e.clone()),
        _ => None,
    }
}

fn opt(v: Option<&Value>) -> Value {
    v.filter(|x| !x.is_null()).cloned().unwrap_or(Value::Null)
}

/// `insuranceLine`.
fn insurance_line(o: &Value) -> Value {
    let lines: Vec<f64> = o
        .get("charges")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|c| c.get("kind").and_then(Value::as_str) == Some("insurance"))
        .map(|c| c.get("pricePaise").and_then(Value::as_f64).unwrap_or(0.0))
        .collect();
    if lines.is_empty() {
        Value::Null
    } else {
        num(lines.iter().sum())
    }
}

/// `askProvider`: one app's answer (`{ serviceable, notServed?, services }`), all its calls at once.
async fn ask_provider(p: &dyn Courier, q: &Query) -> CResult<Value> {
    let served_q = json!({
        "originPincode": q.origin,
        "destinationPincode": q.dest,
        "weightGrams": num(q.weight),
        "declaredValue": num(crate::procs::courier_js::js_round(q.value / 100.0)),
    });
    let pre_q = rate_query(q, "prepaid");
    let cod_q = rate_query(q, "cod");
    let mut out = Map::new();
    if p.has("quoteOptions") {
        let (pre, cod, svc) = tokio::join!(p.quote_options(&pre_q), async { if q.want_cod { p.quote_options(&cod_q).await } else { Ok(vec![]) } }, p.check_serviceability(&served_q));
        if let Some(e) = port_of(&pre).or_else(|| port_of(&cod)).or_else(|| port_of(&svc)) {
            return Err(e);
        }
        let service = svc.ok();
        let options = match pre {
            Ok(o) => o,
            Err(e) if service.is_none() => return Err(e),
            Err(_) => vec![],
        };
        let cods = cod.unwrap_or_default();
        let s = |k: &str| service.as_ref().and_then(|x| x.get(k)).filter(|v| !v.is_null()).cloned();
        let serviceable = match &service {
            Some(sv) => opt(sv.get("serviceable")),
            None if !options.is_empty() => Value::Bool(true),
            None => Value::Null,
        };
        out.insert("serviceable".into(), serviceable);
        if let Some(ns) = s("notServed").filter(|v| v.as_str().is_some_and(|x| !x.is_empty())) {
            out.insert("notServed".into(), ns);
        }
        let services: Vec<Value> = options
            .iter()
            .map(|o| {
                let sid = o.get("serviceId").cloned().unwrap_or(Value::Null);
                let cod_price = cods.iter().find(|c| c.get("serviceId") == Some(&sid)).map(|c| opt(c.get("pricePaise"))).unwrap_or(Value::Null);
                let mut m = Map::new();
                m.insert("serviceId".into(), sid);
                m.insert("serviceLabel".into(), opt(o.get("serviceLabel")));
                if let Some(c) = o.get("carrier") {
                    m.insert("carrier".into(), c.clone());
                }
                m.insert("pricePaise".into(), opt(o.get("pricePaise")));
                m.insert("codPricePaise".into(), cod_price);
                m.insert("insurancePaise".into(), insurance_line(o));
                for k in ["minTransitDays", "maxTransitDays", "codAvailable"] {
                    m.insert(k.into(), o.get(k).filter(|v| !v.is_null()).cloned().or_else(|| s(k)).unwrap_or(Value::Null));
                }
                Value::Object(m)
            })
            .collect();
        out.insert("services".into(), Value::Array(services));
        return Ok(Value::Object(out));
    }
    let has_quote = p.has("quoteRate");
    let (pre, cod, svc) = tokio::join!(
        async { if has_quote { p.quote_rate(&pre_q).await } else { Ok(None) } },
        async { if has_quote && q.want_cod { p.quote_rate(&cod_q).await } else { Ok(None) } },
        p.check_serviceability(&served_q)
    );
    if let Some(e) = port_of(&pre).or_else(|| port_of(&cod)).or_else(|| port_of(&svc)) {
        return Err(e);
    }
    let price = pre.ok().flatten();
    let (service, svc_err) = match svc {
        Ok(v) => (Some(v), None),
        Err(e) => (None, Some(e)),
    };
    if service.is_none() && price.is_none() {
        return Err(svc_err.unwrap_or_else(|| CourierErr::Plain("no answer".into())));
    }
    let s = |k: &str| service.as_ref().and_then(|x| x.get(k)).filter(|v| !v.is_null()).cloned();
    let pr = |k: &str| price.as_ref().and_then(|x| x.get(k)).filter(|v| !v.is_null()).cloned();
    out.insert("serviceable".into(), match &service {
        Some(sv) => opt(sv.get("serviceable")),
        None => Value::Bool(true),
    });
    if let Some(ns) = s("notServed").filter(|v| v.as_str().is_some_and(|x| !x.is_empty())) {
        out.insert("notServed".into(), ns);
    }
    let cod_price = cod.ok().flatten().and_then(|c| c.get("pricePaise").filter(|v| !v.is_null()).cloned()).unwrap_or(Value::Null);
    out.insert(
        "services".into(),
        json!([{
            "serviceId": "",
            "serviceLabel": p.label(),
            "carrier": null,
            "pricePaise": pr("pricePaise").unwrap_or(Value::Null),
            "codPricePaise": cod_price,
            "insurancePaise": null,
            "minTransitDays": pr("minTransitDays").or_else(|| s("minTransitDays")).unwrap_or(Value::Null),
            "maxTransitDays": pr("maxTransitDays").or_else(|| s("maxTransitDays")).unwrap_or(Value::Null),
            "codAvailable": s("codAvailable").unwrap_or(Value::Null),
        }]),
    );
    Ok(Value::Object(out))
}

fn with_base(p: &dyn Courier) -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("providerId".into(), json!(p.id()));
    m.insert("providerLabel".into(), json!(p.label()));
    m
}

fn merge(mut into: Map<String, Value>, from: &Value) -> Map<String, Value> {
    if let Value::Object(f) = from {
        for (k, v) in f {
            into.insert(k.clone(), v.clone());
        }
    }
    into
}

fn failed(p: &dyn Courier, error: &str, ms: Option<f64>) -> Map<String, Value> {
    let mut m = with_base(p);
    m.insert("status".into(), json!("failed"));
    m.insert("source".into(), json!("live"));
    m.insert("ms".into(), ms.map_or(Value::Null, num));
    m.insert("error".into(), json!(error));
    m.insert("serviceable".into(), Value::Null);
    m.insert("services".into(), json!([]));
    m
}

/// One app's `ProviderAnswer` (`gatherProviderAnswers`' per-app step, no `cacheOnly`).
async fn answer_for(ctx: &Ctx<'_>, p: &dyn Courier, settings: &Value, q: &Query, cache: bool) -> R<Value> {
    let store = ctx.scope.member.store_id.to_string();
    let key = quote_key(&store, p.id(), settings.get("providers").and_then(|ps| ps.get(p.id())), q);
    let (entry, open) = if cache {
        let got = cache_get(ctx, &[key.clone(), breaker_key(&store, p.id())]).await;
        (got[0].clone(), got[1].clone())
    } else {
        (None, None)
    };
    let answer = entry.as_ref().and_then(|e| e.get("answer")).filter(|a| !matches!(a, Value::Null | Value::Bool(false))).cloned();
    let from_cache = |stale: bool, why: Option<&str>| -> Option<Value> {
        let a = answer.as_ref()?;
        let mut m = merge(with_base(p), a);
        m.insert("status".into(), json!("ok"));
        m.insert("source".into(), json!("cache"));
        m.insert("ms".into(), Value::Null);
        m.insert("error".into(), why.map_or(Value::Null, |w| json!(w)));
        m.insert("stale".into(), json!(stale));
        Some(Value::Object(m))
    };
    let now = || chrono::Utc::now().timestamp_millis() as f64;
    let at = entry.as_ref().and_then(|e| e.get("at")).and_then(Value::as_f64);
    if answer.is_some() && at.is_some_and(|at| now() - at < FRESH_MS) {
        return Ok(from_cache(false, None).unwrap_or(Value::Null));
    }
    if let Some(o) = open.filter(|o| !matches!(o, Value::Null | Value::Bool(false))) {
        let since = match o.get("since") {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Null) | None => "undefined".into(),
            Some(v) => v.to_string(),
        };
        let why = format!("Skipped since {since}: failing");
        return Ok(from_cache(true, Some(&why)).unwrap_or_else(|| Value::Object(failed(p, &why, None))));
    }
    let started = now();
    match tokio::time::timeout(Duration::from_millis(ADMIN_DEADLINE_MS), ask_provider(p, q)).await {
        Err(_) => {
            let why = format!("No answer within {ADMIN_DEADLINE_MS} ms");
            Ok(from_cache(true, Some(&why)).unwrap_or_else(|| {
                let mut m = failed(p, &why, None);
                m.insert("lateKey".into(), json!(key));
                Value::Object(m)
            }))
        }
        Ok(Ok(a)) => {
            let a = engine::js_json(&a);
            let ms = now() - started;
            if cache {
                cache_set(ctx, &key, &json!({ "at": num(now()), "answer": a }), QUOTE_TTL_SECONDS).await;
            }
            let mut m = merge(with_base(p), &a);
            m.insert("status".into(), json!("ok"));
            m.insert("source".into(), json!("live"));
            m.insert("ms".into(), num(ms));
            m.insert("error".into(), Value::Null);
            Ok(Value::Object(m))
        }
        Ok(Err(e)) => {
            if let Some(o) = port_back(&e) {
                return Err(o);
            }
            let ms = now() - started;
            let why = cc::describe(&e);
            Ok(from_cache(true, Some(&why)).unwrap_or_else(|| Value::Object(failed(p, &why, Some(ms)))))
        }
    }
}

/// `gatherProviderAnswers` with the admin's deadline: every domestic app, at once.
pub(crate) async fn gather(ctx: &Ctx<'_>, providers: &[Box<dyn Courier>], settings: &Value, q: &Query, cache: bool) -> R<Vec<Value>> {
    let asks = providers.iter().filter(|p| checkout_asks(p.as_ref())).map(|p| answer_for(ctx, p.as_ref(), settings, q, cache));
    futures_util::future::join_all(asks).await.into_iter().collect()
}

fn typed<T: serde::de::DeserializeOwned>(v: &Value) -> R<T> {
    serde_json::from_value(v.clone()).map_err(|e| Out::Fallback(format!("engine input: {e}")))
}

fn dbe(e: crate::procs::sf_shim::AnyErr) -> Out {
    Out::Fallback(format!("delivery db: {e}"))
}

/// `stateForPincode`: only prefixes that belong to one state.
fn state_for_pincode(pin: &str) -> Option<&'static str> {
    const ONE: [(&str, &str); 47] = [
        ("11", "DL"), ("12", "HR"), ("14", "PB"), ("15", "PB"), ("17", "HP"), ("18", "JK"), ("20", "UP"), ("21", "UP"), ("22", "UP"), ("23", "UP"),
        ("25", "UP"), ("27", "UP"), ("28", "UP"), ("30", "RJ"), ("31", "RJ"), ("32", "RJ"), ("33", "RJ"), ("34", "RJ"), ("37", "GJ"), ("38", "GJ"),
        ("41", "MH"), ("42", "MH"), ("43", "MH"), ("44", "MH"), ("45", "MP"), ("46", "MP"), ("47", "MP"), ("49", "CG"), ("52", "AP"), ("56", "KA"),
        ("57", "KA"), ("58", "KA"), ("59", "KA"), ("61", "TN"), ("62", "TN"), ("63", "TN"), ("64", "TN"), ("69", "KL"), ("70", "WB"), ("71", "WB"),
        ("72", "WB"), ("75", "OD"), ("76", "OD"), ("77", "OD"), ("78", "AS"), ("80", "BR"), ("84", "BR"),
    ];
    let b = pin.as_bytes();
    if b.len() != 6 || b[0] == b'0' || !b.iter().all(u8::is_ascii_digit) {
        return None;
    }
    ONE.iter().find(|(p, _)| pin.starts_with(p)).map(|x| x.1)
}

/// `z.uuid()`.
pub(crate) fn is_uuid(s: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$").expect("uuid regex")
    })
    .is_match(s)
}

fn uuids(v: Option<&Value>, max: usize) -> Result<Vec<Uuid>, ()> {
    match v {
        None => Ok(vec![]),
        Some(Value::Array(a)) if a.len() <= max => a
            .iter()
            .map(|x| x.as_str().filter(|s| is_uuid(s)).and_then(|s| Uuid::parse_str(s).ok()).ok_or(()))
            .collect(),
        _ => Err(()),
    }
}

fn int_in(v: Option<&Value>, min: f64, max: f64) -> Option<f64> {
    v.and_then(Value::as_f64).filter(|x| x.fract() == 0.0 && *x >= min && *x <= max)
}

fn bool_or(v: Option<&Value>, d: bool) -> Result<bool, ()> {
    match v {
        None => Ok(d),
        Some(Value::Bool(b)) => Ok(*b),
        _ => Err(()),
    }
}

/// Try a PIN's input, checked as the TS schema does.
struct PinIn {
    pincode: String,
    value: f64,
    weight: f64,
    product_ids: Vec<Uuid>,
    lines: Option<Vec<(Uuid, i64)>>,
    decline: bool,
    draft: Option<(Option<String>, Option<Vec<J>>)>,
    cached: bool,
}

fn pin_input(raw: &Value) -> Result<PinIn, &'static str> {
    if !raw.is_object() {
        return Err("object");
    }
    let pincode = match raw.get("pincode") {
        Some(Value::String(s)) => crate::procs::input::js_trim(s).to_string(),
        _ => return Err("pincode"),
    };
    let b = pincode.as_bytes();
    if b.len() != 6 || b[0] == b'0' || !b.iter().all(u8::is_ascii_digit) {
        return Err("pincode");
    }
    let value = int_in(raw.get("valuePaise"), 0.0, 100_000_000.0).ok_or("valuePaise")?;
    let weight = int_in(raw.get("weightGrams"), 1.0, 100_000.0).ok_or("weightGrams")?;
    let product_ids = uuids(raw.get("productIds"), BULK_MAX).map_err(|_| "productIds")?;
    let lines = match raw.get("lines") {
        None => None,
        Some(Value::Array(a)) if a.len() <= BULK_MAX => Some(
            a.iter()
                .map(|l| {
                    let id = l.get("variantId").and_then(Value::as_str).filter(|s| is_uuid(s)).and_then(|s| Uuid::parse_str(s).ok());
                    let q = int_in(l.get("quantity"), 1.0, 999.0);
                    match (l.is_object(), id, q) {
                        (true, Some(id), Some(q)) => Ok((id, q as i64)),
                        _ => Err("lines"),
                    }
                })
                .collect::<Result<Vec<_>, _>>()?,
        ),
        _ => return Err("lines"),
    };
    let decline = bool_or(raw.get("declineInsurance"), false).map_err(|_| "declineInsurance")?;
    let cached = bool_or(raw.get("cached"), false).map_err(|_| "cached")?;
    let draft = match raw.get("draft") {
        None => None,
        Some(Value::Object(d)) => {
            let layout = match d.get("layout") {
                None => None,
                Some(Value::String(s)) if s == "fixed" || s == "list" => Some(s.clone()),
                _ => return Err("draft.layout"),
            };
            let options = match d.get("options") {
                None => None,
                Some(Value::Array(a)) if a.len() <= 20 => {
                    let z = db::draft_option_schema();
                    Some(a.iter().map(|o| z.parse(Some(&J::from_value(o))).ok().flatten().ok_or("draft.options")).collect::<Result<Vec<J>, _>>()?)
                }
                _ => return Err("draft.options"),
            };
            Some((layout, options))
        }
        _ => return Err("draft"),
    };
    Ok(PinIn { pincode, value, weight, product_ids, lines, decline, draft, cached })
}

fn zone_json(q: &sf_zone::Quote) -> Value {
    match q {
        sf_zone::Quote::NotConfigured => json!({ "kind": "not_configured" }),
        sf_zone::Quote::NoRates => json!({ "kind": "no_rates" }),
        sf_zone::Quote::Rates(o) => json!({ "kind": "rates", "options": o.iter().map(J::to_value).collect::<Vec<_>>() }),
    }
}

/// `loadRateZones`: the store-wide zones (no profile, or the General profile).
async fn rate_zones(ctx: &Ctx<'_>) -> R<Vec<sf_zone::Zone>> {
    let general: Option<Uuid> = crate::procs::query_c(ctx, r#"select "id" from "shipping_profile" where "shipping_profile"."is_default" = true"#, &[]).await?.first().map(|r| r.get(0));
    let general = general.map(|g| g.to_string());
    let zones = sf_zone::load_zones(&crate::procs::sf_shim::WTx::of(ctx)).await.map_err(dbe)?;
    Ok(zones.into_iter().filter(|z| z.profile_id.is_none() || z.profile_id == general).collect())
}

/// `pickedGoods`: the picked variants' products and their own weight.
async fn picked_goods(ctx: &Ctx<'_>, lines: &[(Uuid, i64)]) -> R<f64> {
    if lines.is_empty() {
        return Ok(0.0);
    }
    let ids: Vec<Uuid> = lines.iter().map(|l| l.0).collect();
    let rows = crate::procs::query_c(ctx, r#"select "id", "weight_grams" from "variant" where "variant"."id" = any($1)"#, &[&ids]).await?;
    Ok(lines
        .iter()
        .map(|(id, q)| *q as f64 * rows.iter().find(|r| r.get::<_, Uuid>(0) == *id).and_then(|r| r.get::<_, Option<i32>>(1)).unwrap_or(0) as f64)
        .sum())
}

/// `deliveryOptions.tryPin`.
pub async fn try_pin(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = pin_input(i.raw()).map_err(bad)?;
    require_installed(ctx).await?;
    let p = providers_of(ctx).await?;
    if input.cached && ctx.redis.is_none() {
        return Err(Out::Fallback("no REDIS_URL (checkout answer cache)".into()));
    }
    let tx = db::WTx::of(ctx);
    let mut config = db::load_delivery_config(&tx).await.map_err(dbe)?;
    // `withDraft`.
    if let Some((layout, options)) = &input.draft {
        let saved_layout = config.get("layout").and_then(J::as_str).map(str::to_string);
        let version = format!("{}:draft", config.get("version").and_then(J::as_str).unwrap_or(""));
        if let Some(o) = options {
            config.set("options", J::Arr(o.clone()));
        }
        config.set("layout", J::Str(layout.clone().or(saved_layout).unwrap_or_else(|| "fixed".into())));
        config.set("version", J::Str(version));
    }
    let config_v = config.to_value();
    let state = state_for_pincode(&input.pincode);
    let settings_j = J::from_value(&p.settings);
    let lines = input.lines.as_ref().filter(|l| !l.is_empty());
    let parcel = match lines {
        Some(l) => Some(db::cart_parcel_for(&tx, l, &settings_j).await.map_err(dbe)?),
        None => None,
    };
    let goods_weight = match lines {
        Some(l) => Some(picked_goods(ctx, l).await?),
        None => None,
    };
    let weight = parcel.as_ref().map_or(input.weight, |x| x.billed);
    let to = sf_zone::To { state_code: Some(state.unwrap_or("").to_string()), pincode: input.pincode.clone(), country_code: None };
    let zone = sf_zone::quote_shipping(&rate_zones(ctx).await?, &to, input.value, goods_weight.unwrap_or(input.weight));
    let policy = db::shipping_policy(&settings_j).to_value();
    let want_cod = policy["codAllowed"] == Value::Bool(true)
        && config_v["options"].as_array().is_some_and(|o| o.iter().any(|x| x["speed"] == "standard" && x.pointer("/cod/mode").and_then(Value::as_str) == Some("allowed")));
    let q = Query {
        origin: policy["originPincode"].as_str().unwrap_or("").to_string(),
        dest: input.pincode.clone(),
        weight,
        dims: parcel.as_ref().and_then(|x| x.dims.as_ref()).map(|d| (d.l, d.w, d.h)),
        value: input.value,
        want_cod,
    };
    let answers_v = gather(ctx, &p.list, &p.settings, &q, input.cached).await?;
    let items_j = match lines {
        Some(l) => db::cart_item_facts(&tx, &l.iter().map(|x| x.0).collect::<Vec<_>>()).await.map_err(dbe)?,
        None => db::product_facts(&tx, &input.product_ids).await.map_err(dbe)?,
    };
    let items: Vec<CartItem> = items_j.iter().map(|j| typed(&j.to_value())).collect::<R<_>>()?;
    let answers: Vec<ProviderAnswer> = answers_v.iter().map(typed).collect::<R<_>>()?;
    let cfg: DeliveryConfig = typed(&config_v)?;
    let base = Base {
        config: cfg.clone(),
        zone: typed(&zone_json(&zone))?,
        policy: typed(&policy)?,
        now_ms: chrono::Utc::now().timestamp_millis(),
        insure: None,
        decline_insurance: Some(input.decline),
    };
    super::zone_offset(ctx, &base.policy.time_zone).await?;
    let cart = Cart { value_paise: input.value, weight_grams: weight, items };
    let result = engine::resolve::resolve(&engine::Input { base: &base, cart: &cart, order_value_paise: None, answers: &answers }, true);
    let mut out = match engine::js_json(&result) {
        Value::Object(m) => m,
        _ => Map::new(),
    };
    let routes: Vec<Value> = routes_from_answers(&answers, &cfg.route_settings, weight).iter().map(|r| r.route_json()).collect();
    out.insert("routes".into(), Value::Array(routes));
    out.insert("stateCode".into(), state.map_or(Value::Null, |s| json!(s)));
    out.insert("parcel".into(), parcel.map_or(Value::Null, |x| x.to_j().to_value()));
    Ok(V::J(Value::Object(out)))
}

/// `mergeRoute`: two lanes' answers for one route.
fn merge_route(had: Option<Value>, next: Value) -> Value {
    let Some(had) = had else { return next };
    let cost = |r: &Value| r["costPaise"].as_f64();
    let cheaper = cost(&next).is_some() && (cost(&had).is_none() || cost(&next) < cost(&had));
    let cod = if had["codAvailable"] == Value::Bool(true) || next["codAvailable"] == Value::Bool(true) {
        Value::Bool(true)
    } else if !had["codAvailable"].is_null() {
        had["codAvailable"].clone()
    } else {
        next["codAvailable"].clone()
    };
    let mut base = if cheaper { next } else { had };
    base["codAvailable"] = cod;
    base
}

/// `deliveryOptions.routeCatalogue`.
pub async fn route_catalogue(ctx: &Ctx<'_>) -> R<V> {
    require_installed(ctx).await?;
    let p = providers_of(ctx).await?;
    if ctx.redis.is_none() {
        return Err(Out::Fallback("no REDIS_URL (checkout answer cache)".into()));
    }
    let tx = db::WTx::of(ctx);
    let config: DeliveryConfig = typed(&db::load_delivery_config(&tx).await.map_err(dbe)?.to_value())?;
    let policy = db::shipping_policy(&J::from_value(&p.settings)).to_value();
    let origin = policy["originPincode"].as_str().unwrap_or("").to_string();
    let query = |dest: &str| Query { origin: origin.clone(), dest: dest.into(), weight: 500.0, dims: None, value: 100_000.0, want_cod: true };
    let (q0, q1) = (query(CATALOGUE_LANES[0]), query(CATALOGUE_LANES[1]));
    let (a, b) = tokio::join!(gather(ctx, &p.list, &p.settings, &q0, true), gather(ctx, &p.list, &p.settings, &q1, true));
    let per_lane = [a?, b?];
    let mut by_key: Vec<(String, Value)> = vec![];
    for answers in &per_lane {
        let typed_answers: Vec<ProviderAnswer> = answers.iter().map(typed).collect::<R<_>>()?;
        for r in routes_from_answers(&typed_answers, &config.route_settings, 500.0) {
            let j = r.route_json();
            match by_key.iter_mut().find(|(k, _)| *k == r.key) {
                Some(slot) => slot.1 = merge_route(Some(slot.1.take()), j),
                None => by_key.push((r.key.clone(), merge_route(None, j))),
            }
        }
    }
    let mut apps: Vec<Value> = vec![];
    for a in per_lane.iter().flatten() {
        let id = a["providerId"].clone();
        let ok = a["status"] == "ok";
        let row = json!({ "providerId": id, "providerLabel": a["providerLabel"], "ok": ok, "error": if ok { Value::Null } else { a["error"].clone() } });
        match apps.iter_mut().find(|x| x["providerId"] == id) {
            Some(had) if had["ok"] == Value::Bool(false) && ok => *had = row,
            Some(_) => {}
            None => apps.push(row),
        }
    }
    let mut routes: Vec<Value> = by_key.into_iter().map(|x| x.1).collect();
    let s = |r: &Value, k: &str| r[k].as_str().unwrap_or("").to_string();
    routes.sort_by(|a, b| {
        ((a["channel"] != "direct") as u8)
            .cmp(&((b["channel"] != "direct") as u8))
            .then_with(|| crate::collate::locale_cmp(&s(a, "providerLabel"), &s(b, "providerLabel")))
            .then_with(|| crate::collate::locale_cmp(&s(a, "carrier"), &s(b, "carrier")))
            .then_with(|| crate::collate::locale_cmp(&s(a, "key"), &s(b, "key")))
    });
    Ok(V::J(json!({ "routes": routes, "apps": apps, "courierRates": courier_insurance_json(), "lanes": CATALOGUE_LANES })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quote_key_matches_ts_shape() {
        let q = Query { origin: "131001".into(), dest: "110001".into(), weight: 1200.0, dims: Some((30.0, 20.0, 10.5)), value: 250_000.0, want_cod: true };
        let k = quote_key("s1", "delhivery", None, &q);
        // sha256("null")[..16]
        assert_eq!(k, "{shipping}:delivery-quote:v4:s1:delhivery:74234e98afe7498f:131001>110001:1500g:2-5k:30x20x10.5cm");
        let q2 = Query { dims: None, weight: 100.0, value: 600_000.0, ..q };
        assert!(quote_key("s1", "x", None, &q2).ends_with(":500g:5k+"));
    }

    #[test]
    fn single_state_prefixes_only() {
        assert_eq!(state_for_pincode("110001"), Some("DL"));
        assert_eq!(state_for_pincode("131001"), None); // HR or PB
        assert_eq!(state_for_pincode("560001"), Some("KA"));
        assert_eq!(state_for_pincode("795001"), None);
        assert_eq!(state_for_pincode("012345"), None);
    }

    #[test]
    fn pin_input_checks() {
        let ok = json!({ "pincode": " 110001 ", "valuePaise": 100000, "weightGrams": 500 });
        let p = pin_input(&ok).unwrap();
        assert_eq!(p.pincode, "110001");
        assert!(!p.cached && !p.decline && p.lines.is_none() && p.product_ids.is_empty());
        assert_eq!(pin_input(&json!({ "pincode": "012345", "valuePaise": 1, "weightGrams": 1 })).err(), Some("pincode"));
        assert_eq!(pin_input(&json!({ "pincode": "110001", "valuePaise": 1.5, "weightGrams": 1 })).err(), Some("valuePaise"));
        assert_eq!(pin_input(&json!({ "pincode": "110001", "valuePaise": 1, "weightGrams": 0 })).err(), Some("weightGrams"));
        let bad_line = json!({ "pincode": "110001", "valuePaise": 1, "weightGrams": 1, "lines": [{ "variantId": "x", "quantity": 1 }] });
        assert_eq!(pin_input(&bad_line).err(), Some("lines"));
        let draft = json!({ "pincode": "110001", "valuePaise": 1, "weightGrams": 1, "draft": { "layout": "grid" } });
        assert_eq!(pin_input(&draft).err(), Some("draft.layout"));
    }

    #[test]
    fn merge_route_keeps_cheaper_and_cod() {
        let a = json!({ "key": "k", "costPaise": 5000, "codAvailable": null });
        let b = json!({ "key": "k", "costPaise": 4000, "codAvailable": true });
        let m = merge_route(Some(a.clone()), b);
        assert_eq!(m["costPaise"], 4000);
        assert_eq!(m["codAvailable"], true);
        let c = json!({ "key": "k", "costPaise": null, "codAvailable": false });
        let m2 = merge_route(Some(a), c);
        assert_eq!(m2["costPaise"], 5000);
        assert_eq!(m2["codAvailable"], false);
    }
}
