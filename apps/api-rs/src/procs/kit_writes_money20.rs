//! Money round 20 (26 Dec, unswept): placing a staff draft (`convertDraft` after its refusals,
//! which stay in kit_writes_money18), with the GST engine it bills through.
//!
//! - The GST engine (tax/gst.ts `allocatePaise`, `splitByRate`, `computeGst`, `computeOrderGst`;
//!   tax/parcel-gst.ts `computeParcelGst`, `mergeOrderGst`; tax/origin.ts `taxOriginForParcels`,
//!   `compositionRegistrations`), in f64 the way JS does the arithmetic. Rates are whole percents
//!   (integer columns), so every amount stays a whole number.
//! - `place_draft`: `recordDiscountUse`, `releaseDraftHold`, `routeAndBillDraft` (routing through
//!   kit_writes_money18 `route_and_reserve_parcels`, `taxParcels`, `createFulfillmentOrders`),
//!   `markPreorderLines` (nothing to mark: pre-orders hand back), `unitCostSql`, `takeOrderNumber`,
//!   the order row, the pending payment, `recomputeOrderStatuses`, `announceExchangeOrder`, and the
//!   router's `order.placed`.
//!
//! Hands back, all before the first write: an address abroad (`assertDraftOrderSellable`, export
//! tax regime), a line without a variant, a variant with its own pre-order override, store credit
//! applied on the draft (`spendDraftStoreCredit` locks and expires the balance), saved delivery
//! routes on the order (`splitByDeliveryRoutes` / `saveParcelIds`), a non-ASCII email on a draft
//! with a code (JS and Rust lower-case a few letters differently). After writes, still inside the
//! transaction (rolled back whole, nothing outside was asked): routing's own hand-backs
//! (bundles, pre-orders, no online location) and `OutOfStock` (TS words it per variant).

use super::kit_writes_a::{back, now};
use super::kit_writes_money18::{gstin_state, state_code, RouteLine};
use super::sf_discounts as d;
use super::sf_shim::WTx;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{konst, Ctx};
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Value};
use uuid::Uuid;

// ---- GST engine ----------------------------------------------------------------------------------

/// `GstLineInput`.
#[derive(Clone, Copy)]
pub(super) struct GstLine {
    pub gross: i64,
    pub rate: i64,
}

/// `GstRateRow`.
#[derive(Clone)]
pub(super) struct RateRow {
    pub rate: i64,
    pub amount: i64,
    pub taxable: i64,
    pub tax: i64,
    pub cgst: i64,
    pub sgst: i64,
    pub igst: i64,
}

/// `OrderGst`.
#[derive(Clone)]
pub(super) struct OrderGst {
    pub tax: i64,
    pub cgst: i64,
    pub sgst: i64,
    pub igst: i64,
    pub rate: i64,
    pub inter_state: bool,
    pub by_rate: Vec<RateRow>,
}

impl OrderGst {
    pub(super) fn to_json(&self) -> Value {
        json!({
            "taxPaise": self.tax,
            "cgstPaise": self.cgst,
            "sgstPaise": self.sgst,
            "igstPaise": self.igst,
            "ratePercent": self.rate,
            "interState": self.inter_state,
            "byRate": self.by_rate.iter().map(|r| json!({
                "ratePercent": r.rate,
                "amountPaise": r.amount,
                "taxablePaise": r.taxable,
                "taxPaise": r.tax,
                "cgstPaise": r.cgst,
                "sgstPaise": r.sgst,
                "igstPaise": r.igst,
            })).collect::<Vec<_>>(),
        })
    }
}

/// `sameState`: both resolve to the same state code.
pub(super) fn same_state(a: Option<&str>, b: Option<&str>) -> bool {
    let left = state_code(a);
    left.is_some() && left == state_code(b)
}

/// JS `Math.round` for the non-negative values it is used on here.
fn js_round(x: f64) -> i64 {
    (x + 0.5).floor() as i64
}

