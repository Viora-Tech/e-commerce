//! `orders.profit`: one order's profit (core order/profit-service.ts `orderProfit`:
//! profitFacts + orderParcelCosts + computeOrderProfit, order/profit.ts PROFIT_FORMULA,
//! profit-estimates.ts PARCEL_COSTS, profit-gst.ts estimatedGst). Keep in step with those.
//!
//! Amounts are JS numbers (f64): settings and the order's shipping snapshot are JSON, and the
//! rounding is `Math.round` (half up, toward +∞).
use super::shipping_settings::parse_shipping_settings;
use super::zodish::{J, Z};
use super::{query_c, query_opt_c, In, Out, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Duration, Utc};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// JS `Math.round`.
fn round(x: f64) -> f64 {
    (x + 0.5).floor()
}
fn num(x: f64) -> V {
    if x.fract() == 0.0 && x.abs() < 9.0e15 {
        V::I(x as i64)
    } else {
        V::F(x)
    }
}

// ------------------------------------------------------------------ settings

const METHOD_RATE_IDS: &[&str] =
    &["upi", "rupay_debit", "debit_card", "credit_card", "international_card", "corporate_card", "netbanking", "wallet", "emi", "pay_later"];
const GATEWAY_RATE_IDS: &[&str] = &[
    "upi", "rupay_debit", "debit_card", "credit_card", "international_card", "corporate_card", "netbanking", "wallet", "emi", "pay_later", "all",
];
const FEE_TABLE_GATEWAYS: &[&str] = &["razorpay", "cashfree", "phonepe", "snapmint", "velocity"];
const METHOD_RATE_GATEWAYS: &[&str] = &["razorpay", "razorpay_upi", "cashfree"];
const FEE_FREE_METHODS: &[&str] = &["gift_card", "store_credit", "manual"];

fn fee_rate_z() -> Z {
    Z::obj(vec![
        ("percentBps", Z::int(0.0, 10_000.0).def(|| J::Num(0.0))),
        ("fixedPaise", Z::int(0.0, 1_000_000.0).def(|| J::Num(0.0))),
    ])
}
fn pct(bps: f64) -> J {
    let mut o = J::obj();
    o.set("percentBps", J::Num(bps));
    o.set("fixedPaise", J::Num(0.0));
    o
}
fn standard_method_fees() -> J {
    let mut o = J::obj();
    for (k, b) in [
        ("upi", 200.0),
        ("rupay_debit", 200.0),
        ("debit_card", 200.0),
        ("credit_card", 200.0),
        ("international_card", 300.0),
        ("corporate_card", 215.0),
        ("netbanking", 200.0),
        ("wallet", 200.0),
        ("emi", 200.0),
        ("pay_later", 200.0),
    ] {
        o.set(k, pct(b));
    }
    o
}
fn profit_costs_z() -> Z {
    Z::obj(vec![
        ("methodFees", Z::PRec(METHOD_RATE_IDS, Box::new(fee_rate_z())).def(standard_method_fees)),
        ("gatewayMethodFees", Z::Rec(Box::new(Z::str(1, 40)), Box::new(Z::PRec(GATEWAY_RATE_IDS, Box::new(fee_rate_z())))).def(J::obj)),
        ("gatewayFees", Z::Rec(Box::new(Z::str(1, 40)), Box::new(fee_rate_z())).def(J::obj)),
        ("codFee", fee_rate_z().nullable().def(|| J::Null)),
        ("defaultDeliveryPaise", Z::int(0.0, 1_000_000.0).def(|| J::Num(10_000.0))),
        ("messagePerShipmentPaise", Z::int(0.0, 100_000.0).def(|| J::Num(700.0))),
    ])
}

/// `appSettingsOf(parseAppsSettings(apps), 'core')` when it passes CoreEntrySchema (an object).
fn core_entry(apps: Option<&Value>) -> Option<&serde_json::Map<String, Value>> {
    let Some(Value::Object(a)) = apps else { return None };
    match a.get("installed") {
        None => {}
        Some(Value::Array(xs)) if xs.iter().all(|x| x.as_str().map(|s| !s.is_empty()).unwrap_or(false)) => {}
        Some(_) => return None,
    }
    let Some(Value::Object(settings)) = a.get("settings") else { return None };
    match settings.get("core") {
        Some(Value::Object(core)) => Some(core),
        _ => None,
    }
}

#[derive(Clone, Copy)]
struct Rate {
    bps: f64,
    fixed: f64,
}
fn rate_of(j: Option<&J>) -> Option<Rate> {
    let j = j?;
    if matches!(j, J::Null) {
        return None;
    }
    Some(Rate { bps: j.get("percentBps")?.as_f64()?, fixed: j.get("fixedPaise")?.as_f64()? })
}

struct Costs {
    j: J,
    default_delivery: f64,
    message_per_shipment: f64,
}
/// `parseProfitCosts(store.apps)`.
fn parse_profit_costs(apps: Option<&Value>) -> Costs {
    let z = profit_costs_z();
    let raw = match core_entry(apps).and_then(|c| c.get("profit")) {
        None | Some(Value::Null) => J::obj(),
        Some(v) => J::from_value(v),
    };
    let j = z
        .parse(Some(&raw))
        .ok()
        .flatten()
        .unwrap_or_else(|| z.parse(Some(&J::obj())).ok().flatten().unwrap_or_else(J::obj));
    let default_delivery = j.get("defaultDeliveryPaise").and_then(J::as_f64).unwrap_or(10_000.0);
    let message_per_shipment = j.get("messagePerShipmentPaise").and_then(J::as_f64).unwrap_or(700.0);
    Costs { j, default_delivery, message_per_shipment }
}

// ------------------------------------------------------------------ payments

