//! `shipments.quote` (api services/create-shipment.service.ts `quoteShipments`): Create shipment
//! step 2, every connected courier's price, delivery date and COD support per parcel, with
//! Cheapest / Fastest / Recommended. One courier's failure is its own row.
//!
//! Sources beside it: core shipping/courier-rates.ts (`compareCourierRates`, `quoteEveryService`,
//! `quoteSingle`, `ownAccountRow`, `datedCourierRows`, `lostServiceList`, `quoteInTurns`),
//! courier-badges.ts `assignBadges`, api courier-refusal.service.ts (`recentRefusals`,
//! `markFailedRecently`), delivery-options/insurance.ts (`quoteDeclaredValuePaise`,
//! `parcelInsuranceFacts`, `rowInsurance`, `rowCover`), routes.ts `insuranceQuote`, protect.ts
//! `courierCover`, and parcel.ts `effectiveWeightGrams`. Nothing is written.
//!
//! Differences from TS: the database is read for every parcel first (one after another), then
//! the couriers are asked four parcels at a time, as `quoteInTurns` does.
//!
//! An order with a Delivery options route saved at checkout while the app is on (29 Dec): booking.ts
//! `bookingContext` (the parcel's own route, its option, the product route rules its items win)
//! and `bookingPlan` (`rowRoute`, the rule pool, forced routes, `savedRouteRow`, the fallback by
//! the option's strategy) mark the row "Chosen at checkout" and fill `checkout`.
//!
//! Hands back, before any courier is asked: a saved Delivery options config the engine types do
//! not read, a `fulfillmentOrderId` that is not a uuid, whatever `shipFromFor` hands back. After:
//! any courier adapter method api-rs has not ported (`CourierErr::Port`).
use super::cc::{self, CourierErr};
use super::sf_delivery::{self as engine, routes::routes_from_answers, CartItem, ProtectCard, ProviderAnswer, QuotedService, RouteSetting};
use super::sf_delivery_db as db;
use crate::procs::courier_core::Courier;
use crate::procs::courier_shipfrom::{ship_from_for, ShipFromArgs};
use crate::procs::{cell, query_c, In, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use futures_util::StreamExt;
use serde_json::{json, Map, Value};
use uuid::Uuid;

const BULK_MAX: usize = 200;
/// `QUOTE_ORDERS_AT_ONCE`.
const AT_ONCE: usize = 4;
/// `ASSUMED_WEIGHT_GRAMS`.
const ASSUMED_WEIGHT_GRAMS: f64 = 500.0;
/// `FAILED_RECENTLY_HOURS`.
const FAILED_RECENTLY_HOURS: i64 = 24;

type Row = Map<String, Value>;

fn num(x: f64) -> Value {
    engine::js_json(&x)
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

fn f(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64)
}

fn port_back(e: &CourierErr) -> Option<Out> {
    match e {
        CourierErr::Port(m) => Some(Out::Fallback(format!("courier: {m}"))),
        _ => None,
    }
}

// ---- input -------------------------------------------------------------------------------------

/// `pickupLocationId` is nullish: left out (the order's own), null (the store's address) or a place.
#[derive(Clone, Debug, PartialEq)]
enum Pickup {
    Own,
    Store,
    At(Uuid),
}

#[derive(Clone, Debug)]
struct Req {
    order_id: Uuid,
    fulfillment_order_id: Option<String>,
    pickup: Pickup,
    weight: Option<f64>,
    dims: Option<(f64, f64, f64)>,
    payment_mode: Option<String>,
    declared: Option<f64>,
}

fn is_guid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

fn int_ok(v: &Value, min: f64) -> Option<f64> {
    let x = v.as_f64()?;
    (x.fract() == 0.0 && x >= min && x <= 9_007_199_254_740_991.0).then_some(x)
}

fn parse_req(v: &Value) -> Result<Req, &'static str> {
    let o = v.as_object().ok_or("parcels[]")?;
    let order_id = o.get("orderId").and_then(Value::as_str).filter(|s| super::pin::is_uuid(s)).and_then(|s| Uuid::parse_str(s).ok()).ok_or("orderId")?;
    let fulfillment_order_id = match o.get("fulfillmentOrderId") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if is_guid(s) => Some(s.clone()),
        Some(_) => return Err("fulfillmentOrderId"),
    };
    let pickup = match o.get("pickupLocationId") {
        None => Pickup::Own,
        Some(Value::Null) => Pickup::Store,
        Some(Value::String(s)) if super::pin::is_uuid(s) => Pickup::At(Uuid::parse_str(s).map_err(|_| "pickupLocationId")?),
        Some(_) => return Err("pickupLocationId"),
    };
    let weight = match o.get("weightGrams") {
        None => None,
        Some(w) => Some(int_ok(w, 1.0).ok_or("weightGrams")?),
    };
    let dims = match o.get("dimensionsCm") {
        None => None,
        Some(Value::Object(d)) => {
            let side = |k: &str| d.get(k).and_then(Value::as_f64).filter(|x| *x >= 1.0 && x.is_finite()).ok_or("dimensionsCm");
            Some((side("length")?, side("width")?, side("height")?))
        }
        Some(_) => return Err("dimensionsCm"),
    };
    let payment_mode = match o.get("paymentMode") {
        None => None,
        Some(Value::String(s)) if s == "cod" || s == "prepaid" => Some(s.clone()),
        Some(_) => return Err("paymentMode"),
    };
    let declared = match o.get("declaredValuePaise") {
        None => None,
        Some(x) => Some(int_ok(x, 0.0).ok_or("declaredValuePaise")?),
    };
    Ok(Req { order_id, fulfillment_order_id, pickup, weight, dims, payment_mode, declared })
}

fn parse_input(raw: &Value) -> Result<Vec<Req>, &'static str> {
    let list = raw.as_object().and_then(|o| o.get("parcels")).and_then(Value::as_array).ok_or("parcels")?;
    if list.is_empty() || list.len() > BULK_MAX {
        return Err("parcels");
    }
    list.iter().map(parse_req).collect()
}

// ---- comparing couriers (courier-rates.ts) ------------------------------------------------------

/// `isDomesticCountry`.
fn domestic(country: Option<&str>) -> bool {
    let c = country.map(|c| crate::procs::courier_js::js_trim(c).to_uppercase()).unwrap_or_default();
    c.is_empty() || c == "IN" || c == "IND" || c == "INDIA"
}

/// `servesDestination`.
fn serves(p: &dyn Courier, country: Option<&str>) -> bool {
    let cov = p.field("coverage");
    let cov = cov.as_ref().and_then(Value::as_str).unwrap_or("domestic").to_string();
    if cov == "both" {
        return true;
    }
    if domestic(country) {
        cov == "domestic"
    } else {
        cov == "international"
    }
}

/// `emptyRow`.
fn empty_row(p: &dyn Courier) -> Row {
    let mut m = Map::new();
    m.insert("optionKey".into(), json!(p.id()));
    m.insert("providerId".into(), json!(p.id()));
    m.insert("providerName".into(), json!(p.label()));
    m.insert("providerLabel".into(), json!(p.label()));
    m.insert("serviceId".into(), Value::Null);
    m.insert("charges".into(), json!([]));
    m.insert("chargeableWeightGrams".into(), Value::Null);
    m.insert("pricePaise".into(), Value::Null);
    m.insert("minTransitDays".into(), Value::Null);
    m.insert("maxTransitDays".into(), Value::Null);
    m.insert("codAvailable".into(), Value::Null);
    m.insert("problem".into(), Value::Null);
    m.insert("problemDetail".into(), Value::Null);
    m.insert("deliveryBy".into(), Value::Null);
    m.insert("etaFromSettings".into(), Value::Bool(false));
    m.insert("badges".into(), json!([]));
    m
}

/// `serviceabilityQuery`.
fn served_query(q: &Value) -> Value {
    let mut m = Map::new();
    for k in ["originPincode", "destinationPincode", "weightGrams"] {
        m.insert(k.into(), q.get(k).cloned().unwrap_or(Value::Null));
    }
    for k in ["destinationCountry", "destinationCity"] {
        if truthy(q.get(k)) {
            m.insert(k.into(), q[k].clone());
        }
    }
    Value::Object(m)
}

/// `rateOptionLabel`.
fn option_label(provider_label: &str, o: &Value) -> String {
    let service = o.get("serviceLabel").and_then(Value::as_str).unwrap_or("");
    match o.get("carrier") {
        Some(Value::Null) => format!("{provider_label} {service}"),
        _ => format!("{service} ({provider_label})"),
    }
}

fn cod_query(q: &Value) -> bool {
    q.get("paymentMode").and_then(Value::as_str) == Some("cod")
}