/// `allocatePaise`: largest remainder, whole paise, adding back exactly.
pub(super) fn allocate_paise(total: i64, weights: &[i64]) -> Vec<i64> {
    if weights.is_empty() {
        return vec![];
    }
    let sum: i64 = weights.iter().map(|w| (*w).max(0)).sum();
    if sum == 0 {
        return weights.iter().enumerate().map(|(i, _)| if i == 0 { total } else { 0 }).collect();
    }
    let exact: Vec<f64> = weights.iter().map(|w| ((*w).max(0) as f64 * total as f64) / sum as f64).collect();
    let mut parts: Vec<i64> = exact.iter().map(|x| x.floor() as i64).collect();
    let mut left = total - parts.iter().sum::<i64>();
    let mut by_remainder: Vec<(usize, f64)> = exact.iter().enumerate().map(|(i, x)| (i, x - x.floor())).collect();
    by_remainder.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then(a.0.cmp(&b.0)));
    for (i, _) in by_remainder {
        if left <= 0 {
            break;
        }
        parts[i] += 1;
        left -= 1;
    }
    parts
}

/// `computeGst` (one rate).
fn compute_gst(amount: i64, rate: i64, ship: Option<&str>, origin: Option<&str>) -> (i64, i64, i64, i64, i64) {
    // (tax, cgst, sgst, igst, rate)
    if amount <= 0 || rate <= 0 {
        return (0, 0, 0, 0, rate.max(0));
    }
    let tax = js_round((amount as f64 * rate as f64) / (100 + rate) as f64);
    if !same_state(ship, origin) {
        return (tax, 0, 0, tax, rate);
    }
    let sgst = tax.div_euclid(2);
    (tax, tax - sgst, sgst, 0, rate)
}

/// `computeOrderGst` (with `splitByRate`).
pub(super) fn compute_order_gst(lines: &[GstLine], total: i64, reduction_in: Option<i64>, ship: Option<&str>, origin: Option<&str>) -> OrderGst {
    let grosses: Vec<i64> = lines.iter().map(|l| l.gross.max(0)).collect();
    let line_rates: Vec<i64> = lines.iter().map(|l| l.rate.max(0)).collect();
    let goods: i64 = grosses.iter().sum();
    let reduction = goods.min(reduction_in.unwrap_or((goods - total).max(0)).max(0));
    let line_reductions = allocate_paise(reduction, &grosses);
    let charges = total - goods + reduction;
    let mut rates: Vec<i64> = Vec::new();
    for (i, r) in line_rates.iter().enumerate() {
        if grosses[i] > 0 && !rates.contains(r) {
            rates.push(*r);
        }
    }
    rates.sort_unstable();
    if rates.is_empty() {
        rates.push(0);
    }
    let group_gross: Vec<i64> = rates.iter().map(|r| grosses.iter().enumerate().filter(|(i, _)| line_rates[*i] == *r).map(|(_, g)| *g).sum()).collect();
    let max = group_gross.iter().copied().max().unwrap_or(0);
    let principal = group_gross.iter().rposition(|g| *g == max).unwrap_or(0);
    let amounts: Vec<i64> = rates
        .iter()
        .enumerate()
        .map(|(gi, r)| {
            let net: i64 = grosses.iter().enumerate().filter(|(i, _)| line_rates[*i] == *r).map(|(i, g)| g - line_reductions.get(i).copied().unwrap_or(0)).sum();
            net + if gi == principal { charges } else { 0 }
        })
        .collect();
    let rows: Vec<RateRow> = rates
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let amount = amounts[i];
            let (tax, cgst, sgst, igst, rate) = compute_gst(amount, *r, ship, origin);
            RateRow { rate, amount, taxable: amount - tax, tax, cgst, sgst, igst }
        })
        .collect();
    OrderGst {
        tax: rows.iter().map(|r| r.tax).sum(),
        cgst: rows.iter().map(|r| r.cgst).sum(),
        sgst: rows.iter().map(|r| r.sgst).sum(),
        igst: rows.iter().map(|r| r.igst).sum(),
        rate: rates.get(principal).copied().unwrap_or(0),
        inter_state: !same_state(ship, origin),
        by_rate: rows.into_iter().filter(|r| r.rate > 0 || r.tax > 0).collect(),
    }
}

/// A parcel for `computeParcelGst`.
pub(super) struct ParcelIn {
    pub lines: Vec<GstLine>,
    pub origin_state: Option<String>,
    pub composition: bool,
}

/// One parcel's share (`ParcelGst`).
pub(super) struct ParcelShare {
    pub subtotal: i64,
    pub discount: i64,
    pub adjustment: i64,
    pub shipping: i64,
    pub total: i64,
    pub gst: OrderGst,
}