struct Method {
    kind: String,
    card_type: Option<String>,
    network: Option<String>,
    international: bool,
    corporate: bool,
}
/// `parseMethodDetail`: PaymentMethodDetailSchema or null.
fn parse_method(raw: Option<&Value>) -> Option<Method> {
    let z = Z::obj(vec![
        ("kind", Z::Enum(&["upi", "card", "netbanking", "wallet", "emi", "cardless_emi", "paylater", "other"])),
        ("cardType", Z::Enum(&["credit", "debit", "prepaid"]).opt()),
        ("network", Z::str(0, 40).opt()),
        ("international", Z::Bool.opt()),
        ("corporate", Z::Bool.opt()),
        ("provider", Z::str(0, 120).opt()),
    ]);
    let j = J::from_value(raw?);
    let p = z.parse(Some(&j)).ok().flatten()?;
    let s = |k: &str| p.get(k).and_then(J::as_str).map(String::from);
    let b = |k: &str| matches!(p.get(k), Some(J::Bool(true)));
    Some(Method { kind: s("kind")?, card_type: s("cardType"), network: s("network"), international: b("international"), corporate: b("corporate") })
}
fn method_rate_id(m: Option<&Method>) -> Option<&'static str> {
    let m = m?;
    Some(match m.kind.as_str() {
        "upi" => "upi",
        "netbanking" => "netbanking",
        "wallet" => "wallet",
        "emi" | "cardless_emi" => "emi",
        "paylater" => "pay_later",
        "card" => {
            let net = m.network.as_deref();
            let ct = m.card_type.as_deref();
            if m.international {
                "international_card"
            } else if m.corporate || net == Some("amex") || net == Some("diners") {
                "corporate_card"
            } else if ct == Some("debit") || ct == Some("prepaid") {
                if net == Some("rupay") && ct == Some("debit") {
                    "rupay_debit"
                } else {
                    "debit_card"
                }
            } else if ct == Some("credit") {
                "credit_card"
            } else {
                return None;
            }
        }
        _ => return None,
    })
}

struct Pay {
    provider: String,
    amount: f64,
    fee: Option<f64>,
    fee_tax: Option<f64>,
    method: Option<Method>,
    currency: String,
    settled: Option<f64>,
}
impl Pay {
    fn foreign(&self) -> bool {
        !self.currency.is_empty() && self.currency.to_uppercase() != "INR"
    }
    fn settled_base(&self) -> (f64, bool) {
        if !self.foreign() {
            return (self.amount, false);
        }
        match self.settled {
            Some(s) if s > 0.0 => (s, false),
            _ => (self.amount, true),
        }
    }
    fn fee_free(&self) -> bool {
        FEE_FREE_METHODS.contains(&self.provider.as_str())
    }
}
fn fee_table_of(provider: &str) -> Option<&str> {
    let id = if provider == "razorpay_upi" { "razorpay" } else { provider };
    FEE_TABLE_GATEWAYS.contains(&id).then_some(id)
}
fn gateway_method_rate(p: &Pay, costs: &J) -> Option<Rate> {
    let foreign = p.foreign();
    let method_id = method_rate_id(p.method.as_ref());
    let table = fee_table_of(&p.provider).and_then(|t| costs.get("gatewayMethodFees").and_then(|g| g.get(t)));
    if let Some(table) = table {
        return rate_of(table.get("all"))
            .or_else(|| if foreign { rate_of(table.get("international_card")) } else { None })
            .or_else(|| method_id.and_then(|m| rate_of(table.get(m))));
    }
    let mf = costs.get("methodFees");
    let mfr = |k: &str| rate_of(mf.and_then(|m| m.get(k)));
    let method_gw = METHOD_RATE_GATEWAYS.contains(&p.provider.as_str());
    if foreign && method_gw {
        return mfr("international_card").or_else(|| method_id.and_then(mfr));
    }
    if !method_gw {
        return None;
    }
    method_id.and_then(mfr)
}
fn fee_on(amount: f64, r: Rate) -> f64 {
    if amount <= 0.0 {
        return 0.0;
    }
    round(amount * r.bps / 10_000.0) + r.fixed
}
/// `paymentFee` → (paise, source).
fn payment_fee(p: &Pay, costs: &J, claimable: bool) -> (f64, &'static str) {
    if p.fee_free() || p.amount <= 0.0 {
        return (0.0, "none");
    }
    if let Some(f) = p.fee {
        let fee = f.max(0.0);
        let tax = fee.min(p.fee_tax.unwrap_or(0.0).max(0.0));
        return (if claimable { fee - tax } else { fee }, "actual");
    }
    let rate = if p.provider == "cod" {
        rate_of(costs.get("codFee"))
    } else {
        gateway_method_rate(p, costs).or_else(|| rate_of(costs.get("gatewayFees").and_then(|g| g.get(&p.provider))))
    };
    let Some(rate) = rate else { return (0.0, "missing") };
    let before = fee_on(p.settled_base().0, rate);
    let gst = round(before * 1_800.0 / 10_000.0);
    (if claimable { before } else { before + gst }, "rate")
}
fn conversion_difference(p: &Pay) -> f64 {
    if p.fee_free() || p.amount <= 0.0 {
        return 0.0;
    }
    let (base, est) = p.settled_base();
    if est || !p.foreign() {
        0.0
    } else {
        p.amount - base
    }
}

// ------------------------------------------------------------------ parcels

/// JS value of a JSON field, for the shipping snapshot (read as TS reads it, untyped).
fn jget<'a>(v: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    match v {
        Some(Value::Object(m)) => m.get(k),
        _ => None,
    }
}
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|x| x != 0.0 && !x.is_nan()).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty(),
        _ => true,
    }
}
/// `positive(paise)`: a number above 0, else null; anything else in the snapshot → hand back.
fn positive(v: Option<&Value>) -> R<Option<f64>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => Ok(n.as_f64().filter(|x| *x > 0.0)),
        Some(_) => Err(Out::Fallback("profit: odd courier quote in the shipping snapshot".into())),
    }
}
fn array<'a>(v: Option<&'a Value>) -> R<Option<&'a Vec<Value>>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(a)) => Ok(Some(a)),
        Some(_) => Err(Out::Fallback("profit: odd parcels in the shipping snapshot".into())),
    }
}
fn str_eq(v: Option<&Value>, s: &str) -> bool {
    matches!(v, Some(Value::String(x)) if x == s)
}

