//! `POST /rs/actions/checkout/place-plan`: placeOrder as a PLAN, written to nothing (shadow mode,
//! docs/actions-plan.md "Not ported" item 3).
//!
//! Runs the steps of `placeOrder` (packages/core/src/order/place-order.ts) on one read-only,
//! repeatable-read snapshot and answers the values TS WOULD write: the order row's money and
//! contact columns, its lines, its parcels with their money and GST, the payment attempt, the
//! outbox events and the timeline notes, or the refusal TS would throw. Next asks for it beside
//! a real checkout (`STOREFRONT_RS_PLACE_SHADOW=1`, `lib/storefront-rs/place-shadow.ts`) and
//! compares it with what TS wrote; nothing here writes, locks or calls anyone.
//!
//! Steps planned (whole): the cart lock check (read only), `loadCart` (without the re-price TS
//! does first, see below), `enforceMarket`, `enforceLaunch`, `resolveDiscount`,
//! `resolveShipping` (zone rates), `enforceCheckoutRules` (cart limit, hidden ways to pay,
//! contact, minimum order, COD rules, the checkout draft decision, repeats and the hourly cap),
//! `prepareDraft` (as a note), `reserveStock` (routing; a draft holds nothing), `createOrder`,
//! `checkShownTotal`, `recordPaymentAttempt`, `markCartConverted`.
//!
//! Hands back (501 + `x-rs-fallback`, nothing compared): a replayed or rewritten cart, an address
//! abroad, pre-order or gift card lines, gift cards or store credit spent, the Delivery options
//! app pricing the order, the COD & RTO app installed, a buyer GSTIN, a market charged in
//! another currency, discount segments. Not planned at all: `keepAdClick` (the order's
//! attribution), the customer row, the order number, discount use rows, stock-crossing events.
//!
//! Known gap: TS re-prices the cart lines first (`repriceCartLines`); the plan prices them as the
//! cart holds them (the checkout page's `getCart` re-priced them moments before). The state
//! against the PIN code (India Post directory) is not re-checked; TS refuses that before here.
use super::super::db::WTx;
use super::super::discounts::{resolve_cart_discount, Applied, Shopper, NOT_PORTED_SEGMENTS};
use super::super::zodish::J;
use super::gst::{allocate_paise, composition, compute_order_gst_full, jnum, merge_order_gst, order_gst_json, state_code, store_state, Gst, OrderGst};
use super::split::{gstin_state, route_for_order, Routed};
use super::zone::{quote_profile_lines, QLine, Quote, To};
use super::{delivery_db, pay_settings, summary};
use crate::AnyErr;
use serde_json::{json, Value};
use uuid::Uuid;

pub enum Plan {
    Answer(Value),
    Fallback(&'static str),
}

const HOME: &str = "IN";
const FAILED_TRIES_PER_HOUR: i64 = 10;

/// A refusal TS would throw: its error code and what it names.
fn refused(code: &str, detail: Value) -> Plan {
    Plan::Answer(json!({ "refused": { "code": code, "detail": detail } }))
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(String::from)
}

/// `checkoutCountry`.
fn checkout_country(raw: Option<&Value>) -> String {
    let code = raw.and_then(Value::as_str).map(|c| c.trim().to_uppercase()).unwrap_or_default();
    if code.len() == 2 && code.bytes().all(|b| b.is_ascii_uppercase()) {
        code
    } else {
        HOME.into()
    }
}

/// `checkoutPincode`.
fn checkout_pincode(raw: &str) -> Option<String> {
    let c: String = raw.chars().filter(|ch| !ch.is_whitespace() && *ch != '-').collect();
    let b = c.as_bytes();
    (b.len() == 6 && (b'1'..=b'9').contains(&b[0]) && b.iter().all(u8::is_ascii_digit)).then_some(c)
}

/// `normaliseMobile`.
fn normalise_mobile(raw: &str) -> Option<String> {
    let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    let local = if digits.len() == 12 && digits.starts_with("91") { &digits[2..] } else { &digits[..] };
    let t = if local.len() == 11 && local.starts_with('0') { &local[1..] } else { local };
    let b = t.as_bytes();
    (b.len() == 10 && (b'6'..=b'9').contains(&b[0])).then(|| t.to_string())
}

/// `emailKey`.
fn email_key(raw: Option<&str>) -> Option<String> {
    let e = raw.unwrap_or("").trim().to_lowercase();
    (!e.is_empty()).then_some(e)
}

/// `phoneKey`.
fn phone_key(raw: Option<&str>) -> Option<String> {
    let d: String = raw.unwrap_or("").chars().filter(char::is_ascii_digit).collect();
    (d.len() >= 6).then(|| d[d.len().saturating_sub(10)..].to_string())
}

/// `itemsKey`.
fn items_key(lines: &[(Option<Uuid>, i64)]) -> String {
    let mut per: Vec<(String, i64)> = Vec::new();
    for (v, q) in lines {
        let id = v.map_or("custom".to_string(), |v| v.to_string());
        match per.iter_mut().find(|p| p.0 == id) {
            Some(p) => p.1 += q,
            None => per.push((id, *q)),
        }
    }
    let mut parts: Vec<String> = per.iter().map(|(id, q)| format!("{id}:{q}")).collect();
    parts.sort();
    parts.join(",")
}

/// `cleanCourierRequest`.
fn clean_courier_request(raw: Option<&str>) -> Option<String> {
    let one: String = raw.unwrap_or("").split_whitespace().collect::<Vec<_>>().join(" ");
    let cut: String = one.encode_utf16().take(80).collect::<Vec<u16>>().iter().map(|u| char::from_u32(*u as u32).unwrap_or('\u{fffd}')).collect();
    let t = cut.trim().to_string();
    (!t.is_empty()).then_some(t)
}

/// `isSplitTender`.
fn split_tender(id: &str) -> bool {
    id == "gift_card" || id == "store_credit"
}

/// The cart's line as `loadCart` reads it.
struct Line {
    variant: Uuid,
    product: Uuid,
    quantity: i64,
    unit: i64,
    title: String,
    variant_title: String,
    gst_rate: Option<f64>,
    taxable: bool,
    hs_code: Option<String>,
    requires_shipping: bool,
    weight: Option<i32>,
    cost: Option<i64>,
    launched: bool,
    deal_extra: Option<Value>,
}

/// `OrderTaxOrigin`: what `pickTaxOrigin` answers (the order's `tax_origin`).
#[derive(Clone, Debug, Default)]
pub struct Origin {
    pub source: &'static str,
    pub location: Option<(Uuid, String)>,
    pub reg: Option<Uuid>,
    pub gstin: Option<String>,
    pub state: Option<String>,
}

impl Origin {
    /// As `order.tax_origin` / `fulfillment_order.tax_origin` store it.
    pub fn json(&self) -> Value {
        json!({
            "source": self.source,
            "locationId": self.location.as_ref().map(|l| l.0.to_string()),
            "locationName": self.location.as_ref().map(|l| l.1.clone()),
            "gstRegistrationId": self.reg.map(|u| u.to_string()),
            "gstin": self.gstin,
            "stateCode": self.state,
            "stateName": super::gst::state_name(self.state.as_deref()),
        })
    }
}

/// `taxOriginForParcels` → `pickTaxOrigin`.
async fn tax_origin(tx: &WTx<'_>, parcels: &[(Uuid, i64)], store_st: Option<&str>) -> Result<Origin, AnyErr> {
    let mut ids: Vec<Uuid> = Vec::new();
    for (l, _) in parcels {
        if !ids.contains(l) {
            ids.push(*l);
        }
    }
    let rows = if ids.is_empty() {
        vec![]
    } else {
        tx.query(
            "select l.id, l.is_default, g.id, g.gstin, g.cancelled_at is not null, l.name from location l \
             left join gst_registration g on g.id = l.gst_registration_id where l.id = any($1)",
            &[&ids],
        )
        .await?
    };
    // (location, gross, default, registration, name)
    let mut locs: Vec<(Uuid, i64, bool, Option<(Uuid, String)>, String)> = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            let gross = parcels.iter().filter(|p| p.0 == id).map(|p| p.1).sum();
            let reg = match (r.get::<_, Option<Uuid>>(2), r.get::<_, Option<String>>(3), r.get::<_, Option<bool>>(4)) {
                (Some(g), Some(gstin), Some(false)) => Some((g, gstin)),
                _ => None,
            };
            (id, gross, r.get(1), reg, r.get(5))
        })
        .collect();
    locs.sort_by(|a, b| b.1.cmp(&a.1).then(b.2.cmp(&a.2)).then(a.0.to_string().cmp(&b.0.to_string())));
    let fallback = tx.query("select id, gstin from gst_registration where is_default = true", &[]).await?;
    let fallback: Option<(Uuid, String)> = fallback.first().map(|r| (r.get(0), r.get(1)));
    let principal = locs.first();
    let location = principal.map(|l| (l.0, l.4.clone()));
    let own = principal.and_then(|l| l.3.clone());
    let from_location = own.is_some();
    Ok(match own.or(fallback) {
        Some((id, gstin)) => Origin {
            source: if from_location { "location" } else { "default_registration" },
            location,
            reg: Some(id),
            state: gstin_state(&gstin),
            gstin: Some(gstin),
        },
        None => Origin { source: "store_address", location, reg: None, gstin: None, state: state_code(store_st).map(str::to_string) },
    })
}