/// `quoteEveryService`: None falls back to the single row.
async fn every_service(p: &dyn Courier, q: &Value) -> R<Option<Vec<Row>>> {
    let sq = served_query(q);
    let (listed, served) = tokio::join!(p.quote_options(q), p.check_serviceability(&sq));
    if let Some(o) = listed.as_ref().err().and_then(port_back).or_else(|| served.as_ref().err().and_then(port_back)) {
        return Err(o);
    }
    let options = listed.unwrap_or_default();
    let service = served.ok().filter(|s| !s.is_null());
    if options.is_empty() || service.as_ref().is_some_and(|s| !truthy(s.get("serviceable"))) {
        return Ok(None);
    }
    let svc_cod = service.as_ref().and_then(|s| s.get("codAvailable")).filter(|v| !v.is_null()).cloned();
    Ok(Some(
        options
            .iter()
            .map(|o| {
                let cod = o.get("codAvailable").filter(|v| !v.is_null()).cloned().or_else(|| svc_cod.clone()).unwrap_or(Value::Null);
                let sid = o.get("serviceId").cloned().unwrap_or(Value::Null);
                let mut m = Map::new();
                m.insert("optionKey".into(), json!(format!("{}:{}", p.id(), js_text(&sid))));
                m.insert("providerId".into(), json!(p.id()));
                m.insert("providerName".into(), json!(p.label()));
                m.insert("providerLabel".into(), json!(option_label(p.label(), o)));
                m.insert("serviceId".into(), sid);
                for k in ["serviceLabel", "carrier", "charges", "chargeableWeightGrams", "pricePaise", "minTransitDays", "maxTransitDays"] {
                    if let Some(v) = o.get(k) {
                        m.insert(k.into(), v.clone());
                    }
                }
                let no_cod = cod_query(q) && cod == Value::Bool(false);
                m.insert("codAvailable".into(), cod);
                m.insert("problem".into(), if no_cod { json!("no_cod") } else { Value::Null });
                m.insert("problemDetail".into(), Value::Null);
                m.insert("deliveryBy".into(), Value::Null);
                m.insert("etaFromSettings".into(), Value::Bool(false));
                m.insert("badges".into(), json!([]));
                m
            })
            .collect(),
    ))
}

/// A value as JS template text puts it (`${x}`).
fn js_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        Value::Number(n) => crate::procs::courier_js::js_num_str(n.as_f64().unwrap_or(0.0)).unwrap_or_default(),
        Value::Bool(b) => b.to_string(),
        _ => "[object Object]".into(),
    }
}

/// `quoteSingle`.
async fn single(p: &dyn Courier, q: &Value) -> R<Row> {
    let mut base = empty_row(p);
    let sq = served_query(q);
    let has_rate = p.has("quoteRate");
    let (quoted, served) = tokio::join!(async { if has_rate { p.quote_rate(q).await } else { Ok(None) } }, p.check_serviceability(&sq));
    if let Some(o) = quoted.as_ref().err().and_then(port_back).or_else(|| served.as_ref().err().and_then(port_back)) {
        return Err(o);
    }
    let quote = quoted.ok().flatten().filter(|v| !v.is_null());
    let (service, failure) = match served {
        Ok(v) => ((!v.is_null()).then_some(v), None),
        Err(e) => (None, Some(e)),
    };
    if quote.is_none() && service.is_none() {
        base.insert("problem".into(), json!("unreachable"));
        base.insert("problemDetail".into(), json!(failure.as_ref().map(cc::describe).unwrap_or_else(|| "The lookup failed.".into())));
        return Ok(base);
    }
    if let Some(s) = service.as_ref().filter(|s| !truthy(s.get("serviceable"))) {
        base.insert("problem".into(), json!("not_serviceable"));
        match s.get("reason") {
            Some(r) => base.insert("problemDetail".into(), r.clone()),
            // `problemDetail: service.reason` with no reason: undefined, left out of the JSON.
            None => base.shift_remove("problemDetail"),
        };
        return Ok(base);
    }
    let pick = |k: &str| -> Value {
        quote.as_ref().and_then(|x| x.get(k)).filter(|v| !v.is_null()).cloned().or_else(|| if k == "pricePaise" { None } else { service.as_ref().and_then(|x| x.get(k)).filter(|v| !v.is_null()).cloned() }).unwrap_or(Value::Null)
    };
    base.insert("pricePaise".into(), pick("pricePaise"));
    base.insert("minTransitDays".into(), pick("minTransitDays"));
    base.insert("maxTransitDays".into(), pick("maxTransitDays"));
    match service.as_ref() {
        Some(s) => match s.get("codAvailable") {
            Some(c) => base.insert("codAvailable".into(), c.clone()),
            None => base.shift_remove("codAvailable"),
        },
        None => base.insert("codAvailable".into(), Value::Null),
    };
    if cod_query(q) && base.get("codAvailable") == Some(&Value::Bool(false)) {
        base.insert("problem".into(), json!("no_cod"));
    }
    Ok(base)
}

/// `quoteOneCourier`.
async fn one_courier(p: &dyn Courier, q: &Value) -> R<Vec<Row>> {
    let country = q.get("destinationCountry").and_then(Value::as_str);
    if !serves(p, country) {
        let mut row = empty_row(p);
        row.insert("problem".into(), json!("not_serviceable"));
        let intl = p.field("coverage").and_then(|c| c.as_str().map(str::to_string)).as_deref() == Some("international");
        row.insert("problemDetail".into(), json!(if intl { "Ships from India to other countries only." } else { "Delivers within India only." }));
        return Ok(vec![row]);
    }
    let rows = match if p.has("quoteOptions") { every_service(p, q).await? } else { None } {
        Some(rows) => rows,
        None => vec![single(p, q).await?],
    };
    if p.field("requiresTrackingNumber").and_then(|v| v.as_bool()) == Some(true) {
        return Ok(rows
            .into_iter()
            .map(|mut r| {
                r.insert("needsTrackingNumber".into(), Value::Bool(true));
                r
            })
            .collect());
    }
    Ok(rows)
}

/// `ownAccountsOf`: none when it has none or did not answer.
async fn own_accounts_of(p: &dyn Courier, q: &Value) -> R<Vec<Value>> {
    if !p.has("ownAccounts") || !serves(p, q.get("destinationCountry").and_then(Value::as_str)) {
        return Ok(vec![]);
    }
    match p.own_accounts().await {
        Ok(a) => Ok(a),
        Err(e) => match port_back(&e) {
            Some(o) => Err(o),
            None => Ok(vec![]),
        },
    }
}

/// `serviceOf`.
fn service_of(title: &str) -> Option<&'static str> {
    let t = title.to_lowercase();
    let surface = t.contains("surface");
    let express = t.contains("express") || has_air_word(&t);
    if surface == express {
        return None;
    }
    Some(if surface { "surface" } else { "express" })
}

/// `/\bair\b/i`.
fn has_air_word(t: &str) -> bool {
    let b = t.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    t.match_indices("air").any(|(i, _)| (i == 0 || !word(b[i - 1])) && (i + 3 >= b.len() || !word(b[i + 3])))
}

/// `ownAccountRow`.
fn own_account_row(p: &dyn Courier, account: &Value, quoted: &[Row]) -> Row {
    let s = |k: &str| account.get(k).map(js_text).unwrap_or_else(|| "undefined".into());
    let courier_id: String = s("courierName").to_lowercase().chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit()).collect();
    let direct: Vec<&Row> = quoted.iter().filter(|r| r.get("providerId").and_then(Value::as_str) == Some(courier_id.as_str()) && courier_id != p.id()).collect();
    let title = s("title");
    let service = service_of(&title);
    let same = service.and_then(|sv| direct.iter().copied().find(|r| r.get("serviceLabel").and_then(Value::as_str).is_some_and(|l| l.to_lowercase().contains(sv))));
    let refused = direct.iter().copied().find(|r| !r.get("problem").is_none_or(Value::is_null) && r.get("serviceId").is_none_or(Value::is_null));
    let source = same.or(refused);
    let mut row = empty_row(p);
    row.insert("optionKey".into(), json!(format!("{}:{}", p.id(), s("serviceId"))));
    row.insert("providerLabel".into(), json!(format!("{title} ({})", p.label())));
    row.insert("serviceId".into(), account.get("serviceId").cloned().unwrap_or(Value::Null));
    row.insert("serviceLabel".into(), account.get("title").cloned().unwrap_or(Value::Null));
    row.insert("carrier".into(), account.get("courierName").cloned().unwrap_or(Value::Null));
    row.insert("ownAccount".into(), Value::Bool(true));
    if let Some(src) = source {
        for k in ["charges", "chargeableWeightGrams", "pricePaise", "minTransitDays", "maxTransitDays", "codAvailable", "problem", "problemDetail"] {
            match src.get(k) {
                Some(v) => row.insert(k.into(), v.clone()),
                None => row.shift_remove(k),
            };
        }
    }
    row
}