fn late_quote_of(late: &Value, parcel: Option<&str>, count: usize) -> R<Option<f64>> {
    if count <= 1 {
        return positive(late.get("courierCostPaise"));
    }
    let Some(parcels) = array(late.get("parcels"))? else { return Ok(None) };
    let mut sum = 0.0;
    for p in parcels.iter().filter(|p| parcel.is_some_and(|id| str_eq(p.get("fulfillmentOrderId"), id))) {
        match p.get("courierCostPaise") {
            None | Some(Value::Null) => {}
            Some(Value::Number(n)) => sum += n.as_f64().unwrap_or(0.0),
            Some(_) => return Err(Out::Fallback("profit: odd late quote".into())),
        }
    }
    Ok(if sum > 0.0 { Some(sum) } else { None })
}
fn quote_for(ship: Option<&Value>, parcel: Option<&str>, count: usize) -> R<Option<f64>> {
    let delivery = jget(ship, "delivery");
    if !truthy(delivery) {
        return Ok(None);
    }
    let d = delivery.unwrap();
    if !truthy(d.get("route")) && truthy(d.get("lateQuote")) {
        return late_quote_of(&d["lateQuote"], parcel, count);
    }
    if let Some(ps) = array(d.get("parcels"))? {
        if !ps.is_empty() {
            let Some(id) = parcel else { return Ok(None) };
            return positive(ps.iter().find(|r| str_eq(r.get("fulfillmentOrderId"), id)).and_then(|r| r.get("courierCostPaise")));
        }
    }
    if count <= 1 {
        positive(d.get("courierCostPaise"))
    } else {
        Ok(None)
    }
}
/// `courierPickFor` → (quote, provider).
fn courier_pick(ship: Option<&Value>, count: usize) -> R<Option<(Option<f64>, Option<String>)>> {
    let pick = jget(ship, "courier");
    if !truthy(pick) || truthy(jget(ship, "delivery")) || count > 1 {
        return Ok(None);
    }
    let p = pick.unwrap();
    let app = match p.get("appId") {
        Some(Value::String(s)) => Some(s.clone()),
        None | Some(Value::Null) => None,
        Some(_) => return Err(Out::Fallback("profit: odd courier pick".into())),
    };
    Ok(Some((positive(p.get("courierCostPaise"))?, app)))
}
fn parcel_quote(ship: Option<&Value>, parcel: Option<&str>, count: usize) -> R<(Option<f64>, Option<String>)> {
    Ok(match courier_pick(ship, count)? {
        Some(x) => x,
        None => (quote_for(ship, parcel, count)?, None),
    })
}

struct Sh {
    parcel: Option<uuid::Uuid>,
    provider: String,
    cancelled: bool,
    charge: Option<f64>,
    packing: Option<f64>,
    insurance: Option<f64>,
    created: DateTime<Utc>,
}
struct Ctx2<'a> {
    order_cancelled: bool,
    ships_to_address: bool,
    state: Option<String>,
    country: Option<String>,
    default_courier: Option<String>,
    rates: &'a HashMap<String, f64>,
    default_delivery: f64,
}
#[derive(Default)]
struct ParcelCost {
    packing: f64,
    packing_estimated: bool,
    packing_missing: bool,
    courier: f64,
    courier_estimated: bool,
    insurance: f64,
    live: f64,
    default_abroad: bool,
}
fn abroad(c: Option<&str>) -> bool {
    c.map(|x| x.trim()).is_some_and(|x| !x.is_empty() && x.to_uppercase() != "IN")
}
fn country_key(courier: &str, country: &str) -> String {
    format!("{courier}|@{}", country.to_uppercase())
}
fn insurance_before_gst(p: Option<f64>) -> f64 {
    match p {
        Some(x) if x > 0.0 => round(x * 10_000.0 / 11_800.0),
        _ => 0.0,
    }
}
fn parcel_cost(
    shippable: bool,
    cancelled: bool,
    box_cost: Option<f64>,
    shipments: &[&Sh],
    quote: Option<f64>,
    quote_provider: Option<&str>,
    ctx: &Ctx2,
) -> Option<ParcelCost> {
    let booked = !shipments.is_empty();
    let eligible = shippable && !cancelled && ctx.ships_to_address && !ctx.order_cancelled;
    if !booked && !eligible {
        return None;
    }
    let snapshot = shipments.iter().rev().find_map(|s| s.packing);
    let mut c = ParcelCost {
        packing: snapshot.or(box_cost).unwrap_or(0.0),
        packing_estimated: snapshot.is_none() && box_cost.is_some(),
        packing_missing: snapshot.is_none() && box_cost.is_none(),
        ..Default::default()
    };
    let live: Vec<&&Sh> = shipments.iter().filter(|s| !s.cancelled).collect();
    c.insurance = live.iter().map(|s| insurance_before_gst(s.insurance)).sum();
    let is_abroad = abroad(ctx.country.as_deref());
    let quote = quote.filter(|q| *q > 0.0);
    let mut default_abroad = false;
    let mut estimate = |courier: Option<&str>| -> f64 {
        if !is_abroad {
            if let Some(st) = &ctx.state {
                if let Some(f) = ctx.rates.get(&format!("{}|{}", courier.unwrap_or("*"), st.to_uppercase())) {
                    return *f;
                }
            }
            return ctx.default_delivery;
        }
        let country = ctx.country.as_deref().unwrap_or("").trim().to_string();
        let mut keys = vec![];
        if let Some(cr) = courier {
            keys.push(country_key(cr, &country));
        }
        keys.push(country_key("*", &country));
        if let Some(cr) = courier {
            keys.push(country_key(cr, "*"));
        }
        keys.push(country_key("*", "*"));
        for k in keys {
            if let Some(f) = ctx.rates.get(&k) {
                return *f;
            }
        }
        default_abroad = true;
        ctx.default_delivery
    };
    if !live.is_empty() {
        for s in &live {
            match s.charge {
                Some(ch) => c.courier += ch.max(0.0),
                None => {
                    c.courier += match (quote, quote_provider) {
                        (Some(q), Some(qp)) if !qp.is_empty() && s.provider == qp => q,
                        _ => estimate(Some(&s.provider)),
                    };
                    c.courier_estimated = true;
                }
            }
        }
    } else if eligible {
        c.courier = match quote {
            Some(q) => q,
            None => estimate(if is_abroad { quote_provider } else { ctx.default_courier.as_deref() }),
        };
        c.courier_estimated = true;
    }
    c.live = live.len() as f64;
    c.default_abroad = default_abroad;
    Some(c)
}

