//! "Calculated by courier" shipping rates abroad: core shipping/courier-calculated.ts
//! (`priceCourierRates`, `expandCourierRate`, `courierParcelFor`, `courierQuote` with its cache),
//! courier-quoter.ts (`courierQuoterFor`, `providerOptions`) and profiles-service.ts
//! (`profileParcels`) with delivery-options/service.ts `cartParcelFor` (parcel.ts `cartParcel`,
//! through courier_book.rs's parcel helpers).
//!
//! The quote cache is the one TS keeps: the same key, `courierquote:<key>` in Redis as
//! `{at, options}` (15 minutes for a price, 30 s for a failure), so the admin, the shop and
//! api-rs charge the price that was shown whichever server answered. Without Redis (no
//! `REDIS_URL`, or it fails) each process keeps its own, as TS does.
use super::courier_book::{self as cb, Line};
use super::courier_core::{self as cc, CourierErr};
use super::courier_js::{js_num_str, js_num_value, js_ws};
use super::kit_writes_a::back;
use super::sf_zone::{zone_score, Profile, Rate, To, Zone, HOME};
use super::zodish::J;
use super::{query_c, R};
use crate::Ctx;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use uuid::Uuid;

/// `COURIER_QUOTE_TIMEOUT_MS`.
const TIMEOUT: Duration = Duration::from_millis(6_000);
/// `COURIER_QUOTE_TTL_MS`.
const TTL_MS: f64 = 15.0 * 60_000.0;
/// `COURIER_FAILURE_TTL_MS`.
const FAILURE_TTL_MS: f64 = 30_000.0;
const CACHE_MAX: usize = 2_000;
const REDIS_PREFIX: &str = "courierquote:";

type Cached = (f64, Option<Vec<Value>>);

/// The process cache (a JS `Map`: insertion order, the oldest key dropped at `CACHE_MAX`).
struct Mem {
    map: HashMap<String, Cached>,
    order: Vec<String>,
}

static MEM: Mutex<Option<Mem>> = Mutex::new(None);

fn mem_get(key: &str) -> Option<Cached> {
    MEM.lock().ok()?.as_ref()?.map.get(key).cloned()
}

fn mem_set(key: &str, v: Cached) {
    let Ok(mut g) = MEM.lock() else { return };
    let m = g.get_or_insert_with(|| Mem { map: HashMap::new(), order: Vec::new() });
    if m.map.len() >= CACHE_MAX {
        if let Some(oldest) = (!m.order.is_empty()).then(|| m.order.remove(0)) {
            m.map.remove(&oldest);
        }
    }
    if m.map.insert(key.to_string(), v).is_none() {
        m.order.push(key.to_string());
    }
}

/// `sharedGet`: a reply that is not `{at: number, ...}` (or any Redis failure) is no hit.
async fn shared_get(ctx: &Ctx<'_>, key: &str) -> Option<Cached> {
    let rd = ctx.redis?;
    let replies = rd.pipeline(&[vec!["GET".into(), format!("{REDIS_PREFIX}{key}")]]).await.ok()?;
    let crate::redis::Reply::Str(Some(raw)) = replies.into_iter().next()? else { return None };
    let v: Value = serde_json::from_slice(&raw).ok()?;
    let at = v.get("at")?.as_f64()?;
    // `v.options ?? null`; TS only ever writes an array or null.
    let options = match v.get("options") {
        None | Some(Value::Null) => None,
        Some(Value::Array(a)) => Some(a.clone()),
        Some(_) => return None,
    };
    Some((at, options))
}

/// `sharedSet`: failures are ignored (the process cache still answers).
async fn shared_set(ctx: &Ctx<'_>, key: &str, v: &Cached, ttl_ms: f64) {
    let Some(rd) = ctx.redis else { return };
    let body = json!({ "at": v.0 as i64, "options": v.1 });
    let _ = rd.pipeline(&[vec!["SET".into(), format!("{REDIS_PREFIX}{key}"), body.to_string(), "PX".into(), format!("{}", ttl_ms as i64)]]).await;
}

/// `CourierQuoteQuery`.
pub struct Query<'a> {
    pub app_id: &'a str,
    pub country: &'a str,
    pub postcode: &'a str,
    pub weight: f64,
    pub value: f64,
    pub dims: Option<(f64, f64, f64)>,
}