/// `assignBadges`.
pub(crate) fn assign_badges(rows: &mut [Row]) {
    let bookable: Vec<usize> = (0..rows.len()).filter(|&i| rows[i].get("problem").is_none_or(Value::is_null) && !truthy(rows[i].get("ownAccount"))).collect();
    let pick_min = |k: &str| -> Option<usize> {
        let mut best: Option<(usize, f64)> = None;
        for &i in &bookable {
            let Some(x) = f(rows[i].get(k)) else { continue };
            if best.is_none_or(|(_, b)| x < b) {
                best = Some((i, x));
            }
        }
        best.map(|b| b.0)
    };
    let cheapest = pick_min("pricePaise");
    let fastest = pick_min("minTransitDays");
    let recommended = cheapest.or(fastest).or(bookable.first().copied());
    for (i, r) in rows.iter_mut().enumerate() {
        let mut b = vec![];
        if cheapest == Some(i) {
            b.push(json!("cheapest"));
        }
        if fastest == Some(i) {
            b.push(json!("fastest"));
        }
        if recommended == Some(i) {
            b.push(json!("recommended"));
        }
        r.insert("badges".into(), Value::Array(b));
    }
}

/// `compareCourierRates`.
async fn compare(providers: &[Box<dyn Courier>], q: &Value) -> R<Vec<Row>> {
    let (rows, own) = tokio::join!(
        futures_util::future::join_all(providers.iter().map(|p| one_courier(p.as_ref(), q))),
        futures_util::future::join_all(providers.iter().map(|p| own_accounts_of(p.as_ref(), q))),
    );
    let mut quoted: Vec<Row> = vec![];
    for r in rows {
        quoted.extend(r?);
    }
    let mut extra = vec![];
    for (p, accounts) in providers.iter().zip(own) {
        for a in accounts? {
            extra.push(own_account_row(p.as_ref(), &a, &quoted));
        }
    }
    quoted.extend(extra);
    assign_badges(&mut quoted);
    Ok(quoted)
}

async fn compare_opt(providers: &[Box<dyn Courier>], q: Option<&Value>) -> R<Option<Vec<Row>>> {
    match q {
        Some(q) => compare(providers, q).await.map(Some),
        None => Ok(None),
    }
}

/// `lostServiceList`.
fn lost_service_list(rows: &[Row], providers: &[Box<dyn Courier>]) -> bool {
    rows.iter().any(|r| {
        r.get("serviceId").is_none_or(Value::is_null)
            && r.get("problem").is_none_or(Value::is_null)
            && providers.iter().find(|p| r.get("providerId").and_then(Value::as_str) == Some(p.id())).is_some_and(|p| p.has("quoteOptions"))
    })
}

/// `datedCourierRows` (the time zone's offset set just before, on this thread).
fn dated(rows: &mut [Row], policy: &engine::Policy, now_ms: i64) {
    for r in rows.iter_mut() {
        if truthy(r.get("problem")) {
            continue;
        }
        let min = f(r.get("minTransitDays"));
        let max = f(r.get("maxTransitDays"));
        let from_settings = min.is_none() || max.is_none();
        if let Ok((_, _, _, latest)) = engine::dates::estimate_full(now_ms, min.unwrap_or(policy.default_min_transit_days), max.unwrap_or(policy.default_max_transit_days), policy) {
            r.insert("deliveryBy".into(), json!(latest));
            r.insert("etaFromSettings".into(), Value::Bool(from_settings));
        }
    }
}

// ---- refusals (courier-refusal.service.ts) -------------------------------------------------------

struct Mark {
    provider: String,
    service_id: String,
    service_label: String,
    pincode: String,
    reason: String,
    at: String,
}

/// `markFailedRecently`.
fn mark_failed(rows: Vec<Row>, marks: &[Mark], pincode: &str) -> Vec<Row> {
    let here: Vec<&Mark> = marks.iter().filter(|m| m.pincode == pincode).collect();
    if here.is_empty() {
        return rows;
    }
    let same = |row: &Row, m: &Mark| {
        row.get("providerId").and_then(Value::as_str) == Some(m.provider.as_str())
            && if !m.service_id.is_empty() {
                row.get("serviceId").and_then(Value::as_str) == Some(m.service_id.as_str())
            } else {
                let label = row.get("serviceLabel").filter(|v| !v.is_null()).or(row.get("providerLabel")).and_then(Value::as_str);
                !m.service_label.is_empty() && label == Some(m.service_label.as_str())
            }
    };
    let (mut ok, mut failed) = (vec![], vec![]);
    for mut row in rows {
        match here.iter().find(|m| same(&row, m)) {
            Some(m) => {
                row.insert("badges".into(), json!([]));
                row.insert("failedRecently".into(), json!({ "at": m.at, "reason": m.reason }));
                failed.push(row);
            }
            None => ok.push(row),
        }
    }
    ok.extend(failed);
    ok
}

// ---- insurance (insurance.ts, routes.ts, protect.ts) ---------------------------------------------

pub(crate) struct Facts {
    settings: Vec<RouteSetting>,
    protect: engine::protect::ProtectQuote,
    /// The store's card as JSON (`couriers` is read from it).
    card: Value,
    used: bool,
}

/// `DEFAULT_COURIER_COVER` / `UNKNOWN_COVER`: cap, uninsured limit, fragile, excludes used, excess.
fn default_cover(id: &str) -> (Value, Value, Value, Value, Value) {
    let n = Value::Null;
    match id {
        "delhivery" => (json!(3_000_000), n.clone(), json!(true), n.clone(), n),
        "shiprocket" => (json!(47_500_000), json!(250_000), json!(true), json!(true), json!(50)),
        "rapidshyp" => (n.clone(), json!(250_000), n.clone(), n.clone(), n),
        "shipway" => (json!(5_000_000), n.clone(), n.clone(), n.clone(), n),
        _ => (n.clone(), n.clone(), n.clone(), n.clone(), n),
    }
}

/// `rowCover`.
fn row_cover(row: &Row, facts: &Facts, value: f64) -> Value {
    let id = if truthy(row.get("ownAccount")) { "" } else { row.get("providerId").and_then(Value::as_str).unwrap_or("") };
    let known = ["delhivery", "shiprocket", "rapidshyp", "shipway"].contains(&id);
    let own = if known { facts.card.get("couriers").and_then(|c| c.get(id)) } else { None };
    let base = default_cover(if known { id } else { "" });
    let pick = |k: &str, d: Value| own.and_then(|o| o.get(k)).filter(|v| !v.is_null()).cloned().unwrap_or(d);
    json!({
        "coverCapPaise": pick("coverCapPaise", base.0),
        "uninsuredLimitPaise": pick("uninsuredLimitPaise", base.1),
        "coversFragile": pick("coversFragile", base.2),
        "excludesUsed": pick("excludesUsed", base.3),
        "deductibleBps": pick("deductibleBps", base.4),
        "valuePaise": num(value),
        "hasUsedItems": facts.used,
    })
}

fn round(x: f64) -> f64 {
    crate::procs::courier_js::js_round(x)
}

/// `insuranceQuote` as the row's JSON (`RowInsurance`).
fn insurance_quote(route: &engine::routes::Route, value: f64, protect: &engine::protect::ProtectQuote) -> Value {
    let fee_of = |bps: f64| round((value.max(0.0) * bps) / 10_000.0);
    let out = |source: &str, fee: f64, taxed: bool, estimate: bool, prot: Option<&engine::protect::ProtectQuote>, rate: Option<f64>| {
        let gst = if taxed { round((fee * 1800.0) / 10_000.0) } else { 0.0 };
        json!({
            "source": source,
            "feePaise": num(fee),
            "gstPaise": num(gst),
            "pricePaise": num(fee + gst),
            "gstIncluded": !taxed,
            "estimate": estimate,
            "protectCategory": prot.map_or(Value::Null, |p| json!(p.category)),
            "protectBps": prot.map_or(Value::Null, |p| num(p.bps)),
            "rateBps": rate.map_or(Value::Null, num),
        })
    };
    if let Some(q) = route.quoted_insurance_paise {
        return out("courier", q, false, false, None, None);
    }
    if route.channel == "direct" && route.carrier_key == "delhivery" {
        return out("protect", fee_of(protect.bps), true, false, Some(protect), Some(protect.bps));
    }
    if route.insurance_percent.is_some() || route.insurance_min_paise.is_some() {
        let bps = route.insurance_percent.unwrap_or(0.0) * 100.0;
        let by = fee_of(bps);
        let min = route.insurance_min_paise.unwrap_or(0.0);
        let rate = (route.insurance_percent.is_some() && by >= min).then_some(bps);
        return out("route", by.max(min), true, false, None, rate);
    }
    let rate = match route.provider_id.as_str() {
        "rapidshyp" => Some((89.0, false, true, None)),
        "shiprocket" => Some((105.0, true, false, None)),
        "shipway" => Some((75.0, false, true, Some(250_000.0))),
        _ => None,
    };
    match rate {
        Some((bps, incl, estimate, free_to)) => {
            let free = free_to.is_some_and(|t: f64| value <= t);
            let fee = if free { 0.0 } else { fee_of(bps) };
            out("courier_rate", fee, !incl, estimate, None, Some(bps))
        }
        None => Value::Null,
    }
}