struct BoxP {
    id: String,
    is_default: bool,
    volume: f64,
    cost: Option<f64>,
}
/// `parcelBoxPreset(picked, boxPresets)?.costPaise ?? null`.
fn box_cost(picked: &[(f64, Option<String>)], boxes: &[BoxP]) -> Option<f64> {
    let ids: HashSet<&Option<String>> = picked.iter().filter(|(q, _)| *q > 0.0).map(|(_, b)| b).collect();
    let mut big: Option<&BoxP> = None;
    for b in boxes.iter().filter(|b| ids.contains(&Some(b.id.clone()))) {
        if big.is_none_or(|g| b.volume > g.volume) {
            big = Some(b);
        }
    }
    big.or_else(|| boxes.iter().find(|b| b.is_default)).or_else(|| boxes.first()).and_then(|b| b.cost)
}

// ------------------------------------------------------------------ the call

struct Line {
    id: uuid::Uuid,
    quantity: f64,
    fulfilled: f64,
    unit: f64,
    cost: Option<f64>,
    cost_estimated: bool,
    gift: bool,
    line_gst: Option<f64>,
    taxable: Option<bool>,
    product_gst: Option<f64>,
    box_id: Option<String>,
}

/// The store's side of the profit maths, read once per call: cost settings, box presets, the
/// default courier, recent courier charges (`deliveryRatesFor`), fee GST and GST rates.
pub(super) struct StoreProfit {
    costs: Costs,
    boxes: Vec<BoxP>,
    default_courier: Option<String>,
    rates: HashMap<String, f64>,
    claimable: bool,
    /// `storeGstRates`: (rate %, composition), for orders saved without GST.
    gst: (f64, bool),
}