fn share(total: i64, weights: &[i64]) -> Vec<i64> {
    let parts = allocate_paise(total.abs(), weights);
    if total < 0 { parts.into_iter().map(|p| -p).collect() } else { parts }
}

/// `computeParcelGst` (PARCEL_ALLOCATION).
pub(super) fn compute_parcel_gst(parcels: &[ParcelIn], discount: i64, adjustment: i64, shipping: i64, ship: Option<&str>) -> Vec<ParcelShare> {
    let goods: Vec<i64> = parcels.iter().map(|p| p.lines.iter().map(|l| l.gross.max(0)).sum()).collect();
    let discounts = share(discount, &goods);
    let adjustments = share(adjustment, &goods);
    let ships = share(shipping, &goods);
    parcels
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let subtotal = goods[i];
            let (dis, adj, shp) = (discounts.get(i).copied().unwrap_or(0), adjustments.get(i).copied().unwrap_or(0), ships.get(i).copied().unwrap_or(0));
            let total = subtotal - dis + adj + shp;
            let lines: Vec<GstLine> = if p.composition { p.lines.iter().map(|l| GstLine { gross: l.gross, rate: 0 }).collect() } else { p.lines.clone() };
            ParcelShare {
                subtotal,
                discount: dis,
                adjustment: adj,
                shipping: shp,
                total,
                gst: compute_order_gst(&lines, total, Some(dis + (-adj).max(0)), ship, p.origin_state.as_deref()),
            }
        })
        .collect()
}

/// `mergeOrderGst`.
pub(super) fn merge_order_gst(parts: &[OrderGst]) -> OrderGst {
    if parts.len() == 1 {
        return parts[0].clone();
    }
    let mut by_rate: Vec<RateRow> = Vec::new();
    for part in parts {
        for row in &part.by_rate {
            match by_rate.iter_mut().find(|r| r.rate == row.rate) {
                None => by_rate.push(row.clone()),
                Some(into) => {
                    into.amount += row.amount;
                    into.taxable += row.taxable;
                    into.tax += row.tax;
                    into.cgst += row.cgst;
                    into.sgst += row.sgst;
                    into.igst += row.igst;
                }
            }
        }
    }
    by_rate.sort_by_key(|r| r.rate);
    let mut principal: Option<&RateRow> = None;
    for r in &by_rate {
        if principal.is_none_or(|b| r.amount >= b.amount) {
            principal = Some(r);
        }
    }
    let rate = principal.map(|p| p.rate).or_else(|| parts.first().map(|g| g.rate)).unwrap_or(0);
    OrderGst {
        tax: parts.iter().map(|g| g.tax).sum(),
        cgst: parts.iter().map(|g| g.cgst).sum(),
        sgst: parts.iter().map(|g| g.sgst).sum(),
        igst: parts.iter().map(|g| g.igst).sum(),
        rate,
        inter_state: !parts.is_empty() && parts.iter().all(|g| g.inter_state),
        by_rate,
    }
}

/// `OrderTaxOrigin`.
#[derive(Clone)]
pub(super) struct Origin {
    pub source: &'static str,
    pub location_id: Option<Uuid>,
    pub location_name: Option<String>,
    pub registration_id: Option<Uuid>,
    pub gstin: Option<String>,
    pub state_code: Option<String>,
}

impl Origin {
    pub(super) fn to_json(&self) -> Value {
        let name = self.state_code.as_deref().and_then(|c| konst!("indian_state_names").get(c)).and_then(Value::as_str).map(str::to_string);
        json!({
            "source": self.source,
            "locationId": self.location_id.map(|u| u.to_string()),
            "locationName": self.location_name,
            "gstRegistrationId": self.registration_id.map(|u| u.to_string()),
            "gstin": self.gstin,
            "stateCode": self.state_code,
            "stateName": name,
        })
    }
}

