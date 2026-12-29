//! Money round 22 (26 Dec, unswept): the draft cases rounds 18 and 20 handed back.
//!
//! Sources: core order/drafts.ts (`convertDraft`), order/draft-place.ts (`routeAndBillDraft`),
//! order/checkout-draft.ts (`convertCheckoutDraft`), order/draft-market.ts
//! (`assertDraftOrderSellable`), tax/export-mode.ts (`exportTaxRegime`), checkout/address-abroad.ts
//! (`checkoutCountry`, `isAbroad`, `taxRegimeFor`), order/draft-preorder.ts (`draftPreorders`,
//! `routingPreorder`, `markPreorderLines`), preorder/settings.ts (`resolvePreorderSettings`,
//! `resolveShipDate`), preorder/campaigns.ts (`campaignApplies`), order/parcel-rule-split.ts
//! (`splitByDeliveryRoutes`), shipping/delivery-options/booking.ts (`saveParcelIds`,
//! `withParcelIds`), order/draft-store-credit.ts (`spendDraftStoreCredit`), discounts/usage.ts
//! (`countDraftDiscountUses`), order/aggregate-status.ts (`paysOnlineAtCheckout`) and
//! api services/draft.service.ts (`outOfStockMessage`).
//!
//! Now in Rust: a shopper's checkout draft converted by staff, a draft abroad (market checks,
//! COD refusal, export regime, zero-rated under a LUT), store credit applied on a draft, saved
//! delivery routes (split parcels, their ids stamped back), a line without a variant (routed as
//! out of stock, as TS does), a variant's own pre-order setting, pre-orders and bundles in
//! routing (kit_writes_money18), `OutOfStock` / `PreorderLimitReached` worded per line, and a
//! non-ASCII email with a code.
//!
//! Still hands back, each before the first write unless said:
//! - an override or campaign date JS `new Date(text)` reads in the server's local time or in a
//!   form Rust cannot be sure of (only `YYYY-MM-DD` and RFC 3339 strings, numbers and blanks
//!   are read here), and override values that are not numbers where TS does arithmetic on them;
//! - abroad with a country code that is not ASCII (JS `toUpperCase` differs) or that is not in
//!   the copied `Intl.DisplayNames` table when no market sells there (the message names it);
//! - an email that starts or ends with U+0085 or U+FEFF (JS `trim` and Rust `trim` disagree on
//!   exactly those two);
//! - routing's own: no location fulfils online orders (TS picks the default location, which may
//!   create one).

use super::kit_writes_a::{back, now};
use super::kit_writes_money18::{Parcel, RouteErr, RouteLine};
use super::kit_writes_money20::{tax_parcels, GstLine, Money, OrderGst, Origin};
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{konst, Ctx};
use chrono::{DateTime, NaiveDate, TimeZone, Utc};
use serde_json::{json, Map, Value};
use uuid::Uuid;

fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg.into()))
}

fn internal() -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

/// JS `String.prototype.trim` (White_Space plus U+FEFF, without U+0085).
fn js_trim(s: &str) -> &str {
    super::mo_values::js_trim(s)
}

/// An email JS and Rust would trim differently.
fn trim_differs(s: &str) -> bool {
    let ends = |c: char| c == '\u{85}' || c == '\u{feff}';
    s.starts_with(ends) || s.ends_with(ends)
}

// ---- countries and the export regime --------------------------------------------------------------

/// `checkoutCountry(raw)`: "au", " AU " → "AU"; anything else → "IN".
fn checkout_country(raw: Option<&str>) -> String {
    let code = raw.map(|r| js_trim(r).to_uppercase()).unwrap_or_default();
    if code.len() == 2 && code.bytes().all(|b| b.is_ascii_uppercase()) {
        code
    } else {
        "IN".into()
    }
}

fn is_abroad(raw: Option<&str>) -> bool {
    checkout_country(raw) != "IN"
}