fn num_str(n: f64) -> R<String> {
    js_num_str(n).map_err(|_| back("courier quote: a number JS prints with an exponent"))
}

/// `keyOf`.
fn key_of(store: &Uuid, q: &Query<'_>) -> R<String> {
    let postcode: String = q.postcode.chars().filter(|c| !js_ws(*c)).collect::<String>().to_uppercase();
    let dims = match q.dims {
        Some((l, w, h)) => format!("{}x{}x{}", num_str(l)?, num_str(w)?, num_str(h)?),
        None => String::new(),
    };
    Ok([store.to_string(), q.app_id.to_string(), q.country.to_string(), postcode, num_str(q.weight)?, num_str(q.value)?, dims].join("|"))
}

/// What asking the courier gave: its options, or a failure TS catches (`null`, cached 30 s).
enum Asked {
    Options(Vec<Value>),
    Failed,
}

/// `courierQuoterFor(..)(tx, q)` + `providerOptions`. A branch api-rs does not have hands back.
async fn ask(ctx: &Ctx<'_>, q: &Query<'_>) -> R<Asked> {
    let settings = cc::shipping_settings(ctx).await?;
    let Some(provider) = cc::by_id(ctx, q.app_id, true).await? else { return Ok(Asked::Failed) };
    let origin = settings.get("policy").and_then(|p| p.get("originPincode")).cloned().unwrap_or(Value::Null);
    let n = |x: f64| js_num_value(x).map_err(|_| back("courier quote: a number JSON cannot hold"));
    let mut query = json!({
        "originPincode": origin,
        "destinationPincode": q.postcode,
        "destinationCountry": q.country,
        "weightGrams": n(q.weight)?,
        "declaredValuePaise": n(q.value)?,
        "paymentMode": "prepaid",
    });
    if let Some((l, w, h)) = q.dims {
        query["dimensionsCm"] = json!({ "length": n(l)?, "width": n(w)?, "height": n(h)? });
    }
    let work = async {
        if provider.has("quoteOptions") {
            return provider.quote_options(&query).await;
        }
        if !provider.has("quoteRate") {
            return Ok(vec![]);
        }
        let Some(one) = provider.quote_rate(&query).await? else { return Ok(vec![]) };
        let mut o = serde_json::Map::new();
        o.insert("serviceId".into(), json!(""));
        o.insert("serviceLabel".into(), json!(provider.label()));
        o.insert("carrier".into(), Value::Null);
        o.insert("pricePaise".into(), one.get("pricePaise").cloned().unwrap_or(Value::Null));
        // `one.minTransitDays` (undefined stays out of the JSON).
        if let Some(v) = one.get("minTransitDays") {
            o.insert("minTransitDays".into(), v.clone());
        }
        if let Some(v) = one.get("maxTransitDays") {
            o.insert("maxTransitDays".into(), v.clone());
        }
        o.insert("codAvailable".into(), json!(false));
        o.insert("charges".into(), json!([]));
        o.insert("chargeableWeightGrams".into(), Value::Null);
        Ok(vec![Value::Object(o)])
    };
    match tokio::time::timeout(TIMEOUT, work).await {
        Err(_) => Ok(Asked::Failed),
        Ok(Ok(v)) => Ok(Asked::Options(v)),
        Ok(Err(CourierErr::Port(why))) => Err(back(format!("courier quote: {why}"))),
        Ok(Err(_)) => Ok(Asked::Failed),
    }
}

/// `courierQuote`: the courier's services for this parcel, from the cache when it was asked
/// recently, else live. None when it has no price (failed, timed out, or none).
pub async fn courier_quote(ctx: &Ctx<'_>, q: &Query<'_>) -> R<Option<Vec<Value>>> {
    let key = key_of(&ctx.scope.member.store_id, q)?;
    let now = chrono::Utc::now().timestamp_millis() as f64;
    let hit = match shared_get(ctx, &key).await {
        Some(h) => Some(h),
        None => mem_get(&key),
    };
    if let Some((at, options)) = hit {
        let ttl = if options.is_some() { TTL_MS } else { FAILURE_TTL_MS };
        if now - at < ttl {
            return Ok(options);
        }
    }
    let options = match ask(ctx, q).await? {
        Asked::Failed => None,
        Asked::Options(all) => {
            let kept: Vec<Value> = all.into_iter().filter(|o| o.get("pricePaise").and_then(Value::as_f64).is_some_and(|p| p.is_finite() && p > 0.0)).collect();
            (!kept.is_empty()).then_some(kept)
        }
    };
    let entry: Cached = (now, options.clone());
    mem_set(&key, entry.clone());
    shared_set(ctx, &key, &entry, if options.is_some() { TTL_MS } else { FAILURE_TTL_MS }).await;
    Ok(options)
}