/// `taxOriginForParcels` + `pickTaxOrigin`.
pub(super) async fn tax_origin_for_parcels(ctx: &Ctx<'_>, parcels: &[(Uuid, i64)], store_state: Option<&str>) -> R<Origin> {
    let mut ids: Vec<Uuid> = Vec::new();
    for (l, _) in parcels {
        if !ids.contains(l) {
            ids.push(*l);
        }
    }
    let rows = if ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "location"."id", "location"."name", "location"."is_default", "gst_registration"."id", "gst_registration"."gstin", "gst_registration"."cancelled_at" is not null from "location" left join "gst_registration" on "gst_registration"."id" = "location"."gst_registration_id" where "location"."id" = any($1)"#,
            &[&ids],
        )
        .await?
    };
    // (location, name, default, gross, registration)
    let mut locations: Vec<(Uuid, String, bool, i64, Option<(Uuid, String)>)> = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            let reg_id: Option<Uuid> = r.get(3);
            let gstin: Option<String> = r.get(4);
            let cancelled: Option<bool> = r.get(5);
            let registration = match (reg_id, gstin) {
                (Some(rid), Some(g)) if !g.is_empty() && cancelled != Some(true) => Some((rid, g)),
                _ => None,
            };
            (id, r.get(1), r.get(2), parcels.iter().filter(|p| p.0 == id).map(|p| p.1).sum(), registration)
        })
        .collect();
    let fallback = query_opt_c(ctx, r#"select "id", "gstin" from "gst_registration" where "gst_registration"."is_default" = true"#, &[]).await?.map(|r| (r.get::<_, Uuid>(0), r.get::<_, String>(1)));
    locations.sort_by(|a, b| b.3.cmp(&a.3).then(i64::from(b.2).cmp(&i64::from(a.2))).then(a.0.to_string().cmp(&b.0.to_string())));
    let principal = locations.first();
    let (location_id, location_name) = (principal.map(|p| p.0), principal.map(|p| p.1.clone()));
    let own = principal.and_then(|p| p.4.clone());
    if let Some((rid, gstin)) = own.clone().or(fallback) {
        return Ok(Origin {
            source: if own.is_some() { "location" } else { "default_registration" },
            location_id,
            location_name,
            registration_id: Some(rid),
            state_code: gstin_state(&gstin),
            gstin: Some(gstin),
        });
    }
    Ok(Origin { source: "store_address", location_id, location_name, registration_id: None, gstin: None, state_code: state_code(store_state) })
}

/// `compositionRegistrations`.
pub(super) async fn composition_registrations(ctx: &Ctx<'_>, ids: &[Option<Uuid>]) -> R<Vec<Uuid>> {
    let mut wanted: Vec<Uuid> = Vec::new();
    for id in ids.iter().flatten() {
        if !wanted.contains(id) {
            wanted.push(*id);
        }
    }
    if wanted.is_empty() {
        return Ok(vec![]);
    }
    let rows = query_c(ctx, r#"select "id" from "gst_registration" where ("gst_registration"."id" = any($1) and "gst_registration"."registration_type" = 'composition')"#, &[&wanted]).await?;
    Ok(rows.iter().map(|r| r.get(0)).collect())
}

/// `ParcelMoney`, per routed parcel.
pub(super) struct Money {
    pub share: ParcelShare,
    pub origin: Origin,
}

/// `taxParcels`: (order origin, merged tax or None without parcels, each parcel's money).
/// `parcels` is (location, [(gross, rate)]).
pub(super) async fn tax_parcels(
    ctx: &Ctx<'_>,
    parcels: &[(Uuid, Vec<GstLine>)],
    discount: i64,
    adjustment: i64,
    shipping: i64,
    ship_to: Option<&str>,
    store_state: Option<&str>,
) -> R<(Origin, Option<OrderGst>, Vec<Money>)> {
    let gross = |p: &(Uuid, Vec<GstLine>)| p.1.iter().map(|l| l.gross).sum::<i64>();
    let all: Vec<(Uuid, i64)> = parcels.iter().map(|p| (p.0, gross(p))).collect();
    let origin = tax_origin_for_parcels(ctx, &all, store_state).await?;
    let mut origins: Vec<Origin> = Vec::new();
    for p in parcels {
        origins.push(tax_origin_for_parcels(ctx, &[(p.0, gross(p))], store_state).await?);
    }
    let comp = composition_registrations(ctx, &origins.iter().map(|o| o.registration_id).collect::<Vec<_>>()).await?;
    let ins: Vec<ParcelIn> = parcels
        .iter()
        .enumerate()
        .map(|(i, p)| ParcelIn {
            lines: p.1.clone(),
            origin_state: origins[i].state_code.clone(),
            composition: origins[i].registration_id.is_some_and(|r| comp.contains(&r)),
        })
        .collect();
    let shares = compute_parcel_gst(&ins, discount, adjustment, shipping, ship_to);
    let tax = if shares.is_empty() { None } else { Some(merge_order_gst(&shares.iter().map(|s| s.gst.clone()).collect::<Vec<_>>())) };
    let money = shares.into_iter().enumerate().map(|(i, share)| Money { share, origin: origins.get(i).cloned().unwrap_or_else(|| origin.clone()) }).collect();
    Ok((origin, tax, money))
}

// ---- small core pieces ------------------------------------------------------------------------------

/// `takeOrderNumber`.
pub(super) async fn take_order_number(ctx: &Ctx<'_>) -> R<i32> {
    let store = ctx.scope.member.store_id;
    const BUMP: &str = r#"update "store_counter" set "value" = greatest("store_counter"."value", (select "store"."next_order_number" from "store" where "store"."id" = $1)) + 1 where ("store_counter"."store_id" = $1 and "store_counter"."name" = 'order') returning "value""#;
    if let Some(r) = query_opt_c(ctx, BUMP, &[&store]).await? {
        return i32::try_from(r.get::<_, i64>(0) - 1).map_err(|_| back("takeOrderNumber: past an integer"));
    }
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "store_counter" ("id", "store_id", "name", "value") values ({NEW_ID_SQL}, $1, 'order', (select "store"."next_order_number" from "store" where "store"."id" = $1)) on conflict ("store_id", "name") do nothing"#),
        &[&store],
    )
    .await?;
    match query_opt_c(ctx, BUMP, &[&store]).await? {
        Some(r) => i32::try_from(r.get::<_, i64>(0) - 1).map_err(|_| back("takeOrderNumber: past an integer")),
        None => Err(back("takeOrderNumber: store not visible (TS throws STORE_NOT_VISIBLE)")),
    }
}