pub(super) async fn store_profit(ctx: &Ctx<'_>) -> R<StoreProfit> {
    let store_id = ctx.scope.member.store_id;
    let store = query_opt_c(ctx, r#"select "apps", "shipping", "gst_rate_percent", "gstin" from "store" where "store"."id" = $1"#, &[&store_id]).await?;
    let (apps, store_shipping, store_rate, gstin): (Option<Value>, Option<Value>, Option<i32>, Option<String>) = match &store {
        Some(r) => (r.get(0), r.get(1), r.get(2), r.get(3)),
        None => (None, None, None, None),
    };
    let settings = parse_shipping_settings(store_shipping.as_ref());
    let costs = parse_profit_costs(apps.as_ref());
    let boxes: Vec<BoxP> = match settings.get("boxPresets") {
        Some(J::Arr(a)) => a
            .iter()
            .map(|b| {
                let f = |k: &str| b.get(k).and_then(J::as_f64).unwrap_or(0.0);
                BoxP {
                    id: b.get("id").and_then(J::as_str).unwrap_or("").to_string(),
                    is_default: matches!(b.get("isDefault"), Some(J::Bool(true))),
                    volume: f("lengthCm") * f("widthCm") * f("heightCm"),
                    cost: b.get("costPaise").and_then(J::as_f64),
                }
            })
            .collect(),
        _ => vec![],
    };
    let default_courier = match settings.get("enabled") {
        Some(J::Arr(a)) => a.first().and_then(J::as_str).map(String::from),
        _ => None,
    };
    // deliveryRatesFor: the highest real charge per courier and state (abroad: country), 60 days.
    let since = Utc::now() - Duration::days(60);
    let mut rates: HashMap<String, f64> = HashMap::new();
    for r in query_c(
        ctx,
        r#"select "shipment"."provider", "address"."state_code", "address"."country", max("shipment"."courier_charge_paise")::int from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" inner join "address" on "address"."id" = "order"."shipping_address_id" where ("shipment"."courier_charge_paise" is not null and "shipment"."status" <> 'cancelled' and "shipment"."created_at" >= $1) group by "shipment"."provider", "address"."state_code", "address"."country""#,
        &[&since],
    )
    .await?
    .iter()
    {
        let provider: String = r.get(0);
        let st: Option<String> = r.get(1);
        let co: Option<String> = r.get(2);
        let paise = r.get::<_, Option<i32>>(3).unwrap_or(0) as f64;
        if paise <= 0.0 {
            continue;
        }
        let mut keep = |k: String| {
            let e = rates.entry(k).or_insert(0.0);
            *e = e.max(paise);
        };
        if abroad(co.as_deref()) {
            let c = co.as_deref().unwrap().trim();
            keep(country_key(&provider, c));
            keep(country_key("*", c));
            keep(country_key(&provider, "*"));
            keep(country_key("*", "*"));
            continue;
        }
        let Some(st) = st.filter(|s| !s.is_empty()) else { continue };
        keep(format!("{provider}|{}", st.to_uppercase()));
        keep(format!("*|{}", st.to_uppercase()));
    }
    // feeGstClaimable.
    let regs: Vec<Option<String>> = query_c(
        ctx,
        r#"select "registration_type" from "gst_registration" where ("gst_registration"."store_id" = $1 and "gst_registration"."cancelled_at" is null)"#,
        &[&store_id],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    let claimable = if regs.is_empty() { gstin.is_some_and(|g| !g.is_empty()) } else { regs.iter().any(|t| t.as_deref() == Some("regular")) };
    let gst = match &store {
        Some(_) => (store_rate.unwrap_or(18) as f64, super::products::tax_composition(apps.as_ref())),
        None => (18.0, false),
    };
    Ok(StoreProfit { costs, boxes, default_courier, rates, claimable, gst })
}

/// One line of `profitFacts` (what the profit reports read).
pub(super) struct FactLine {
    pub(super) variant_id: Option<uuid::Uuid>,
    pub(super) quantity: f64,
    /// `unitsBackInStock`.
    pub(super) restocked: f64,
    pub(super) cost: Option<f64>,
    pub(super) gift: bool,
    pub(super) gross: f64,
}

/// `computeOrderProfit`'s answer.
pub(super) struct OrderProfit {
    pub(super) net: f64,
    pub(super) carried: f64,
    pub(super) supplier: f64,
    pub(super) goods: f64,
    pub(super) packing: f64,
    pub(super) courier: f64,
    pub(super) messages: f64,
    pub(super) insurance: f64,
    pub(super) fees: f64,
    pub(super) conversion: f64,
    pub(super) rto: f64,
    pub(super) profit: f64,
    pub(super) estimated: bool,
    fee_source: V,
    flags: V,
    /// The flags the replacement card reads (`combineReplacementProfit`), plus `liveShipments`
    /// and what `estimated` would be with no parcels.
    pub(super) bits: ProfitBits,
}

#[derive(Clone, Copy)]
pub(super) struct ProfitBits {
    pub(super) cost_missing: bool,
    pub(super) packing_missing: bool,
    pub(super) fee_missing: bool,
    pub(super) gst_estimated: bool,
    pub(super) live: f64,
    pub(super) estimated_without_parcels: bool,
}

/// An order's facts and its profit.
pub(super) struct Profited {
    pub(super) id: uuid::Uuid,
    pub(super) placed_at: Option<DateTime<Utc>>,
    /// `countsAsNewOrder`: a placed order of its own (not mostly carried over from another).
    pub(super) own_sale: bool,
    pub(super) lines: Vec<FactLine>,
    pub(super) p: OrderProfit,
}

fn i32f(r: &tokio_postgres::Row, i: usize) -> Option<f64> {
    r.get::<_, Option<i32>>(i).map(|x| x as f64)
}

/// `profitFacts` + `computeOrderProfit` for these orders, read in batches of 500 like TS; an id
/// with no order is left out. Answers in the order of `ids`.
pub(super) async fn profits_of(ctx: &Ctx<'_>, sp: &StoreProfit, ids: &[uuid::Uuid]) -> R<Vec<Profited>> {
    let mut out = vec![];
    for chunk in ids.chunks(500) {
        out.extend(profits_chunk(ctx, sp, chunk).await?);
    }
    Ok(out)
}

async fn profits_chunk(ctx: &Ctx<'_>, sp: &StoreProfit, ids: &[uuid::Uuid]) -> R<Vec<Profited>> {
    let ids: Vec<uuid::Uuid> = ids.to_vec();
    struct O {
        status: String,
        ship_addr: Option<uuid::Uuid>,
        shipping: Option<Value>,
        placed_at: Option<DateTime<Utc>>,
        total: f64,
        tax: f64,
        regime: String,
        payment_status: String,
        fulfillment: String,
        carried: Option<i32>,
        supplier: Option<i32>,
        imported_refund: Option<i32>,
    }
    let mut orders: HashMap<uuid::Uuid, O> = HashMap::new();
    for o in query_c(
        ctx,
        r#"select "order"."id", "order"."status", "order"."shipping_address_id", "order"."shipping", "order"."placed_at", "order"."total_paise", "order"."tax_paise", "order"."tax_regime", "order"."payment_status", "order"."fulfillment_status", "order"."carried_over_paise", "order_replacement"."supplier_credit_paise", ("order"."import_meta" ->> 'refundedPaise')::int from "order" left join "order_replacement" on "order_replacement"."order_id" = "order"."id" where "order"."id" = any($1)"#,
        &[&ids],
    )
    .await?
    .iter()
    {
        orders.insert(
            o.get(0),
            O {
                status: o.get(1),
                ship_addr: o.get(2),
                shipping: o.get(3),
                placed_at: o.get(4),
                total: o.get::<_, i32>(5) as f64,
                tax: o.get::<_, i32>(6) as f64,
                regime: o.get(7),
                payment_status: o.get(8),
                fulfillment: o.get(9),
                carried: o.get(10),
                supplier: o.get(11),
                imported_refund: o.get(12),
            },
        );
    }
    let mut lines_of: HashMap<uuid::Uuid, Vec<Line>> = HashMap::new();
    let mut variant_of: HashMap<uuid::Uuid, Option<uuid::Uuid>> = HashMap::new();
    for r in query_c(
        ctx,
        r#"select "order_line"."id", "order_line"."quantity", "order_line"."fulfilled_quantity", "order_line"."unit_price_paise", "order_line"."cost_at_sale_paise", "order_line"."cost_estimated", "order_line"."gift_card", "order_line"."gst_rate_percent", "variant"."taxable", coalesce("variant"."gst_rate_percent", "product"."gst_rate_percent"), "variant"."box_preset_id"::text, "order_line"."order_id", "order_line"."variant_id" from "order_line" left join "variant" on "variant"."id" = "order_line"."variant_id" left join "product" on "product"."id" = "variant"."product_id" where "order_line"."order_id" = any($1)"#,
        &[&ids],
    )
    .await?
    .iter()
    {
        let id: uuid::Uuid = r.get(0);
        variant_of.insert(id, r.get(12));
        lines_of.entry(r.get(11)).or_default().push(Line {
            id,
            quantity: r.get::<_, i32>(1) as f64,
            fulfilled: r.get::<_, i32>(2) as f64,
            unit: r.get::<_, i32>(3) as f64,
            cost: i32f(r, 4),
            cost_estimated: r.get(5),
            gift: r.get(6),
            line_gst: i32f(r, 7),
            taxable: r.get(8),
            product_gst: i32f(r, 9),
            box_id: r.get(10),
        });
    }
    let restocked: HashMap<uuid::Uuid, f64> = query_c(
        ctx,
        r#"select "return_request_line"."order_line_id", sum("return_request_line"."restocked_quantity")::int from "return_request_line" inner join "return_request" on "return_request"."id" = "return_request_line"."return_request_id" where "return_request"."order_id" = any($1) group by "return_request_line"."order_line_id""#,
        &[&ids],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get::<_, Option<i32>>(1).unwrap_or(0) as f64))
    .collect();
    let refunded_of: HashMap<uuid::Uuid, f64> = query_c(
        ctx,
        r#"select "refund"."order_id", sum("amount_paise")::int from "refund" where ("refund"."order_id" = any($1) and "refund"."status" <> 'failed') group by "refund"."order_id""#,
        &[&ids],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get::<_, Option<i32>>(1).unwrap_or(0) as f64))
    .collect();
    let mut ships_of: HashMap<uuid::Uuid, Vec<Sh>> = HashMap::new();
    for r in query_c(
        ctx,
        r#"select "fulfillment_order_id", "provider", "status", "courier_charge_paise", "packing_cost_paise", "insurance_paise", "created_at", "order_id" from "shipment" where "shipment"."order_id" = any($1)"#,
        &[&ids],
    )
    .await?
    .iter()
    {
        ships_of.entry(r.get(7)).or_default().push(Sh {
            parcel: r.get(0),
            provider: r.get(1),
            cancelled: r.get::<_, String>(2) == "cancelled",
            charge: i32f(r, 3),
            packing: i32f(r, 4),
            insurance: i32f(r, 5),
            created: r.get(6),
        });
    }
    let mut shared_of: HashMap<uuid::Uuid, Vec<String>> = HashMap::new();
    for r in query_c(
        ctx,
        r#"select "shipment_shared_order"."order_id", "shipment"."status" from "shipment_shared_order" inner join "shipment" on "shipment"."id" = "shipment_shared_order"."shipment_id" where "shipment_shared_order"."order_id" = any($1)"#,
        &[&ids],
    )
    .await?
    .iter()
    {
        shared_of.entry(r.get(0)).or_default().push(r.get(1));
    }
    let addr_ids: Vec<uuid::Uuid> = orders.values().filter_map(|o| o.ship_addr).collect();
    let mut addresses: HashMap<uuid::Uuid, (Option<String>, Option<String>)> = HashMap::new();
    if !addr_ids.is_empty() {
        for r in query_c(ctx, r#"select "id", "state_code", "country" from "address" where "address"."id" = any($1)"#, &[&addr_ids]).await?.iter() {
            addresses.insert(r.get(0), (r.get(1), r.get(2)));
        }
    }
    let mut parcels_of: HashMap<uuid::Uuid, Vec<(uuid::Uuid, bool)>> = HashMap::new();
    let mut parcel_ids: Vec<uuid::Uuid> = vec![];
    for r in query_c(ctx, r#"select "id", "status", "order_id" from "fulfillment_order" where "fulfillment_order"."order_id" = any($1)"#, &[&ids]).await?.iter() {
        parcel_ids.push(r.get(0));
        parcels_of.entry(r.get(2)).or_default().push((r.get(0), r.get::<_, String>(1) == "cancelled"));
    }
    let parcel_lines: Vec<(uuid::Uuid, uuid::Uuid, f64)> = if parcel_ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "fulfillment_order_id", "order_line_id", "quantity" from "fulfillment_order_line" where "fulfillment_order_line"."fulfillment_order_id" = any($1)"#,
            &[&parcel_ids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get::<_, i32>(2) as f64))
        .collect()
    };
    let mut pays_of: HashMap<uuid::Uuid, Vec<Pay>> = HashMap::new();
    for r in query_c(
        ctx,
        r#"select "provider", "amount_paise", "fee_paise", "fee_tax_paise", "method_detail", "currency", "settled_base_paise", "order_id" from "payment" where ("payment"."order_id" = any($1) and "payment"."status" in ('captured', 'refunded'))"#,
        &[&ids],
    )
    .await?
    .iter()
    {
        pays_of.entry(r.get(7)).or_default().push(Pay {
            provider: r.get(0),
            amount: r.get::<_, i32>(1) as f64,
            fee: i32f(r, 2),
            fee_tax: i32f(r, 3),
            method: parse_method(r.get::<_, Option<Value>>(4).as_ref()),
            currency: r.get(5),
            settled: i32f(r, 6),
        });
    }
    let mut rtos_of: HashMap<uuid::Uuid, Vec<Option<i32>>> = HashMap::new();
    for r in query_c(
        ctx,
        r#"select "courier_cost_paise", "order_id" from "return_request" where ("return_request"."order_id" = any($1) and "return_request"."kind" = 'rto')"#,
        &[&ids],
    )
    .await?
    .iter()
    {
        rtos_of.entry(r.get(1)).or_default().push(r.get(0));
    }

    let empty_lines: Vec<Line> = vec![];
    let mut out = vec![];
    for id in &ids {
        let Some(o) = orders.get(id) else { continue };
        let lines = lines_of.get(id).unwrap_or(&empty_lines);
        let shipments: &[Sh] = ships_of.get(id).map(|v| v.as_slice()).unwrap_or(&[]);
        let shared: &[String] = shared_of.get(id).map(|v| v.as_slice()).unwrap_or(&[]);
        let parcels: &[(uuid::Uuid, bool)] = parcels_of.get(id).map(|v| v.as_slice()).unwrap_or(&[]);
        let pays: &[Pay] = pays_of.get(id).map(|v| v.as_slice()).unwrap_or(&[]);
        let rtos: &[Option<i32>] = rtos_of.get(id).map(|v| v.as_slice()).unwrap_or(&[]);
        let cancelled = o.status == "cancelled";
        let booked_any = !shipments.is_empty() || !shared.is_empty();
        let shipped = shipments.iter().any(|s| !s.cancelled) || shared.iter().any(|s| s != "cancelled") || (!booked_any && o.fulfillment != "unfulfilled");
        let (state, country) = o.ship_addr.and_then(|a| addresses.get(&a).cloned()).unwrap_or((None, None));

        // orderParcelCosts.
        let pctx = Ctx2 {
            order_cancelled: cancelled && !shipped,
            ships_to_address: o.ship_addr.is_some(),
            state,
            country,
            default_courier: sp.default_courier.clone(),
            rates: &sp.rates,
            default_delivery: sp.costs.default_delivery,
        };
        let mut by_age: Vec<&Sh> = shipments.iter().collect();
        by_age.sort_by_key(|s| s.created.timestamp_millis());
        let line_by: HashMap<uuid::Uuid, &Line> = lines.iter().map(|l| (l.id, l)).collect();
        let mut costs_out: Vec<ParcelCost> = vec![];
        let ship_v = o.shipping.as_ref();
        if parcels.is_empty() {
            let picked: Vec<(f64, Option<String>)> = lines.iter().filter(|l| !l.gift).map(|l| (l.quantity, l.box_id.clone())).collect();
            let (q, qp) = parcel_quote(ship_v, None, 0)?;
            costs_out.extend(parcel_cost(!picked.is_empty(), false, box_cost(&picked, &sp.boxes), &by_age, q, qp.as_deref(), &pctx));
        } else {
            let filled = parcels.iter().filter(|p| parcel_lines.iter().any(|pl| pl.0 == p.0)).count();
            let loose: Vec<&Sh> = by_age.iter().copied().filter(|s| s.parcel.is_none()).collect();
            for (pid, p_cancelled) in parcels {
                let booked: Vec<&Sh> = by_age.iter().copied().filter(|s| s.parcel == Some(*pid)).collect();
                if !loose.is_empty() && booked.is_empty() {
                    continue;
                }
                let picked: Vec<(f64, Option<String>)> = parcel_lines
                    .iter()
                    .filter(|pl| pl.0 == *pid)
                    .filter_map(|pl| line_by.get(&pl.1).filter(|l| !l.gift).map(|l| (pl.2, l.box_id.clone())))
                    .collect();
                let (q, qp) = parcel_quote(ship_v, Some(&pid.to_string()), filled)?;
                costs_out.extend(parcel_cost(!picked.is_empty(), *p_cancelled, box_cost(&picked, &sp.boxes), &booked, q, qp.as_deref(), &pctx));
            }
            let own: Vec<(f64, Option<String>)> = lines.iter().filter(|l| !l.gift).map(|l| (l.quantity, l.box_id.clone())).collect();
            let order_box = box_cost(&own, &sp.boxes);
            let pick = if loose.len() == 1 { courier_pick(ship_v, filled)? } else { None };
            for c in &loose {
                let (q, qp) = pick.clone().unwrap_or((None, None));
                costs_out.extend(parcel_cost(true, false, order_box, &[*c], q, qp.as_deref(), &pctx));
            }
        }

        // profitFacts.
        let (total, tax) = (o.total, o.tax);
        let saved_no_gst = o.regime == "domestic_gst" && tax <= 0.0 && total > 0.0;
        let gst_guess = saved_no_gst.then(|| estimated_gst(total, lines, sp.gst.0, sp.gst.1));
        let taken: f64 = pays.iter().map(|p| p.amount).sum();
        let not_completing = cancelled || !rtos.is_empty();
        let recorded = refunded_of.get(id).copied().unwrap_or(0.0).max(0.0) + o.imported_refund.map(|x| x as f64).unwrap_or(0.0).max(0.0);
        let refunded = if o.payment_status == "refunded" { recorded.max(taken.max(0.0)) } else { recorded };
        let collected = if not_completing || taken > total { Some(taken) } else { None };
        let fulfilled_known = lines.iter().any(|l| l.fulfilled > 0.0);
        let back_of = |l: &Line| {
            let q = l.quantity.max(0.0);
            let returned = restocked.get(&l.id).copied().unwrap_or(0.0).max(0.0);
            if !cancelled {
                q.min(returned)
            } else if !shipped {
                q
            } else {
                let units = if fulfilled_known { l.fulfilled } else { l.quantity };
                let out = q.min(units.max(0.0));
                q - (out - returned).max(0.0)
            }
        };

        // computeOrderProfit.
        let total_c = total.max(0.0);
        let carried_raw = o.carried;
        let carried = carried_raw.map(|x| x as f64).unwrap_or(0.0).max(0.0);
        let supplier = o.supplier.map(|x| x as f64).unwrap_or(0.0).max(0.0);
        let kept_raw = match collected {
            None => (total_c - refunded.max(0.0)).max(0.0),
            Some(c) => total_c.min((c - refunded.max(0.0)).max(0.0)),
        };
        let kept = kept_raw - carried;
        let tax_used = gst_guess.unwrap_or(tax);
        let ex_gst = (total_c - tax_used.max(0.0)).max(0.0);
        let net = if total_c > 0.0 { round(kept * ex_gst / total_c) } else { 0.0 };

        let (mut goods, mut cost_estimated, mut cost_missing) = (0.0, false, false);
        for l in lines {
            if l.gift {
                continue;
            }
            let sold = (l.quantity - back_of(l).max(0.0)).max(0.0);
            if sold == 0.0 {
                continue;
            }
            match l.cost {
                None => cost_missing = true,
                Some(c) => {
                    goods += sold * c;
                    cost_estimated |= l.cost_estimated;
                }
            }
        }
        let mut pc = ParcelCost::default();
        let mut live = 0.0;
        for p in &costs_out {
            pc.packing += p.packing.max(0.0);
            pc.courier += p.courier.max(0.0);
            pc.insurance += p.insurance.max(0.0);
            live += p.live.max(0.0);
            pc.courier_estimated |= p.courier_estimated;
            pc.default_abroad |= p.default_abroad;
            pc.packing_estimated |= p.packing_estimated;
            pc.packing_missing |= p.packing_missing;
        }
        let (mut fees, mut conversion) = (0.0, 0.0);
        let (mut fee_actual, mut fee_rate, mut fee_missing, mut conv_est) = (false, false, false, false);
        for p in pays {
            let (paise, source) = payment_fee(p, &sp.costs.j, sp.claimable);
            fees += paise;
            fee_actual |= source == "actual";
            fee_rate |= source == "rate";
            fee_missing |= source == "missing";
            conversion += conversion_difference(p);
            conv_est |= !p.fee_free() && p.amount > 0.0 && p.settled_base().1;
        }
        let estimated_fees = fee_rate || fee_missing;
        let rto: f64 = rtos.iter().map(|r| r.unwrap_or(0) as f64).sum::<f64>().max(0.0);
        let messages = live * sp.costs.message_per_shipment.max(0.0);
        let profit = net + supplier - goods - pc.packing - pc.courier - messages - pc.insurance - fees - conversion - rto;
        let fee_source = if fee_actual {
            V::S(if estimated_fees { "mixed" } else { "actual" }.into())
        } else if estimated_fees {
            V::S("estimated".into())
        } else {
            V::Null
        };
        let flags = V::obj()
            .set("costEstimated", V::Bool(cost_estimated))
            .set("costMissing", V::Bool(cost_missing))
            .set("courierMissing", V::Bool(false))
            .set("courierEstimated", V::Bool(pc.courier_estimated))
            .set("courierDefaultAbroad", V::Bool(pc.default_abroad))
            .set("packingEstimated", V::Bool(pc.packing_estimated))
            .set("packingMissing", V::Bool(pc.packing_missing))
            .set("feeFromRate", V::Bool(fee_rate))
            .set("feeMissing", V::Bool(fee_missing))
            .set("gstEstimated", V::Bool(gst_guess.is_some()))
            .set("conversionEstimated", V::Bool(conv_est))
            .build();
        // countsAsNewOrder: a placed order that is not mostly carried over from another.
        let own_sale = carried_raw.is_none_or(|c| (c as f64) < total);
        out.push(Profited {
            id: *id,
            placed_at: o.placed_at,
            own_sale,
            lines: lines
                .iter()
                .map(|l| FactLine {
                    variant_id: variant_of.get(&l.id).copied().flatten(),
                    quantity: l.quantity,
                    restocked: back_of(l),
                    cost: l.cost,
                    gift: l.gift,
                    gross: l.quantity * l.unit,
                })
                .collect(),
            p: OrderProfit {
                net,
                carried,
                supplier,
                goods,
                packing: pc.packing,
                courier: pc.courier,
                messages,
                insurance: pc.insurance,
                fees,
                conversion,
                rto,
                profit,
                estimated: pc.courier_estimated || pc.packing_estimated || fee_rate || conv_est,
                fee_source,
                flags,
                bits: ProfitBits {
                    cost_missing,
                    packing_missing: pc.packing_missing,
                    fee_missing,
                    gst_estimated: gst_guess.is_some(),
                    live,
                    estimated_without_parcels: fee_rate || conv_est,
                },
            },
        });
    }
    Ok(out)
}