/// `rowInsurance` (`rowRoute` + `insuranceQuote`).
fn row_insurance(row: &Row, facts: &Facts, value: f64) -> Value {
    if truthy(row.get("ownAccount")) {
        return Value::Null;
    }
    let s = |k: &str| row.get(k).and_then(Value::as_str).map(str::to_string);
    let name = s("providerName").unwrap_or_default();
    let answer = ProviderAnswer {
        provider_id: s("providerId").unwrap_or_default(),
        provider_label: name.clone(),
        status: "ok".into(),
        source: "live".into(),
        ms: None,
        error: None,
        serviceable: Some(row.get("problem").and_then(Value::as_str) != Some("not_serviceable")),
        not_served: None,
        services: vec![QuotedService {
            service_id: s("serviceId").unwrap_or_default(),
            service_label: s("serviceLabel").unwrap_or(name),
            carrier: s("carrier"),
            price_paise: f(row.get("pricePaise")),
            cod_price_paise: None,
            insurance_paise: None,
            min_transit_days: f(row.get("minTransitDays")),
            max_transit_days: f(row.get("maxTransitDays")),
            cod_available: row.get("codAvailable").and_then(Value::as_bool),
        }],
    };
    let Some(mut route) = routes_from_answers(&[answer], &facts.settings, 500.0).into_iter().next() else { return Value::Null };
    let quoted: f64 = row
        .get("charges")
        .and_then(Value::as_array)
        .map(|c| c.iter().filter(|c| c.get("kind").and_then(Value::as_str) == Some("insurance")).filter_map(|c| f(c.get("pricePaise"))).sum())
        .unwrap_or(0.0);
    if quoted > 0.0 {
        route.quoted_insurance_paise = Some(quoted);
    }
    insurance_quote(&route, value, &facts.protect)
}

#[cfg(test)]
impl Facts {
    /// Facts with no route settings and the default Protect card (the fixtures' store).
    pub(crate) fn for_test(protect: engine::protect::ProtectQuote) -> Self {
        Facts { settings: vec![], protect, card: json!({ "ratesBps": {}, "typeOverrides": [], "couriers": {} }), used: false }
    }
}

/// `bookingInsurancePaise` once insured: `rowInsurance` on the booked service as a bare row
/// (no price, no charges), its `pricePaise`; None when no rate is known for the route. `carrier`
/// is what TS passes: the service's carrier for an aggregator, else null.
pub(crate) fn booking_insurance_price(facts: &Facts, provider_id: &str, provider_name: &str, service_id: Option<&str>, service_label: Option<&str>, carrier: Option<&str>, value: f64) -> Option<f64> {
    let mut row = Row::new();
    row.insert("providerId".into(), json!(provider_id));
    row.insert("providerName".into(), json!(provider_name));
    row.insert("serviceId".into(), service_id.map_or(Value::Null, |x| json!(x)));
    row.insert("serviceLabel".into(), service_label.map_or(Value::Null, |x| json!(x)));
    row.insert("carrier".into(), carrier.map_or(Value::Null, |x| json!(x)));
    row.insert("charges".into(), json!([]));
    for k in ["pricePaise", "minTransitDays", "maxTransitDays", "codAvailable", "problem"] {
        row.insert(k.into(), Value::Null);
    }
    row_insurance(&row, facts, value).get("pricePaise").and_then(Value::as_f64)
}

/// `isUsedProduct`.
fn is_used(title: Option<&str>, tags: &[String]) -> bool {
    const USED: [&str; 6] = ["open-box", "open box", "openbox", "used", "refurbished", "second-hand"];
    if tags.iter().any(|t| USED.contains(&crate::procs::courier_js::js_trim(t).to_lowercase().as_str())) {
        return true;
    }
    // `/^\s*\[\s*open[\s-]*box\s*\]/i`
    let t = title.unwrap_or("").to_lowercase();
    let t = t.trim_start();
    let Some(rest) = t.strip_prefix('[') else { return false };
    let Some(rest) = rest.trim_start().strip_prefix("open") else { return false };
    let rest = rest.trim_start_matches(|c: char| c.is_whitespace() || c == '-');
    let Some(rest) = rest.strip_prefix("box") else { return false };
    rest.trim_start().starts_with(']')
}

fn dbe(e: crate::procs::sf_shim::AnyErr) -> Out {
    Out::Fallback(format!("delivery db: {e}"))
}