/// `exportTaxRegime(tx, storeId, country)`.
async fn export_tax_regime(ctx: &Ctx<'_>, country: Option<&str>) -> R<&'static str> {
    if !is_abroad(country) {
        return Ok("domestic_gst");
    }
    let mode = query_opt_c(ctx, r#"select settings ->> 'exportMode' as mode from invoice_settings where store_id = $1 limit 1"#, &[&ctx.scope.member.store_id])
        .await?
        .and_then(|r| r.get::<_, Option<String>>(0));
    Ok(if mode.as_deref() == Some("igst") { "export_igst" } else { "export_lut" })
}

/// `assertDraftSellable` at the draft's saved country (`assertDraftOrderSellable`).
async fn assert_draft_sellable(ctx: &Ctx<'_>, order: Uuid, country: Option<&str>, method: Option<&str>) -> R<()> {
    if !is_abroad(country) {
        return Ok(());
    }
    if method == Some("cod") {
        return Err(bad("Cash on delivery is not offered for addresses outside India. Pick another payment method."));
    }
    let raw = country.unwrap_or("IN");
    if !raw.is_ascii() {
        return Err(back("convertDraft: a country code that is not ASCII (JS toUpperCase)"));
    }
    let up = js_trim(raw).to_ascii_uppercase();
    let code = if up.is_empty() { "IN".to_string() } else { up };
    let variants: Vec<Uuid> = query_c(ctx, r#"select "variant_id" from "order_line" where "order_line"."order_id" = $1"#, &[&order])
        .await?
        .iter()
        .filter_map(|r| r.get::<_, Option<Uuid>>(0))
        .collect();
    let markets = super::kit_writes_money17::store_markets(ctx).await?;
    let Some(m) = markets.iter().find(|m| (m.enabled || m.is_primary) && m.countries.contains(&code)) else {
        // `DraftNoMarket(country)`: `Intl.DisplayNames(['en'], { type: 'region' }).of(code)`.
        let Some(name) = konst!("markets_consts").get("names").and_then(|n| n.get(code.as_str())).and_then(Value::as_str) else {
            return Err(back("convertDraft: no market sells to a country Rust has no English name for (Intl.DisplayNames)"));
        };
        return Err(bad(format!("No market sells to {name}. Create one in Markets, then convert the draft.")));
    };
    let unsold = super::kit_writes_money17::unsold_variants(ctx, m.id, &variants).await?;
    if !unsold.is_empty() {
        return Err(bad(format!("Some products on this draft are not sold in {}. Remove them, or add them to its catalog.", m.name)));
    }
    Ok(())
}

// ---- pre-orders ------------------------------------------------------------------------------------

/// `PreorderSettings`, the fields routing and `markPreorderLines` read.
#[derive(Clone, Default)]
pub(super) struct PreSet {
    pub enabled: bool,
    pub limit: Option<i64>,
    pub campaign: Option<Uuid>,
    pub ship_date: Option<DateTime<Utc>>,
    pub ships_in_days: Option<f64>,
}

/// JS `new Date(value)` for the values Rust reads exactly; None when TS gets null.
fn js_date(v: &Value) -> R<Option<DateTime<Utc>>> {
    let unsure = || back("pre-order date Rust cannot read as JS new Date does");
    match v {
        Value::Null | Value::Bool(false) => Ok(None),
        Value::String(s) if s.is_empty() => Ok(None),
        Value::Number(n) => {
            let ms = n.as_f64().ok_or_else(unsure)?;
            if ms == 0.0 {
                return Ok(None);
            }
            if !ms.is_finite() || ms.abs() > 8.64e15 {
                return Ok(None);
            }
            Ok(Utc.timestamp_millis_opt(ms.trunc() as i64).single())
        }
        Value::String(s) => {
            if s.len() == 10 {
                let d = NaiveDate::parse_from_str(s, "%Y-%m-%d").map_err(|_| unsure())?;
                return Ok(Some(d.and_hms_opt(0, 0, 0).ok_or_else(unsure)?.and_utc()));
            }
            // Only full RFC 3339 with a zone (a time without one is local time in JS).
            let t = DateTime::parse_from_rfc3339(s).map_err(|_| unsure())?;
            Ok(Some(t.with_timezone(&Utc)))
        }
        _ => Err(unsure()),
    }
}

fn whole(v: &Value) -> R<Option<i64>> {
    match v {
        Value::Null => Ok(None),
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 9.0e15 => Ok(Some(f as i64)),
            _ => Err(back("pre-order limit Rust cannot compare as JS does")),
        },
        _ => Err(back("pre-order limit that is not a number")),
    }
}

/// `draftPreorders(ctx, variantIds)`: each variant's settings, a campaign judged with no market.
pub(super) async fn draft_preorders(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<Vec<(Uuid, PreSet)>> {
    let mut wanted: Vec<Uuid> = Vec::new();
    for id in ids {
        if !wanted.contains(id) && !id.is_nil() {
            wanted.push(*id);
        }
    }
    if wanted.is_empty() {
        return Ok(vec![]);
    }
    let rows = query_c(
        ctx,
        r#"select "variant"."id", "variant"."preorder_override", "product"."preorder_campaign_id", "product"."preorder_own", "product"."preorder_enabled", "product"."preorder_ship_date", "product"."preorder_ships_in_days", "product"."preorder_limit" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id" = any($1)"#,
        &[&wanted],
    )
    .await?;
    let mut cids: Vec<Uuid> = rows.iter().filter_map(|r| r.get::<_, Option<Uuid>>(2)).collect();
    cids.sort();
    cids.dedup();
    // (id, status, ship date, ships in days, limit, markets, channels)
    type Camp = (Uuid, String, Option<DateTime<Utc>>, Option<i32>, Option<i32>, Vec<Uuid>, Vec<String>);
    let camps: Vec<Camp> = if cids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "id", "status", "ship_date", "ships_in_days", "limit", "market_ids", "channels"::text[] from "preorder_campaign" where "preorder_campaign"."id" = any($1)"#,
            &[&cids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4), r.get(5), r.get(6)))
        .collect()
    };
    let primary: Option<Uuid> = if camps.is_empty() {
        None
    } else {
        query_opt_c(ctx, r#"select "id" from "market" where "market"."is_primary" = true"#, &[]).await?.map(|r| r.get(0))
    };
    let mut out = Vec::new();
    for r in &rows {
        let vid: Uuid = r.get(0);
        let over: Option<Value> = r.get(1);
        let cid: Option<Uuid> = r.get(2);
        let own: Vec<String> = r.get(3);
        let keeps = |f: &str| own.iter().any(|o| o == f);
        let (p_on, p_date, p_days, p_limit): (bool, Option<DateTime<Utc>>, Option<i32>, Option<i32>) = (r.get(4), r.get(5), r.get(6), r.get(7));
        // `campaignApplies(c, { marketId: null, primaryMarketId, channel: 'online_store' })`.
        let camp = cid.and_then(|c| camps.iter().find(|x| x.0 == c)).filter(|c| {
            c.1 == "active" && c.6.iter().any(|x| x == "online_store") && (c.5.is_empty() || primary.is_some_and(|m| c.5.contains(&m)))
        });
        let mut s = match camp {
            Some(c) => PreSet {
                enabled: true,
                ship_date: if keeps("shipping") { p_date } else { c.2 },
                ships_in_days: if keeps("shipping") { p_days } else { c.3 }.map(f64::from),
                limit: if keeps("limit") { p_limit } else { c.4 }.map(i64::from),
                campaign: Some(c.0),
            },
            None => PreSet { enabled: p_on, ship_date: p_date, ships_in_days: p_days.map(f64::from), limit: p_limit.map(i64::from), campaign: None },
        };
        // `if (!override) return base`: a jsonb null, false, 0 or "" is no override.
        let truthy = match &over {
            None | Some(Value::Null) | Some(Value::Bool(false)) => false,
            Some(Value::Number(n)) => n.as_f64() != Some(0.0),
            Some(Value::String(t)) => !t.is_empty(),
            _ => true,
        };
        if truthy {
            let o = over.clone().unwrap_or(Value::Null);
            let get = |k: &str| o.as_object().and_then(|m| m.get(k));
            s.enabled = s.enabled && get("enabled") != Some(&Value::Bool(false));
            if let Some(d) = get("shipDate") {
                s.ship_date = js_date(d)?;
            }
            if let Some(n) = get("shipsInDays") {
                s.ships_in_days = match n {
                    Value::Null => None,
                    Value::Number(x) => x.as_f64(),
                    _ => return Err(back("pre-order shipsInDays that is not a number")),
                };
            }
            if let Some(l) = get("limit").filter(|l| !l.is_null()) {
                s.limit = whole(l)?;
            }
        }
        out.push((vid, s));
    }
    Ok(out)
}

/// `resolveShipDate(settings, from)`.
fn resolve_ship_date(s: &PreSet, from: DateTime<Utc>) -> Option<DateTime<Utc>> {
    if s.ship_date.is_some() {
        return s.ship_date;
    }
    match s.ships_in_days {
        Some(d) if d >= 0.0 => Utc.timestamp_millis_opt(from.timestamp_millis() + (d * 86_400_000.0).trunc() as i64).single(),
        _ => None,
    }
}

// ---- saved delivery routes -------------------------------------------------------------------------

fn includes(list: Option<&Value>, v: &str) -> bool {
    list.and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str() == Some(v)))
}