/// `orders.profit`.
pub async fn profit(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid::Uuid::parse_str(&i.uuid("orderId")?).map_err(|_| super::bad_input("orderId"))?;
    // TS reads the facts first and stops at an unknown order.
    if query_opt_c(ctx, r#"select 1 from "order" where "order"."id" = $1"#, &[&id]).await?.is_none() {
        return Ok(V::Null);
    }
    let sp = store_profit(ctx).await?;
    let Some(x) = profits_of(ctx, &sp, &[id]).await?.pop() else { return Ok(V::Null) };
    let p = x.p;
    Ok(V::obj()
        .set("netSalesPaise", num(p.net))
        .set("carriedOverPaise", num(p.carried))
        .set("supplierCreditPaise", num(p.supplier))
        .set("goodsPaise", num(p.goods))
        .set("packingPaise", num(p.packing))
        .set("courierPaise", num(p.courier))
        .set("messagesPaise", num(p.messages))
        .set("insurancePaise", num(p.insurance))
        .set("feesPaise", num(p.fees))
        .set("conversionPaise", num(p.conversion))
        .set("rtoPaise", num(p.rto))
        .set("profitPaise", num(p.profit))
        .set("marginBps", if p.net > 0.0 { num(round(p.profit * 10_000.0 / p.net)) } else { V::Null })
        .set("feeSource", p.fee_source)
        .set("estimated", V::Bool(p.estimated))
        .set("flags", p.flags)
        .build())
}