/// What placing the order needs beside the plan's answer (place_write.rs): the routed parcels
/// with their keys, each parcel's money as its fulfilment order stores it, the GST rows, the
/// tax origin, the shipping option, the discount and the cleaned contact.
#[derive(Default)]
pub struct Facts {
    /// Every routed parcel (a draft routes, holds and gives back; it keeps none).
    pub routed: Vec<super::split::RParcel>,
    /// One per kept parcel: `subtotalPaise` .. `taxPaise`, `taxBreakdown`, `taxOrigin`,
    /// `gstRegistrationId`.
    pub parcel_money: Vec<Value>,
    pub tax: Value,
    pub origin: Value,
    pub shipping: Option<Value>,
    pub applied: Option<Applied>,
    /// (email, phone, business name, note) as `checkCheckoutRules` cleaned them.
    pub contact: Option<(Option<String>, String, Option<String>, Option<String>)>,
    pub pincode: String,
    pub courier_request: Option<String>,
    pub variants: Vec<Uuid>,
}

fn gst_json(g: &Gst) -> Value {
    json!({ "taxPaise": g.tax, "cgstPaise": g.cgst, "sgstPaise": g.sgst, "igstPaise": g.igst })
}

/// `share` (parcel-gst.ts): a signed amount over weights, whole paise.
fn share(total: f64, weights: &[f64]) -> Vec<f64> {
    let parts = allocate_paise(total.abs(), weights);
    if total < 0.0 {
        parts.into_iter().map(|p| -p).collect()
    } else {
        parts
    }
}

/// A plain cart line `repriceCartLines` would change: no deal extra, a live price, and the line
/// not at it. (Pre-order campaign lines are handed back before this is asked.)
pub(crate) fn stale_line(unit: i64, live: Option<i64>, deal_extra: bool) -> bool {
    !deal_extra && live.is_some_and(|p| p != unit)
}

/// `applyDiscount`'s discount: the rule's amount, never more than the subtotal.
pub(crate) fn discount_capped(amount: Option<f64>, subtotal: i64) -> i64 {
    amount.map_or(0, |a| (a as i64).min(subtotal))
}

/// Shipping after a free-shipping discount (`(free, cap)`): waived when the rate is within the
/// cap (or there is none), else the rate as it is.
pub(crate) fn shipping_after_waiver(free: Option<(bool, Option<f64>)>, ship: i64) -> i64 {
    match free {
        Some((true, cap)) if cap.is_none_or(|c| (ship as f64) <= c) => 0,
        _ => ship,
    }
}

/// `createOrder`'s total: goods after the discount plus the payment fee (or less its discount),
/// never below zero, then shipping.
pub(crate) fn order_total(discounted: i64, adjustment: i64, shipping: i64) -> i64 {
    (discounted + adjustment).max(0) + shipping
}

/// `checkCheckoutRules`' cash on delivery part (only asked for COD with a checkout): the
/// refusal's detail, or None. `cod` is the store's `checkout.cod` settings.
pub(crate) fn cod_refusal(cod: Option<&Value>, pincode: &str, rule_subtotal: i64, shipping: i64) -> Option<Value> {
    let blocked = cod.and_then(|c| c.get("blockedPincodes")).and_then(Value::as_array).is_some_and(|a| a.iter().any(|p| p.as_str() == Some(pincode)));
    if blocked {
        return Some(json!({ "rule": "cod_blocked_pincode" }));
    }
    let max = cod.and_then(|c| c.get("maxOrderPaise")).and_then(Value::as_f64).unwrap_or(0.0) as i64;
    (max > 0 && rule_subtotal + shipping > max).then(|| json!({ "rule": "cod_over_limit", "amountPaise": max }))
}

