//! Money round 20 (26 Dec, unswept): placing a staff draft (`convertDraft` after its refusals,
//! which stay in kit_writes_money18), with the GST engine it bills through.
//!
//! - The GST engine (tax/gst.ts `allocatePaise`, `splitByRate`, `computeGst`, `computeOrderGst`;
//!   tax/parcel-gst.ts `computeParcelGst`, `mergeOrderGst`; tax/origin.ts `taxOriginForParcels`,
//!   `compositionRegistrations`), in f64 the way JS does the arithmetic. Rates are whole percents
//!   (integer columns), so every amount stays a whole number.
//! - `place_draft` (moved to kit_writes_money22 in round 22, which also took over its
//!   hand-backs): `recordDiscountUse`, `releaseDraftHold`, `routeAndBillDraft` (routing through
//!   kit_writes_money18 `route_and_reserve_parcels`, `taxParcels`, `createFulfillmentOrders`),
//!   `markPreorderLines` (nothing to mark: pre-orders hand back), `unitCostSql`, `takeOrderNumber`,
//!   the order row, the pending payment, `recomputeOrderStatuses`, `announceExchangeOrder`, and the
//!   router's `order.placed`.
//!
//! Round 20's hand-backs (abroad, store credit, delivery routes, pre-orders, lines without a
//! variant, a non-ASCII email, bundles, `OutOfStock`) are ported in kit_writes_money22.

use super::kit_writes_a::back;
use super::kit_writes_money18::{gstin_state, state_code};
use super::sf_discounts as d;
use super::sf_shim::WTx;
use super::writes::NEW_ID_SQL;
use super::{exec_c, query_c, query_opt_c, R};
use crate::rpc::{Out, RpcError};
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
pub(super) fn payment_due_at(terms: Option<&str>, placed: DateTime<Utc>, fixed: Option<DateTime<Utc>>) -> Option<Option<DateTime<Utc>>> {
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
pub(super) async fn record_discount_use(ctx: &Ctx<'_>, discount: Uuid, order: Uuid, customer: Option<Uuid>, email: Option<&str>, phone: Option<&str>, amount: i32) -> R<()> {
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

// `convertDraft` itself (placing the order) moved to kit_writes_money22 `place_draft`.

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