/// `estimatedGst(total, lines, rates)` (profit-gst.ts).
fn estimated_gst(total: f64, lines: &[Line], rate: f64, composition: bool) -> f64 {
    if composition {
        return 0.0;
    }
    let rated: Vec<(f64, f64)> = lines
        .iter()
        .map(|l| {
            let r = if l.gift {
                0.0
            } else if let Some(g) = l.line_gst.filter(|g| *g > 0.0) {
                g
            } else if l.taxable == Some(false) {
                0.0
            } else {
                l.product_gst.unwrap_or(rate).max(0.0)
            };
            (l.quantity * l.unit, r)
        })
        .collect();
    let inside = |total: f64, lines: &[(f64, f64)]| {
        let total = total.max(0.0);
        let (mut gross, mut gst) = (0.0, 0.0);
        for (g, r) in lines {
            let (g, r) = (g.max(0.0), r.max(0.0));
            gross += g;
            gst += g * r / (100.0 + r);
        }
        if total == 0.0 || gross == 0.0 {
            0.0
        } else {
            round(total * gst / gross)
        }
    };
    if !rated.iter().any(|(g, _)| *g > 0.0) {
        return inside(total, &[(total, rate)]);
    }
    inside(total, &rated)
}


/// `paymentReceived` (core order/profit.ts) for orders.get's `withReceived`: what a payment in
/// another currency really landed, less the fee and the GST on it.
#[allow(clippy::too_many_arguments)]
pub(super) fn payment_received(
    apps: Option<&Value>,
    provider: String,
    amount: f64,
    fee: Option<f64>,
    fee_tax: Option<f64>,
    method_detail: Option<&Value>,
    currency: String,
    settled: Option<f64>,
) -> V {
    let costs = parse_profit_costs(apps);
    let p = Pay { provider, amount, fee, fee_tax, method: parse_method(method_detail), currency, settled };
    let (base, base_estimated) = p.settled_base();
    let (fee_paise, source) = payment_fee(&p, &costs.j, false);
    let fee_gst = if source == "actual" {
        let total = p.fee.unwrap_or(0.0).max(0.0);
        match p.fee_tax {
            Some(t) => total.min(t.max(0.0)),
            None => round(total * 1_800.0 / 11_800.0),
        }
    } else {
        fee_paise - payment_fee(&p, &costs.j, true).0
    };
    let fee_source = if source == "none" { "actual" } else { source };
    V::obj()
        .set("basePaise", num(base))
        .set("feeBeforeGstPaise", num(fee_paise - fee_gst))
        .set("feeGstPaise", num(fee_gst))
        .set("receivedPaise", num(base - fee_paise))
        .set("baseEstimated", V::Bool(base_estimated))
        .set("feeSource", V::S(fee_source.into()))
        .set("estimated", V::Bool(base_estimated || fee_source != "actual"))
        .build()
}

