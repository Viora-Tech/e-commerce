//! Booking a courier for an order: core shipping/shipments.ts `createShipmentForOrder`, the
//! refusal note TS keeps after a failed booking (api services/courier-refusal.service.ts
//! `refusalNote` / `refusalWriter`), and the plain bulk booking (core shipping/shipments-bulk.ts
//! `bulkCreateShipments`, reached from `shipments.bulkBook` when one courier is on and nothing is
//! picked per order).
//!
//! Other sources: core shipping/courier-calculated.ts (`withCourierPick`), shipping/parcel.ts
//! (`parcelBoxPreset`, `resolveParcelPackage`, `resolveParcelWeightGrams`,
//! `effectiveWeightGrams`), delivery-options/insurance.ts (`declaredValuePaise`),
//! delivery-options/booking.ts (`plainRowService`), delivery-options/routes.ts (`bookedCarrier`,
//! `normaliseCarrier`, `directCarrier`), shipping/order-push.ts (`courierShipmentNumber`,
//! `courierOrderRefsUsed`), shipping/invoice-number.ts (`issuedInvoice`), customs-value.ts
//! (`customsFields`), booking-truth.ts (`bookedCourier`, `noteCourierSwapped`, `noteBooking`,
//! `recordPickupAtBooking`), shipment-state.ts (`storedLabelUrl`), order/fulfil.ts
//! (`fulfilRemainingLines`), outbox `shipment.tracking_updated`.
//!
//! Two phases, so nothing hands back once a courier was asked:
//! - [`prepare`] does every read and check TS does before the courier call and decides every
//!   hand-back (anything api-rs does not have, and anything that would make TS fail after the
//!   courier booked, so TS keeps its own behaviour there).
//! - [`book`] asks the courier (`courier_core::changing`) and writes the shipment, the packing
//!   and the statuses. A hand-back in it becomes a 500 ([`seal`]) and the call rolls back, as a
//!   later throw does in TS. Like TS, a booking the courier took is not cancelled when a later
//!   database write fails: the AWB stays with the courier (TS bug filed, see plan.md).
//!
//! Supported (else hand back before the courier): the whole order or one named parcel
//! (`loadParcel`, with `rebookableParcels`), a parcel part sent already split first
//! (`separateShippedUnits`, written before the courier is asked as in TS), several live parcels
//! with none named (the shipment then carries no parcel), and the packing after it
//! (`fulfilParcelLines` / `fulfilRemainingLines`), 31 Dec, proven row by row on a scratch database
//! (courier_parcels_fixtures.rs); scanned serials (courier_serials.rs, same proof); a domestic
//! address; no order pushed to the courier earlier (looked for only when the whole order ships,
//! as TS does); couriers whose booking answer needs nothing api-rs lacks (demo,
//! Delhivery, Shiprocket, RapidShyp, Shipway, Xpressbees, Ekart, Shadowfax, India Post, and Blue
//! Dart and DTDC, whose label PDF is kept as `storeShippingLabel` keeps it, 31 Dec; a store on
//! local storage hands those two back). DHL Express and FedEx (documents joined into one PDF,
//! abroad) and ShipGlobal (saved orders, abroad only) hand back.
//!
//! The Delivery options app (30 Dec): the route saved at checkout (`deliveryForParcel` for the
//! order's only parcel) decides the service when none was picked (`withPlainService`:
//! `plainRowService` with the product rule's default route from `bookingContext`), whether the
//! parcel is insured (`onRoute && delivery.insured`), the carrier name, and the "Booked .. instead
//! of the route chosen at checkout" note (`noteOffRoute`). Insurance cost is
//! `bookingInsurancePaise` (ship_quotes_rate.rs `booking_insurance_price`). RapidShyp's
//! `awbChangedFrom` writes `noteAwbChanged`. Fixture proof: courier_book_fixtures.rs.
use super::after_rollback::{after_rollback, Arg, Stmt};
use super::courier_core::{self as cc, Courier, CourierErr};
use super::courier_js::{js_num_str, js_trim};
use super::kit_writes_a::{back, now};
use super::tables::SHIPMENT;
use super::writes::NEW_ID_SQL;
use super::{exec_c, query_c, query_opt_c, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;
use uuid::Uuid;

/// `ASSUMED_WEIGHT_GRAMS` (@commerce/shipping).
const ASSUMED_WEIGHT_GRAMS: i64 = 500;

/// Couriers whose `createShipment` answer [`book`] can take whole.
const BOOKABLE: &[&str] = &["fake", "delhivery", "shiprocket", "rapidshyp", "shipway", "xpressbees", "ekart", "shadowfax", "india-post", "bluedart", "dtdc"];

/// Couriers that hand the label back as a PDF (`labelDocument`), kept in the store's private
/// storage after booking (`storeShippingLabel`).
const LABEL_DOCUMENT: &[&str] = &["bluedart", "dtdc"];

/// Couriers whose booking with the Delivery options app, a saved route or insurance is proven
/// byte-equal to TS (tools/courier_book_fixtures). Others still hand those bookings back.
const PROVEN_ROUTED: &[&str] = &["fake", "delhivery", "shiprocket", "rapidshyp", "shipway", "xpressbees", "ekart", "shadowfax", "india-post", "bluedart", "dtdc"];

/// `AGGREGATOR_PROVIDERS`.
const AGGREGATORS: &[&str] = &["shiprocket", "rapidshyp", "shipway"];

fn internal(why: &str) -> Out {
    eprintln!("[courier-book] after the courier was asked: {why}");
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

/// After the courier call nothing may hand back (TS would book a second time).
fn seal<T>(r: R<T>) -> R<T> {
    match r {
        Err(Out::Fallback(why)) => Err(internal(&why)),
        other => other,
    }
}

/// What a caller asked for (`CreateShipmentOptions`), as sent.
#[derive(Clone, Default)]
pub(super) struct Asked {
    pub weight_grams: Option<i64>,
    pub dimensions: Option<(f64, f64, f64)>,
    pub insured: Option<bool>,
    pub pickup_location: Option<Option<Uuid>>,
    pub payment_mode: Option<String>,
    pub cod_amount: Option<i64>,
    pub service_id: Option<String>,
    pub service_label: Option<String>,
    pub carrier: Option<String>,
    pub tracking_number: Option<String>,
    pub box_preset_id: Option<String>,
    pub quoted_charge: Option<f64>,
    /// `fulfillmentOrderId`: book this parcel alone (its unsent units, from its location).
    pub parcel: Option<Uuid>,
    /// `serials`: scanned for the lines (courier_serials.rs).
    pub scans: Option<super::courier_serials::Scans>,
}

fn opt_str(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(str::to_string)
}

/// The booking options of an `orders.createShipment` input (already parsed by zod). Anything
/// Rust would read differently hands back.
pub(super) fn asked_from(input: &Value) -> R<Asked> {
    let parcel = match input.get("fulfillmentOrderId") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(plain_uuid(s).ok_or_else(|| back("createShipment: fulfillmentOrderId not a plain lower-case uuid (TS compares it as typed)"))?),
        Some(_) => return Err(back("createShipment: fulfillmentOrderId")),
    };
    let int = |k: &str| -> R<Option<i64>> {
        match input.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(v) => v.as_i64().map(Some).ok_or_else(|| back(format!("createShipment: {k} not a whole number"))),
        }
    };
    let dimensions = match input.get("dimensionsCm") {
        None | Some(Value::Null) => None,
        Some(d) => {
            let n = |k: &str| d.get(k).and_then(Value::as_f64);
            match (n("length"), n("width"), n("height")) {
                (Some(l), Some(w), Some(h)) => Some((l, w, h)),
                _ => return Err(back("createShipment: dimensionsCm")),
            }
        }
    };
    let pickup_location = match input.get("pickupLocationId") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(s)) => Some(Some(Uuid::parse_str(s).map_err(|_| back("createShipment: pickupLocationId"))?)),
        Some(_) => return Err(back("createShipment: pickupLocationId")),
    };
    Ok(Asked {
        weight_grams: int("weightGrams")?,
        dimensions,
        insured: input.get("insured").and_then(Value::as_bool),
        pickup_location,
        payment_mode: opt_str(input, "paymentMode"),
        cod_amount: int("codAmountPaise")?,
        service_id: opt_str(input, "serviceId"),
        service_label: opt_str(input, "serviceLabel"),
        carrier: opt_str(input, "carrier"),
        tracking_number: opt_str(input, "trackingNumber"),
        box_preset_id: opt_str(input, "boxPresetId"),
        quoted_charge: input.get("quotedChargePaise").and_then(Value::as_f64),
        parcel,
        scans: super::courier_serials::parse(input)?,
    })
}

/// A uuid as Postgres prints it (lower case, hyphens), so TS's string compares with column text
/// (`s.fulfillmentOrderId === parcelOnly`, `held.find(p => p.id === ..)`) read it as Rust does.
pub(super) fn plain_uuid(s: &str) -> Option<Uuid> {
    let u = Uuid::parse_str(s).ok()?;
    (u.to_string() == s).then_some(u)
}

/// Why a booking stopped before the courier was asked, the way TS throws it.
pub(super) enum Stop {
    /// A plain `Error` (TS: a 500 from Create shipment, its message in a bulk result).
    Plain(String),
    /// Anything else: a refusal with its own answer, a hand-back, a database error.
    Out(Out),
}

impl From<Out> for Stop {
    fn from(o: Out) -> Self {
        Stop::Out(o)
    }
}

/// Everything [`book`] needs, decided before the courier is asked.
pub(super) struct Prepared {
    order: Uuid,
    number: i32,
    parcel: Option<Uuid>,
    input: Value,
    asked: Asked,
    payment_mode: String,
    cod_amount: i64,
    value: i64,
    weight: i64,
    package: Option<(i64, i64, i64)>,
    carrier: Option<String>,
    pickup_name: String,
    box_cost: Option<i64>,
    box_id: Option<String>,
    replaces_cancelled: bool,
    insured: bool,
    /// `bookingInsurancePaise`: 0 when not insured, None when insured with no known rate.
    insurance: Option<i64>,
    /// `noteOffRoute`'s line, when the booking is not the route saved at checkout.
    off_route_note: Option<String>,
    pack: Vec<Pack>,
    gift_lines: Vec<(Uuid, i32)>,
    pack_lines: Vec<(Uuid, i32)>,
    /// `fulfilParcelLines`: units added to each order line (a named parcel).
    add_lines: Vec<(Uuid, i32)>,
    /// The parcel booked alone (`fulfilParcelLines`), where `recordPackedSerials` puts scans first.
    named: Option<Uuid>,
}

/// One planned parcel-line pack: (fulfillment_order_line id, units, variant, location, parcel).
struct Pack {
    fol: Uuid,
    take: i32,
    variant: Uuid,
    location: Uuid,
    parcel: Uuid,
}

/// What [`prepare`] found.
pub(super) enum Plan {
    /// A live booking is already there: TS hands it back as it is (`existing`).
    Existing(Uuid),
    Book(Box<Prepared>),
}