/// `unitCostSql(col)`.
pub(super) fn unit_cost_sql(col: &str) -> String {
    format!(
        r#"coalesce(
    (select bv.cost_paise from variant bv where bv.id = {col}),
    (select case when count(*) > 0 and count(cv.cost_paise) = count(*)
       then sum(cv.cost_paise::bigint * bc.quantity)::int end
     from variant_component bc
     left join variant cv on cv.id = bc.component_variant_id
     where bc.variant_id = {col}))"#
    )
}

/// `paymentDueAt` for a valid `PaymentTerms`; None for terms the schema refuses.
fn payment_due_at(terms: Option<&str>, placed: DateTime<Utc>, fixed: Option<DateTime<Utc>>) -> Option<Option<DateTime<Utc>>> {
    match terms? {
        "receipt" => Some(Some(placed)),
        "fulfillment" => Some(None),
        "fixed" => Some(fixed),
        t @ ("net_7" | "net_15" | "net_30" | "net_45" | "net_60" | "net_90") => {
            let days: i64 = t["net_".len()..].parse().ok()?;
            Some(Some(placed + Duration::days(days)))
        }
        _ => None,
    }
}

fn discount_unavailable() -> Out {
    Out::Err(RpcError::new("CONFLICT", 409, "The draft's discount code has no uses left. Remove the code and save the draft to place it."))
}

/// `recordDiscountUse` (`claimDiscountUse` + the counted usage row).
async fn record_discount_use(ctx: &Ctx<'_>, discount: Uuid, order: Uuid, customer: Option<Uuid>, email: Option<&str>, phone: Option<&str>, amount: i32) -> R<()> {
    let email = email.map(str::to_lowercase);
    let Some(row) = query_opt_c(ctx, r#"select "usage_per_customer" from "discount" where "discount"."id" = $1 for update"#, &[&discount]).await? else {
        return Err(discount_unavailable());
    };
    let taken_back = query_opt_c(ctx, r#"select 1 from "loyalty_redemption" where ("loyalty_redemption"."discount_id" = $1 and "loyalty_redemption"."status" = 'cancelled') limit 1"#, &[&discount]).await?;
    if taken_back.is_some() {
        return Err(discount_unavailable());
    }
    if let Some(cap) = row.get::<_, Option<i32>>(0) {
        let shopper = d::Shopper { email: email.clone(), phone: phone.map(str::to_string), state_code: None };
        let uses = d::customer_usage_count(&WTx::of(ctx), &discount.to_string(), &shopper).await.map_err(|e| back(format!("customerUsageCount: {e}")))?;
        if uses >= f64::from(cap) {
            return Err(discount_unavailable());
        }
    }
    let claimed = query_opt_c(
        ctx,
        r#"update "discount" set "used_count" = "discount"."used_count" + 1 where ("discount"."id" = $1 and ("discount"."usage_limit" is null or "discount"."used_count" < "discount"."usage_limit")) returning "id""#,
        &[&discount],
    )
    .await?;
    if claimed.is_none() {
        return Err(discount_unavailable());
    }
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "discount_usage" ("id", "store_id", "discount_id", "order_id", "customer_id", "email", "amount_paise", "tiers", "counted") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, null, true)"#),
        &[&ctx.scope.member.store_id, &discount, &order, &customer, &email, &amount],
    )
    .await?;
    Ok(())
}