fn has_len(list: Option<&Value>) -> bool {
    match list {
        Some(Value::Array(a)) => !a.is_empty(),
        Some(Value::String(s)) => !s.is_empty(),
        _ => false,
    }
}

/// `splitByDeliveryRoutes(parcels, delivery, variantOf)`.
fn split_by_delivery_routes(parcels: Vec<Parcel>, delivery: Option<&Value>, variant_of: &dyn Fn(&str) -> Option<String>) -> Vec<Parcel> {
    let routes_all: Vec<&Value> = delivery.and_then(|d| d.get("parcels")).and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default();
    if !routes_all.iter().any(|r| has_len(r.get("variantIds"))) {
        return parcels;
    }
    let mut out = Vec::new();
    for parcel in parcels {
        let loc = parcel.location.to_string();
        let here: Vec<&Value> = routes_all.iter().copied().filter(|r| r.get("locationId").and_then(Value::as_str) == Some(loc.as_str())).collect();
        let same: Vec<&Value> = here.iter().copied().filter(|r| r.get("onHold") == Some(&Value::Bool(parcel.on_hold))).collect();
        let at = if same.is_empty() { here } else { same };
        let vid = |k: &str| variant_of(k).unwrap_or_default();
        let routes: Vec<&Value> = at.into_iter().filter(|r| parcel.lines.iter().any(|l| includes(r.get("variantIds"), &vid(&l.0)))).collect();
        if routes.len() < 2 {
            out.push(parcel);
            continue;
        }
        let owner = |k: &str| routes.iter().position(|r| includes(r.get("variantIds"), &vid(k))).unwrap_or(0);
        for i in 0..routes.len() {
            let lines: Vec<(String, i64)> = parcel.lines.iter().filter(|l| owner(&l.0) == i).cloned().collect();
            if !lines.is_empty() {
                out.push(Parcel { location: parcel.location, needs_transfer: parcel.needs_transfer, lines, on_hold: parcel.on_hold });
            }
        }
    }
    out
}

/// A placed parcel (`ParcelRef`): id, location, on hold, its variants.
struct Made {
    id: Uuid,
    location: Uuid,
    on_hold: bool,
    variants: Vec<String>,
}

/// `sameGoods(a, b)`: either side empty, or one shared variant.
fn same_goods(a: &[String], b: Option<&Value>) -> bool {
    a.is_empty() || !has_len(b) || a.iter().any(|v| includes(b, v))
}

fn matches(m: &Made, p: &Value) -> bool {
    p.get("locationId").and_then(Value::as_str) == Some(m.location.to_string().as_str())
        && p.get("onHold") == Some(&Value::Bool(m.on_hold))
        && same_goods(&m.variants, p.get("variantIds"))
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => false,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        _ => true,
    }
}

/// `withParcelIds(delivery, made)`: Some(new delivery) when anything was stamped.
fn with_parcel_ids(delivery: &Value, made: &[Made]) -> Option<Value> {
    if truthy(delivery.get("lateQuote")) {
        // `withLateIds`.
        let late = delivery.get("lateQuote")?;
        let parcels = late.get("parcels").and_then(Value::as_array)?;
        if !parcels.iter().any(|p| !truthy(p.get("fulfillmentOrderId"))) {
            return None;
        }
        let next: Vec<Value> = parcels
            .iter()
            .map(|p| {
                let mut o = p.as_object().cloned().unwrap_or_default();
                let kept = p.get("fulfillmentOrderId").filter(|v| !v.is_null()).cloned();
                let id = kept.or_else(|| made.iter().find(|m| matches(m, p)).map(|m| Value::String(m.id.to_string())));
                match id {
                    Some(v) => {
                        o.insert("fulfillmentOrderId".into(), v);
                    }
                    None => {
                        o.remove("fulfillmentOrderId");
                    }
                }
                Value::Object(o)
            })
            .collect();
        let mut l = late.as_object().cloned().unwrap_or_default();
        l.insert("parcels".into(), Value::Array(next));
        let mut d = delivery.as_object().cloned().unwrap_or_default();
        d.insert("lateQuote".into(), Value::Object(l));
        return Some(Value::Object(d));
    }
    let parcels = delivery.get("parcels").and_then(Value::as_array).filter(|a| !a.is_empty())?;
    let mut taken: Vec<Uuid> = Vec::new();
    let mut changed = false;
    let next: Vec<Value> = parcels
        .iter()
        .map(|p| {
            if truthy(p.get("fulfillmentOrderId")) {
                return p.clone();
            }
            let Some(m) = made.iter().find(|m| !taken.contains(&m.id) && matches(m, p)) else { return p.clone() };
            taken.push(m.id);
            changed = true;
            let mut o = p.as_object().cloned().unwrap_or_default();
            o.insert("fulfillmentOrderId".into(), Value::String(m.id.to_string()));
            Value::Object(o)
        })
        .collect();
    if !changed {
        return None;
    }
    let mut d = delivery.as_object().cloned().unwrap_or_default();
    d.insert("parcels".into(), Value::Array(next));
    Some(Value::Object(d))
}