/// `parseProfitCosts(store.apps)` as JSON (Settings › Costs for profit).
pub(super) fn profit_costs_value(apps: Option<&Value>) -> Value {
    parse_profit_costs(apps).j.to_value()
}

/// `feeAverageKey(provider, methodRaw)`: the fee card row (gateway, rate id) a payment's fee
/// belongs to (profit-fee-averages.ts).
pub(super) fn fee_average_key(provider: &str, method_raw: Option<&Value>) -> (String, String) {
    if let Some(table) = fee_table_of(provider) {
        let rows: &[&str] = match table {
            "phonepe" => &["upi", "credit_card", "debit_card", "wallet"],
            "snapmint" | "velocity" => &["all"],
            _ => METHOD_RATE_IDS,
        };
        if rows.contains(&"all") {
            return (table.to_string(), "all".into());
        }
        if let Some(m) = method_rate_id(parse_method(method_raw).as_ref()) {
            if rows.contains(&m) {
                return (table.to_string(), m.to_string());
            }
        }
    }
    (provider.to_string(), "other".into())
}

/// `FEE_TABLE_GATEWAYS` ids in order, and `feeTableOf`.
pub(super) const FEE_TABLES: &[&str] = FEE_TABLE_GATEWAYS;
pub(super) fn fee_table(provider: &str) -> Option<String> {
    fee_table_of(provider).map(String::from)
}
pub(super) const FEE_FREE: &[&str] = FEE_FREE_METHODS;