/// `courierRateId`: `<rate id>~encodeURIComponent(serviceId)`.
fn courier_rate_id(rate_id: &str, service: &str) -> String {
    const KEEP: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'!')
        .remove(b'~')
        .remove(b'*')
        .remove(b'\'')
        .remove(b'(')
        .remove(b')');
    format!("{rate_id}~{}", percent_encoding::utf8_percent_encode(service, KEEP))
}

/// `expandCourierRate`: one fixed-price rate per courier service, the handling fee added.
fn expand_courier_rate(rate: &Rate, options: &[Value]) -> R<Vec<Rate>> {
    let Some(app) = rate.courier_app.clone().filter(|a| !a.is_empty()) else { return Ok(vec![rate.clone()]) };
    let fee = rate.handling_fee.unwrap_or(0.0).max(0.0);
    let mut out = Vec::new();
    for o in options {
        let service = o.get("serviceId").and_then(Value::as_str).ok_or_else(|| back("courier option without a serviceId"))?;
        let label = o.get("serviceLabel").and_then(Value::as_str).ok_or_else(|| back("courier option without a serviceLabel"))?;
        let price = o.get("pricePaise").and_then(Value::as_f64).ok_or_else(|| back("courier option without a price"))?;
        let mut pick = J::obj();
        pick.set("appId", J::Str(app.clone()));
        pick.set("serviceId", J::Str(service.to_string()));
        pick.set("serviceLabel", J::Str(label.to_string()));
        // `o.carrier ?? null`.
        pick.set("carrier", o.get("carrier").map_or(J::Null, J::from_value));
        pick.set("courierCostPaise", J::Num(price));
        pick.set("handlingFeePaise", J::Num(fee));
        let days = |k: &str| o.get(k).map(J::from_value);
        out.push(Rate {
            id: courier_rate_id(&rate.id, service),
            name: label.to_string(),
            condition: "none".into(),
            min_value: None,
            max_value: None,
            price: price + fee,
            free_above: None,
            cod: None,
            min_days: o.get("minTransitDays").and_then(Value::as_f64),
            max_days: o.get("maxTransitDays").and_then(Value::as_f64),
            position: rate.position,
            courier_app: None,
            handling_fee: rate.handling_fee,
            courier: Some(pick),
            raw_days: Some((days("minTransitDays"), days("maxTransitDays"))),
        });
    }
    Ok(out)
}

fn has_courier_rate(z: &Zone) -> bool {
    z.rates.iter().any(|r| r.courier_app.as_deref().is_some_and(|a| !a.is_empty()))
}

/// Whether any profile has a "Calculated by courier" rate (`hasCourierRate` on any zone).
pub fn any_courier_rate(profiles: &[Profile]) -> bool {
    profiles.iter().any(|p| p.zones.iter().any(has_courier_rate))
}

/// `CourierParcel`: the billed weight and the box.
pub struct Parcel {
    pub billed: f64,
    pub dims: Option<(f64, f64, f64)>,
}