/// `checkShownTotal` (shown-total.ts): the `TOTAL_WENT_UP` detail when more would be charged
/// than the page showed; None when the shown figures are not safe whole paise (nothing checked).
pub(crate) fn shown_total_refusal(shown: Option<&Value>, total: i64) -> Option<Value> {
    let sh = shown.filter(|v| v.is_object())?;
    let amount = |v: Option<&Value>| v.and_then(Value::as_f64).filter(|n| *n >= 0.0 && n.fract() == 0.0 && *n <= 9_007_199_254_740_991.0);
    let (t, p) = (amount(sh.get("totalPaise"))?, amount(sh.get("payNowPaise"))?);
    let pay_now = total.max(0) as f64;
    if total as f64 > t {
        return Some(json!({ "rose": "total", "totalPaise": total }));
    }
    (pay_now > p).then(|| json!({ "rose": "payNow", "payNowPaise": pay_now }))
}

pub async fn place_plan(tx: &WTx<'_>, input: &Value) -> Result<Plan, AnyErr> {
    match plan(tx, input, None).await {
        Err(e) if e.to_string() == NOT_PORTED_SEGMENTS => Ok(Plan::Fallback("discount segments")),
        r => r,
    }
}

/// The plan and the facts placing it needs (place_write.rs), on the caller's transaction: the
/// same steps and maths as `place_plan`, so the written order is exactly the planned one.
pub async fn place_facts(tx: &WTx<'_>, input: &Value) -> Result<(Plan, Facts), AnyErr> {
    let mut facts = Facts::default();
    match plan(tx, input, Some(&mut facts)).await {
        Err(e) if e.to_string() == NOT_PORTED_SEGMENTS => Ok((Plan::Fallback("discount segments"), facts)),
        Err(e) => Err(e),
        Ok(p) => Ok((p, facts)),
    }
}