/// `saveParcelIds(tx, orderId, made)`.
async fn save_parcel_ids(ctx: &Ctx<'_>, order: Uuid, made: &[Made]) -> R<()> {
    let Some(row) = query_opt_c(ctx, r#"select "shipping" from "order" where "order"."id" = $1"#, &[&order]).await? else { return Ok(()) };
    let Some(shipping) = row.get::<_, Option<Value>>(0).filter(truthy_ref) else { return Ok(()) };
    let Some(delivery) = shipping.get("delivery").filter(|d| !d.is_null()) else { return Ok(()) };
    let Some(stamped) = with_parcel_ids(delivery, made) else { return Ok(()) };
    let mut s: Map<String, Value> = shipping.as_object().cloned().unwrap_or_default();
    s.insert("delivery".into(), stamped);
    exec_c(ctx, r#"update "order" set "shipping" = $1 where "order"."id" = $2"#, &[&Value::Object(s), &order]).await?;
    Ok(())
}

fn truthy_ref(v: &Value) -> bool {
    truthy(Some(v))
}

// ---- routeAndBillDraft -----------------------------------------------------------------------------

/// An order line as the draft engine reads it.
pub(super) struct DLine {
    pub id: Uuid,
    pub variant: Option<Uuid>,
    pub gift_card: bool,
    pub quantity: i32,
    pub unit_price: i32,
    pub gst_rate: Option<i32>,
}

async fn draft_lines(ctx: &Ctx<'_>, order: Uuid) -> R<Vec<DLine>> {
    Ok(query_c(ctx, r#"select "id", "variant_id", "gift_card", "quantity", "unit_price_paise", "gst_rate_percent" from "order_line" where "order_line"."order_id" = $1"#, &[&order])
        .await?
        .iter()
        .map(|r| DLine { id: r.get(0), variant: r.get(1), gift_card: r.get(2), quantity: r.get(3), unit_price: r.get(4), gst_rate: r.get(5) })
        .collect())
}

/// "Not enough stock of Glasspad / Black": `outOfStockMessage(tx, orderId, variantId)`. A line
/// without a variant matches no row (`variant_id = null`), so it gets the plain message.
async fn out_of_stock_message(ctx: &Ctx<'_>, order: Uuid, variant: Uuid) -> R<String> {
    let line = if variant.is_nil() {
        None
    } else {
        query_opt_c(ctx, r#"select "title", "variant_title" from "order_line" where ("order_line"."order_id" = $1 and "order_line"."variant_id" = $2)"#, &[&order, &variant]).await?
    };
    let name: Option<String> = line.map(|r| {
        let title: String = r.get(0);
        match r.get::<_, Option<String>>(1) {
            Some(vt) if !vt.is_empty() && vt != "Default" => format!("{title} / {vt}"),
            _ => title,
        }
    });
    Ok(match name.filter(|n| !n.is_empty()) {
        Some(n) => format!("Not enough stock of {n} to place this order"),
        None => "Not enough stock to place this order".into(),
    })
}

/// Who converts the draft, for routing's refusal: the router (`convertStoreDraft`'s words) or
/// aftercare's `sendNewItem` (core `convertDraft` straight, its `OutOfStock` reworded).
#[derive(Clone, Copy, PartialEq)]
pub(super) enum Caller {
    Router,
    SendNewItem,
}

/// Routing's refusal as the caller answers it.
async fn route_refusal(ctx: &Ctx<'_>, order: Uuid, e: RouteErr, caller: Caller) -> R<Out> {
    if caller == Caller::SendNewItem {
        return Ok(match e {
            // `PreorderLimitReached` is an `OutOfStock` too.
            RouteErr::OutOfStock(_) | RouteErr::PreorderLimit(_) => bad("The new item is sold out, so it cannot be sent."),
            RouteErr::NoLocation(_) => back("sendNewItem: no location ships to the state (TS words CannotShipToState)"),
        });
    }
    Ok(match e {
        RouteErr::NoLocation(_) => bad("None of your locations ships to this address's state"),
        RouteErr::OutOfStock(v) | RouteErr::PreorderLimit(v) => bad(out_of_stock_message(ctx, order, v).await?),
    })
}

pub(super) struct Billed {
    pub parcels: Vec<Parcel>,
    pub origin: Option<Origin>,
    pub tax: Option<OrderGst>,
    pub regime: &'static str,
}

/// `routeAndBillDraft(ctx, o, lines)`: route and hold (stock guard), bill each parcel from its
/// GSTIN (abroad: no state, zero-rated under a LUT), write the parcels and stamp split routes.
async fn route_and_bill_draft(ctx: &Ctx<'_>, order: Uuid, lines: &[DLine], preorders: &[(Uuid, PreSet)], money: (i32, i32, i32), caller: Caller) -> R<Billed> {
    let store = ctx.scope.member.store_id;
    let o = query_opt_c(ctx, r#"select "shipping_address_id" from "order" where "order"."id" = $1"#, &[&order]).await?;
    let ship_id: Option<Uuid> = o.and_then(|r| r.get(0));
    let ship = match ship_id {
        Some(a) => query_opt_c(ctx, r#"select "state_code", "country" from "address" where "address"."id" = $1"#, &[&a]).await?.map(|r| (r.get::<_, Option<String>>(0), r.get::<_, Option<String>>(1))),
        None => None,
    };
    let country = ship.as_ref().and_then(|s| s.1.clone());
    let regime = export_tax_regime(ctx, country.as_deref()).await?;
    let zero_rated = regime == "export_lut";
    let ship_state: Option<String> = ship.as_ref().filter(|s| !is_abroad(s.1.as_deref())).and_then(|s| s.0.clone());
    let pre_of = |v: Option<Uuid>| v.and_then(|v| preorders.iter().find(|p| p.0 == v)).map(|p| &p.1);
    let route: Vec<RouteLine> = lines
        .iter()
        .map(|l| RouteLine { key: l.id.to_string(), variant: l.variant.unwrap_or(Uuid::nil()), quantity: i64::from(l.quantity), gift_card: l.gift_card })
        .collect();
    let pre: Vec<(String, Option<i64>)> = lines
        .iter()
        .filter(|l| !l.gift_card)
        .filter_map(|l| pre_of(l.variant).filter(|s| s.enabled).map(|s| (l.id.to_string(), s.limit)))
        .collect();
    let routed = match super::kit_writes_money18::route_reserve(ctx, &route, &pre, ship_state.as_deref()).await? {
        Ok((_, p)) => p,
        Err(e) => return Err(route_refusal(ctx, order, e, caller).await?),
    };
    let s = query_opt_c(ctx, r#"select "address", "gst_rate_percent", "apps" from "store" where "store"."id" = $1"#, &[&store]).await?;
    let store_rate: Option<i32> = s.as_ref().map(|r| r.get(1));
    let composition = super::products::tax_composition(s.as_ref().and_then(|r| r.get::<_, Option<Value>>(2)).as_ref());
    let store_state: Option<String> = match super::store_reads::store_address(s.as_ref().and_then(|r| r.get::<_, Option<Value>>(0)).as_ref()) {
        Some(V::O(kv)) => kv.into_iter().find(|(k, _)| k == "state").and_then(|(_, v)| if let V::S(s) = v { Some(s) } else { None }),
        _ => None,
    };
    let saved = query_opt_c(ctx, r#"select "shipping" -> 'delivery' from "order" where "order"."id" = $1"#, &[&order]).await?.and_then(|r| r.get::<_, Option<Value>>(0));
    let variant_of = |key: &str| -> Option<String> { lines.iter().find(|l| l.id.to_string() == key).and_then(|l| l.variant).map(|v| v.to_string()) };
    let parcels = split_by_delivery_routes(routed, saved.as_ref().filter(|d| !d.is_null()), &variant_of);
    let line_of = |key: &str, q: i64| -> GstLine {
        let line = lines.iter().find(|l| l.id.to_string() == key);
        GstLine {
            gross: q * line.map_or(0, |l| i64::from(l.unit_price)),
            rate: match line {
                Some(l) if !l.gift_card && !zero_rated => {
                    if composition { 0 } else { i64::from(l.gst_rate.or(store_rate).unwrap_or(18)).max(0) }
                }
                _ => 0,
            },
        }
    };
    let tax_in: Vec<(Uuid, Vec<GstLine>)> = parcels.iter().map(|p| (p.location, p.lines.iter().map(|(k, q)| line_of(k, *q)).collect())).collect();
    let (origin, tax, bills): (Option<Origin>, Option<OrderGst>, Vec<Money>) = if parcels.is_empty() {
        (None, None, vec![])
    } else {
        let (origin, tax, bills) = tax_parcels(ctx, &tax_in, i64::from(money.0), i64::from(money.1), i64::from(money.2), ship_state.as_deref(), store_state.as_deref()).await?;
        (Some(origin), tax, bills)
    };
    // `createFulfillmentOrders`: every plan carries its money, so it bills under its own origin.
    let mut made: Vec<Made> = Vec::new();
    if !parcels.is_empty() {
        let last: i32 = query_opt_c(ctx, r#"select "position" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" desc limit 1"#, &[&order]).await?.map_or(0, |r| r.get(0));
        let mut position = last;
        for (n, p) in parcels.iter().enumerate() {
            position += 1;
            let m = &bills[n];
            let to32 = |x: i64| i32::try_from(x).map_err(|_| back("convertDraft: an amount past an integer"));
            let status = if p.on_hold { "on_hold" } else { "open" };
            let fo: Uuid = query_opt_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "fulfillment_order" ("id", "store_id", "order_id", "location_id", "gst_registration_id", "position", "status", "needs_transfer", "delivery_estimate", "subtotal_paise", "discount_paise", "adjustment_paise", "shipping_paise", "total_paise", "tax_paise", "tax_breakdown", "tax_origin") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $15, $6, null, $7, $8, $9, $10, $11, $12, $13, $14) returning "id""#),
                &[
                    &store,
                    &order,
                    &p.location,
                    &m.origin.registration_id,
                    &position,
                    &p.needs_transfer,
                    &to32(m.share.subtotal)?,
                    &to32(m.share.discount)?,
                    &to32(m.share.adjustment)?,
                    &to32(m.share.shipping)?,
                    &to32(m.share.total)?,
                    &to32(m.share.gst.tax)?,
                    &m.share.gst.to_json(),
                    &m.origin.to_json(),
                    &status,
                ],
            )
            .await?
            .ok_or_else(|| back("fulfilment order insert returned nothing"))?
            .get(0);
            for (key, q) in &p.lines {
                let line: Uuid = Uuid::parse_str(key).map_err(|_| back("convertDraft: a routing key"))?;
                let q32 = i32::try_from(*q).map_err(|_| back("convertDraft: a quantity past an integer"))?;
                exec_c(
                    ctx,
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    &format!(r#"insert into "fulfillment_order_line" ("id", "store_id", "fulfillment_order_id", "order_line_id", "quantity", "fulfilled_quantity") values ({NEW_ID_SQL}, $1, $2, $3, $4, 0)"#),
                    &[&store, &fo, &line, &q32],
                )
                .await?;
            }
            made.push(Made { id: fo, location: p.location, on_hold: p.on_hold, variants: p.lines.iter().filter_map(|l| variant_of(&l.0)).collect() });
        }
    }
    if parcels.len() > 1 {
        save_parcel_ids(ctx, order, &made).await?;
    }
    Ok(Billed { parcels, origin, tax, regime })
}

/// `markPreorderLines`: a line waiting in an on-hold parcel is a pre-order.
async fn mark_preorder_lines(ctx: &Ctx<'_>, lines: &[DLine], parcels: &[Parcel], preorders: &[(Uuid, PreSet)]) -> R<()> {
    for line in lines {
        let key = line.id.to_string();
        let waits = parcels.iter().any(|p| p.on_hold && p.lines.iter().any(|l| l.0 == key));
        let Some(s) = line.variant.and_then(|v| preorders.iter().find(|p| p.0 == v)).map(|p| &p.1) else { continue };
        if !waits || !s.enabled {
            continue;
        }
        exec_c(
            ctx,
            r#"update "order_line" set "preorder" = true, "preorder_campaign_id" = $1, "preorder_ship_date" = $2 where "order_line"."id" = $3"#,
            &[&s.campaign, &resolve_ship_date(s, now()), &line.id],
        )
        .await?;
    }
    Ok(())
}

// ---- spendDraftStoreCredit -------------------------------------------------------------------------

/// `spendDraftStoreCredit(ctx, { orderId, orderNumber, customerId, hold: false })`: the amount taken.
async fn spend_draft_store_credit(ctx: &Ctx<'_>, order: Uuid, number: i32, customer: Option<Uuid>) -> R<i64> {
    let Some(row) = query_opt_c(
        ctx,
        r#"select "id", "provider_payment_id", "amount_paise" from "payment" where ("payment"."order_id" = $1 and "payment"."provider" = 'store_credit' and "payment"."status" = 'created') limit 1"#,
        &[&order],
    )
    .await?
    else {
        return Ok(0);
    };
    let pid: Uuid = row.get(0);
    let Some(holder) = row.get::<_, Option<String>>(1).filter(|h| !h.is_empty()) else { return Ok(0) };
    let applied = i64::from(row.get::<_, i32>(2));
    if customer.map(|c| c.to_string()).as_deref() != Some(holder.as_str()) {
        return Err(bad("The draft's customer changed after store credit was applied. Apply it again and save."));
    }
    let cust = Uuid::parse_str(&holder).map_err(|_| back("draft store credit holder is not a uuid"))?;
    let balance = super::kit_writes_money::lock_balance(ctx, cust, now()).await?;
    let take = applied.min(balance.max(0));
    if take == 0 {
        exec_c(ctx, r#"delete from "payment" where "payment"."id" = $1"#, &[&pid]).await?;
        return Ok(0);
    }
    let change = super::kit_writes_money::Change {
        customer: cust,
        amount: -take,
        kind: "payment".into(),
        reason: format!("Used on order #{number}"),
        order: Some(order),
        ..Default::default()
    };
    if let Err(e) = super::kit_writes_money::change_store_credit(ctx, &change, now()).await? {
        return Err(bad(e.msg));
    }
    let take32 = i32::try_from(take).map_err(|_| back("store credit past an integer"))?;
    let taken = query_c(
        ctx,
        r#"update "payment" set "status" = 'captured', "amount_paise" = $1, "provider_ref" = $2 where ("payment"."id" = $3 and "payment"."status" = 'created') returning "id""#,
        &[&take32, &format!("store_credit_{order}"), &pid],
    )
    .await?;
    if taken.len() != 1 {
        eprintln!("[money22] draft store credit payment changed during convert");
        return Err(internal());
    }
    Ok(take)
}

// ---- orders.convertDraft: a staff draft ------------------------------------------------------------

/// `convertDraft` after its refusals (kit_writes_money18 `orders_convert_draft`: found, this
/// store's, a draft, not a checkout draft, has lines, has a shipping address when it ships). The
/// order row is already locked.
pub(super) async fn place_draft(ctx: &Ctx<'_>, i: &In, input: &Value, id: Uuid) -> R<V> {
    let out = place_draft_core(ctx, input, id, true).await?;
    record_change(ctx, "orders.convertDraft", i, &out).await;
    Ok(out)
}

/// `convertDraft` itself (core order/drafts.ts) for callers that are not the router: billing's
/// `placeSalesOrder` (procs/billing2/billing3.rs) converts a sales-store draft with no router
/// `order.placed` (`announce` false) and no activity row.
pub(super) async fn place_draft_core(ctx: &Ctx<'_>, input: &Value, id: Uuid, announce: bool) -> R<V> {
    place_draft_as(ctx, input, id, announce, Caller::Router).await
}

/// `convertDraft` with routing's refusal worded for `caller`.
pub(super) async fn place_draft_as(ctx: &Ctx<'_>, input: &Value, id: Uuid, announce: bool, caller: Caller) -> R<V> {
    let o = query_opt_c(
        ctx,
        r#"select "customer_id", "email", "phone", "discount_id", "discount_paise", "payment_adjustment_paise", "shipping_paise", "shipping_address_id", "payment_method", "total_paise", "number", "payment_terms", "payment_due_at", "draft_reserved" from "order" where "order"."id" = $1"#,
        &[&id],
    )
    .await?
    .ok_or_else(|| back("convertDraft: the draft went away"))?;
    let customer: Option<Uuid> = o.get(0);
    let email: Option<String> = o.get(1);
    let phone: Option<String> = o.get(2);
    let discount_id: Option<Uuid> = o.get(3);
    let discount_paise: i32 = o.get(4);
    let adjustment_paise: i32 = o.get(5);
    let shipping_paise: i32 = o.get(6);
    let ship_id: Option<Uuid> = o.get(7);
    let saved_method: Option<String> = o.get(8);
    let total_paise: i32 = o.get(9);
    let number: i32 = o.get(10);
    let terms: Option<String> = o.get(11);
    let fixed_due: Option<DateTime<Utc>> = o.get(12);
    let reserved: Option<Value> = o.get(13);
    let asked_method: Option<String> = input.get("paymentMethod").and_then(Value::as_str).map(str::to_string);

    // ---- reads and hand-backs, before the first write ----
    let country: Option<String> = match ship_id {
        Some(a) => query_opt_c(ctx, r#"select "country" from "address" where "address"."id" = $1"#, &[&a]).await?.and_then(|r| r.get(0)),
        None => None,
    };
    // `draftShipCountry`: the address's country, `IN` without one.
    let ship_country = if ship_id.is_some() { country.clone().unwrap_or_else(|| "IN".into()) } else { "IN".into() };
    assert_draft_sellable(ctx, id, Some(&ship_country), asked_method.as_deref().or(saved_method.as_deref())).await?;
    if discount_id.is_some() && email.as_deref().is_some_and(trim_differs) {
        return Err(back("convertDraft: an email JS and Rust trim differently (U+0085 / U+FEFF)"));
    }
    let lines = draft_lines(ctx, id).await?;
    let ids: Vec<Uuid> = lines.iter().filter_map(|l| l.variant).collect();
    let preorders = draft_preorders(ctx, &ids).await?;

    // ---- writes ----
    if let Some(dis) = discount_id {
        super::kit_writes_money20::record_discount_use(ctx, dis, id, customer, email.as_deref(), phone.as_deref(), discount_paise).await?;
    }
    // `releaseDraftHold`.
    if let Some(list) = reserved.as_ref().and_then(Value::as_array).filter(|a| !a.is_empty()) {
        super::kit_writes_orders5::release_reserved(ctx, list).await?;
        exec_c(ctx, r#"update "order" set "draft_reserved" = null, "reserved_until" = null where "order"."id" = $1"#, &[&id]).await?;
    }
    let billed = route_and_bill_draft(ctx, id, &lines, &preorders, (discount_paise, adjustment_paise, shipping_paise), caller).await?;
    mark_preorder_lines(ctx, &lines, &billed.parcels, &preorders).await?;
    exec_c(
        ctx,
        // rust-api-ok: unitCostSql is a fixed fragment; values are bound
        &format!(
            r#"update "order_line" set "cost_at_sale_paise" = {0}, "cost_purchase_order_id" = null, "cost_estimated" = ("order_line"."preorder" and {0} is not null) where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false)"#,
            super::kit_writes_money20::unit_cost_sql(r#""order_line"."variant_id""#)
        ),
        &[&id],
    )
    .await?;
    let number = if number <= 0 { super::kit_writes_money20::take_order_number(ctx).await? } else { number };
    let credit = spend_draft_store_credit(ctx, id, number, customer).await?;
    let rest = i64::from(total_paise) - credit;
    let method: String = if rest <= 0 { "store_credit".into() } else { asked_method.or(saved_method).unwrap_or_else(|| "manual".into()) };
    let placed = now();
    let due: Option<DateTime<Utc>> = if rest > 0 { super::kit_writes_money20::payment_due_at(terms.as_deref(), placed, fixed_due).flatten() } else { None };
    let cols = returning_list(ctx, "order").await?;
    let regime = billed.regime;
    let row = match (&billed.tax, &billed.origin) {
        (Some(t), Some(org)) => {
            let tax_paise = i32::try_from(t.tax).map_err(|_| back("convertDraft: tax past an integer"))?;
            query_opt_c(
                ctx,
                // rust-api-ok: the column list comes from the table itself
                &format!(r#"update "order" set "number" = $1, "status" = 'open', "payment_method" = $2, "placed_at" = $3, "payment_due_at" = $4, "tax_regime" = $10, "tax_paise" = $5, "tax_breakdown" = $6, "gst_registration_id" = $7, "tax_origin" = $8 where "order"."id" = $9 returning {cols}"#),
                &[&number, &method, &placed, &due, &tax_paise, &t.to_json(), &org.registration_id, &org.to_json(), &id, &regime],
            )
            .await?
        }
        _ => {
            query_opt_c(
                ctx,
                // rust-api-ok: the column list comes from the table itself
                &format!(r#"update "order" set "number" = $1, "status" = 'open', "payment_method" = $2, "placed_at" = $3, "payment_due_at" = $4, "tax_regime" = $6 where "order"."id" = $5 returning {cols}"#),
                &[&number, &method, &placed, &due, &id, &regime],
            )
            .await?
        }
    };
    if rest > 0 {
        let rest32 = i32::try_from(rest).map_err(|_| back("convertDraft: amount past an integer"))?;
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "payment" ("id", "store_id", "order_id", "provider", "provider_ref", "status", "amount_paise") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'pending', $5)"#),
            &[&ctx.scope.member.store_id, &id, &method, &format!("draft_{id}"), &rest32],
        )
        .await?;
    }
    super::order_recompute::recompute(ctx, id).await?;
    // `announceExchangeOrder`.
    if let Some(r) = query_opt_c(ctx, r#"select "id" from "return_request" where ("return_request"."store_id" = $1 and "return_request"."exchange_order_id" = $2) limit 1"#, &[&ctx.scope.member.store_id, &id]).await? {
        let rid: Uuid = r.get(0);
        super::kit_writes_c::outbox(ctx, "return.exchanged", json!({ "orderId": id.to_string(), "returnId": rid.to_string() })).await?;
    }
    // The router: a staff draft announces itself.
    if announce {
        super::kit_writes_c::outbox(ctx, "order.placed", json!({ "orderId": id.to_string() })).await?;
    }
    let out = match row {
        None => V::Null,
        Some(r) => {
            let mut v = row_v(&r);
            let st = query_opt_c(ctx, r#"select "status", "payment_status", "fulfillment_status" from "order" where "order"."id" = $1"#, &[&id]).await?;
            if let (V::O(kv), Some(st)) = (&mut v, st) {
                for (k, col) in [("status", 0usize), ("paymentStatus", 1), ("fulfillmentStatus", 2)] {
                    let val = V::S(st.get::<_, String>(col));
                    match kv.iter_mut().find(|(n, _)| n == k) {
                        Some(slot) => slot.1 = val,
                        None => kv.push((k.to_string(), val)),
                    }
                }
            }
            v
        }
    };
    Ok(out)
}

// ---- orders.convertDraft: a shopper's checkout draft -----------------------------------------------

/// `OVER_LIMIT_NOTE(label)`.
fn over_limit_note(label: &str) -> String {
    format!("Discount \"{label}\" was used past its limit: the shopper had already paid the discounted price, so it was kept.")
}

/// `countDraftDiscountUses(ctx, orderId)`: the uses noted while unpaid now count.
async fn count_draft_discount_uses(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    let phone: Option<String> = query_opt_c(ctx, r#"select "phone" from "order" where "order"."id" = $1"#, &[&order]).await?.and_then(|r| r.get(0));
    let uses = query_c(
        ctx,
        r#"update "discount_usage" set "counted" = true where ("discount_usage"."order_id" = $1 and "discount_usage"."counted" = false) returning "discount_id", "email""#,
        &[&order],
    )
    .await?;
    for u in &uses {
        let discount: Uuid = u.get(0);
        let email: Option<String> = u.get(1);
        let Some(d) = query_opt_c(
            ctx,
            r#"update "discount" set "used_count" = "discount"."used_count" + 1 where "discount"."id" = $1 returning "used_count", "usage_limit", "usage_per_customer", "code", "title""#,
            &[&discount],
        )
        .await?
        else {
            continue;
        };
        let used: i32 = d.get(0);
        let limit: Option<i32> = d.get(1);
        let per: Option<i32> = d.get(2);
        let over_limit = limit.is_some_and(|l| used > l);
        let over_cap = match per {
            None => false,
            Some(cap) => {
                if email.as_deref().is_some_and(trim_differs) {
                    return Err(back("countDraftDiscountUses: an email JS and Rust trim differently (U+0085 / U+FEFF)"));
                }
                let shopper = super::sf_discounts::Shopper { email: email.clone(), phone: phone.clone(), state_code: None };
                let n = super::sf_discounts::customer_usage_count(&super::sf_shim::WTx::of(ctx), &discount.to_string(), &shopper)
                    .await
                    .map_err(|e| back(format!("customerUsageCount: {e}")))?;
                n > f64::from(cap)
            }
        };
        if over_limit || over_cap {
            let label = d.get::<_, Option<String>>(3).unwrap_or_else(|| d.get::<_, String>(4));
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, 'system')"#),
                &[&ctx.scope.member.store_id, &order, &over_limit_note(&label)],
            )
            .await?;
        }
    }
    Ok(())
}

/// `convertDraft` on a shopper's checkout draft: `convertCheckoutDraft` (routed, held and billed
/// again, its noted code counted, the next order number, `order.placed` unless a gateway will
/// announce it), then `recomputeOrderStatuses` and the row as it is now. The router writes no
/// second `order.placed` for a checkout draft. The order row is already locked.
pub(super) async fn convert_checkout_draft(ctx: &Ctx<'_>, i: &In, id: Uuid) -> R<V> {
    let o = query_opt_c(
        ctx,
        r#"select "discount_paise", "payment_adjustment_paise", "shipping_paise", "draft_reserved", "cart_id" is not null, "imported_from" is not null, "payment_method" from "order" where "order"."id" = $1"#,
        &[&id],
    )
    .await?
    .ok_or_else(|| back("convertCheckoutDraft: the draft went away"))?;
    let money: (i32, i32, i32) = (o.get(0), o.get(1), o.get(2));
    let reserved: Option<Value> = o.get(3);
    let (has_cart, imported): (bool, bool) = (o.get(4), o.get(5));
    let method: Option<String> = o.get(6);
    let lines = draft_lines(ctx, id).await?;
    let ids: Vec<Uuid> = lines.iter().filter_map(|l| l.variant).collect();
    let preorders = draft_preorders(ctx, &ids).await?;
    if let Some(list) = reserved.as_ref().and_then(Value::as_array).filter(|a| !a.is_empty()) {
        super::kit_writes_orders5::release_reserved(ctx, list).await?;
        exec_c(ctx, r#"update "order" set "draft_reserved" = null, "reserved_until" = null where "order"."id" = $1"#, &[&id]).await?;
    }
    route_and_bill_draft(ctx, id, &lines, &preorders, money, Caller::Router).await?;
    count_draft_discount_uses(ctx, id).await?;
    let number = super::kit_writes_money20::take_order_number(ctx).await?;
    exec_c(ctx, r#"update "order" set "number" = $1, "status" = 'open', "placed_at" = $2, "draft_expired_at" = null where "order"."id" = $3"#, &[&number, &now(), &id]).await?;
    // `paysOnlineAtCheckout(o)`.
    let m = method.as_deref().unwrap_or("manual");
    let online = has_cart && !imported && m != "cod" && m != "manual";
    if !online {
        super::kit_writes_c::outbox(ctx, "order.placed", json!({ "orderId": id.to_string() })).await?;
    }
    super::order_recompute::recompute(ctx, id).await?;
    let cols = returning_list(ctx, "order").await?;
    // rust-api-ok: the column list comes from the table itself
    let row = query_opt_c(ctx, &format!(r#"select {cols} from "order" where "order"."id" = $1"#), &[&id]).await?;
    let out = row.as_ref().map(row_v).unwrap_or(V::Null);
    record_change(ctx, "orders.convertDraft", i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parcel(loc: Uuid, lines: &[(&str, i64)]) -> Parcel {
        Parcel { location: loc, needs_transfer: false, lines: lines.iter().map(|(k, q)| (k.to_string(), *q)).collect(), on_hold: false }
    }

    #[test]
    fn country_like_js() {
        assert_eq!(checkout_country(Some(" us ")), "US");
        assert_eq!(checkout_country(Some("usa")), "IN");
        assert_eq!(checkout_country(None), "IN");
        assert!(is_abroad(Some("ß")));
    }

    #[test]
    fn split_two_routes() {
        let loc = Uuid::from_u128(1);
        let d = json!({ "parcels": [
            { "locationId": loc.to_string(), "onHold": false, "variantIds": ["a"] },
            { "locationId": loc.to_string(), "onHold": false, "variantIds": ["b"] },
        ]});
        let of = |k: &str| Some(k.to_string());
        let out = split_by_delivery_routes(vec![parcel(loc, &[("a", 1), ("b", 2), ("c", 1)])], Some(&d), &of);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].lines.len(), 2);
        assert_eq!(out[1].lines, vec![("b".to_string(), 2)]);
    }

    #[test]
    fn dates_like_js() {
        assert_eq!(js_date(&json!("2027-01-31")).ok().flatten().map(|d| d.timestamp()), Some(1_801_353_600));
        assert!(js_date(&json!("")).ok().flatten().is_none());
        assert!(js_date(&json!("31 Jan 2027")).is_err());
    }
}