fn is_domestic(country: &str) -> bool {
    let c = js_trim(country).to_uppercase();
    c.is_empty() || c == "IN" || c == "IND" || c == "INDIA"
}

pub(crate) fn num(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64)
}

/// A whole number for an integer column, or None when JS would write a fraction (a 500 in TS).
fn whole(x: f64) -> Option<i64> {
    (x.fract() == 0.0 && x.is_finite() && x.abs() < 2_147_483_648.0).then_some(x as i64)
}

/// `Math.round` (half up).
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// A parcel line; the parcel helpers below read only `quantity`, `weight`, `box_preset` and
/// `dims` (courier_quotes.rs builds lines with just those for a draft's parcel abroad).
#[derive(Default)]
pub(crate) struct Line {
    /// The order line (Create shipment reads it to take a named parcel's units).
    pub(crate) id: Uuid,
    pub(crate) title: String,
    pub(crate) variant_title: Option<String>,
    pub(crate) quantity: i32,
    pub(crate) unit: i32,
    pub(crate) hs: Option<String>,
    pub(crate) origin: Option<String>,
    pub(crate) sku: Option<String>,
    pub(crate) weight: Option<i32>,
    pub(crate) box_preset: Option<String>,
    pub(crate) dims: (Option<i32>, Option<i32>, Option<i32>),
}

fn line_title(title: &str, variant: Option<&str>) -> String {
    let mut parts: Vec<&str> = Vec::new();
    if !title.is_empty() {
        parts.push(title);
    }
    if let Some(v) = variant.filter(|v| *v != "Default" && !v.is_empty()) {
        parts.push(v);
    }
    parts.join(" / ")
}

pub(crate) fn volume(d: (f64, f64, f64)) -> f64 {
    d.0 * d.1 * d.2
}

/// `biggest`: the first of the largest volume.
fn biggest(boxes: &[(f64, f64, f64)]) -> Option<(f64, f64, f64)> {
    boxes.iter().fold(None, |big: Option<(f64, f64, f64)>, b| match big {
        Some(x) if volume(*b) <= volume(x) => Some(x),
        _ => Some(*b),
    })
}

pub(crate) fn box_dims(b: &Value) -> Option<(f64, f64, f64)> {
    Some((num(b.get("lengthCm"))?, num(b.get("widthCm"))?, num(b.get("heightCm"))?))
}

/// `resolveParcelPackage(lines, boxPresets)`.
pub(crate) fn parcel_package(lines: &[Line], presets: &[Value]) -> Option<(f64, f64, f64)> {
    let mut dims = Vec::new();
    for l in lines.iter().filter(|l| l.quantity > 0) {
        if let (Some(a), Some(b), Some(c)) = l.dims {
            if a > 0 && b > 0 && c > 0 {
                dims.push((f64::from(a), f64::from(b), f64::from(c)));
                continue;
            }
        }
        if let Some(id) = l.box_preset.as_deref().filter(|s| !s.is_empty()) {
            if let Some(d) = presets.iter().find(|b| b.get("id").and_then(Value::as_str) == Some(id)).and_then(box_dims) {
                dims.push(d);
            }
        }
    }
    biggest(&dims)
}

/// `parcelBoxPreset(lines, boxPresets)`.
pub(crate) fn parcel_box<'a>(lines: &[Line], presets: &'a [Value]) -> Option<&'a Value> {
    let ids: Vec<Option<&str>> = lines.iter().filter(|l| l.quantity > 0).map(|l| l.box_preset.as_deref()).collect();
    let named: Vec<&Value> = presets.iter().filter(|b| ids.contains(&b.get("id").and_then(Value::as_str))).collect();
    let mut big: Option<&Value> = None;
    for b in named {
        let Some(d) = box_dims(b) else { continue };
        match big.and_then(box_dims) {
            Some(x) if volume(d) <= volume(x) => {}
            _ => big = Some(b),
        }
    }
    big.or_else(|| presets.iter().find(|b| b.get("isDefault").and_then(Value::as_bool) == Some(true))).or_else(|| presets.first())
}

/// `resolveParcelWeightGrams(lines, packingGrams)`.
pub(crate) fn parcel_weight(lines: &[Line], packing: f64) -> f64 {
    let packing = js_round(if packing.is_nan() { 0.0 } else { packing }).max(0.0);
    if !lines.is_empty() && lines.iter().all(|l| l.weight.is_some() && l.quantity > 0) {
        let grams: f64 = lines.iter().map(|l| f64::from(l.quantity) * f64::from(l.weight.unwrap_or(0))).sum();
        if grams >= 1.0 {
            return grams + packing;
        }
    }
    ASSUMED_WEIGHT_GRAMS as f64 + packing
}

fn carriers() -> &'static [(&'static str, &'static str, regex::Regex)] {
    static C: OnceLock<Vec<(&'static str, &'static str, regex::Regex)>> = OnceLock::new();
    C.get_or_init(|| {
        [
            ("delhivery", "Delhivery", r"(?i)delhivery"),
            ("bluedart", "Blue Dart", r"(?i)blue\s*dart"),
            ("dtdc", "DTDC", r"(?i)dtdc"),
            ("xpressbees", "Xpressbees", r"(?i)xpress\s*bees"),
            ("ekart", "Ekart", r"(?i)ekart"),
            ("shadowfax", "Shadowfax", r"(?i)shadowfax"),
            ("ecom-express", "Ecom Express", r"(?i)ecom\s*express"),
            ("india-post", "India Post", r"(?i)india\s*post|speed\s*post"),
            ("amazon", "Amazon Shipping", r"(?i)amazon"),
            ("dhl", "DHL", r"(?i)\bdhl\b"),
            ("fedex", "FedEx", r"(?i)fedex"),
            ("shipglobal", "ShipGlobal", r"(?i)ship\s*global"),
            ("gati", "Gati", r"(?i)\bgati\b"),
            ("smartr", "Smartr", r"(?i)smartr"),
            ("professional", "The Professional Couriers", r"(?i)professional"),
        ]
        .into_iter()
        .map(|(k, n, re)| (k, n, regex::Regex::new(re).expect("carrier regex")))
        .collect()
    })
}

/// `normaliseCarrier(raw).name`. Only ASCII whitespace is read as JS `\s` here; anything else in
/// an unknown name hands back (the caller decides before the courier is asked).
fn normalise_carrier_name(raw: &str) -> Option<String> {
    if let Some((_, name, _)) = carriers().iter().find(|(_, _, re)| re.is_match(raw)) {
        return Some((*name).to_string());
    }
    if !raw.is_ascii() {
        return None;
    }
    static KG: OnceLock<regex::Regex> = OnceLock::new();
    let re = KG.get_or_init(|| regex::Regex::new(r"(?i)\s+\d+(\.\d+)?\s*kg\b.*$").expect("kg regex"));
    let cut = re.replace(raw, "");
    let name = js_trim(&cut);
    Some(if name.is_empty() { raw.to_string() } else { name.to_string() })
}

/// `bookedCarrier(provider, serviceLabel)`.
fn booked_carrier(provider: &dyn Courier, service_label: Option<&str>) -> Option<Option<String>> {
    if !AGGREGATORS.contains(&provider.id()) {
        // `directCarrier`.
        let key = match provider.id() {
            "indiapost" | "india-post" => "india-post",
            "dhl-express" => "dhl",
            other => other,
        };
        if let Some((_, name, _)) = carriers().iter().find(|(k, _, _)| *k == key) {
            return Some(Some((*name).to_string()));
        }
        let label = if provider.label().is_empty() { provider.id() } else { provider.label() };
        return normalise_carrier_name(label).map(Some);
    }
    match service_label.filter(|s| !s.is_empty()) {
        Some(s) => normalise_carrier_name(s).map(Some),
        None => Some(None),
    }
}

/// What `plainRowService` reads of a courier (`id`, `label`, `defaultServiceId`, `services`).
pub(crate) struct PlainCourier {
    pub id: String,
    pub label: String,
    pub default_service_id: Option<String>,
    /// (serviceId, serviceLabel).
    pub services: Vec<(String, String)>,
}

pub(crate) fn plain_courier(p: &dyn Courier) -> PlainCourier {
    let services = p
        .field("services")
        .and_then(|s| s.as_array().cloned())
        .unwrap_or_default()
        .iter()
        .map(|s| (s.get("serviceId").and_then(Value::as_str).unwrap_or_default().to_string(), s.get("serviceLabel").and_then(Value::as_str).unwrap_or("undefined").to_string()))
        .collect();
    PlainCourier {
        id: p.id().to_string(),
        label: p.label().to_string(),
        default_service_id: p.field("defaultServiceId").and_then(|d| d.as_str().map(str::to_string)).filter(|d| !d.is_empty()),
        services,
    }
}

/// `PlainService`.
pub(crate) struct PlainService {
    pub service_id: String,
    pub service_label: Option<String>,
    pub carrier: Option<String>,
}

/// `plainRowService(provider, { route, ruleDefault })`: the saved route when it is on this
/// courier, else the rule's default route as one of its services, else its own default.
pub(crate) fn plain_row_service(p: &PlainCourier, route: Option<&Map<String, Value>>, rule: Option<&super::ship_quotes::sf_delivery::Selector>) -> Option<PlainService> {
    let text = |r: &Map<String, Value>, k: &str| r.get(k).and_then(Value::as_str).map(str::to_string);
    if let Some(r) = route {
        if text(r, "providerId").as_deref() == Some(p.id.as_str()) {
            if let Some(sid) = text(r, "serviceId").filter(|s| !s.is_empty()) {
                return Some(PlainService { service_id: sid, service_label: text(r, "serviceLabel"), carrier: text(r, "carrier") });
            }
        }
    }
    if let Some(found) = rule.and_then(|sel| rule_service(p, sel)) {
        return Some(found);
    }
    let def = p.default_service_id.clone()?;
    let own = p.services.iter().find(|s| s.0 == def);
    Some(PlainService { service_label: own.map(|o| format!("{} {}", p.label, o.1)), service_id: def, carrier: None })
}

/// `ruleService`: a rule's default route pinned to this courier, or one of its fixed services
/// the selector means.
fn rule_service(p: &PlainCourier, sel: &super::ship_quotes::sf_delivery::Selector) -> Option<PlainService> {
    use super::ship_quotes::sf_delivery::{routes, ProviderAnswer, QuotedService};
    if let Some(sid) = sel.service_id.as_deref().filter(|s| !s.is_empty()) {
        if sel.channel == p.id {
            return Some(PlainService { service_id: sid.to_string(), service_label: None, carrier: None });
        }
    }
    if p.services.is_empty() {
        return None;
    }
    let answer = ProviderAnswer {
        provider_id: p.id.clone(),
        provider_label: p.label.clone(),
        status: "ok".into(),
        source: "live".into(),
        ms: None,
        error: None,
        serviceable: Some(true),
        not_served: None,
        services: p
            .services
            .iter()
            .map(|(id, label)| QuotedService {
                service_id: id.clone(),
                service_label: label.clone(),
                carrier: None,
                price_paise: None,
                cod_price_paise: None,
                insurance_paise: None,
                min_transit_days: None,
                max_transit_days: None,
                cod_available: None,
            })
            .collect(),
    };
    let found = routes::routes_from_answers(&[answer], &[], 500.0).into_iter().find(|r| routes::selector_matches(r, sel))?;
    Some(PlainService { service_label: Some(format!("{} {}", p.label, found.service_label)), service_id: found.service_id, carrier: None })
}