async fn plan(tx: &WTx<'_>, input: &Value, facts: Option<&mut Facts>) -> Result<Plan, AnyErr> {
    let Some(cart) = s(input, "cartId").and_then(|c| Uuid::parse_str(&c).ok()) else { return Ok(Plan::Fallback("no cart id")) };
    let provider = input.get("paymentProvider").cloned().unwrap_or(Value::Null);
    let Some(method) = s(&provider, "id") else { return Ok(Plan::Fallback("no payment provider")) };
    if input.get("giftCardIds").and_then(Value::as_array).is_some_and(|a| !a.is_empty()) {
        return Ok(Plan::Fallback("gift cards spent"));
    }
    if input.get("storeCredit").is_some_and(|v| !v.is_null()) {
        return Ok(Plan::Fallback("store credit spent"));
    }
    let checkout = input.get("checkout").filter(|c| c.is_object()).cloned();
    let address = checkout.as_ref().and_then(|c| c.get("address")).cloned();

    // ---- lockCartOrReplay (read only) ----
    let c = tx.query("select status, discount_code, market_id from cart where id = $1", &[&cart]).await?;
    let Some(c) = c.first() else { return Ok(refused("CART_NOT_OPEN", json!({ "cartId": cart.to_string() }))) };
    let status: String = c.get(0);
    let cart_code: Option<String> = c.get(1);
    let cart_market: Option<Uuid> = c.get(2);
    if status == "converted" {
        let o = tx.query("select id from \"order\" where cart_id = $1", &[&cart]).await?;
        if !o.is_empty() {
            return Ok(Plan::Fallback("replay or rewrite"));
        }
    }

    // ---- checkCheckoutPincode ----
    let mut pincode = String::new();
    let mut state: Option<String> = None;
    if let Some(a) = &address {
        if checkout_country(a.get("countryCode")) != HOME {
            return Ok(Plan::Fallback("address abroad"));
        }
        match checkout_pincode(&s(a, "pincode").unwrap_or_default()) {
            Some(p) => pincode = p,
            None => return Ok(refused("CHECKOUT_RULE", json!({ "rule": "contact", "fields": ["pincode"] }))),
        }
        state = s(a, "stateCode");
    }

    // ---- loadCart ----
    if status != "open" {
        return Ok(refused("CART_NOT_OPEN", json!({ "cartId": cart.to_string() })));
    }
    let rows = tx
        .query(
            "select cl.variant_id, p.id, cl.quantity, cl.unit_price_paise, cl.sale_ended_from_paise, cl.deal_extra, \
               v.price_paise, v.hidden_on_store, p.title, v.title, coalesce(v.gst_rate_percent, p.gst_rate_percent)::float8, \
               v.taxable, coalesce(nullif(v.hs_code, ''), nullif(p.hs_code, '')), p.is_gift_card, v.requires_shipping, v.weight_grams, \
               coalesce((select bv.cost_paise from variant bv where bv.id = v.id), \
                 (select case when count(*) > 0 and count(cv.cost_paise) = count(*) then sum(cv.cost_paise::bigint * bc.quantity)::int end \
                  from variant_component bc left join variant cv on cv.id = bc.component_variant_id where bc.variant_id = v.id))::int8, \
               (p.launch_at is null or p.launch_at <= now()), \
               cl.preorder, cl.preorder_campaign_id, p.preorder_campaign_id, p.preorder_enabled, v.preorder_override \
             from cart_line cl inner join variant v on v.id = cl.variant_id inner join product p on p.id = v.product_id \
             where cl.cart_id = $1",
            &[&cart],
        )
        .await?;
    if rows.is_empty() {
        return Ok(refused("CART_EMPTY", json!({ "cartId": cart.to_string() })));
    }
    if let Some(r) = rows.iter().find(|r| r.get::<_, Option<i32>>(6).is_none()) {
        return Ok(refused("PRICE_NOT_SET", json!({ "variantId": r.get::<_, Uuid>(0).to_string() })));
    }
    if let Some(r) = rows.iter().find(|r| r.get::<_, bool>(7)) {
        return Ok(refused("VARIANT_HIDDEN", json!({ "variantId": r.get::<_, Uuid>(0).to_string() })));
    }
    if rows.iter().any(|r| r.get::<_, bool>(13)) {
        return Ok(Plan::Fallback("gift card lines"));
    }
    let preorder = rows.iter().any(|r| {
        let over: Option<Value> = r.get(22);
        let off = over.as_ref().and_then(|o| o.get("enabled")) == Some(&Value::Bool(false));
        r.get::<_, bool>(18) || r.get::<_, Option<Uuid>>(19).is_some() || r.get::<_, Option<Uuid>>(20).is_some() || (r.get::<_, bool>(21) && !off)
    });
    if preorder {
        return Ok(Plan::Fallback("pre-order lines"));
    }
    // `unsoldInMarket`: the cart's market sells from a catalog that leaves a product out.
    if let Some(m) = cart_market {
        let cat = tx
            .query("select c.id from market m inner join catalog c on c.id = m.catalog_id where m.id = $1 and c.status = 'active' and c.scope = 'chosen'", &[&m])
            .await?;
        if let Some(cat) = cat.first().map(|r| r.get::<_, Uuid>(0)) {
            let products: Vec<Uuid> = rows.iter().map(|r| r.get(1)).collect();
            let sold: Vec<Uuid> = tx
                .query(
                    "select p.id from product p where p.id = any($1) and p.id in ( \
                       select cp.product_id from catalog_product cp where cp.catalog_id = $2 \
                       union select col.product_id from catalog_collection cc join collection_product col on col.collection_id = cc.collection_id \
                       where cc.catalog_id = $2)",
                    &[&products, &cat],
                )
                .await?
                .iter()
                .map(|r| r.get(0))
                .collect();
            if let Some(r) = rows.iter().find(|r| !sold.contains(&r.get::<_, Uuid>(1))) {
                return Ok(refused("NOT_SOLD_IN_MARKET", json!({ "variantId": r.get::<_, Uuid>(0).to_string() })));
            }
        }
    }
    let lines: Vec<Line> = rows
        .iter()
        .map(|r| Line {
            variant: r.get(0),
            product: r.get(1),
            quantity: i64::from(r.get::<_, i32>(2)),
            unit: i64::from(r.get::<_, i32>(3)),
            deal_extra: r.get(5),
            title: r.get(8),
            variant_title: r.get(9),
            gst_rate: r.get(10),
            taxable: r.get(11),
            hs_code: r.get(12),
            requires_shipping: r.get(14),
            weight: r.get(15),
            cost: r.get(16),
            launched: r.get(17),
        })
        .collect();
    let ships = lines.iter().any(|l| l.requires_shipping);
    let subtotal: i64 = lines.iter().map(|l| l.quantity * l.unit).sum();

    // ---- enforceMarket (India only here: abroad handed back above) ----
    let wanted_market: Option<Uuid> = match input.get("marketId") {
        None => cart_market,
        Some(Value::String(m)) => Uuid::parse_str(m).ok(),
        Some(_) => None,
    };
    if address.is_some() && ships {
        let markets = tx.query("select id, is_primary from market", &[]).await?;
        if !markets.is_empty() {
            let regions = tx.query("select market_id, upper(country_code) from market_region", &[]).await?;
            let countries = |id: Uuid| -> Vec<String> { regions.iter().filter(|r| r.get::<_, Uuid>(0) == id).map(|r| r.get(1)).collect() };
            let primary = markets.iter().find(|m| m.get::<_, bool>(1));
            let picked = wanted_market.and_then(|w| markets.iter().find(|m| m.get::<_, Uuid>(0) == w)).or(primary);
            if let Some(p) = picked {
                let is_primary: bool = p.get(1);
                let listed = countries(p.get(0));
                let own = if listed.is_empty() && is_primary { vec![HOME.to_string()] } else { listed };
                if !own.iter().any(|c| c == HOME) {
                    let home = is_primary;
                    let elsewhere = markets.iter().any(|m| countries(m.get(0)).iter().any(|c| !own.contains(c)));
                    if !(home && !elsewhere) {
                        return Ok(refused("OUTSIDE_MARKET", json!({ "countryCode": HOME, "homeMarket": home })));
                    }
                }
            }
        }
    }

    // ---- enforceLaunch ----
    if let Some(l) = lines.iter().find(|l| !l.launched) {
        return Ok(refused("NOT_LAUNCHED_YET", json!({ "variantId": l.variant.to_string() })));
    }

    // `repriceCartLines` (loadCart): TS first brings every plain line to the live price, and the
    // discount engine below reads the cart rows itself, so a stale line cannot be priced here
    // exactly: hand back. Checked only here because the refusals above never read a price.
    // place_write.rs re-priced on its own transaction before asking, so it never sees one.
    if rows.iter().any(|r| stale_line(i64::from(r.get::<_, i32>(3)), r.get::<_, Option<i32>>(6).map(i64::from), r.get::<_, Option<Value>>(5).is_some())) {
        return Ok(Plan::Fallback("price changed since the cart"));
    }

    // ---- resolveDiscount ----
    let code: Option<String> = match input.get("discountCode") {
        None => cart_code,
        Some(Value::String(c)) => Some(c.clone()),
        Some(_) => None,
    };
    let shopper = Shopper {
        email: checkout.as_ref().and_then(|c| s(c, "email")),
        phone: checkout.as_ref().and_then(|c| s(c, "phone")),
        state_code: state.clone(),
    };
    let resolved = resolve_cart_discount(tx, cart, code.as_deref(), &shopper).await?;
    if let (Some(c), Some(why)) = (code.as_deref().filter(|c| !c.is_empty()), resolved.code_rejected) {
        return Ok(refused("DISCOUNT_CODE_REFUSED", json!({ "code": c, "reason": why })));
    }
    let applied: Option<Applied> = resolved.outcome;
    let discount = discount_capped(applied.as_ref().map(|a| a.amount), subtotal);
    let discounted = subtotal - discount;

    // ---- resolveShipping (zone rates) ----
    let mut shipping: Option<J> = None;
    if address.is_some() && ships {
        if input.get("delivery").is_some_and(|d| !d.is_null()) && delivery_db::active_delivery_config(tx).await?.is_some() {
            return Ok(Plan::Fallback("delivery options app"));
        }
        let qlines: Vec<QLine> = lines
            .iter()
            .map(|l| QLine {
                product: l.product,
                variant: l.variant,
                quantity: l.quantity as f64,
                unit: l.unit as f64,
                weight: l.weight.map(f64::from),
                gift: false,
                ships: l.requires_shipping,
            })
            .collect();
        let to = To { state_code: state.clone(), pincode: pincode.clone(), country_code: Some(HOME.into()) };
        let (quote, _) = quote_profile_lines(tx, &qlines, discounted as f64, &to).await?;
        match quote {
            Quote::NotConfigured => {}
            Quote::NoRates => return Ok(refused("SHIPPING_UNAVAILABLE", json!({ "pincode": pincode }))),
            Quote::Rates(opts) => {
                let wanted = s(input, "shippingRateId");
                let picked = match &wanted {
                    Some(w) => opts.iter().find(|o| o.get("rateId").and_then(J::as_str) == Some(w.as_str())),
                    None => opts.first(),
                };
                let Some(p) = picked else { return Ok(refused("SHIPPING_RATE_UNAVAILABLE", json!({ "rateId": wanted }))) };
                shipping = Some(p.clone());
            }
        }
    }
    let ship_list = shipping.as_ref().and_then(|o| o.get("pricePaise")).and_then(J::as_f64).unwrap_or(0.0) as i64;
    let shipping_paise = shipping_after_waiver(applied.as_ref().map(|a| (a.free_shipping, a.free_shipping_max)), ship_list);

    // ---- enforceCheckoutRules ----
    let st = tx.query("select preferences, payments, apps, address, gst_rate_percent::float8 from store where id = $1", &[&tx.store]).await?;
    let Some(st) = st.first() else { return Ok(Plan::Fallback("store not visible")) };
    let prefs: Option<Value> = st.get(0);
    let payments_raw: Option<Value> = st.get(1);
    let apps: Option<Value> = st.get(2);
    let store_address: Option<Value> = st.get(3);
    let store_rate: f64 = st.get::<_, Option<f64>>(4).unwrap_or(0.0);
    let settings = prefs.as_ref().and_then(|p| p.get("checkout")).cloned().unwrap_or(json!({}));
    let num = |v: Option<&Value>, d: f64| v.and_then(Value::as_f64).unwrap_or(d);
    // Cart limit (#156).
    let limit = settings.get("cartLimit").cloned().unwrap_or(json!({}));
    let max_per = num(limit.get("maxPerProduct"), 0.0);
    let mut totals: Vec<(Uuid, i64, String)> = Vec::new();
    for l in &lines {
        match totals.iter_mut().find(|t| t.0 == l.product) {
            Some(t) => {
                t.1 += l.quantity;
                t.2 = l.title.clone();
            }
            None => totals.push((l.product, l.quantity, l.title.clone())),
        }
    }
    for (p, q, title) in &totals {
        let own = limit
            .get("overrides")
            .and_then(Value::as_array)
            .and_then(|a| a.iter().rev().find(|o| o.get("productId").and_then(Value::as_str) == Some(p.to_string().as_str())))
            .and_then(|o| o.get("max").and_then(Value::as_f64));
        let max = own.or((max_per > 0.0).then_some(max_per));
        if let Some(m) = max.filter(|m| (*q as f64) > *m) {
            return Ok(refused("CART_LIMIT", json!({ "productId": p.to_string(), "title": title, "max": m })));
        }
    }
    let rule_subtotal = discounted.max(0);
    let payments = pay_settings::parse_payment_settings(payments_raw.as_ref());
    let rules = payments.get("methodRules").map(J::to_value);
    let products: Vec<String> = lines.iter().map(|l| l.product.to_string()).collect();
    let pr: Vec<&str> = products.iter().map(String::as_str).collect();
    if summary::hidden_methods(rules.as_ref(), (rule_subtotal + shipping_paise) as f64, &pincode, &pr).contains(&method) {
        return Ok(refused("PAYMENT_METHOD_HIDDEN", json!({ "method": method })));
    }
    // `checkCheckoutRules`: contact (India), minimum order, COD.
    let mut contact: Option<(Option<String>, String, Option<String>, Option<String>)> = None;
    if let Some(co) = &checkout {
        let email = s(co, "email").unwrap_or_default().trim().to_lowercase();
        let required = settings.get("email").and_then(Value::as_str) != Some("optional");
        let mut bad: Vec<&str> = vec![];
        if email.is_empty() {
            if required {
                bad.push("email");
            }
        } else if !email.contains('@') {
            bad.push("email");
        }
        let phone = normalise_mobile(&s(co, "phone").unwrap_or_default());
        if phone.is_none() {
            bad.push("phone");
        }
        let gstin_on = settings.get("gstin").and_then(Value::as_bool) == Some(true);
        if gstin_on && !s(co, "gstin").unwrap_or_default().trim().is_empty() {
            return Ok(Plan::Fallback("buyer GSTIN"));
        }
        let note_on = settings.get("orderNotes").and_then(Value::as_bool) == Some(true);
        let note = if note_on { s(co, "note").unwrap_or_default().trim().to_string() } else { String::new() };
        if note.encode_utf16().count() > 500 {
            bad.push("note");
        }
        if !bad.is_empty() {
            return Ok(refused("CHECKOUT_RULE", json!({ "rule": "contact", "fields": bad })));
        }
        let company_hidden = settings.get("fields").and_then(|f| f.get("company")).and_then(Value::as_str).is_none_or(|c| c == "hidden");
        let business: Option<String> = if company_hidden {
            None
        } else {
            let b: String = s(co, "businessName").unwrap_or_default().trim().encode_utf16().take(120).collect::<Vec<u16>>().iter().map(|u| char::from_u32(*u as u32).unwrap_or('\u{fffd}')).collect();
            (!b.is_empty()).then_some(b)
        };
        contact = Some(((!email.is_empty()).then_some(email), phone.unwrap_or_default(), business, (!note.is_empty()).then_some(note)));
    }
    let minimum = num(settings.get("minimumOrderPaise"), 0.0) as i64;
    if minimum > 0 && minimum - rule_subtotal > 0 {
        return Ok(refused("CHECKOUT_RULE", json!({ "rule": "minimum_order", "amountPaise": minimum - rule_subtotal })));
    }
    if method == "cod" && checkout.is_some() {
        if let Some(detail) = cod_refusal(settings.get("cod"), &pincode, rule_subtotal, shipping_paise) {
            return Ok(refused("CHECKOUT_RULE", detail));
        }
    }
    // The checkout draft decision (`planCheckoutDraft`) and repeats (`enforceCheckoutRepeats`).
    let window = payments.get("duplicateCheckoutHours").and_then(J::as_f64).unwrap_or(24.0);
    let per_hour = payments.get("unpaidCheckoutsPerHour").and_then(J::as_f64).unwrap_or(5.0);
    let mut draft: Option<(f64, Option<Uuid>)> = None;
    let mut retire: Option<Uuid> = None;
    let want_items: Vec<(Option<Uuid>, i64)> = lines.iter().map(|l| (Some(l.variant), l.quantity)).collect();
    let want = items_key(&want_items);
    let (k_email, k_phone) = match (&checkout, &contact) {
        (Some(co), Some(ct)) => (
            email_key(ct.0.as_deref().or(s(co, "email").as_deref())),
            phone_key(Some(ct.1.as_str()).filter(|p| !p.is_empty()).or(s(co, "phone").as_deref())),
        ),
        _ => (None, None),
    };
    let lines_of = |rows: &[tokio_postgres::Row], ls: &[tokio_postgres::Row], id: Uuid| -> String {
        let _ = rows;
        items_key(&ls.iter().filter(|l| l.get::<_, Uuid>(0) == id).map(|l| (l.get::<_, Option<Uuid>>(1), i64::from(l.get::<_, i32>(2)))).collect::<Vec<_>>())
    };
    if checkout.is_some() {
        let same_items_draft = async {
            if (k_email.is_none() && k_phone.is_none()) || window <= 0.0 {
                return Ok::<Option<Uuid>, AnyErr>(None);
            }
            let rows = tx
                .query(
                    "select o.id from \"order\" o where o.store_id = $1 and o.status = 'draft' and o.draft_source = 'checkout' \
                       and o.draft_expired_at is null and o.last_activity_at >= now() - ($2::float8 * interval '1 hour') \
                       and (($3::text is not null and lower(trim(o.email)) = $3) \
                         or ($4::text is not null and right(regexp_replace(o.phone, '[^0-9]', '', 'g'), 10) = $4)) \
                     order by o.last_activity_at desc limit 20",
                    &[&tx.store, &window, &k_email, &k_phone],
                )
                .await?;
            if rows.is_empty() {
                return Ok(None);
            }
            let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
            let ls = tx.query("select order_id, variant_id, quantity from order_line where order_id = any($1)", &[&ids]).await?;
            Ok(ids.into_iter().find(|id| lines_of(&rows, &ls, *id) == want))
        };
        let drafts_on = match std::env::var("CHECKOUT_DRAFTS").ok().map(|v| v.trim().to_lowercase()) {
            Some(v) if v == "off" => false,
            _ => payments.get("unpaidAsDrafts").and_then(J::as_str) != Some("off"),
        };
        if method == "cod" || split_tender(&method) {
            retire = same_items_draft.await?;
        } else if drafts_on {
            let hold = if method == "manual" {
                let auto = payments.get("manualAutoCancel").and_then(J::as_str);
                let after = payments.get("manualCancelAfterHours").and_then(J::as_f64).unwrap_or(0.0);
                let hours = if auto == Some("off") || (auto != Some("on") && after <= 0.0) { 0.0 } else { (if after > 0.0 { after } else { 6.0 }).clamp(1.0, 72.0) };
                (if hours > 0.0 { hours } else { 48.0 }) * 60.0
            } else {
                let m = payments.get("expireUnpaidAfterMinutes").and_then(J::as_f64).unwrap_or(30.0);
                if m > 0.0 {
                    m
                } else {
                    30.0
                }
            };
            draft = Some((hold, same_items_draft.await?));
        }
        let reuse = draft.as_ref().and_then(|d| d.1).is_some();
        if !reuse {
            // `findRecentDuplicateCheckout`.
            if (k_email.is_some() || k_phone.is_some()) && window > 0.0 {
                let rows = tx
                    .query(
                        "select o.id, (o.status = 'draft' or (o.status = 'open' and o.checkout_paid_at is null \
                            and o.payment_method is distinct from 'cod' and o.payment_status <> 'authorized')) \
                         from \"order\" o where o.status <> 'cancelled' \
                           and (o.status <> 'draft' or (o.draft_source = 'checkout' and o.draft_expired_at is null)) \
                           and o.imported_from is null \
                           and coalesce(o.last_activity_at, o.placed_at) >= now() - ($1::float8 * interval '1 hour') \
                           and (($2::text is not null and lower(trim(o.email)) = $2) \
                             or ($3::text is not null and right(regexp_replace(o.phone, '[^0-9]', '', 'g'), 10) = $3)) \
                           and o.id is distinct from $4 \
                         order by coalesce(o.last_activity_at, o.placed_at) desc limit 20",
                        &[&window, &k_email, &k_phone, &retire],
                    )
                    .await?;
                if !rows.is_empty() {
                    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
                    let ls = tx.query("select order_id, variant_id, quantity from order_line where order_id = any($1)", &[&ids]).await?;
                    let same: Vec<&tokio_postgres::Row> = rows.iter().filter(|r| lines_of(&rows, &ls, r.get(0)) == want).collect();
                    let unpaid = same.iter().find(|r| r.get::<_, bool>(1));
                    let again = input.get("orderAgain").and_then(Value::as_bool) == Some(true);
                    if let Some(u) = unpaid {
                        return Ok(refused("DUPLICATE_CHECKOUT", json!({ "kind": "unpaid", "orderId": u.get::<_, Uuid>(0).to_string() })));
                    }
                    if let Some(p) = same.first().filter(|_| !again) {
                        return Ok(refused("DUPLICATE_CHECKOUT", json!({ "kind": "placed", "orderId": p.get::<_, Uuid>(0).to_string() })));
                    }
                }
            }
            // `recentUnpaidCheckouts`.
            let device = s(input, "checkoutDeviceId").map(|d| d.trim().to_string()).filter(|d| !d.is_empty());
            if method != "cod" && per_hour > 0.0 && (k_email.is_some() || k_phone.is_some() || device.is_some()) {
                let r = tx
                    .query(
                        "select count(*) filter (where $1::text is not null and lower(trim(o.email)) = $1), \
                                count(*) filter (where $2::text is not null and right(regexp_replace(o.phone, '[^0-9]', '', 'g'), 10) = $2), \
                                count(*) filter (where $3::text is not null and o.checkout_device_id = $3) \
                         from \"order\" o where (o.status <> 'draft' or o.draft_source = 'checkout') and o.checkout_paid_at is null \
                           and o.payment_method <> 'cod' and o.payment_status <> 'authorized' and o.imported_from is null \
                           and coalesce(o.last_activity_at, o.placed_at) >= now() - interval '1 hour' \
                           and (($1::text is not null and lower(trim(o.email)) = $1) \
                             or ($2::text is not null and right(regexp_replace(o.phone, '[^0-9]', '', 'g'), 10) = $2) \
                             or ($3::text is not null and o.checkout_device_id = $3))",
                        &[&k_email, &k_phone, &device],
                    )
                    .await?;
                let r = &r[0];
                let count = r.get::<_, i64>(0).max(r.get::<_, i64>(1)).max(r.get::<_, i64>(2));
                if count as f64 >= per_hour {
                    return Ok(refused("TOO_MANY_UNPAID_CHECKOUTS", json!({ "count": count })));
                }
            }
        }
    }

    // ---- assessRisk ----
    let (installed, _) = delivery_db::apps_settings(apps.as_ref().unwrap_or(&Value::Null));
    if checkout.is_some() && installed.iter().any(|a| a == "cod-rto") {
        return Ok(Plan::Fallback("cod-rto app"));
    }

    // ---- reserveStock ----
    let buyer = state_code(state.as_deref()).map(str::to_string);
    let route_lines: Vec<(Uuid, i64, bool, Option<(bool, Option<i64>)>)> = lines.iter().map(|l| (l.variant, l.quantity, false, None)).collect();
    let ship_settings = delivery_db::load_shipping_settings(tx).await?;
    let routed = match route_for_order(tx, &ship_settings, &route_lines, buyer.as_deref()).await? {
        None => return Ok(Plan::Fallback("no shipping location")),
        Some(Routed::NoLocation) => return Ok(refused("CANNOT_SHIP_TO_STATE", json!({ "state": buyer }))),
        Some(Routed::OutOfStock(v)) => return Ok(refused("OUT_OF_STOCK", json!({ "variantId": v.to_string() }))),
        Some(Routed::Parcels(p)) => p,
    };
    let parcels = if draft.is_some() { vec![] } else { routed.clone() };

    // ---- createOrder ----
    let market_id = match wanted_market {
        Some(m) => {
            let cur = tx.query("select upper(currency) from market where id = $1", &[&m]).await?;
            match cur.first().map(|r| r.get::<_, String>(0)) {
                Some(c) if c != "INR" => return Ok(Plan::Fallback("market in another currency")),
                Some(_) => Some(m),
                None => None,
            }
        }
        None => None,
    };
    let store_adj = payments.get("adjustments").and_then(|a| a.get(&method)).map(J::to_value);
    let cod_fee = shipping.as_ref().and_then(|o| o.get("codSurchargePaise")).and_then(J::as_f64);
    let adjustment: Option<Value> = match (method.as_str(), cod_fee) {
        ("cod", Some(fee)) => {
            let label = store_adj.as_ref().and_then(|a| a.get("label")).and_then(Value::as_str).filter(|l| !l.is_empty()).unwrap_or("Cash on delivery fee");
            Some(json!({ "type": "fixed", "value": fee, "label": label }))
        }
        _ => store_adj,
    };
    let adjustment_paise = summary::adjustment_paise(discounted as f64, adjustment.as_ref()) as i64;
    let total = order_total(discounted, adjustment_paise, shipping_paise);
    let courier_request = checkout.as_ref().and_then(|c| clean_courier_request(c.get("courierRequest").and_then(Value::as_str)));
    let tags: Vec<&str> = if courier_request.is_some() { vec!["courier-request"] } else { vec![] };
    let comp = composition(apps.as_ref());
    let rate_of = |l: &Line| -> f64 {
        if !l.taxable || comp {
            0.0
        } else {
            l.gst_rate.unwrap_or(store_rate).max(0.0)
        }
    };
    let store_st = store_state(store_address.as_ref());
    let ship_to = state.as_deref();
    let line_at = |key: &str| key.parse::<usize>().ok().and_then(|i| lines.get(i));
    let gross = |p: &super::split::RParcel| -> i64 { p.lines.iter().map(|(k, q)| q * line_at(k).map_or(0, |l| l.unit)).sum() };
    let parcel_gross: Vec<(Uuid, i64)> = parcels.iter().map(|p| (p.location, gross(p))).collect();
    let origin = tax_origin(tx, &parcel_gross, store_st.as_deref()).await?;
    let registration = origin.reg;
    let origin_state = origin.state.clone();
    let reduction = discount + (-adjustment_paise).max(0);
    let mut parcel_json: Vec<Value> = Vec::new();
    let mut parcel_money: Vec<Value> = Vec::new();
    let full: OrderGst = if parcels.is_empty() {
        let ls: Vec<(f64, f64)> = lines.iter().map(|l| ((l.quantity * l.unit) as f64, rate_of(l))).collect();
        compute_order_gst_full(&ls, total as f64, Some(reduction as f64), ship_to, origin_state.as_deref())
    } else {
        let goods: Vec<f64> = parcels.iter().map(|p| gross(p).max(0) as f64).collect();
        let discounts = share(discount as f64, &goods);
        let adjustments = share(adjustment_paise as f64, &goods);
        let ships_share = share(shipping_paise as f64, &goods);
        let mut parts: Vec<OrderGst> = Vec::new();
        for (i, p) in parcels.iter().enumerate() {
            let at = tax_origin(tx, &[(p.location, gross(p))], store_st.as_deref()).await?;
            let composite = match at.reg {
                Some(r) => !tx.query("select 1 from gst_registration where id = $1 and registration_type = 'composition'", &[&r]).await?.is_empty(),
                None => false,
            };
            let pl: Vec<(f64, f64)> = p.lines.iter().filter_map(|(k, q)| line_at(k).map(|l| ((q * l.unit) as f64, if composite { 0.0 } else { rate_of(l) }))).collect();
            let ptotal = goods[i] - discounts[i] + adjustments[i] + ships_share[i];
            let pg = compute_order_gst_full(&pl, ptotal, Some(discounts[i] + (-adjustments[i]).max(0.0)), ship_to, at.state.as_deref());
            let g = pg.g.clone();
            let mut pl_out: Vec<Value> =
                p.lines.iter().filter_map(|(k, q)| line_at(k).map(|l| json!({ "variantId": l.variant.to_string(), "quantity": q }))).collect();
            pl_out.sort_by_key(|v| format!("{}:{}", v["variantId"], v["quantity"]));
            parcel_json.push(json!({
                "locationId": p.location.to_string(),
                "status": if p.on_hold { "on_hold" } else { "open" },
                "needsTransfer": p.needs_transfer,
                "subtotalPaise": goods[i],
                "discountPaise": discounts[i],
                "adjustmentPaise": adjustments[i],
                "shippingPaise": ships_share[i],
                "totalPaise": ptotal,
                "taxPaise": g.tax,
                "gstRegistrationId": at.reg.or(registration).map(|u| u.to_string()),
                "lines": pl_out,
            }));
            parcel_money.push(json!({
                "subtotalPaise": jnum(goods[i]),
                "discountPaise": jnum(discounts[i]),
                "adjustmentPaise": jnum(adjustments[i]),
                "shippingPaise": jnum(ships_share[i]),
                "totalPaise": jnum(ptotal),
                "taxPaise": jnum(g.tax),
                "taxBreakdown": order_gst_json(&pg),
                "taxOrigin": at.json(),
                "gstRegistrationId": at.reg.map(|u| u.to_string()),
            }));
            parts.push(pg);
        }
        merge_order_gst(&parts)
    };
    let tax: Gst = full.g.clone();
    let rate_id = shipping.as_ref().and_then(|o| o.get("rateId")).and_then(J::as_str).map(String::from);
    let shipping_rate_id = rate_id.filter(|r| !r.starts_with("local:") && !r.starts_with("pickup:")).map(|r| {
        let first = r.split('+').next().unwrap_or(&r).to_string();
        first.split('~').next().unwrap_or(&first).to_string()
    });
    let reuse_id = draft.as_ref().and_then(|d| d.1);
    let email = checkout.as_ref().and_then(|c| s(c, "email")).map(|e| e.trim().to_string()).filter(|e| !e.is_empty());
    let phone = contact.as_ref().map(|c| c.1.clone()).or_else(|| checkout.as_ref().and_then(|c| s(c, "phone")));
    let pays_online = method != "cod" && method != "manual";
    let mut outbox: Vec<&str> = vec![];
    if !(total > 0 && pays_online) && draft.is_none() {
        outbox.push("order.placed");
    }
    if draft.is_some() && method == "manual" && reuse_id.is_none() {
        outbox.push("order.transfer_requested");
    }
    let mut notes: Vec<String> = vec![];
    if let Some(c) = &courier_request {
        if reuse_id.is_none() {
            notes.push(format!("Shopper asked for another courier: {c}. Call them with the price before you ship."));
        }
    }
    if reuse_id.is_some() {
        notes.push("Shopper checked out again".into());
    }
    let order_lines: Vec<Value> = lines
        .iter()
        .map(|l| {
            json!({
                "variantId": l.variant.to_string(),
                "title": l.title,
                "variantTitle": l.variant_title,
                "quantity": l.quantity,
                "unitPricePaise": l.unit,
                "gstRatePercent": rate_of(l),
                "hsCode": l.hs_code,
                "giftCard": false,
                "requiresShipping": l.requires_shipping,
                "dealExtra": l.deal_extra,
                "preorder": false,
                "preorderCampaignId": Value::Null,
                "costAtSalePaise": l.cost,
            })
        })
        .collect();

    // ---- checkShownTotal ----
    if let Some(detail) = shown_total_refusal(input.get("shownTotal"), total) {
        return Ok(refused("TOTAL_WENT_UP", detail));
    }

    // ---- recordPaymentAttempt ----
    if let Some(id) = reuse_id {
        let failed: i64 = tx
            .query(
                "select count(*) from payment where order_id = $1 and purpose = 'order' and status = 'failed' and created_at >= now() - interval '1 hour'",
                &[&id],
            )
            .await?[0]
            .get(0);
        if failed >= FAILED_TRIES_PER_HOUR {
            return Ok(refused("TOO_MANY_PAYMENT_TRIES", json!({ "orderId": id.to_string() })));
        }
    }

    if let Some(f) = facts {
        f.routed = routed;
        f.parcel_money = parcel_money;
        f.tax = order_gst_json(&full);
        f.origin = origin.json();
        f.shipping = shipping.as_ref().map(J::to_value);
        f.applied = applied.clone();
        f.contact = contact.clone();
        f.pincode = pincode.clone();
        f.courier_request = courier_request.clone();
        f.variants = lines.iter().map(|l| l.variant).collect();
    }
    let label = applied.as_ref().map(|a| a.label.clone());
    Ok(Plan::Answer(json!({
        "refused": Value::Null,
        "order": {
            "status": if draft.is_some() { "draft" } else { "open" },
            "subtotalPaise": subtotal,
            "discountPaise": discount,
            "shippingPaise": shipping_paise,
            "paymentAdjustmentPaise": adjustment_paise,
            "paymentAdjustmentLabel": if adjustment_paise != 0 { adjustment.as_ref().and_then(|a| a.get("label")).cloned().unwrap_or(Value::Null) } else { Value::Null },
            "totalPaise": total,
            "tax": gst_json(&tax),
            "taxRegime": "domestic_gst",
            "gstRegistrationId": registration.map(|u| u.to_string()),
            "discountId": applied.as_ref().map(|a| a.rule.id.clone()),
            "discountCode": applied.as_ref().and_then(|a| a.rule.code.clone()),
            "discountLabel": label,
            "shippingRateId": shipping_rate_id,
            "shippingRateName": shipping.as_ref().and_then(|o| o.get("name")).and_then(J::as_str),
            "paymentMethod": method,
            "isTest": provider.get("mode").and_then(Value::as_str) == Some("test"),
            "email": email,
            "phone": phone,
            "buyerGstin": Value::Null,
            "buyerBusinessName": contact.as_ref().and_then(|c| c.2.clone()),
            "customerNote": contact.as_ref().and_then(|c| c.3.clone()),
            "checkoutDeviceId": s(input, "checkoutDeviceId"),
            "tags": tags,
            "depositPaise": Value::Null,
            "balanceDuePaise": Value::Null,
            "marketId": market_id.map(|u| u.to_string()),
            "cartId": cart.to_string(),
        },
        "lines": order_lines,
        "parcels": parcel_json,
        "draft": draft.map(|d| json!({ "holdMinutes": d.0, "reuseId": d.1.map(|u| u.to_string()) })),
        "retireDraftId": retire.map(|u| u.to_string()),
        "attempt": { "provider": method, "amountPaise": total },
        "outbox": outbox,
        "notes": notes,
        "cartConverted": true,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_rules() {
        assert_eq!(checkout_pincode("110 001").as_deref(), Some("110001"));
        assert_eq!(checkout_pincode("010001"), None);
        assert_eq!(normalise_mobile("+91 98765 43210").as_deref(), Some("9876543210"));
        assert_eq!(normalise_mobile("09876543210").as_deref(), Some("9876543210"));
        assert_eq!(normalise_mobile("12345"), None);
        assert_eq!(phone_key(Some("+91 98765-43210")).as_deref(), Some("9876543210"));
        let a = Uuid::nil();
        assert_eq!(items_key(&[(Some(a), 1), (None, 2), (Some(a), 2)]), format!("{a}:3,custom:2"));
        assert_eq!(clean_courier_request(Some("  DTDC   please ")).as_deref(), Some("DTDC please"));
        assert_eq!(share(-5.0, &[1.0, 1.0]), vec![-3.0, -2.0]);
    }
}