/// `profileParcels` (`cartParcelFor` per profile part): keyed by profile id, in first-seen order.
pub async fn profile_parcels(ctx: &Ctx<'_>, shipped: &[(String, super::sf_zone::QLine)]) -> R<Vec<(String, Parcel)>> {
    let settings = cc::shipping_settings(ctx).await?;
    let presets: Vec<Value> = settings.get("boxPresets").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut groups: Vec<(String, Vec<&super::sf_zone::QLine>)> = Vec::new();
    for (pid, l) in shipped {
        match groups.iter_mut().find(|g| &g.0 == pid) {
            Some(g) => g.1.push(l),
            None => groups.push((pid.clone(), vec![l])),
        }
    }
    let mut out = Vec::new();
    for (pid, ls) in groups {
        let mut ids: Vec<Uuid> = Vec::new();
        for l in &ls {
            if !ids.contains(&l.variant) {
                ids.push(l.variant);
            }
        }
        let rows = query_c(
            ctx,
            r#"select "variant"."id", "variant"."weight_grams", "variant"."box_preset_id", "variant"."package_length_cm", "variant"."package_width_cm", "variant"."package_height_cm", "variant"."requires_shipping", "product"."is_gift_card" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id" = any($1)"#,
            &[&ids],
        )
        .await?;
        let mut lines: Vec<Line> = Vec::new();
        for l in &ls {
            let Some(r) = rows.iter().find(|r| r.get::<_, Uuid>(0) == l.variant) else { continue };
            let (ships, gift): (bool, bool) = (r.get(6), r.get(7));
            if gift || !ships {
                continue;
            }
            if l.quantity.fract() != 0.0 || l.quantity.abs() > 1e9 {
                return Err(back("courier parcel: a fractional quantity"));
            }
            lines.push(Line {
                quantity: l.quantity as i32,
                weight: r.get(1),
                box_preset: r.get(2),
                dims: (r.get(3), r.get(4), r.get(5)),
                ..Line::default()
            });
        }
        // `cartParcel`.
        let packed: Vec<Line> = lines.into_iter().filter(|l| l.quantity > 0).collect();
        let bx = cb::parcel_box(&packed, &presets);
        let dims = cb::parcel_package(&packed, &presets).or_else(|| bx.and_then(cb::box_dims));
        let actual = cb::parcel_weight(&packed, bx.and_then(|b| cb::num(b.get("weightGrams"))).unwrap_or(0.0));
        let billed = match dims {
            Some(d) => actual.max((cb::volume(d) / 5.0).ceil()),
            None => actual,
        };
        out.push((pid, Parcel { billed, dims }));
    }
    Ok(out)
}

/// `priceCourierRates` with a quoter: every courier rate of a zone covering `to` priced live for
/// its profile's part (abroad only). Returns `failed`: a calculated rate covered the address but
/// no courier gave it a price (or the part has no weight).
pub async fn price_courier_rates(ctx: &Ctx<'_>, profiles: &mut [Profile], parts: &[(String, f64, f64)], to: &To, parcels: &[(String, Parcel)]) -> R<bool> {
    let country = to.country();
    if country == HOME {
        return Ok(false);
    }
    let general = profiles.iter().position(|p| p.is_default);
    // The part each profile prices (a later part for the same profile wins, as a Map).
    let mut part_of: Vec<Option<usize>> = vec![None; profiles.len()];
    for (pi, part) in parts.iter().enumerate() {
        if let Some(i) = profiles.iter().position(|p| p.id == part.0).or(general) {
            part_of[i] = Some(pi);
        }
    }
    let postcode = to.pincode.trim_matches(js_ws).to_string();
    let mut failed = false;
    for (i, profile) in profiles.iter_mut().enumerate() {
        let Some(pi) = part_of[i] else { continue };
        if !profile.zones.iter().any(has_courier_rate) {
            continue;
        }
        let (part_profile, value, weight) = &parts[pi];
        // `courierParcelFor`.
        let (q_weight, q_dims) = match parcels.iter().find(|(id, _)| id == part_profile) {
            Some((_, p)) => (weight.max(p.billed), p.dims),
            None => (*weight, None),
        };
        for zone in profile.zones.iter_mut() {
            if !has_courier_rate(zone) || zone_score(zone, to).is_none() {
                continue;
            }
            let mut rates: Vec<Rate> = Vec::new();
            for rate in &zone.rates {
                let Some(app) = rate.courier_app.as_deref().filter(|a| !a.is_empty()) else {
                    rates.push(rate.clone());
                    continue;
                };
                let options = if *weight > 0.0 {
                    courier_quote(ctx, &Query { app_id: app, country: &country, postcode: &postcode, weight: q_weight, value: *value, dims: q_dims }).await?
                } else {
                    None
                };
                match options {
                    None => {
                        failed = true;
                        rates.push(rate.clone());
                    }
                    Some(o) => rates.extend(expand_courier_rate(rate, &o)?),
                }
            }
            zone.rates = rates;
        }
    }
    Ok(failed)
}