/// A saved route's field inside a JS template literal; None for a list or an object.
fn js_template(v: Option<&Value>) -> Option<String> {
    Some(match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => js_num_str(n.as_f64()?).ok()?,
        Some(_) => return None,
    })
}

/// `noteOffRoute`'s line: the merchant booked another route than the one saved at checkout.
pub(crate) fn off_route_note(route: &Map<String, Value>, booked_with: &str, booked_service: Option<&str>) -> Option<String> {
    let mut booked: Vec<String> = Vec::new();
    if let Some(s) = booked_service.map(js_trim).filter(|s| !s.is_empty()) {
        booked.push(s.to_string());
    }
    booked.push(format!("via {booked_with}"));
    Some(format!(
        "Booked {} instead of the route chosen at checkout: {} {} via {}.",
        booked.join(" "),
        js_template(route.get("carrier"))?,
        js_template(route.get("serviceLabel"))?,
        js_template(route.get("providerId"))?
    ))
}

/// `awbChangedNoteBody`.
pub(crate) fn awb_changed_note(courier: &str, from: &str, to: &str) -> String {
    format!("{courier} changed AWB from {from} to {to}. Tracking now follows {to}.")
}

/// One parcel of an order and the units it still has to send (`loadParcel`).
struct Named {
    id: Uuid,
    location: Uuid,
    status: String,
    total: Option<i32>,
    /// (order line, units still to send).
    unpacked: Vec<(Uuid, i32)>,
}