// ---- orders.convertDraft: placing the order ---------------------------------------------------------

struct DLine {
    id: Uuid,
    variant: Uuid,
    gift_card: bool,
    quantity: i32,
    unit_price: i32,
    gst_rate: Option<i32>,
}

/// `convertDraft` after its refusals (kit_writes_money18 `orders_convert_draft` checked: found,
/// this store's, a draft, not a checkout draft, has lines, has a shipping address when it ships).
/// The order row is already locked.
pub(super) async fn place_draft(ctx: &Ctx<'_>, i: &In, input: &Value, id: Uuid) -> R<V> {
    let store = ctx.scope.member.store_id;
    let o = query_opt_c(
        ctx,
        r#"select "customer_id", "email", "phone", "discount_id", "discount_paise", "payment_adjustment_paise", "shipping_paise", "gst_registration_id", "shipping_address_id", "payment_method", "total_paise", "number", "payment_terms", "payment_due_at", "draft_reserved", "shipping" -> 'delivery' from "order" where "order"."id" = $1"#,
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
    let fallback_registration: Option<Uuid> = o.get(7);
    let ship_id: Option<Uuid> = o.get(8);
    let saved_method: Option<String> = o.get(9);
    let total_paise: i32 = o.get(10);
    let number: i32 = o.get(11);
    let terms: Option<String> = o.get(12);
    let fixed_due: Option<DateTime<Utc>> = o.get(13);
    let reserved: Option<Value> = o.get(14);
    let delivery: Option<Value> = o.get(15);

    // ---- every hand-back first (reads only) ----
    let ship = match ship_id {
        Some(a) => query_opt_c(ctx, r#"select "state_code", "country" from "address" where "address"."id" = $1"#, &[&a]).await?.map(|r| (r.get::<_, Option<String>>(0), r.get::<_, Option<String>>(1))),
        None => None,
    };
    let country = ship.as_ref().and_then(|s| s.1.clone()).unwrap_or_default();
    let code = country.trim().to_ascii_uppercase();
    if code.len() == 2 && code.bytes().all(|b| b.is_ascii_uppercase()) && code != "IN" {
        return Err(back("convertDraft: ships abroad (draft market, export tax regime)"));
    }
    let ship_state: Option<String> = ship.as_ref().and_then(|s| s.0.clone());
    if delivery.as_ref().is_some_and(|d| !d.is_null()) {
        return Err(back("convertDraft: saved delivery routes (splitByDeliveryRoutes / saveParcelIds)"));
    }
    let rows = query_c(ctx, r#"select "id", "variant_id", "gift_card", "quantity", "unit_price_paise", "gst_rate_percent" from "order_line" where "order_line"."order_id" = $1"#, &[&id]).await?;
    let mut lines: Vec<DLine> = Vec::new();
    for r in &rows {
        let Some(variant) = r.get::<_, Option<Uuid>>(1) else { return Err(back("convertDraft: a line without a variant")) };
        lines.push(DLine { id: r.get(0), variant, gift_card: r.get(2), quantity: r.get(3), unit_price: r.get(4), gst_rate: r.get(5) });
    }
    let variant_ids: Vec<Uuid> = lines.iter().map(|l| l.variant).collect();
    let overridden = query_opt_c(ctx, r#"select 1 from "variant" where ("variant"."id" = any($1) and "variant"."preorder_override" is not null and "variant"."preorder_override" <> 'null'::jsonb) limit 1"#, &[&variant_ids]).await?;
    if overridden.is_some() {
        return Err(back("convertDraft: a variant with its own pre-order setting"));
    }
    let credit = query_opt_c(
        ctx,
        r#"select 1 from "payment" where ("payment"."order_id" = $1 and "payment"."provider" = 'store_credit' and "payment"."status" = 'created' and "payment"."provider_payment_id" is not null and "payment"."provider_payment_id" <> '') limit 1"#,
        &[&id],
    )
    .await?;
    if credit.is_some() {
        return Err(back("convertDraft: store credit applied (spendDraftStoreCredit)"));
    }
    if discount_id.is_some() && email.as_deref().is_some_and(|e| !e.is_ascii()) {
        return Err(back("convertDraft: a non-ASCII email with a code (toLowerCase)"));
    }

    // ---- writes ----
    if let Some(dis) = discount_id {
        record_discount_use(ctx, dis, id, customer, email.as_deref(), phone.as_deref(), discount_paise).await?;
    }
    // `releaseDraftHold`.
    if let Some(list) = reserved.as_ref().and_then(Value::as_array).filter(|a| !a.is_empty()) {
        super::kit_writes_orders5::release_reserved(ctx, list).await?;
        exec_c(ctx, r#"update "order" set "draft_reserved" = null, "reserved_until" = null where "order"."id" = $1"#, &[&id]).await?;
    }
    // `routeAndBillDraft`.
    let route: Vec<RouteLine> = lines.iter().map(|l| RouteLine { key: l.id.to_string(), variant: l.variant, quantity: i64::from(l.quantity), gift_card: l.gift_card }).collect();
    let parcels = match super::kit_writes_money18::route_and_reserve_parcels(ctx, &route, ship_state.as_deref()).await? {
        Ok((_, p)) => p,
        Err("CANNOT_SHIP_TO_STATE") => return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "None of your locations ships to this address's state"))),
        Err(code) => return Err(back(format!("convertDraft: {code} (TS words it per variant)"))),
    };
    let s = query_opt_c(ctx, r#"select "address", "gst_rate_percent", "apps" from "store" where "store"."id" = $1"#, &[&store]).await?;
    let store_rate: Option<i32> = s.as_ref().map(|r| r.get(1));
    let composition = super::products::tax_composition(s.as_ref().and_then(|r| r.get::<_, Option<Value>>(2)).as_ref());
    let store_state: Option<String> = match super::store_reads::store_address(s.as_ref().and_then(|r| r.get::<_, Option<Value>>(0)).as_ref()) {
        Some(V::O(kv)) => kv.into_iter().find(|(k, _)| k == "state").and_then(|(_, v)| if let V::S(s) = v { Some(s) } else { None }),
        _ => None,
    };
    let line_of = |key: &str, q: i64| -> GstLine {
        let line = lines.iter().find(|l| l.id.to_string() == key);
        GstLine {
            gross: q * line.map_or(0, |l| i64::from(l.unit_price)),
            rate: match line {
                Some(l) if !l.gift_card => {
                    if composition { 0 } else { i64::from(l.gst_rate.or(store_rate).unwrap_or(18)).max(0) }
                }
                _ => 0,
            },
        }
    };
    let tax_in: Vec<(Uuid, Vec<GstLine>)> = parcels.iter().map(|p| (p.location, p.lines.iter().map(|(k, q)| line_of(k, *q)).collect())).collect();
    let ship_to = ship_state.as_deref();
    let (origin, tax, money) = if parcels.is_empty() {
        (None, None, vec![])
    } else {
        let (origin, tax, money) = tax_parcels(ctx, &tax_in, i64::from(discount_paise), i64::from(adjustment_paise), i64::from(shipping_paise), ship_to, store_state.as_deref()).await?;
        (Some(origin), tax, money)
    };
    // `createFulfillmentOrders`.
    if !parcels.is_empty() {
        let last: i32 = query_opt_c(ctx, r#"select "position" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" desc limit 1"#, &[&id]).await?.map_or(0, |r| r.get(0));
        let mut position = last;
        for (n, p) in parcels.iter().enumerate() {
            position += 1;
            let m = &money[n];
            let to32 = |x: i64| i32::try_from(x).map_err(|_| back("convertDraft: an amount past an integer"));
            let fo: Uuid = query_opt_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "fulfillment_order" ("id", "store_id", "order_id", "location_id", "gst_registration_id", "position", "status", "needs_transfer", "delivery_estimate", "subtotal_paise", "discount_paise", "adjustment_paise", "shipping_paise", "total_paise", "tax_paise", "tax_breakdown", "tax_origin") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, 'open', $6, null, $7, $8, $9, $10, $11, $12, $13, $14) returning "id""#),
                &[
                    &store,
                    &id,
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
        }
    }
    // `markPreorderLines`: every parcel is open here, so no line waits.
    // Cost at sale.
    exec_c(
        ctx,
        // rust-api-ok: unitCostSql is a fixed fragment; values are bound
        &format!(r#"update "order_line" set "cost_at_sale_paise" = {}, "cost_purchase_order_id" = null where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false)"#, unit_cost_sql(r#""order_line"."variant_id""#)),
        &[&id],
    )
    .await?;
    let number = if number <= 0 { take_order_number(ctx).await? } else { number };
    // `spendDraftStoreCredit`: nothing applied (applied credit handed back above).
    let rest = i64::from(total_paise);
    let method: String = if rest <= 0 {
        "store_credit".into()
    } else {
        input.get("paymentMethod").and_then(Value::as_str).map(str::to_string).or(saved_method).unwrap_or_else(|| "manual".into())
    };
    let placed = now();
    let due: Option<DateTime<Utc>> = if rest > 0 { payment_due_at(terms.as_deref(), placed, fixed_due).flatten() } else { None };
    let cols = returning_list(ctx, "order").await?;
    let row = match (&tax, &origin) {
        (Some(t), Some(org)) => {
            let tax_paise = i32::try_from(t.tax).map_err(|_| back("convertDraft: tax past an integer"))?;
            query_opt_c(
                ctx,
                // rust-api-ok: the column list comes from the table itself
                &format!(r#"update "order" set "number" = $1, "status" = 'open', "payment_method" = $2, "placed_at" = $3, "payment_due_at" = $4, "tax_regime" = 'domestic_gst', "tax_paise" = $5, "tax_breakdown" = $6, "gst_registration_id" = $7, "tax_origin" = $8 where "order"."id" = $9 returning {cols}"#),
                &[&number, &method, &placed, &due, &tax_paise, &t.to_json(), &org.registration_id, &org.to_json(), &id],
            )
            .await?
        }
        _ => {
            query_opt_c(
                ctx,
                // rust-api-ok: the column list comes from the table itself
                &format!(r#"update "order" set "number" = $1, "status" = 'open', "payment_method" = $2, "placed_at" = $3, "payment_due_at" = $4, "tax_regime" = 'domestic_gst' where "order"."id" = $5 returning {cols}"#),
                &[&number, &method, &placed, &due, &id],
            )
            .await?
        }
    };
    let _ = fallback_registration; // `createFulfillmentOrders`' fallback: every parcel carries its money here.
    if rest > 0 {
        let provider_ref = format!("draft_{id}");
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "payment" ("id", "store_id", "order_id", "provider", "provider_ref", "status", "amount_paise") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'pending', $5)"#),
            &[&store, &id, &method, &provider_ref, &total_paise],
        )
        .await?;
    }
    super::order_recompute::recompute(ctx, id).await?;
    // `announceExchangeOrder`.
    if let Some(r) = query_opt_c(ctx, r#"select "id" from "return_request" where ("return_request"."store_id" = $1 and "return_request"."exchange_order_id" = $2) limit 1"#, &[&store, &id]).await? {
        let rid: Uuid = r.get(0);
        super::kit_writes_c::outbox(ctx, "return.exchanged", json!({ "orderId": id.to_string(), "returnId": rid.to_string() })).await?;
    }
    // The router: a staff draft announces itself.
    super::kit_writes_c::outbox(ctx, "order.placed", json!({ "orderId": id.to_string() })).await?;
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
    record_change(ctx, "orders.convertDraft", i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allocate_like_js() {
        assert_eq!(allocate_paise(100, &[1, 1, 1]), vec![34, 33, 33]);
        assert_eq!(allocate_paise(5, &[0, 0]), vec![5, 0]);
        assert_eq!(allocate_paise(10, &[]), Vec::<i64>::new());
    }

    #[test]
    fn order_gst_inclusive() {
        let g = compute_order_gst(&[GstLine { gross: 11800, rate: 18 }], 11800, Some(0), Some("HR"), Some("HR"));
        assert_eq!((g.tax, g.cgst, g.sgst, g.igst), (1800, 900, 900, 0));
        let g = compute_order_gst(&[GstLine { gross: 11800, rate: 18 }], 11800, Some(0), Some("KA"), Some("HR"));
        assert_eq!((g.tax, g.igst, g.inter_state), (1800, 1800, true));
    }
}