/// `parcelInsuranceFacts`.
pub(crate) async fn insurance_facts(ctx: &Ctx<'_>, config: &Value, order: Uuid, parcel: Option<&str>) -> R<Facts> {
    let rows = match parcel {
        Some(p) => {
            let p = Uuid::parse_str(p).map_err(|_| Out::Fallback("fulfillmentOrderId is not a uuid".into()))?;
            query_c(ctx, r#"select "variant"."product_id" from "fulfillment_order_line" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" inner join "variant" on "variant"."id" = "order_line"."variant_id" where ("fulfillment_order_line"."fulfillment_order_id" = $1 and "order_line"."order_id" = $2)"#, &[&p, &order]).await?
        }
        None => query_c(ctx, r#"select "variant"."product_id" from "order_line" inner join "variant" on "variant"."id" = "order_line"."variant_id" where "order_line"."order_id" = $1"#, &[&order]).await?,
    };
    let mut ids: Vec<Uuid> = vec![];
    for r in &rows {
        let id: Uuid = r.get(0);
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let tx = db::WTx::of(ctx);
    let items: Vec<CartItem> = db::product_facts(&tx, &ids).await.map_err(dbe)?.iter().map(|j| serde_json::from_value(j.to_value())).collect::<Result<_, _>>().map_err(|e| Out::Fallback(format!("product facts: {e}")))?;
    let named = if ids.is_empty() { vec![] } else { query_c(ctx, r#"select "title", "tags" from "product" where "product"."id" = any($1)"#, &[&ids]).await? };
    let card_v = config.get("protect").cloned().unwrap_or_else(|| json!({ "ratesBps": {}, "typeOverrides": [], "couriers": {} }));
    let card: ProtectCard = serde_json::from_value(card_v.clone()).map_err(|e| Out::Fallback(format!("protect card: {e}")))?;
    let settings: Vec<RouteSetting> = serde_json::from_value(config.get("routeSettings").cloned().unwrap_or(json!([]))).map_err(|e| Out::Fallback(format!("route settings: {e}")))?;
    Ok(Facts {
        settings,
        protect: engine::protect::parcel_protect(&items, &card),
        card: card_v,
        used: named.iter().any(|r| is_used(r.get::<_, Option<String>>(0).as_deref(), &r.get::<_, Option<Vec<String>>>(1).unwrap_or_default())),
    })
}

/// `isPartOfParcel`.
fn part_of_parcel(total: Option<f64>, asked: f64) -> bool {
    total.is_some_and(|t| asked < t)
}

/// `quoteDeclaredValuePaise`.
async fn declared_value(ctx: &Ctx<'_>, order: Uuid, parcel: Option<&str>, total: f64, fallback: f64) -> R<f64> {
    let Some(parcel) = parcel else {
        let lines = query_c(ctx, r#"select "quantity", "fulfilled_quantity", "unit_price_paise" from "order_line" where ("order_line"."order_id" = $1 and "order_line"."requires_shipping" = true and "order_line"."gift_card" = false)"#, &[&order]).await?;
        let l: Vec<(f64, f64, f64)> = lines.iter().map(|r| (n_of(cell(r, 0)), n_of(cell(r, 1)), n_of(cell(r, 2)))).collect();
        if l.iter().any(|x| x.1 > 0.0) {
            return Ok(l.iter().map(|x| (x.0 - x.1).max(0.0) * x.2).sum());
        }
        return Ok(if part_of_parcel(Some(total), fallback) { fallback } else { total });
    };
    let live = query_c(ctx, r#"select "id", "total_paise" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" <> 'cancelled') limit 3"#, &[&order]).await?;
    let live: Vec<(String, Option<f64>)> = live.iter().map(|r| (r.get::<_, Uuid>(0).to_string(), match cell(r, 1) { V::Null => None, v => Some(n_of(v)) })).collect();
    let own = live.iter().find(|x| x.0.eq_ignore_ascii_case(parcel));
    if part_of_parcel(own.map(|o| o.1.unwrap_or(total)), fallback) {
        return Ok(fallback);
    }
    let sole = (live.len() == 1).then(|| live[0].0.clone());
    if sole.as_deref().is_some_and(|s| s.eq_ignore_ascii_case(parcel)) {
        return Ok(total);
    }
    Ok(own.and_then(|o| o.1).unwrap_or(fallback))
}

fn n_of(v: V) -> f64 {
    match v {
        V::I(x) => x as f64,
        V::F(x) => x,
        _ => 0.0,
    }
}

// ---- shipments.quote -----------------------------------------------------------------------------

/// One parcel, read from the database before any courier is asked.
struct Prepared {
    req: Req,
    order_id: String,
    pincode: String,
    charged: f64,
    origin: String,
    value: f64,
    query: Value,
    facts: Facts,
    pick: Option<Value>,
    /// The app on and a route saved at checkout for this parcel.
    booking: Option<Booking>,
    /// `order.shippingPaise`: what the shopper was charged.
    shipping_paise: f64,
}

/// `shipments.quote` `{ parcels: [...] }`.
pub async fn quote(ctx: &Ctx<'_>, i: In) -> R<V> {
    // `.use(heavy('bulk'))` sits before `.input`: the budget is spent before the input is read.
    crate::procs::heavy::heavy(ctx, "bulk").await?;
    let reqs = parse_input(&i.raw()).map_err(super::bad)?;
    let settings = cc::shipping_settings(ctx).await?;
    let providers = cc::providers(ctx, true).await?;
    let store_name: String = query_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.first().map(|r| r.get(0)).unwrap_or_default();
    let ids: Vec<Uuid> = reqs.iter().map(|r| r.order_id).collect();
    let orders = query_c(
        ctx,
        r#"select "order"."id", "order"."total_paise", "order"."payment_method", "order"."tax_origin", "address"."pincode", "address"."country", "address"."city", "order"."shipping_paise", "order"."shipping" from "order" inner join "address" on "address"."id" = "order"."shipping_address_id" where "order"."id" = any($1)"#,
        &[&ids],
    )
    .await?;
    let policy_j = db::shipping_policy(&crate::procs::zodish::J::from_value(&settings)).to_value();
    let policy: engine::Policy = serde_json::from_value(policy_j).map_err(|e| Out::Fallback(format!("policy: {e}")))?;
    let now = chrono::Utc::now();
    let now_ms = now.timestamp_millis();

    // The Delivery options app on (`activeDeliveryConfig`): a route saved at checkout is booked
    // through `bookingPlan` below.
    let tx = db::WTx::of(ctx);
    let active: Option<engine::DeliveryConfig> = match db::active_delivery_config(&tx).await.map_err(dbe)? {
        Some(c) => Some(serde_json::from_value(c.to_value()).map_err(|e| Out::Fallback(format!("delivery config: {e}")))?),
        None => None,
    };
    let config = db::load_delivery_config(&tx).await.map_err(dbe)?.to_value();

    // `recentRefusals`.
    let mut pins: Vec<String> = vec![];
    for o in &orders {
        let p: Option<String> = o.get(4);
        if let Some(p) = p.filter(|p| !p.is_empty() && !pins.contains(p)) {
            pins.push(p);
        }
    }
    let marks: Vec<Mark> = if pins.is_empty() {
        vec![]
    } else {
        let since = now - chrono::Duration::hours(FAILED_RECENTLY_HOURS);
        query_c(
            ctx,
            r#"select "provider_id", "service_id", "service_label", "pincode", "reason", "created_at" from "courier_refusal" where ("courier_refusal"."store_id" = $1 and "courier_refusal"."pincode" = any($2) and "courier_refusal"."created_at" > $3) order by "courier_refusal"."created_at" desc"#,
            &[&ctx.scope.member.store_id, &pins, &since],
        )
        .await?
        .iter()
        .map(|r| Mark {
            provider: r.get(0),
            service_id: r.get(1),
            service_label: r.get(2),
            pincode: r.get(3),
            reason: r.get(4),
            at: r.get::<_, chrono::DateTime<chrono::Utc>>(5).format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(),
        })
        .collect()
    };

    let mut prepared: Vec<Option<Prepared>> = vec![];
    for r in &reqs {
        let Some(o) = orders.iter().find(|o| o.get::<_, Uuid>(0) == r.order_id) else {
            prepared.push(None);
            continue;
        };
        let total = n_of(cell(o, 1));
        let tax_origin: Option<Value> = o.get(3);
        let from = ship_from_for(
            ctx,
            ShipFromArgs {
                tax_origin: tax_origin.as_ref(),
                location_id: match r.pickup {
                    Pickup::At(u) => Some(u),
                    _ => None,
                },
                store_address: r.pickup == Pickup::Store,
                settings: &settings,
                store_name: &store_name,
            },
        )
        .await?;
        let origin = from.address.get("pincode").and_then(Value::as_str).unwrap_or("").to_string();
        let charged = {
            let w = r.weight.unwrap_or(ASSUMED_WEIGHT_GRAMS);
            match r.dims {
                Some((l, wd, h)) => w.max((l * wd * h / 5.0).ceil()),
                None => w,
            }
        };
        let fo = r.fulfillment_order_id.as_deref();
        let value = declared_value(ctx, r.order_id, fo, total, r.declared.unwrap_or(total)).await?;
        let pincode: String = o.get::<_, Option<String>>(4).unwrap_or_default();
        let method: Option<String> = o.get(2);
        let mut q = Map::new();
        q.insert("originPincode".into(), json!(origin));
        q.insert("destinationPincode".into(), json!(pincode));
        q.insert("weightGrams".into(), num(charged));
        q.insert("declaredValuePaise".into(), num(value));
        q.insert("paymentMode".into(), json!(r.payment_mode.clone().unwrap_or_else(|| if method.as_deref() == Some("cod") { "cod".into() } else { "prepaid".into() })));
        q.insert("destinationCountry".into(), cell_json(cell(o, 5)));
        q.insert("destinationCity".into(), cell_json(cell(o, 6)));
        if let Some((l, wd, h)) = r.dims {
            q.insert("dimensionsCm".into(), json!({ "length": num(l), "width": num(wd), "height": num(h) }));
        }
        let facts = insurance_facts(ctx, &config, r.order_id, fo).await?;
        let shipping: Option<Value> = o.get(8);
        let pick = shipping.as_ref().and_then(|s| s.get("courier")).filter(|c| truthy(Some(c))).cloned();
        // `bookingContext`: only an order whose (parcel's) saved delivery names a route uses it.
        let booking = match &active {
            Some(cfg) => booking_context(ctx, cfg, r.order_id, fo, shipping.as_ref()).await?.filter(|b| truthy(b.delivery.get("route"))),
            None => None,
        };
        let shipping_paise = n_of(cell(o, 7));
        prepared.push(Some(Prepared { req: r.clone(), order_id: r.order_id.to_string(), pincode, charged, origin, value, query: Value::Object(q), facts, pick, booking, shipping_paise }));
    }

    // `quoteInTurns`: four parcels at a time, then once more alone for one that lost a list.
    let futs: Vec<_> = prepared.iter().map(|p| compare_opt(&providers, p.as_ref().map(|p| &p.query))).collect();
    let asked: Vec<R<Option<Vec<Row>>>> = futures_util::stream::iter(futs).buffered(AT_ONCE).collect().await;
    let mut answers: Vec<Option<Vec<Row>>> = asked.into_iter().collect::<R<_>>()?;
    for (k, p) in prepared.iter().enumerate() {
        let (Some(p), Some(rows)) = (p, answers[k].as_ref()) else { continue };
        if !lost_service_list(rows, &providers) {
            continue;
        }
        match compare(&providers, &p.query).await {
            Ok(again) => answers[k] = Some(again),
            Err(Out::Fallback(m)) => return Err(Out::Fallback(m)),
            Err(_) => {}
        }
    }

    // Dated on this thread with the store's offset set first (no await in between).
    let mut results: Vec<V> = vec![];
    let offset = query_c(ctx, "select extract(epoch from utc_offset)::bigint from pg_timezone_names where lower(name) = lower($1) limit 1", &[&policy.time_zone]).await?.first().map(|r| r.get::<_, i64>(0));
    for (p, rows) in prepared.into_iter().zip(answers) {
        let (Some(p), Some(mut rows)) = (p, rows) else { continue };
        if let Some(s) = offset {
            engine::dates::set_offset(&policy.time_zone, s);
        }
        dated(&mut rows, &policy, now_ms);
        let rows: Vec<Row> = mark_failed(rows, &marks, &p.pincode)
            .into_iter()
            .map(|mut row| {
                let ins = if truthy(row.get("problem")) { Value::Null } else { row_insurance(&row, &p.facts, p.value) };
                row.insert("insurance".into(), ins);
                let cover = row_cover(&row, &p.facts, p.value);
                row.insert("cover".into(), cover);
                row
            })
            .collect();
        // A route saved at checkout: the plan marks its row and names a fallback.
        let mut checkout = V::Null;
        let rows: Vec<Row> = if let Some(b) = &p.booking {
            let plan = booking_plan(&rows, b, truthy(b.delivery.get("insured")));
            checkout = V::J(checkout_of(b, p.shipping_paise, &plan));
            rows.into_iter()
                .map(|mut row| {
                    if plan.chosen_key.is_some() && row.get("optionKey").map(js_text) == plan.chosen_key {
                        row.insert("chosenAtCheckout".into(), Value::Bool(true));
                    }
                    row
                })
                .collect()
        } else {
            rows.into_iter()
            .map(|mut row| {
                if let Some(pick) = &p.pick {
                    let same_app = row.get("providerId").is_some_and(|v| Some(v) == pick.get("appId"));
                    let same_service = pick.get("serviceId").is_some_and(|s| row.get("serviceId") == Some(s));
                    if same_app && same_service {
                        row.insert("chosenAtCheckout".into(), Value::Bool(true));
                    }
                }
                row
            })
            .collect()
        };
        results.push(
            V::obj()
                .set("orderId", V::S(p.order_id))
                .set("fulfillmentOrderId", p.req.fulfillment_order_id.map_or(V::Null, V::S))
                .set("chargedWeightGrams", V::J(num(p.charged)))
                .set("originPincode", V::S(p.origin))
                .set("options", V::J(Value::Array(rows.into_iter().map(Value::Object).collect())))
                .set("checkout", checkout)
                .build(),
        );
    }
    Ok(V::A(results))
}

// ---- a route saved at checkout (core shipping/delivery-options/booking.ts) ---------------------

/// `BookingContext`: the saved route (the parcel's own merged in), its option, the product route
/// rules the order's items win, and the route settings.
struct Booking {
    delivery: Map<String, Value>,
    option: Option<engine::DeliveryOption>,
    rules: Vec<engine::RouteRule>,
    settings: Vec<RouteSetting>,
}

/// `parcelRouteOf`: the parcel entry stamped with its id, else by location (on hold with on hold).
fn parcel_route_of<'a>(delivery: &'a Map<String, Value>, parcel: &(String, String, String)) -> Option<&'a Map<String, Value>> {
    let routes: Vec<&Map<String, Value>> = delivery.get("parcels").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_object).collect()).unwrap_or_default();
    let (id, location, status) = parcel;
    let by_id = routes.iter().copied().find(|p| p.get("fulfillmentOrderId").and_then(Value::as_str) == Some(id.as_str()));
    let here: Vec<&Map<String, Value>> = routes.iter().copied().filter(|p| p.get("locationId").and_then(Value::as_str) == Some(location.as_str())).collect();
    let on_hold = Value::Bool(status == "on_hold");
    by_id.or_else(|| here.iter().copied().find(|p| p.get("onHold") == Some(&on_hold))).or_else(|| here.first().copied())
}

/// `deliveryForParcel`: the order's route with the parcel's own entry spread over it.
pub(crate) fn delivery_for_parcel(delivery: Map<String, Value>, parcel: Option<&(String, String, String)>) -> Map<String, Value> {
    let has_parcels = delivery.get("parcels").and_then(Value::as_array).is_some_and(|a| !a.is_empty());
    let Some(parcel) = parcel.filter(|_| has_parcels) else { return delivery };
    let Some(own) = parcel_route_of(&delivery, parcel).cloned() else { return delivery };
    let mut out = delivery;
    for (k, v) in own {
        if !matches!(k.as_str(), "locationId" | "onHold" | "fulfillmentOrderId") {
            out.insert(k, v);
        }
    }
    out
}

/// `bookingContext(tx, storeId, orderId, fulfillmentOrderId)` with the app on (`config` is
/// `activeDeliveryConfig`). None when the order saved no delivery route object.
async fn booking_context(ctx: &Ctx<'_>, config: &engine::DeliveryConfig, order: Uuid, parcel: Option<&str>, shipping: Option<&Value>) -> R<Option<Booking>> {
    let found = match parcel {
        Some(p) => {
            let p = Uuid::parse_str(p).map_err(|_| Out::Fallback("fulfillmentOrderId is not a uuid".into()))?;
            query_c(ctx, r#"select "id", "location_id", "status" from "fulfillment_order" where ("fulfillment_order"."id" = $1 and "fulfillment_order"."order_id" = $2)"#, &[&p, &order])
                .await?
                .first()
                .map(|r| (r.get::<_, Uuid>(0).to_string(), r.get::<_, Uuid>(1).to_string(), r.get::<_, String>(2)))
        }
        None => None,
    };
    // `orderDeliveryRoute`: `shipping?.delivery ?? null`.
    let Some(delivery) = shipping.and_then(|s| s.get("delivery")).and_then(Value::as_object).cloned() else { return Ok(None) };
    let delivery = delivery_for_parcel(delivery, found.as_ref());
    let lines = query_c(ctx, r#"select "variant"."id" from "order_line" inner join "variant" on "variant"."id" = "order_line"."variant_id" where "order_line"."order_id" = $1"#, &[&order]).await?;
    let ids: Vec<Uuid> = lines.iter().map(|r| r.get(0)).collect();
    let tx = db::WTx::of(ctx);
    let items: Vec<CartItem> = db::cart_item_facts(&tx, &ids).await.map_err(dbe)?.iter().map(|j| serde_json::from_value(j.to_value())).collect::<Result<_, _>>().map_err(|e| Out::Fallback(format!("cart item facts: {e}")))?;
    let option_id = delivery.get("optionId").and_then(Value::as_str);
    let option = option_id.and_then(|id| config.options.iter().find(|o| o.id == id)).cloned();
    let rules = matching_rules(config, option.as_ref(), &items);
    Ok(Some(Booking { delivery, option, rules, settings: config.route_settings.clone() }))
}

/// `bookingContext`'s rules: the product route rules the order's items win for its option; an
/// order from before the app (or on zone rates) still follows rules meant for every option.
fn matching_rules(config: &engine::DeliveryConfig, option: Option<&engine::DeliveryOption>, items: &[CartItem]) -> Vec<engine::RouteRule> {
    match option {
        Some(o) => engine::rules::match_rules(&config.rules, &o.id, items).winners.into_iter().cloned().collect(),
        None => {
            let all: Vec<engine::RouteRule> = config.rules.iter().filter(|r| r.option_ids.as_str() == Some("all")).cloned().collect();
            engine::rules::match_rules(&all, "", items).winners.into_iter().cloned().collect()
        }
    }
}

/// `ruleDefaultRoute(bookingContext(..).rules)` for booking a whole order: None when the app is
/// off (`activeDeliveryConfig` null) or no winning rule has a default route. `delivery` is the
/// order's saved route with its parcel's own entry merged in (`deliveryForParcel`).
pub(crate) async fn booking_rule_default(ctx: &Ctx<'_>, order: Uuid, delivery: Option<&Map<String, Value>>) -> R<Option<engine::Selector>> {
    let tx = db::WTx::of(ctx);
    let Some(c) = db::active_delivery_config(&tx).await.map_err(dbe)? else { return Ok(None) };
    let config: engine::DeliveryConfig = serde_json::from_value(c.to_value()).map_err(|e| Out::Fallback(format!("delivery config: {e}")))?;
    let lines = query_c(ctx, r#"select "variant"."id" from "order_line" inner join "variant" on "variant"."id" = "order_line"."variant_id" where "order_line"."order_id" = $1"#, &[&order]).await?;
    let ids: Vec<Uuid> = lines.iter().map(|r| r.get(0)).collect();
    let items: Vec<CartItem> = db::cart_item_facts(&tx, &ids).await.map_err(dbe)?.iter().map(|j| serde_json::from_value(j.to_value())).collect::<Result<_, _>>().map_err(|e| Out::Fallback(format!("cart item facts: {e}")))?;
    let option_id = delivery.and_then(|d| d.get("optionId")).and_then(Value::as_str);
    let option = option_id.and_then(|id| config.options.iter().find(|o| o.id == id));
    let rules = matching_rules(&config, option, &items);
    let matching: Vec<&engine::RouteRule> = rules.iter().collect();
    Ok(engine::rules::rule_pool(&matching, &[], &[]).default_route.map(|d| d.0))
}

/// The store's Delivery options config as `loadDeliveryConfig` reads it (app on or off), for
/// [`insurance_facts`].
pub(crate) async fn delivery_config_value(ctx: &Ctx<'_>) -> R<Value> {
    Ok(db::load_delivery_config(&db::WTx::of(ctx)).await.map_err(dbe)?.to_value())
}

/// JS `x === null` on a row field (a missing field is `undefined`).
fn is_null(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Null))
}

/// JS `x ?? fallback` on a row field.
fn or_else<'a>(v: Option<&'a Value>, fallback: Option<&'a Value>) -> Option<&'a Value> {
    v.filter(|x| !x.is_null()).or(fallback)
}

/// `rowRoute`: a Create shipment rate row as a route.
fn row_route(row: &Row, settings: &[RouteSetting]) -> Option<engine::routes::Route> {
    let text = |v: Option<&Value>| v.map(js_text);
    let provider_name = text(row.get("providerName")).unwrap_or_default();
    let answer = ProviderAnswer {
        provider_id: text(row.get("providerId")).unwrap_or_default(),
        provider_label: provider_name.clone(),
        status: "ok".into(),
        source: "live".into(),
        ms: None,
        error: None,
        serviceable: Some(row.get("problem").and_then(Value::as_str) != Some("not_serviceable")),
        not_served: None,
        services: vec![QuotedService {
            service_id: or_else(row.get("serviceId"), None).map(js_text).unwrap_or_default(),
            service_label: or_else(row.get("serviceLabel"), None).map(js_text).unwrap_or(provider_name),
            carrier: or_else(row.get("carrier"), None).map(js_text),
            price_paise: f(row.get("pricePaise")),
            cod_price_paise: None,
            insurance_paise: None,
            min_transit_days: f(row.get("minTransitDays")),
            max_transit_days: f(row.get("maxTransitDays")),
            cod_available: row.get("codAvailable").and_then(Value::as_bool),
        }],
    };
    routes_from_answers(&[answer], settings, 500.0).into_iter().next()
}

/// `BookingPlan` (without `allowedKeys`, which quoting does not show).
#[derive(Debug, PartialEq)]
struct Plan {
    chosen_key: Option<String>,
    /// None: `undefined` (left out of the JSON).
    chosen_problem: Option<Value>,
    fallback_key: Option<String>,
}

/// `savedRouteRow`: the saved route's exact service row, else that courier's plain row.
fn saved_route_row(rows: &[Row], key: Option<&str>, provider: Option<&str>) -> Option<usize> {
    rows.iter()
        .position(|r| {
            let sid = or_else(r.get("serviceId"), None).map(js_text).unwrap_or_default();
            key.is_some_and(|k| format!("{}:{sid}", r.get("providerId").map(js_text).unwrap_or_default()) == k)
        })
        .or_else(|| rows.iter().position(|r| is_null(r.get("serviceId")) && r.get("providerId").and_then(Value::as_str).is_some_and(|p| Some(p) == provider)))
}

/// `bookingPlan(rows, ctx, { insured })`.
fn booking_plan(rows: &[Row], b: &Booking, insured: bool) -> Plan {
    let candidates: Vec<(usize, engine::routes::Route)> = rows.iter().enumerate().filter_map(|(k, row)| row_route(row, &b.settings).map(|r| (k, r))).collect();
    let routes: Vec<engine::routes::Route> = candidates.iter().map(|c| c.1.clone()).collect();
    let matching: Vec<&engine::RouteRule> = b.rules.iter().collect();
    let pool = engine::rules::rule_pool(&matching, &routes, &[]);
    let speed = b.option.as_ref().map(|o| o.speed.as_str());
    let forced = pool.default_route.as_ref().filter(|d| d.2).map(|d| d.0.clone());
    let is_forced = |r: &engine::routes::Route| forced.as_ref().is_some_and(|s| engine::routes::selector_matches(r, s));
    let allowed: Vec<&(usize, engine::routes::Route)> = candidates
        .iter()
        .filter(|(k, route)| {
            let row = &rows[*k];
            is_null(row.get("problem"))
                && !truthy(row.get("ownAccount"))
                && engine::rules::pool_allows(&pool, route)
                && (!insured || route.insures)
                && (speed != Some("express") || route.speed == "express" || is_forced(route))
        })
        .collect();
    let forced_keys: Vec<usize> = allowed.iter().filter(|(_, r)| is_forced(r)).map(|(k, _)| *k).collect();
    let saved = b.delivery.get("route").filter(|r| !r.is_null());
    let key_of = |k: usize| rows[k].get("optionKey").map(js_text);
    let chosen = saved.and_then(|s| saved_route_row(rows, s.get("key").and_then(Value::as_str), s.get("providerId").and_then(Value::as_str)));
    let chosen_ok = chosen.filter(|&k| is_null(rows[k].get("problem")));
    let strategy = b.option.as_ref().map_or("cheapest", |o| o.strategy.as_str());
    let price = |k: usize| f(rows[k].get("pricePaise")).unwrap_or(9_007_199_254_740_991.0);
    let by = |k: usize| or_else(rows[k].get("deliveryBy"), None).map(js_text).unwrap_or_else(|| "9999".into());
    // Rows the rules allow, the saved one aside, forced first, then by the option's strategy.
    let mut ranked: Vec<usize> = allowed.iter().map(|(k, _)| *k).filter(|k| Some(*k) != chosen).collect();
    ranked.sort_by(|&a, &b| {
        let fa = !forced_keys.contains(&a);
        let fb = !forced_keys.contains(&b);
        fa.cmp(&fb).then_with(|| {
            let p = || price(a).partial_cmp(&price(b)).unwrap_or(std::cmp::Ordering::Equal);
            if strategy == "fastest" { by(a).cmp(&by(b)).then_with(p) } else { p() }
        })
    });
    let forced_pick = if saved.is_none() { ranked.iter().copied().find(|k| forced_keys.contains(k)) } else { None };
    let chosen_problem = if saved.is_none() || chosen_ok.is_some() {
        Some(Value::Null)
    } else {
        match chosen {
            Some(k) => or_else(rows[k].get("problemDetail"), rows[k].get("problem")).cloned(),
            None => Some(json!("not_offered")),
        }
    };
    Plan {
        chosen_key: chosen_ok.or(forced_pick).and_then(key_of),
        chosen_problem,
        fallback_key: if saved.is_some() && chosen_ok.is_none() { ranked.first().copied().and_then(key_of) } else { None },
    }
}

/// The result's `checkout`: the saved route, what the shopper paid and the plan.
fn checkout_of(b: &Booking, charged: f64, plan: &Plan) -> Value {
    let mut m = Map::new();
    let route = b.delivery.get("route");
    let mut put = |k: &str, v: Option<&Value>| {
        if let Some(v) = v {
            m.insert(k.into(), v.clone());
        }
    };
    put("optionName", b.delivery.get("optionName"));
    put("carrier", route.and_then(|r| r.get("carrier")));
    put("serviceLabel", route.and_then(|r| r.get("serviceLabel")));
    put("providerId", route.and_then(|r| r.get("providerId")));
    put("insured", b.delivery.get("insured"));
    m.insert("chargedPaise".into(), num(charged));
    m.insert("chosenKey".into(), plan.chosen_key.clone().map_or(Value::Null, Value::String));
    if let Some(p) = &plan.chosen_problem {
        m.insert("problem".into(), p.clone());
    }
    m.insert("fallbackKey".into(), plan.fallback_key.clone().map_or(Value::Null, Value::String));
    Value::Object(m)
}

fn cell_json(v: V) -> Value {
    match v {
        V::S(s) => json!(s),
        _ => Value::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str, price: Option<f64>, min: Option<f64>, problem: Option<&str>) -> Row {
        let mut m = Map::new();
        m.insert("optionKey".into(), json!(id));
        m.insert("providerId".into(), json!(id));
        m.insert("serviceId".into(), Value::Null);
        m.insert("pricePaise".into(), price.map_or(Value::Null, num));
        m.insert("minTransitDays".into(), min.map_or(Value::Null, num));
        m.insert("problem".into(), problem.map_or(Value::Null, |p| json!(p)));
        m.insert("badges".into(), json!([]));
        m
    }

    fn booking(delivery: Value) -> Booking {
        Booking { delivery: delivery.as_object().unwrap().clone(), option: None, rules: vec![], settings: vec![] }
    }

    fn svc(provider: &str, service: Option<&str>, label: &str, price: f64, problem: Option<&str>) -> Row {
        let mut m = row(provider, Some(price), None, problem);
        m.insert("optionKey".into(), json!(service.map_or(provider.to_string(), |s| format!("{provider}:{s}"))));
        m.insert("providerName".into(), json!(provider));
        m.insert("serviceId".into(), service.map_or(Value::Null, |s| json!(s)));
        m.insert("serviceLabel".into(), json!(label));
        m.insert("carrier".into(), Value::Null);
        m
    }

    #[test]
    fn booking_plan_follows_ts() {
        let rows = vec![svc("delhivery", Some("S"), "Surface", 9000.0, Some("not_serviceable")), svc("delhivery", Some("E"), "Express", 12000.0, None), svc("dtdc", Some("X"), "Express", 8000.0, None)];
        // The saved route cannot be booked: its reason, and the cheapest allowed row as the fallback.
        let b = booking(json!({ "optionId": "o1", "optionName": "Standard", "insured": false, "route": { "key": "delhivery:S", "providerId": "delhivery", "carrier": "Delhivery", "serviceLabel": "Surface" } }));
        let p = booking_plan(&rows, &b, false);
        assert_eq!(p, Plan { chosen_key: None, chosen_problem: Some(json!("not_serviceable")), fallback_key: Some("dtdc:X".into()) });
        // Bookable: chosen, no fallback.
        let b = booking(json!({ "route": { "key": "delhivery:E", "providerId": "delhivery" } }));
        assert_eq!(booking_plan(&rows, &b, false), Plan { chosen_key: Some("delhivery:E".into()), chosen_problem: Some(Value::Null), fallback_key: None });
        // Not among the rows: not offered. A plain row of the same courier stands in for its service.
        let b = booking(json!({ "route": { "key": "bluedart:A", "providerId": "bluedart" } }));
        assert_eq!(booking_plan(&rows, &b, false).chosen_problem, Some(json!("not_offered")));
        let plain = vec![svc("delhivery", None, "Delhivery", 7000.0, None)];
        let b = booking(json!({ "route": { "key": "delhivery:S", "providerId": "delhivery" } }));
        assert_eq!(booking_plan(&plain, &b, false).chosen_key.as_deref(), Some("delhivery"));
        // The checkout block keeps the saved route's words and what the shopper paid.
        let b = booking(json!({ "optionName": "Standard", "insured": true, "route": { "key": "delhivery:E", "providerId": "delhivery", "carrier": "Delhivery", "serviceLabel": "Express" } }));
        let plan = booking_plan(&rows, &b, true);
        let c = checkout_of(&b, 9900.0, &plan);
        assert_eq!(c["chargedPaise"], json!(9900));
        assert_eq!(c["serviceLabel"], json!("Express"));
        assert_eq!(c["chosenKey"], json!("delhivery:E"));
    }

    #[test]
    fn parcel_route_wins_over_the_order() {
        let d = json!({ "optionId": "o1", "route": { "key": "a:1" }, "parcels": [{ "locationId": "L1", "onHold": false, "route": { "key": "b:2" } }, { "locationId": "L2", "onHold": true, "fulfillmentOrderId": "F2", "route": { "key": "c:3" } }] });
        let d = d.as_object().unwrap().clone();
        let merged = delivery_for_parcel(d.clone(), Some(&("F9".into(), "L1".into(), "open".into())));
        assert_eq!(merged["route"]["key"], json!("b:2"));
        assert!(merged.get("locationId").is_none());
        let merged = delivery_for_parcel(d.clone(), Some(&("F2".into(), "L1".into(), "open".into())));
        assert_eq!(merged["route"]["key"], json!("c:3"));
        assert_eq!(delivery_for_parcel(d, None)["route"]["key"], json!("a:1"));
    }

    #[test]
    fn badges_follow_ts() {
        let mut rows = vec![row("a", Some(9000.0), Some(3.0), None), row("b", Some(8000.0), Some(4.0), None), row("c", Some(100.0), Some(1.0), Some("no_cod")), row("d", Some(8000.0), Some(2.0), None)];
        assign_badges(&mut rows);
        assert_eq!(rows[0]["badges"], json!([]));
        assert_eq!(rows[1]["badges"], json!(["cheapest", "recommended"]));
        assert_eq!(rows[2]["badges"], json!([]));
        assert_eq!(rows[3]["badges"], json!(["fastest"]));
        // Nothing priced: the fastest is recommended; nothing timed either: the first bookable.
        let mut rows = vec![row("a", None, None, Some("unreachable")), row("b", None, None, None)];
        assign_badges(&mut rows);
        assert_eq!(rows[1]["badges"], json!(["recommended"]));
    }

    #[test]
    fn failed_rows_go_last_without_badges() {
        let mut a = row("rapidshyp", Some(5000.0), None, None);
        a.insert("serviceId".into(), json!("AMZ"));
        a.insert("badges".into(), json!(["cheapest"]));
        let b = row("delhivery", Some(6000.0), None, None);
        let marks = vec![Mark { provider: "rapidshyp".into(), service_id: "AMZ".into(), service_label: String::new(), pincode: "110001".into(), reason: "No tracking number".into(), at: "2026-12-29T10:00:00.000Z".into() }];
        let out = mark_failed(vec![a.clone(), b.clone()], &marks, "110001");
        assert_eq!(out[0]["providerId"], json!("delhivery"));
        assert_eq!(out[1]["badges"], json!([]));
        assert_eq!(out[1]["failedRecently"], json!({ "at": "2026-12-29T10:00:00.000Z", "reason": "No tracking number" }));
        assert_eq!(mark_failed(vec![a, b], &marks, "560001")[0]["providerId"], json!("rapidshyp"));
    }

    #[test]
    fn input_checks() {
        let ok = json!({ "parcels": [{ "orderId": "7f9c2c1e-8a4b-4c3d-9e2f-1a2b3c4d5e6f", "pickupLocationId": null, "weightGrams": 750, "dimensionsCm": { "length": 30, "width": 20, "height": 10.5 } }] });
        let r = parse_input(&ok).unwrap();
        assert_eq!(r[0].pickup, Pickup::Store);
        assert_eq!(r[0].dims, Some((30.0, 20.0, 10.5)));
        assert!(parse_input(&json!({ "parcels": [] })).is_err());
        assert!(parse_input(&json!({ "parcels": [{ "orderId": "7f9c2c1e-8a4b-4c3d-9e2f-1a2b3c4d5e6f", "weightGrams": 0 }] })).is_err());
        assert!(parse_input(&json!({ "parcels": [{ "orderId": "7f9c2c1e-8a4b-4c3d-9e2f-1a2b3c4d5e6f", "paymentMode": "upi" }] })).is_err());
        assert!(parse_input(&json!({ "parcels": [{ "orderId": "7f9c2c1e-8a4b-4c3d-9e2f-1a2b3c4d5e6f", "dimensionsCm": { "length": 0.5, "width": 1, "height": 1 } }] })).is_err());
        assert_eq!(parse_input(&json!({ "parcels": [{ "orderId": "7f9c2c1e-8a4b-4c3d-9e2f-1a2b3c4d5e6f" }] })).unwrap()[0].pickup, Pickup::Own);
    }

    #[test]
    fn small_helpers() {
        assert_eq!(service_of("Waimers Delhivery Express"), Some("express"));
        assert_eq!(service_of("Delhivery Surface 2kg"), Some("surface"));
        assert_eq!(service_of("Bluedart Air"), Some("express"));
        assert_eq!(service_of("Repair shop"), None);
        assert!(is_used(Some("[Open Box] Viper"), &[]));
        assert!(is_used(Some("  [ open-box ] Viper"), &[]));
        assert!(is_used(None, &[" Refurbished ".into()]));
        assert!(!is_used(Some("Open box Viper"), &[]));
        assert!(domestic(None) && domestic(Some(" india ")) && !domestic(Some("US")));
        assert_eq!(option_label("Shiprocket", &json!({ "serviceLabel": "Bluedart Air", "carrier": "Blue Dart" })), "Bluedart Air (Shiprocket)");
        assert_eq!(option_label("Delhivery", &json!({ "serviceLabel": "Surface", "carrier": null })), "Delhivery Surface");
    }

    #[test]
    fn insurance_prices_like_ts() {
        let route = |provider: &str, channel: &'static str, carrier: &str, pct: Option<f64>, min: Option<f64>| engine::routes::Route {
            key: "k".into(),
            provider_id: provider.into(),
            provider_label: provider.into(),
            channel,
            carrier_key: carrier.into(),
            carrier: carrier.into(),
            show_carrier: true,
            service_id: String::new(),
            service_label: String::new(),
            speed: "standard",
            cost_paise: None,
            cod_cost_paise: None,
            cost_from_card: false,
            quoted_insurance_paise: None,
            min_transit_days: None,
            max_transit_days: None,
            cod_available: None,
            serviceable: true,
            insures: true,
            insurance_percent: pct,
            insurance_min_paise: min,
            enabled: true,
            source: "live".into(),
            ms: None,
        };
        let protect = engine::protect::ProtectQuote { category: "electronics".into(), bps: 50.0 };
        // RapidShyp: 0.89% + 18% GST, ₹4,699 → ₹49.35.
        let q = insurance_quote(&route("rapidshyp", "aggregator", "delhivery", None, None), 469_900.0, &protect);
        assert_eq!(q["pricePaise"], json!(4935));
        assert_eq!(q["estimate"], json!(true));
        // Shiprocket 1.05% incl. GST, ₹9,999 → ₹104.99.
        let q = insurance_quote(&route("shiprocket", "aggregator", "bluedart", None, None), 999_900.0, &protect);
        assert_eq!(q["pricePaise"], json!(10499));
        assert_eq!(q["gstIncluded"], json!(true));
        // Shipway: free up to ₹2,500.
        assert_eq!(insurance_quote(&route("shipway", "aggregator", "x", None, None), 250_000.0, &protect)["pricePaise"], json!(0));
        // Delhivery direct: Protect.
        let q = insurance_quote(&route("delhivery", "direct", "delhivery", Some(2.0), None), 1_000_000.0, &protect);
        assert_eq!(q["source"], json!("protect"));
        assert_eq!(q["feePaise"], json!(5000));
        assert_eq!(q["gstPaise"], json!(900));
        assert_eq!(q["protectCategory"], json!("electronics"));
        // A route minimum that wins shows no rate.
        let q = insurance_quote(&route("dtdc", "direct", "dtdc", Some(1.0), Some(50_000.0)), 100_000.0, &protect);
        assert_eq!(q["feePaise"], json!(50000));
        assert_eq!(q["rateBps"], Value::Null);
        assert_eq!(insurance_quote(&route("dtdc", "direct", "dtdc", None, None), 100_000.0, &protect), Value::Null);
    }
}