/// `loadParcel`: the parcel (not cancelled) and its unpacked units by order line; everything
/// packed but its label cancelled with nothing booked since (`rebookableParcels`), the packed
/// units. None: TS throws "This parcel is not part of the order, or it was cancelled."
async fn load_parcel(ctx: &Ctx<'_>, order: Uuid, id: Uuid) -> R<Option<Named>> {
    let row = query_opt_c(
        ctx,
        r#"select "id", "location_id", "status", "total_paise" from "fulfillment_order" where ("fulfillment_order"."id" = $1 and "fulfillment_order"."order_id" = $2 and "fulfillment_order"."status" <> 'cancelled')"#,
        &[&id, &order],
    )
    .await?;
    let Some(row) = row else { return Ok(None) };
    let units = query_c(ctx, r#"select "order_line_id", "quantity", "fulfilled_quantity" from "fulfillment_order_line" where "fulfillment_order_line"."fulfillment_order_id" = $1"#, &[&id]).await?;
    fn add(to: &mut Vec<(Uuid, i32)>, line: Uuid, n: i32) {
        match to.iter_mut().find(|u| u.0 == line) {
            Some(u) => u.1 += n,
            None => to.push((line, n)),
        }
    }
    let mut unpacked: Vec<(Uuid, i32)> = Vec::new();
    for u in &units {
        let left = u.get::<_, i32>(1) - u.get::<_, i32>(2);
        if left > 0 {
            add(&mut unpacked, u.get(0), left);
        }
    }
    if unpacked.is_empty() && rebookable(ctx, order).await?.contains(&Some(id)) {
        for u in &units {
            let f: i32 = u.get(2);
            if f > 0 {
                add(&mut unpacked, u.get(0), f);
            }
        }
    }
    Ok(Some(Named { id: row.get(0), location: row.get(1), status: row.get(2), total: row.get(3), unpacked }))
}

/// Whether JSON survives a JS round trip unchanged: only whole numbers within 2^53.
fn js_safe(v: &Value) -> bool {
    match v {
        Value::Number(n) => n.as_i64().is_some_and(|i| i.abs() <= 9_007_199_254_740_991),
        Value::Array(a) => a.iter().all(js_safe),
        Value::Object(o) => o.values().all(js_safe),
        _ => true,
    }
}

/// `rebookableParcels`: parcels whose label was cancelled (or lost and sent again) and not
/// booked again (None: a shipment from before parcels).
async fn rebookable(ctx: &Ctx<'_>, order: Uuid) -> R<Vec<Option<Uuid>>> {
    let rows = query_c(ctx, r#"select "status", "fulfillment_order_id", "reshipped_at" is not null from "shipment" where "shipment"."order_id" = $1"#, &[&order]).await?;
    let dropped = |r: &tokio_postgres::Row| {
        let st: String = r.get(0);
        st == "cancelled" || (st == "lost" && r.get::<_, bool>(2))
    };
    let live: Vec<Option<Uuid>> = rows.iter().filter(|r| !dropped(r) && r.get::<_, String>(0) != "rto").map(|r| r.get(1)).collect();
    Ok(rows.iter().filter(|r| dropped(r)).map(|r| r.get::<_, Option<Uuid>>(1)).filter(|f| !live.contains(f)).collect())
}

/// `soleFulfillmentOrder`: the order's only live parcel.
async fn sole_parcel(ctx: &Ctx<'_>, order: Uuid) -> R<Option<Uuid>> {
    let rows = query_c(ctx, r#"select "id" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" <> 'cancelled') limit 2"#, &[&order]).await?;
    Ok((rows.len() == 1).then(|| rows[0].get(0)))
}

/// Whether [`separate_shipped_units`] would split the parcel (bulk booking hands that back).
async fn needs_separating(ctx: &Ctx<'_>, order: Uuid, parcel: Uuid) -> R<bool> {
    let row = query_opt_c(
        ctx,
        r#"select 1 from "fulfillment_order" where ("fulfillment_order"."id" = $1 and "fulfillment_order"."order_id" = $2 and "fulfillment_order"."status" <> 'cancelled' and exists (select 1 from "fulfillment_order_line" l where l.fulfillment_order_id = "fulfillment_order"."id" and l.quantity > l.fulfilled_quantity) and exists (select 1 from "fulfillment_order_line" l where l.fulfillment_order_id = "fulfillment_order"."id" and l.fulfilled_quantity > 0))"#,
        &[&parcel, &order],
    )
    .await?;
    Ok(row.is_some())
}

/// `separateShippedUnits`: a parcel that already sent some units books its unsent units as a
/// parcel of their own at the same location; the sent units stay behind as a fulfilled parcel
/// (its money shares dropped), with a timeline line. The new parcel's id, or None.
async fn separate_shipped_units(ctx: &Ctx<'_>, order: Uuid, parcel: Uuid) -> R<Option<Uuid>> {
    let fo = query_opt_c(
        ctx,
        r#"select "location_id", "gst_registration_id", "position", "status", "needs_transfer", "tax_origin", "delivery_estimate" from "fulfillment_order" where ("fulfillment_order"."id" = $1 and "fulfillment_order"."order_id" = $2) for update"#,
        &[&parcel, &order],
    )
    .await?;
    let Some(fo) = fo else { return Ok(None) };
    if fo.get::<_, String>(3) == "cancelled" {
        return Ok(None);
    }
    let lines = query_c(ctx, r#"select "id", "order_line_id", "quantity", "fulfilled_quantity" from "fulfillment_order_line" where "fulfillment_order_line"."fulfillment_order_id" = $1 for update"#, &[&parcel]).await?;
    let unsent: Vec<&tokio_postgres::Row> = lines.iter().filter(|l| l.get::<_, i32>(2) > l.get::<_, i32>(3)).collect();
    if unsent.is_empty() || !lines.iter().any(|l| l.get::<_, i32>(3) > 0) {
        return Ok(None);
    }
    let last: Option<i32> = query_opt_c(ctx, r#"select "position" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" desc limit 1"#, &[&order]).await?.map(|r| r.get(0));
    let position = last.unwrap_or_else(|| fo.get(2)) + 1;
    let store = ctx.scope.member.store_id;
    let (location, gst, transfer, origin, estimate): (Uuid, Option<Uuid>, bool, Option<Value>, Option<Value>) = (fo.get(0), fo.get(1), fo.get(4), fo.get(5), fo.get(6));
    // TS copies these through JS (a fraction or a huge number may come back other than read).
    if !origin.as_ref().is_none_or(js_safe) || !estimate.as_ref().is_none_or(js_safe) {
        return Err(back("createShipment: a parcel field with a number JS would rewrite"));
    }
    let rest: Uuid = query_opt_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            r#"insert into "fulfillment_order" ("id", "store_id", "order_id", "location_id", "gst_registration_id", "position", "status", "needs_transfer", "tax_origin", "delivery_estimate") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, 'open', $6, $7, $8) returning "id""#
        ),
        &[&store, &order, &location, &gst, &position, &transfer, &origin, &estimate],
    )
    .await?
    .map(|r| r.get(0))
    .ok_or_else(|| back("fulfilment order insert returned nothing"))?;
    for l in &unsent {
        let (line, q, f): (Uuid, i32, i32) = (l.get(1), l.get(2), l.get(3));
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "fulfillment_order_line" ("id", "store_id", "fulfillment_order_id", "order_line_id", "quantity") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
            &[&store, &rest, &line, &(q - f)],
        )
        .await?;
    }
    for l in &unsent {
        let (id, f): (Uuid, i32) = (l.get(0), l.get(3));
        if f == 0 {
            exec_c(ctx, r#"delete from "fulfillment_order_line" where "fulfillment_order_line"."id" = $1"#, &[&id]).await?;
        } else {
            exec_c(ctx, r#"update "fulfillment_order_line" set "quantity" = $1 where "fulfillment_order_line"."id" = $2"#, &[&f, &id]).await?;
        }
    }
    exec_c(
        ctx,
        r#"update "fulfillment_order" set "subtotal_paise" = null, "discount_paise" = null, "adjustment_paise" = null, "shipping_paise" = null, "total_paise" = null, "tax_paise" = null, "tax_breakdown" = null, "status" = 'fulfilled', "updated_at" = $1 where "fulfillment_order"."id" = $2"#,
        &[&now(), &parcel],
    )
    .await?;
    let moved: i32 = unsent.iter().map(|l| l.get::<_, i32>(2) - l.get::<_, i32>(3)).sum();
    let body = format!(
        "The {moved} item{} not shipped yet now ship as their own parcel; the items already shipped stay in theirs.",
        if moved == 1 { "" } else { "s" }
    );
    note(ctx, order, &body, None).await?;
    Ok(Some(rest))
}

/// Every read and check `createShipmentForOrder` does before the courier is asked. `bulk`: the
/// plain bulk booking, which still hands back anything but one live parcel with nothing packed.
/// Booking alone, a part-sent parcel is split here (`separateShippedUnits`), as in TS, before
/// the courier is asked; a hand-back or refusal after it rolls that back with the rest.
pub(super) async fn prepare(ctx: &Ctx<'_>, provider: &dyn Courier, order: Uuid, requested: &Asked, bulk: bool) -> Result<Plan, Stop> {
    let o = query_opt_c(
        ctx,
        r#"select "number", "status", "shipping", "shipping_address_id", "total_paise", "payment_method", "email", "tax_origin", "balance_due_paise", "balance_paid_at" is not null, "deposit_paise" from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?;
    let Some(o) = o else { return Err(Stop::Plain("order not found".into())) };
    let number: i32 = o.get(0);
    let status: String = o.get(1);
    let shipping: Option<Value> = o.get(2);
    // `withCourierPick`: no service asked, the one the shopper chose at checkout.
    let mut asked = requested.clone();
    if let Some(pick) = shipping.as_ref().and_then(|s| s.get("courier")).filter(|p| p.is_object()) {
        let asked_service = asked.service_id.as_deref().is_some_and(|s| !s.is_empty());
        if pick.get("appId").and_then(Value::as_str) == Some(provider.id()) && !asked_service {
            asked.service_id = pick.get("serviceId").and_then(Value::as_str).map(str::to_string);
            let own = asked.service_label.as_deref().map(js_trim).filter(|s| !s.is_empty()).map(str::to_string);
            asked.service_label = own.or_else(|| pick.get("serviceLabel").and_then(Value::as_str).map(str::to_string));
            let pick_carrier = pick.get("carrier").and_then(Value::as_str).filter(|c| !c.is_empty());
            if pick_carrier.is_some() && asked.carrier.as_deref().is_none_or(str::is_empty) {
                asked.carrier = pick_carrier.map(str::to_string);
            }
            if pick.get("serviceId").is_some_and(|v| !v.is_string()) || pick.get("serviceLabel").is_some_and(|v| !v.is_null() && !v.is_string()) {
                return Err(back("createShipment: checkout courier pick not read here").into());
            }
        }
    }
    let Some(address_id) = o.get::<_, Option<Uuid>>(3) else { return Err(Stop::Plain("order has no shipping address".into())) };
    // A live booking is reused (for the parcel, when one was named).
    let parcel_only = asked.parcel;
    let earlier = query_c(ctx, r#"select "id", "status", "fulfillment_order_id" from "shipment" where "shipment"."order_id" = $1"#, &[&order]).await?;
    let mine = |r: &tokio_postgres::Row| parcel_only.is_none() || r.get::<_, Option<Uuid>>(2) == parcel_only;
    let live: Vec<Uuid> = earlier.iter().filter(|r| !matches!(r.get::<_, String>(1).as_str(), "cancelled" | "rto") && mine(r)).map(|r| r.get(0)).collect();
    if live.len() > 1 {
        return Err(back("createShipment: several live bookings (TS returns the first in table order)").into());
    }
    if let Some(id) = live.first() {
        return Ok(Plan::Existing(*id));
    }
    let replaces_cancelled = earlier.iter().any(|r| r.get::<_, String>(1) == "cancelled" && mine(r));
    // `assertNotHeld`: the named parcel, or (the whole order) any held parcel.
    super::kit_writes_orders7::not_held_in(ctx, order, parcel_only).await?;
    // `assertPackSerials`: a bad scan is refused before anything is booked.
    super::courier_serials::assert_pack(ctx, order, asked.scans.as_ref(), parcel_only).await?;
    let to = query_opt_c(ctx, r#"select "name", "line1", "line2", "city", "state_code", "pincode", "country", "phone" from "address" where "address"."id" = $1"#, &[&address_id]).await?;
    let Some(to) = to else { return Err(Stop::Plain("shipping address not found".into())) };
    let store = ctx.scope.member.store_id;
    let s = query_opt_c(ctx, r#"select "name", "gstin" from "store" where "store"."id" = $1"#, &[&store]).await?;
    let store_name: String = s.as_ref().map(|r| r.get::<_, String>(0)).unwrap_or_default();
    let gstin: Option<String> = s.as_ref().and_then(|r| r.get(1));
    let settings = cc::shipping_settings(ctx).await?;
    let rows = query_c(
        ctx,
        r#"select "order_line"."id", "order_line"."title", "order_line"."variant_title", "order_line"."quantity", "order_line"."unit_price_paise", coalesce(nullif("order_line"."hs_code", ''), coalesce(nullif("variant"."hs_code", ''), nullif("product"."hs_code", ''))), "variant"."country_of_origin", "variant"."sku", "variant"."weight_grams", "variant"."box_preset_id", "variant"."package_length_cm", "variant"."package_width_cm", "variant"."package_height_cm" from "order_line" left join "variant" on "variant"."id" = "order_line"."variant_id" left join "product" on "product"."id" = "variant"."product_id" where ("order_line"."order_id" = $1 and "order_line"."requires_shipping" = $2)"#,
        &[&order, &true],
    )
    .await?;
    // `lineHsCode || variantHsCode`: the line's own when not empty (TS reads them apart; the same
    // value comes out because an empty line code falls through to the variant's).
    let lines: Vec<Line> = rows
        .iter()
        .map(|r| Line {
            id: r.get(0),
            title: r.get(1),
            variant_title: r.get(2),
            quantity: r.get(3),
            unit: r.get(4),
            hs: r.get(5),
            origin: r.get(6),
            sku: r.get(7),
            weight: r.get(8),
            box_preset: r.get(9),
            dims: (r.get(10), r.get(11), r.get(12)),
        })
        .collect();
    // `ensureFulfillmentOrders`: parcels there already; planning new ones hands back.
    if status != "draft" {
        let any = query_opt_c(ctx, r#"select 1 from "fulfillment_order" where "fulfillment_order"."order_id" = $1 limit 1"#, &[&order]).await?;
        if any.is_none() {
            return Err(back("createShipment: order without parcels (TS plans them first)").into());
        }
    }
    if bulk && parcel_only.is_some() {
        return Err(back("bulkBook: a parcel named").into());
    }
    let mut named = match parcel_only {
        Some(id) => Some(load_parcel(ctx, order, id).await?.ok_or_else(|| Stop::Plain("This parcel is not part of the order, or it was cancelled.".into()))?),
        None => None,
    };
    let sole = sole_parcel(ctx, order).await?;
    // Some of the parcel already left: its unsent units book as a parcel of their own
    // (`separateShippedUnits`), written now as TS does before the courier is asked.
    if let Some(target) = named.as_ref().map(|n| n.id).or(sole) {
        if bulk {
            if needs_separating(ctx, order, target).await? {
                return Err(back("bulkBook: part of the parcel is packed already (separateShippedUnits)").into());
            }
        } else if let Some(fresh) = separate_shipped_units(ctx, order, target).await? {
            named = Some(load_parcel(ctx, order, fresh).await?.ok_or_else(|| back("createShipment: the separated parcel is gone"))?);
        }
    }
    let parcel_id = named.as_ref().map(|n| n.id).or(sole);
    let parcel_row: Option<(Uuid, Uuid, String)> = match (&named, parcel_id) {
        (Some(n), _) => Some((n.id, n.location, n.status.clone())),
        (None, Some(id)) => query_opt_c(ctx, r#"select "id", "location_id", "status" from "fulfillment_order" where "fulfillment_order"."id" = $1"#, &[&id]).await?.map(|r| (r.get(0), r.get(1), r.get(2))),
        (None, None) => None,
    };
    if bulk && parcel_row.is_none() {
        return Err(back("bulkBook: the order is not exactly one live parcel").into());
    }
    if bulk {
        let packed = query_opt_c(ctx, r#"select 1 from "fulfillment_order_line" where ("fulfillment_order_line"."fulfillment_order_id" = $1 and "fulfillment_order_line"."fulfilled_quantity" > 0) limit 1"#, &[&parcel_id]).await?;
        if packed.is_some() {
            return Err(back("bulkBook: part of the parcel is packed already (re-booking)").into());
        }
    }
    // A named parcel carries only its own unpacked units; the whole order carries every line.
    let lines: Vec<Line> = match &named {
        None => lines,
        Some(n) => lines
            .into_iter()
            .filter_map(|mut l| {
                let q = n.unpacked.iter().find(|u| u.0 == l.id).map_or(0, |u| u.1);
                (q > 0).then(|| {
                    l.quantity = q;
                    l
                })
            })
            .collect(),
    };
    if named.is_some() && lines.is_empty() {
        return Err(Stop::Plain("This parcel has nothing left to ship.".into()));
    }
    if lines.is_empty() {
        return Err(Stop::Plain("This order has nothing that needs shipping.".into()));
    }
    let country: String = to.get(6);
    let abroad = !is_domestic(&country);
    if abroad && !super::courier_abroad::books_abroad(provider.id()) {
        return Err(back(format!("createShipment: a parcel going abroad with {} (not proven in api-rs)", provider.id())).into());
    }
    // The Delivery options app's route (`deliveryForParcel`): what the shopper paid for, for the
    // order's only parcel.
    let delivery: Option<Map<String, Value>> = match shipping.as_ref().and_then(|s| s.get("delivery")) {
        None | Some(Value::Null) => None,
        Some(Value::Object(d)) => {
            let at = parcel_row.as_ref().map(|(id, location, status)| (id.to_string(), location.to_string(), status.clone()));
            Some(super::ship_quotes::rate::delivery_for_parcel(d.clone(), at.as_ref()))
        }
        Some(_) => return Err(back("createShipment: the saved delivery route is not an object").into()),
    };
    let route: Option<&Map<String, Value>> = match delivery.as_ref().and_then(|d| d.get("route")) {
        None | Some(Value::Null) => None,
        Some(Value::Object(r)) => Some(r),
        Some(_) => return Err(back("createShipment: the saved route is not an object").into()),
    };
    if !BOOKABLE.contains(&provider.id()) || provider.has("cancelSavedOrder") {
        return Err(back(format!("createShipment: booking with {} not taken in api-rs", provider.id())).into());
    }
    // `storeShippingLabel` writes the label PDF after booking; TS's own folder (local storage)
    // is not written here, so that store hands back before the courier is asked.
    if LABEL_DOCUMENT.contains(&provider.id()) && matches!(super::storage::provider_for(ctx).await?, super::storage::Provider::Local { .. }) {
        return Err(back("createShipment: the label PDF would go to local storage (TS writes its own folder)").into());
    }
    let proven = PROVEN_ROUTED.contains(&provider.id());
    if !proven && super::kit::installed(ctx).await?.iter().any(|a| a == "delivery-options") {
        return Err(back("createShipment: Delivery options app installed (booking rules)").into());
    }
    if !proven && delivery.is_some() {
        return Err(back("createShipment: a saved delivery route on the order").into());
    }
    let ship_from = super::courier_shipfrom::ship_from_for(
        ctx,
        super::courier_shipfrom::ShipFromArgs {
            tax_origin: o.get::<_, Option<Value>>(7).as_ref(),
            location_id: match asked.pickup_location {
                Some(Some(id)) => Some(id),
                _ => parcel_row.as_ref().map(|r| r.1),
            },
            store_address: asked.pickup_location == Some(None),
            settings: &settings,
            store_name: &store_name,
        },
    )
    .await?;
    let presets: Vec<Value> = settings.get("boxPresets").and_then(Value::as_array).cloned().unwrap_or_default();
    let by_id = asked.box_preset_id.as_deref().and_then(|id| presets.iter().find(|b| b.get("id").and_then(Value::as_str) == Some(id)));
    let by_size = asked.dimensions.and_then(|(l, w, h)| presets.iter().find(|b| box_dims(b) == Some((l, w, h))));
    let chosen = by_id.or(by_size).or_else(|| parcel_box(&lines, &presets));
    let packing = chosen.and_then(|b| num(b.get("weightGrams"))).unwrap_or(0.0);
    let package = match asked.dimensions {
        Some(d) => Some(d),
        None => parcel_package(&lines, &presets),
    };
    let package_int = match package {
        None => None,
        Some((l, w, h)) => match (whole(l), whole(w), whole(h)) {
            (Some(a), Some(b), Some(c)) => Some((a, b, c)),
            // TS writes the fraction into an integer column after booking (a 500 there).
            _ => return Err(back("createShipment: parcel size with a fraction").into()),
        },
    };
    let weight = match asked.weight_grams.filter(|w| *w != 0) {
        Some(w) => w as f64,
        None => {
            let actual = parcel_weight(&lines, packing);
            match (asked.dimensions, package) {
                (None, Some(d)) => actual.max((volume(d) / 5.0).ceil()),
                _ => actual,
            }
        }
    };
    let Some(weight) = whole(weight) else { return Err(back("createShipment: weight with a fraction").into()) };
    // `declaredValuePaise`: the order's total when the whole order ships (no parcel named, or the
    // order's only parcel), else the parcel's own total, else what its lines add up to.
    let value = match &named {
        Some(n) if Some(n.id) != sole => n.total.map_or_else(|| lines.iter().map(|l| i64::from(l.unit) * i64::from(l.quantity)).sum(), i64::from),
        _ => i64::from(o.get::<_, i32>(4)),
    };
    if i32::try_from(value).is_err() {
        return Err(back("createShipment: parcel value beyond an integer column").into());
    }
    let method: Option<String> = o.get(5);
    let payment_mode = asked.payment_mode.clone().unwrap_or_else(|| if method.as_deref() == Some("cod") { "cod".into() } else { "prepaid".into() });
    let cod_amount = if payment_mode == "cod" { asked.cod_amount.unwrap_or(value) } else { 0 };
    // TS writes it into an integer column after booking (out of range: a 500 there).
    if i32::try_from(cod_amount).is_err() {
        return Err(back("createShipment: cash to collect beyond an integer column").into());
    }
    let threshold = num(settings.pointer("/policy/insuranceThresholdPaise")).unwrap_or(0.0);
    // `withPlainService`: no service named books one anyway (the saved route on this courier,
    // else the product rule's default route, else the courier's own default).
    if asked.service_id.as_deref().is_none_or(str::is_empty) {
        let on_courier = route.and_then(|r| r.get("providerId")).and_then(Value::as_str) == Some(provider.id());
        // The product rules are read only when the saved route does not settle it.
        let rule = if on_courier { None } else { super::ship_quotes::rate::booking_rule_default(ctx, order, delivery.as_ref()).await? };
        if let Some(svc) = plain_row_service(&plain_courier(provider), route, rule.as_ref()) {
            let asked_label = asked.service_label.as_deref().map(js_trim).unwrap_or("");
            let plain_name = asked_label.is_empty() || asked_label == provider.label();
            asked.service_id = Some(svc.service_id);
            if plain_name {
                if let Some(l) = svc.service_label.filter(|l| !l.is_empty()) {
                    asked.service_label = Some(l);
                }
            }
            if asked.carrier.as_deref().is_none_or(str::is_empty) {
                if let Some(c) = svc.carrier.filter(|c| !c.is_empty()) {
                    asked.carrier = Some(c);
                }
            }
        }
    }
    let on_route = route.is_some_and(|r| {
        r.get("providerId").and_then(Value::as_str) == Some(provider.id()) && r.get("serviceId").and_then(Value::as_str) == Some(asked.service_id.as_deref().unwrap_or(""))
    });
    let route_insured = delivery.as_ref().and_then(|d| d.get("insured")) == Some(&Value::Bool(true));
    let insured = asked.insured.unwrap_or((on_route && route_insured) || (threshold > 0.0 && value as f64 >= threshold));
    if insured && !proven {
        return Err(back("createShipment: insured parcel (insurance cost not in api-rs)").into());
    }
    let carrier = match asked.carrier.as_deref().map(js_trim).filter(|c| !c.is_empty()) {
        Some(c) => Some(c.to_string()),
        None if on_route => match route.and_then(|r| r.get("carrier")) {
            None | Some(Value::Null) => None,
            Some(Value::String(c)) => Some(c.clone()),
            Some(_) => return Err(back("createShipment: the saved route's carrier is not text").into()),
        },
        None => booked_carrier(provider, asked.service_label.as_deref()).ok_or_else(|| back("createShipment: carrier name not read here"))?,
    };
    // `bookingInsurancePaise`, before the courier call, so no AWB lacks its row.
    let insurance = if !insured {
        Some(0)
    } else {
        let config = super::ship_quotes::rate::delivery_config_value(ctx).await?;
        let named_id = named.as_ref().map(|n| n.id.to_string());
        let facts = super::ship_quotes::rate::insurance_facts(ctx, &config, order, named_id.as_deref()).await?;
        let row_carrier = if AGGREGATORS.contains(&provider.id()) { asked.carrier.as_deref() } else { None };
        let price = super::ship_quotes::rate::booking_insurance_price(&facts, provider.id(), provider.label(), asked.service_id.as_deref(), asked.service_label.as_deref(), row_carrier, value as f64);
        match price {
            None => None,
            Some(p) => Some(whole(p).ok_or_else(|| back("createShipment: insurance cost with a fraction"))?),
        }
    };
    let off_route_note = match route {
        Some(r) if !on_route => Some(off_route_note(r, provider.label(), asked.service_label.as_deref()).ok_or_else(|| back("createShipment: the saved route has a field JS would print differently"))?),
        _ => None,
    };
    let typed = asked.tracking_number.as_deref().map(js_trim).filter(|t| !t.is_empty()).map(str::to_string);
    if let Some(t) = &typed {
        super::kit_writes_orders7::waybill_free(ctx, provider.id(), t, order).await?;
    }
    // `courierOrderFor`, read only when the whole order ships (or its only parcel).
    let whole_order = named.as_ref().is_none_or(|n| Some(n.id) == sole);
    let pushed = if whole_order {
        query_opt_c(
            ctx,
            r#"select 1 from "courier_order" where ("courier_order"."order_id" = $1 and "courier_order"."provider" = $2 and "courier_order"."status" in ('pushed')) limit 1"#,
            &[&order, &provider.id()],
        )
        .await?
    } else {
        None
    };
    if pushed.is_some() {
        return Err(back("createShipment: an order pushed to this courier earlier (books that one)").into());
    }
    // "Send to courier panel when booking fails" (`keepUnbookedOnFailure`): a refusal leaves the
    // order in these couriers' panels and TS remembers it (`rememberHeldOrder`), so TS books.
    let keeps_unbooked = settings.pointer("/policy/sendToPanelOnFailure") == Some(&Value::Bool(true));
    if whole_order && keeps_unbooked && ["shipway", "shiprocket", "rapidshyp"].contains(&provider.id()) {
        return Err(back("createShipment: send to courier panel when booking fails is on (TS keeps the order there)").into());
    }
    let issued = super::courier_abroad::issued_invoice(ctx, order, parcel_id).await?;
    // Abroad, customs is told what the GST invoice says the goods sold for (`customsValues`).
    let declared = if abroad {
        let booked: Vec<(Uuid, i32)> = lines.iter().map(|l| (l.id, l.quantity)).collect();
        super::courier_abroad::customs_values(ctx, order, parcel_id, issued.as_ref(), &booked).await?
    } else {
        std::collections::HashMap::new()
    };
    let invoice: Option<String> = issued.map(|i| i.number);
    // `courierShipmentNumber` (not reusing a pushed order) and `courierOrderRefsUsed`.
    let count: i64 = query_opt_c(ctx, r#"select count(*) from "shipment" where "shipment"."order_id" = $1"#, &[&order]).await?.map_or(0, |r| r.get(0));
    let held = query_opt_c(
        ctx,
        r#"select "id" from "courier_order" where ("courier_order"."order_id" = $1 and "courier_order"."provider" = $2 and "courier_order"."status" in ('pushed', 'cancelled')) limit 1"#,
        &[&order, &provider.id()],
    )
    .await?;
    let shipment_number = count + i64::from(held.is_some()) + 1;
    let mut refs: Vec<String> = Vec::new();
    let shipped = query_c(ctx, r#"select "provider_ref" from "shipment" where ("shipment"."order_id" = $1 and "shipment"."provider" = $2 and "shipment"."provider_ref" is not null)"#, &[&order, &provider.id()]).await?;
    let pushed_refs = query_c(ctx, r#"select "external_order_id" from "courier_order" where ("courier_order"."order_id" = $1 and "courier_order"."provider" = $2)"#, &[&order, &provider.id()]).await?;
    for r in shipped.iter().chain(pushed_refs.iter()) {
        if let Some(x) = r.get::<_, Option<String>>(0) {
            let t = js_trim(&x).to_string();
            if !t.is_empty() && !refs.contains(&t) {
                refs.push(t);
            }
        }
    }

    // `fulfilRemainingLines` / `fulfilParcelLines` planned now (written after the courier
    // booked): every unpacked unit of the order, or of the named parcel.
    if status == "draft" || status == "cancelled" {
        return Err(back("createShipment: a draft or cancelled order (TS books it but packs nothing)").into());
    }
    let (due, paid, deposit): (Option<i32>, bool, Option<i32>) = (o.get(8), o.get(9), o.get(10));
    if deposit.is_some() && due.unwrap_or(0) > 0 && !paid {
        return Err(back("createShipment: deposit balance still due (TS throws after booking)").into());
    }
    let all = query_c(ctx, r#"select "id", "quantity", "fulfilled_quantity", "gift_card", "variant_id" from "order_line" where "order_line"."order_id" = $1"#, &[&order]).await?;
    let mut pack_lines = Vec::new();
    let mut gift_lines = Vec::new();
    let mut add_lines: Vec<(Uuid, i32)> = Vec::new();
    let mut picks: Vec<(Uuid, Uuid, i32)> = Vec::new();
    if let Some(n) = &named {
        // `fulfilParcelLines`: per parcel line (one per order line, a unique index), the units
        // both it and its order line still have to send.
        let units = query_c(ctx, r#"select "order_line_id", "quantity", "fulfilled_quantity" from "fulfillment_order_line" where "fulfillment_order_line"."fulfillment_order_id" = $1"#, &[&n.id]).await?;
        for u in &units {
            let (line, uq, uf): (Uuid, i32, i32) = (u.get(0), u.get(1), u.get(2));
            let Some(r) = all.iter().find(|r| r.get::<_, Uuid>(0) == line) else { continue };
            let (q, f, gift, variant): (i32, i32, bool, Option<Uuid>) = (r.get(1), r.get(2), r.get(3), r.get(4));
            let take = (uq - uf).min(q - f);
            if take <= 0 {
                continue;
            }
            add_lines.push((line, take));
            if !gift {
                let v = variant.ok_or_else(|| back("createShipment: a line to pack without a variant"))?;
                picks.push((line, v, take));
            }
        }
    }
    for r in all.iter().filter(|_| named.is_none()) {
        let (id, q, f, gift, variant): (Uuid, i32, i32, bool, Option<Uuid>) = (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4));
        let left = q - f;
        if left <= 0 {
            continue;
        }
        if gift {
            gift_lines.push((id, q));
            continue;
        }
        pack_lines.push((id, q));
        let v = variant.ok_or_else(|| back("createShipment: a line to pack without a variant"))?;
        picks.push((id, v, left));
    }
    let fols = query_c(
        ctx,
        r#"select "fulfillment_order_line"."id", "fulfillment_order_line"."fulfillment_order_id", "fulfillment_order_line"."order_line_id", "fulfillment_order_line"."quantity", "fulfillment_order_line"."fulfilled_quantity", "fulfillment_order"."location_id", "fulfillment_order"."status" from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" asc, "fulfillment_order_line"."id" asc"#,
        &[&order],
    )
    .await?;
    let mut room: Vec<i32> = fols.iter().map(|r| r.get::<_, i32>(3) - r.get::<_, i32>(4)).collect();
    let mut pack = Vec::new();
    for (line, variant, q) in &picks {
        let mut remaining = *q;
        for (k, r) in fols.iter().enumerate() {
            if remaining <= 0 {
                break;
            }
            if r.get::<_, Uuid>(2) != *line || r.get::<_, String>(6) == "cancelled" {
                continue;
            }
            if named.as_ref().is_some_and(|n| r.get::<_, Uuid>(1) != n.id) {
                continue;
            }
            let take = remaining.min(room[k]);
            if take <= 0 {
                continue;
            }
            room[k] -= take;
            let location: Option<Uuid> = r.get(5);
            let location = location.ok_or_else(|| back("createShipment: parcel without a location"))?;
            pack.push(Pack { fol: r.get(0), take, variant: *variant, location, parcel: r.get(1) });
            remaining -= take;
        }
        if remaining > 0 {
            return Err(back("createShipment: units with no parcel row (TS takes them from the primary selling level)").into());
        }
    }

    // The booking input (`CreateShipmentInput`).
    let mut t = Map::new();
    t.insert("name".into(), json!(to.get::<_, String>(0)));
    t.insert("line1".into(), json!(to.get::<_, String>(1)));
    if let Some(l2) = to.get::<_, Option<String>>(2) {
        t.insert("line2".into(), json!(l2));
    }
    t.insert("city".into(), json!(to.get::<_, String>(3)));
    t.insert("state".into(), json!(to.get::<_, String>(4)));
    t.insert("pincode".into(), json!(to.get::<_, String>(5)));
    t.insert("country".into(), json!(country));
    t.insert("phone".into(), json!(to.get::<_, Option<String>>(7)));
    if let Some(e) = o.get::<_, Option<String>>(6).filter(|e| !e.is_empty()) {
        t.insert("email".into(), json!(e));
    }
    let mut m = Map::new();
    m.insert("orderId".into(), json!(order.to_string()));
    m.insert("orderNumber".into(), json!(number));
    if let Some(n) = &invoice {
        m.insert("invoiceNumber".into(), json!(n));
    }
    m.insert("shipmentNumber".into(), json!(shipment_number));
    m.insert("usedOrderRefs".into(), json!(refs));
    m.insert("to".into(), Value::Object(t));
    m.insert("from".into(), ship_from.address.clone());
    if let Some(p) = ship_from.pickup_location_name.as_deref().filter(|p| !p.is_empty()) {
        m.insert("pickupLocationName".into(), json!(p));
    }
    let out_lines: Vec<Value> = lines
        .iter()
        .map(|l| -> R<Value> {
            let mut x = Map::new();
            x.insert("title".into(), json!(line_title(&l.title, l.variant_title.as_deref())));
            x.insert("quantity".into(), json!(l.quantity));
            x.insert("unitPricePaise".into(), json!(l.unit));
            if let Some(h) = l.hs.as_deref().map(js_trim).filter(|h| !h.is_empty()) {
                x.insert("hsCode".into(), json!(h));
            }
            if let Some(c) = l.origin.as_deref().map(js_trim).filter(|c| !c.is_empty()) {
                x.insert("countryOfOrigin".into(), json!(c));
            }
            if let Some(s) = l.sku.as_deref().filter(|s| !s.is_empty()) {
                x.insert("sku".into(), json!(s));
            }
            if let Some(v) = declared.get(&l.id) {
                x.insert("customsPaise".into(), cc::js_num_value(*v).map_err(|_| back("createShipment: a customs value JSON would print differently"))?);
            }
            if let Some(w) = l.weight.filter(|w| *w != 0) {
                x.insert("unitWeightGrams".into(), json!(w));
            }
            Ok(Value::Object(x))
        })
        .collect::<R<Vec<Value>>>()?;
    m.insert("lines".into(), Value::Array(out_lines));
    m.insert("paymentMode".into(), json!(payment_mode));
    m.insert("codAmountPaise".into(), json!(cod_amount));
    m.insert("valuePaise".into(), json!(value));
    m.insert("insured".into(), json!(insured));
    m.insert("weightGrams".into(), json!(weight));
    if let Some(sid) = asked.service_id.as_deref().filter(|s| !s.is_empty()) {
        m.insert("serviceId".into(), json!(sid));
    }
    if let Some(l) = asked.service_label.as_deref().map(js_trim).filter(|l| !l.is_empty()) {
        m.insert("serviceLabel".into(), json!(l));
    }
    if let Some(q) = asked.quoted_charge {
        m.insert("quotedPricePaise".into(), json!(q));
    }
    if let Some(n) = asked.tracking_number.as_deref().filter(|n| !n.is_empty()) {
        m.insert("trackingNumber".into(), json!(n));
    }
    if let Some((l, w, h)) = package_int {
        m.insert("dimensionsCm".into(), json!({ "length": l, "width": w, "height": h }));
    }
    if let Some(g) = gstin.filter(|g| !g.is_empty()) {
        m.insert("exporterGstin".into(), json!(g));
    }
    // What the courier is told the pickup place is called.
    let pickup_name = match ship_from.pickup_location_name.clone() {
        Some(p) => p,
        None => match provider.field("defaultPickupLocationName") {
            Some(Value::String(p)) => p,
            _ => ship_from.address.get("name").and_then(Value::as_str).unwrap_or_default().to_string(),
        },
    };
    let box_cost = match chosen.and_then(|b| b.get("costPaise")).filter(|c| !c.is_null()) {
        None => None,
        Some(c) => Some(c.as_f64().and_then(whole).ok_or_else(|| back("createShipment: box cost with a fraction"))?),
    };
    Ok(Plan::Book(Box::new(Prepared {
        order,
        number,
        parcel: parcel_id,
        input: Value::Object(m),
        asked,
        payment_mode,
        cod_amount,
        value,
        weight,
        package: package_int,
        carrier,
        pickup_name,
        box_cost,
        box_id: chosen.and_then(|b| b.get("id")).and_then(Value::as_str).map(str::to_string),
        replaces_cancelled,
        insured,
        insurance,
        off_route_note,
        pack,
        gift_lines,
        pack_lines,
        add_lines,
        named: named.as_ref().map(|n| n.id),
    })))
}

/// A booked shipment: its id, waybill and label link (the bulk result reads these).
pub(super) struct Booked {
    pub id: Uuid,
    pub waybill: String,
    pub label_url: Option<String>,
}

/// A text field of the courier's answer as JS would write it into a text column.
fn text_of(v: Option<&Value>) -> R<Option<String>> {
    Ok(match v {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Number(n)) => Some(js_num_str(n.as_f64().unwrap_or(f64::NAN)).map_err(|_| internal("number"))?),
        Some(_) => return Err(internal("a courier answer field is not text")),
    })
}

/// Asks the courier and writes what `createShipmentForOrder` writes after it. `Err(Ok(e))`: the
/// courier said no (or the call failed) before anything was written; `Err(Err(out))`: a failure
/// after the courier booked (sealed: never a hand-back).
pub(super) async fn book(ctx: &Ctx<'_>, provider: &dyn Courier, p: &Prepared) -> Result<Booked, Result<CourierErr, Out>> {
    let result = match cc::changing(provider.create_shipment(&p.input)).await {
        Ok(r) => r,
        Err(e) => return Err(Ok(e)),
    };
    seal(write_booking(ctx, provider, p, &result).await).map_err(Err)
}

async fn write_booking(ctx: &Ctx<'_>, provider: &dyn Courier, p: &Prepared, result: &Value) -> R<Booked> {
    if result.get("documents").is_some_and(|v| !v.is_null() && v != &json!([])) {
        return Err(internal("booking answer has documents"));
    }
    if result.get("labelDocument").is_some_and(|v| !v.is_null()) && !LABEL_DOCUMENT.contains(&provider.id()) {
        return Err(internal("booking answer has labelDocument"));
    }
    let store = ctx.scope.member.store_id;
    let order = p.order;
    // `bookedCourier`.
    let same = |a: &str, b: &str| js_trim(a).to_lowercase() == js_trim(b).to_lowercase();
    let asked_label = p.asked.service_label.as_deref().map(js_trim).filter(|s| !s.is_empty()).map(str::to_string);
    let asked_id = p.asked.service_id.as_deref().filter(|s| !s.is_empty());
    let booked_svc = result.get("bookedService").filter(|b| b.is_object());
    let booked_id = booked_svc.and_then(|b| b.get("id")).and_then(Value::as_str).filter(|s| !s.is_empty());
    let booked_label = booked_svc.and_then(|b| b.get("label")).and_then(Value::as_str).map(js_trim).filter(|s| !s.is_empty());
    let swapped = match (asked_id, booked_id) {
        (Some(a), Some(b)) if !same(a, b) => Some((asked_label.clone().unwrap_or_else(|| a.to_string()), booked_label.unwrap_or(b).to_string())),
        _ => None,
    };
    let quote_is_charge = provider.field("quoteIsCharge") != Some(Value::Bool(false));
    let quoted = match p.asked.quoted_charge {
        Some(q) if swapped.is_none() && quote_is_charge && q > 0.0 => Some(js_round(q)),
        _ => None,
    };
    let chosen = if swapped.is_none() && asked_id.is_none() && asked_label.is_none() { booked_label.map(str::to_string) } else { None };
    let named = swapped.as_ref().map(|s| s.1.clone()).or(chosen);
    let truth_label = match &named {
        Some(n) => Some(format!("{n} ({})", provider.label())),
        None => asked_label.clone(),
    };
    let truth_carrier = match &named {
        Some(n) => booked_carrier(provider, Some(n)).ok_or_else(|| internal("carrier name"))?,
        None => None,
    };
    let charge = match result.get("chargePaise").filter(|c| !c.is_null()).and_then(Value::as_f64).or(quoted) {
        None => None,
        Some(c) => Some(whole(c).ok_or_else(|| internal("charge with a fraction"))? as i32),
    };
    if let Some(body) = &p.off_route_note {
        note(ctx, order, body, None).await?;
    }
    if let Some((asked, booked)) = &swapped {
        let body = format!(
            "{l} booked {booked} instead of {asked}. The courier charge was left empty: type what {l} charged in Profit.",
            l = provider.label()
        );
        note(ctx, order, &body, None).await?;
    }
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let id: Uuid = query_opt_c(ctx, &format!("select {NEW_ID_SQL}"), &[]).await?.map(|r| r.get(0)).ok_or_else(|| internal("id"))?;
    let waybill = text_of(result.get("waybill"))?.ok_or_else(|| internal("no waybill"))?;
    let provider_ref = text_of(result.get("providerRef"))?;
    let has_docs = result.get("documents").and_then(Value::as_array).is_some_and(|a| !a.is_empty());
    let label_url = match text_of(result.get("labelUrl"))? {
        Some(u) => Some(u),
        None if result.get("labelViaProvider").and_then(Value::as_bool) == Some(true) && result.get("labelDocument").is_none_or(Value::is_null) && !has_docs => {
            Some(format!("/api/shipments/{id}/label"))
        }
        None => None,
    };
    let tracking_url = text_of(result.get("trackingUrl"))?;
    let (l, w, h) = match p.package {
        Some((l, w, h)) => (Some(l as i32), Some(w as i32), Some(h as i32)),
        None => (None, None, None),
    };
    let carrier = truth_carrier.or_else(|| p.carrier.clone());
    exec_c(
        ctx,
        r#"insert into "shipment" ("id", "store_id", "order_id", "fulfillment_order_id", "provider", "waybill", "provider_ref", "label_url", "tracking_url", "payment_mode", "cod_amount_paise", "pickup_location_name", "service_label", "carrier", "weight_grams", "length_cm", "width_cm", "height_cm", "insured", "insurance_paise", "declared_value_paise", "courier_charge_paise", "packing_cost_paise", "box_preset_id") values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $23, $24, $19, $20, $21, $22)"#,
        &[
            &id,
            &store,
            &order,
            &p.parcel,
            &provider.id(),
            &waybill,
            &provider_ref,
            &label_url,
            &tracking_url,
            &p.payment_mode,
            &(p.cod_amount as i32),
            &p.pickup_name,
            &truth_label,
            &carrier,
            &(p.weight as i32),
            &l,
            &w,
            &h,
            &(p.value as i32),
            &charge,
            &p.box_cost.map(|c| c as i32),
            &p.box_id,
            &p.insured,
            &p.insurance.map(|c| c as i32),
        ],
    )
    .await?;
    if let Some(b) = text_of(result.get("bookingNote"))?.filter(|b| !b.is_empty()) {
        note(ctx, order, &b, None).await?;
    }
    // `noteAwbChanged`: a later step of the booking moved it to a new AWB (RapidShyp, #2503).
    if let Some(from) = text_of(result.get("awbChangedFrom"))?.filter(|f| !f.is_empty()) {
        note(ctx, order, &awb_changed_note(provider.label(), &from, &waybill), Some("system")).await?;
    }
    if result.get("pickupScheduled").and_then(Value::as_bool) == Some(true) {
        pickup_at_booking(ctx, provider.id(), id, &p.pickup_name).await?;
    }
    // `storeShippingLabel`: a label PDF the courier handed back (Blue Dart, DTDC), when it sent
    // no link, kept privately and linked by the shipment's id. A storage failure leaves the link
    // empty and the booking stands (TS catches it), as the AWB is real.
    let mut label_url = label_url;
    let link_given = result.get("labelUrl").is_some_and(|u| !u.is_null() && u != &json!(""));
    if let Some(doc) = result.get("labelDocument").filter(|d| !d.is_null() && !link_given) {
        if store_label(ctx, id, doc).await {
            let stored = format!("/api/shipments/{id}/label");
            exec_c(ctx, r#"update "shipment" set "label_url" = $1 where "shipment"."id" = $2"#, &[&stored, &id]).await?;
            label_url = Some(stored);
        }
    }
    // `fulfilRemainingLines` (planned in `prepare`): lines, parcel lines, stock, parcel status.
    exec_c(ctx, r#"select 1 from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    for (line, q) in p.pack_lines.iter().chain(p.gift_lines.iter()) {
        exec_c(ctx, r#"update "order_line" set "fulfilled_quantity" = $1 where "order_line"."id" = $2"#, &[q, line]).await?;
    }
    for (line, take) in &p.add_lines {
        exec_c(ctx, r#"update "order_line" set "fulfilled_quantity" = "order_line"."fulfilled_quantity" + $1 where "order_line"."id" = $2"#, &[take, line]).await?;
    }
    let mut parcels: Vec<Uuid> = Vec::new();
    for k in &p.pack {
        exec_c(ctx, r#"update "fulfillment_order_line" set "fulfilled_quantity" = "fulfillment_order_line"."fulfilled_quantity" + $1 where "fulfillment_order_line"."id" = $2"#, &[&k.take, &k.fol]).await?;
        super::kit_writes_orders7::ship_stock(ctx, k.variant, k.take, k.location).await?;
        if !parcels.contains(&k.parcel) {
            parcels.push(k.parcel);
        }
    }
    if !parcels.is_empty() {
        exec_c(
            ctx,
            r#"update "fulfillment_order" set "status" = case when not exists (
        select 1 from "fulfillment_order_line" l
        where l.fulfillment_order_id = "fulfillment_order"."id" and l.fulfilled_quantity < l.quantity
      ) then 'fulfilled' else "fulfillment_order"."status" end, "updated_at" = $1 where ("fulfillment_order"."id" = any($2) and "fulfillment_order"."status" <> 'cancelled')"#,
            &[&now(), &parcels],
        )
        .await?;
    }
    // `recordPackedSerials`, inside `fulfilParcelLines` / `fulfilRemainingLines`.
    super::courier_serials::record_packed(ctx, order, p.asked.scans.as_ref(), p.named).await?;
    super::order_recompute::recompute(ctx, order).await?;
    super::order_recompute::recompute(ctx, order).await?;
    if p.replaces_cancelled {
        super::kit_writes_c::outbox(ctx, "shipment.tracking_updated", json!({ "orderId": order.to_string(), "shipmentId": id.to_string() })).await?;
    }
    let _ = p.number;
    Ok(Booked { id, waybill, label_url })
}

/// `storeShippingLabel`: the PDF to `stores/<store>/private/shipping-labels/<shipment>.pdf` in
/// the store's document storage. False when it could not be kept (never an error, as in TS).
async fn store_label(ctx: &Ctx<'_>, shipment: Uuid, doc: &Value) -> bool {
    use base64::Engine;
    let Some(body) = doc.get("bodyBase64").and_then(Value::as_str).and_then(|b| base64::engine::general_purpose::STANDARD.decode(b).ok()) else { return false };
    let content_type = doc.get("contentType").and_then(Value::as_str).unwrap_or("application/pdf");
    let key = format!("stores/{}/private/shipping-labels/{shipment}.pdf", ctx.scope.member.store_id);
    match super::storage::provider_for(ctx).await {
        // `prepare` handed local storage back before the courier was asked.
        Ok(super::storage::Provider::Local { .. }) | Err(_) => false,
        Ok(storage) => storage.put(&key, &body, content_type).await.is_ok(),
    }
}

/// An order timeline line (`orderNote`).
async fn note(ctx: &Ctx<'_>, order: Uuid, body: &str, author: Option<&str>) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
        &[&ctx.scope.member.store_id, &order, &body, &author],
    )
    .await?;
    Ok(())
}

/// `recordPickupAtBooking`: the parcel joins today's courier pickup at its place (or starts one).
async fn pickup_at_booking(ctx: &Ctx<'_>, provider: &str, shipment: Uuid, place: &str) -> R<()> {
    let at = now();
    let day = super::askai_kit::day_key(at);
    let store = ctx.scope.member.store_id;
    let open = query_opt_c(
        ctx,
        r#"select "id" from "shipment_pickup" where ("shipment_pickup"."store_id" = $1 and "shipment_pickup"."provider" = $2 and "shipment_pickup"."status" = 'scheduled' and "shipment_pickup"."scheduled_for" = $3::text::date and "shipment_pickup"."pickup_location_name" = $4) limit 1"#,
        &[&store, &provider, &day, &place],
    )
    .await?;
    let pickup: Option<Uuid> = match open {
        Some(r) => {
            let id: Uuid = r.get(0);
            query_opt_c(
                ctx,
                r#"update "shipment_pickup" set "expected_package_count" = "shipment_pickup"."expected_package_count" + 1, "updated_at" = $1 where "shipment_pickup"."id" = $2 returning "id""#,
                &[&at, &id],
            )
            .await?
            .map(|r| r.get(0))
        }
        None => query_opt_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(
                r#"insert into "shipment_pickup" ("id", "store_id", "provider", "scheduled_for", "time_from", "expected_package_count", "pickup_location_name", "status") values ({NEW_ID_SQL}, $1, $2, $3::text::date, '', 1, $4, 'scheduled') returning "id""#
            ),
            &[&store, &provider, &day, &place],
        )
        .await?
        .map(|r| r.get(0)),
    };
    if let Some(pid) = pickup {
        exec_c(ctx, r#"update "shipment" set "pickup_id" = $1, "updated_at" = $2 where "shipment"."id" = $3"#, &[&pid, &at, &shipment]).await?;
    }
    Ok(())
}

// ---- The refusal kept after the rollback ----------------------------------------------------------

/// `refusalNote` + `refusalWriter`: for a courier's refusal, the timeline line and (for "no
/// tracking number") the 24-hour mark, as after-rollback work. `tried`: the caller's own service.
async fn keep_refusal(ctx: &Ctx<'_>, order: Uuid, err: &CourierErr, tried: &Asked) -> R<()> {
    after_rollback(refusal_work(ctx, order, err, tried).await?);
    Ok(())
}

/// What `refusalWriter` writes for a courier's refusal (nothing for any other error): the bulk
/// booking runs it in its own transaction, Create shipment after the rollback.
pub(super) async fn refusal_work(ctx: &Ctx<'_>, order: Uuid, err: &CourierErr, tried: &Asked) -> R<Vec<Stmt>> {
    let CourierErr::Courier { provider, message, status, reason, .. } = err else { return Ok(vec![]) };
    let (label, _) = cc::capabilities(ctx, provider).await?;
    let label = label.unwrap_or_else(|| provider.clone());
    let said = cc::describe_for_staff(err);
    let reason = reason.as_deref().map(js_trim).unwrap_or("").to_string();
    let answer = if !reason.is_empty() && !said.contains(&reason) { format!(" {label} answered: {reason}") } else { String::new() };
    let st = match status {
        Some(s) if *s != 0 => format!(" (HTTP {s})"),
        _ => String::new(),
    };
    let full = format!("Booking with {label} failed: {said}{answer}{st}");
    let units: Vec<u16> = full.encode_utf16().collect();
    let body = if units.len() > 2000 { String::from_utf16_lossy(&units[..2000]) } else { full };
    static NO_NUMBER: OnceLock<regex::Regex> = OnceLock::new();
    let re = NO_NUMBER.get_or_init(|| regex::Regex::new(r"(?i)awb\s*allocation\s*failed").expect("awb regex"));
    let no_number = re.is_match(&reason) || re.is_match(message);
    let store = ctx.scope.member.store_id;
    let mut work = vec![Stmt {
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        sql: format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body") values ({NEW_ID_SQL}, $1, $2, $3)"#),
        args: vec![Arg::Uuid(store), Arg::Uuid(order), Arg::Text(body)],
    }];
    if no_number {
        work.push(Stmt {
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            sql: format!(
                r#"insert into "courier_refusal" ("id", "store_id", "provider_id", "service_id", "service_label", "pincode", "reason") select {NEW_ID_SQL}, $1, $2, $3, $4, "address"."pincode", $5 from "order" inner join "address" on "address"."id" = "order"."shipping_address_id" where "order"."id" = $6 and "address"."pincode" <> '' limit 1"#
            ),
            args: vec![
                Arg::Uuid(store),
                Arg::Text(provider.clone()),
                Arg::Text(tried.service_id.clone().unwrap_or_default()),
                Arg::Text(tried.service_label.clone().unwrap_or_default()),
                Arg::Text(if reason.is_empty() { "No tracking number".into() } else { reason }),
                Arg::Uuid(order),
            ],
        });
    }
    Ok(work)
}

/// `createShipmentForOrder` for Create shipment (`bookShipment`): the shipment row, or the
/// refusal (`courierToRpc`) with its note kept after the rollback.
/// A live booking asked for again: `recordPackedSerials` with its parcel, then it is handed back.
pub(super) async fn record_on_live(ctx: &Ctx<'_>, order: Uuid, shipment: Uuid, scans: Option<&super::courier_serials::Scans>) -> R<()> {
    if scans.is_none() {
        return Ok(());
    }
    let fo: Option<Uuid> = query_opt_c(ctx, r#"select "fulfillment_order_id" from "shipment" where "shipment"."id" = $1"#, &[&shipment]).await?.and_then(|r| r.get(0));
    super::courier_serials::record_packed(ctx, order, scans, fo).await
}

pub(super) async fn create_for_order(ctx: &Ctx<'_>, provider: &dyn Courier, order: Uuid, asked: &Asked) -> R<V> {
    let plan = match prepare(ctx, provider, order, asked, false).await {
        Ok(p) => p,
        Err(Stop::Plain(m)) => return Err(back(format!("createShipment: {m} (a plain Error in TS)"))),
        Err(Stop::Out(o)) => return Err(o),
    };
    let p = match plan {
        Plan::Existing(id) => {
            record_on_live(ctx, order, id, asked.scans.as_ref()).await?;
            return super::kit::table_one(ctx, &SHIPMENT, r#"where "shipment"."id" = $1"#, &[&id]).await;
        }
        Plan::Book(p) => p,
    };
    match book(ctx, provider, &p).await {
        Ok(b) => seal(super::kit::table_one(ctx, &SHIPMENT, r#"where "shipment"."id" = $1"#, &[&b.id]).await),
        Err(Err(out)) => Err(out),
        Err(Ok(CourierErr::Port(why))) => Err(back(why)),
        Err(Ok(e @ CourierErr::Courier { .. })) => {
            keep_refusal(ctx, order, &e, asked).await?;
            Err(cc::to_rpc(e))
        }
        Err(Ok(CourierErr::Plain(m))) => Err(internal(&m)),
    }
}

// ---- shipments.bulkBook, the plain path -------------------------------------------------------------

/// `shipments.bulkBook` when it reaches `bulkCreateShipments` (one courier on, nothing picked
/// per order, no Delivery options app, no checkout courier pick, no imported order). Any other
/// input hands back before anything is done.
pub async fn shipments_bulk_book(ctx: &Ctx<'_>, i: super::In) -> R<V> {
    let input = i.raw().clone();
    let Value::Object(m) = &input else { return Err(back("bulkBook: input")) };
    // Per-order picks (the bulk drawer's): courier_bulk.rs.
    if m.keys().any(|k| !matches!(k.as_str(), "orderIds" | "weightGrams" | "dimensionsCm" | "insured")) {
        return super::courier_bulk::bulk_book(ctx, i).await;
    }
    let ids_in = m.get("orderIds").and_then(Value::as_array).ok_or_else(|| back("bulkBook: orderIds"))?;
    if ids_in.is_empty() || ids_in.len() > 200 {
        return Err(back("bulkBook: orderIds size (zod)"));
    }
    let mut ids: Vec<Uuid> = Vec::new();
    for v in ids_in {
        let s = v.as_str().ok_or_else(|| back("bulkBook: orderIds"))?;
        let ok = s.len() == 36 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'-');
        let u = Uuid::parse_str(s).ok().filter(|_| ok && s.as_bytes()[14].is_ascii_digit() && matches!(s.as_bytes()[14], b'1'..=b'8') && matches!(s.as_bytes()[19], b'8' | b'9' | b'a' | b'b'));
        let u = u.ok_or_else(|| back("bulkBook: orderId not a plain lower-case uuid"))?;
        if ids.contains(&u) {
            return Err(back("bulkBook: an order named twice"));
        }
        ids.push(u);
    }
    let weight = match m.get("weightGrams") {
        None => None,
        Some(v) => Some(v.as_i64().filter(|w| *w >= 1).ok_or_else(|| back("bulkBook: weightGrams (zod)"))?),
    };
    let dimensions = match m.get("dimensionsCm") {
        None => None,
        Some(d) => {
            let n = |k: &str| d.get(k).and_then(Value::as_f64).filter(|x| *x >= 1.0);
            match (n("length"), n("width"), n("height")) {
                (Some(l), Some(w), Some(h)) => Some((l, w, h)),
                _ => return Err(back("bulkBook: dimensionsCm (zod)")),
            }
        }
    };
    let insured = match m.get("insured") {
        None => None,
        Some(v) => Some(v.as_bool().ok_or_else(|| back("bulkBook: insured (zod)"))?),
    };
    // `takeOverImportedForBooking`: imported orders are taken over first (not in api-rs).
    let imported = query_opt_c(ctx, r#"select 1 from "order" where ("order"."id" = any($1) and "order"."imported_from" is not null) limit 1"#, &[&ids]).await?;
    if imported.is_some() {
        return Err(back("bulkBook: an imported order (taken over first)"));
    }
    if super::kit::installed(ctx).await?.iter().any(|a| a == "delivery-options") {
        return super::courier_bulk::bulk_book(ctx, i).await;
    }
    let providers = cc::providers(ctx, true).await?;
    // `loadOrderShippingContexts` (orders with an address): a checkout courier pick books per order.
    let picked = query_opt_c(
        ctx,
        r#"select 1 from "order" inner join "address" on "address"."id" = "order"."shipping_address_id" where ("order"."id" = any($1) and coalesce(jsonb_typeof("order"."shipping"->'courier'), 'null') not in ('null')) limit 1"#,
        &[&ids],
    )
    .await?;
    if !providers.is_empty() && (providers.len() != 1 || picked.is_some()) {
        return super::courier_bulk::bulk_book(ctx, i).await;
    }
    let asked = Asked { weight_grams: weight, dimensions, insured, ..Asked::default() };
    // Every hand-back is decided before the rate budget is spent and before any courier is asked.
    let mut plans: Vec<(Uuid, Result<Plan, String>)> = Vec::new();
    if let Some(provider) = providers.first() {
        for id in &ids {
            let plan = match prepare(ctx, provider.as_ref(), *id, &asked, true).await {
                Ok(p) => Ok(p),
                Err(Stop::Plain(msg)) => Err(msg),
                Err(Stop::Out(Out::Err(e))) if e.code != "INTERNAL_SERVER_ERROR" => Err(e.message.clone()),
                Err(Stop::Out(o)) => return Err(o),
            };
            plans.push((*id, plan));
        }
    }
    super::heavy::heavy(ctx, "bulk").await?;
    let Some(provider) = providers.first() else {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Connect a courier in Apps, or switch one on, first.")));
    };
    let mut results: Vec<V> = Vec::new();
    let mut asked_any = false;
    for (id, plan) in plans {
        let fail = |msg: String| V::obj().set("orderId", id.to_string()).set("ok", false).set("error", msg).build();
        let p = match plan {
            Err(msg) => {
                results.push(fail(msg));
                continue;
            }
            Ok(Plan::Existing(sid)) => {
                let row = query_opt_c(ctx, r#"select "waybill", "label_url" from "shipment" where "shipment"."id" = $1"#, &[&sid]).await?.ok_or_else(|| internal("existing shipment"))?;
                results.push(ok_result(id, sid, row.get(0), row.get(1)));
                continue;
            }
            Ok(Plan::Book(p)) => p,
        };
        match book(ctx, provider.as_ref(), &p).await {
            Ok(b) => {
                asked_any = true;
                results.push(ok_result(id, b.id, b.waybill, b.label_url));
            }
            Err(Err(out)) => return Err(out),
            Err(Ok(CourierErr::Port(why))) if !asked_any => return Err(back(why)),
            Err(Ok(e)) => {
                asked_any = true;
                let msg = match e {
                    CourierErr::Courier { message, .. } => message,
                    CourierErr::Plain(m) => m,
                    CourierErr::Port(why) => format!("This booking could not be finished here ({why}). Book this order on its own."),
                };
                results.push(fail(msg));
            }
        }
    }
    let out = V::A(results);
    super::writes::record_change(ctx, "shipments.bulkBook", &i, &out).await;
    Ok(out)
}

fn ok_result(order: Uuid, shipment: Uuid, waybill: String, label_url: Option<String>) -> V {
    V::obj()
        .set("orderId", order.to_string())
        .set("ok", true)
        .set("shipmentId", shipment.to_string())
        .set("waybill", waybill)
        .set("labelUrl", label_url.map_or(V::Null, V::S))
        .build()
}
