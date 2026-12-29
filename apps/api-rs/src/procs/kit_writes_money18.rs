//! Money round 18 (26 Dec, unswept): the draft engine's discount check and stock routing.
//!
//! - `orders.checkDraftDiscount` (order/draft-discount.ts `checkDraftDiscountCode`) with the
//!   storefront's evaluator copied in as sf_discounts.rs (`checkCodeOn`, `applyDiscount`).
//! - Stock routing (`routeOrder` + `routeAndReserve`), used by `orders.reserveDraft`
//!   (kit_writes_money17).
//! - `orders.convertDraft`: its refusals; placing the order is kit_writes_money20 `place_draft`.
//!
//! Hands back: a custom item (the hand-made line program refuses it), a line without a variant
//! (the schema's refine), a code limited to customer segments (`NOT_PORTED_SEGMENTS`), and any
//! engine read that fails (all reads; nothing is written).

use super::kit_writes_a::{back, parse_in, s_at};
use super::sf_discounts as d;
use super::sf_shim::WTx;
use super::writes::NEW_ID_SQL;
use super::{query_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::Value;
use uuid::Uuid;

/// Stands in for a custom item's product while checking a code (`CUSTOM_LINE_PRODUCT`).
const CUSTOM_LINE_PRODUCT: Uuid = Uuid::nil();

fn engine<T>(r: Result<T, super::sf_shim::AnyErr>) -> R<T> {
    r.map_err(|e| back(format!("discount engine: {e}")))
}

struct CodeLine {
    variant: Option<Uuid>,
    quantity: f64,
    price: Option<f64>,
}

/// `checkDraftDiscountCode`: the JSON TS answers.
async fn check_draft_code(ctx: &Ctx<'_>, code_in: &str, lines: &[CodeLine], email: Option<&str>, state: Option<&str>, shipping: f64) -> R<V> {
    let code = d::normalise_code(code_in);
    let mut ids: Vec<Uuid> = Vec::new();
    for l in lines {
        if let Some(v) = l.variant {
            if !ids.contains(&v) {
                ids.push(v);
            }
        }
    }
    let rows = if ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "variant"."id", "variant"."product_id", "variant"."price_paise", "product"."is_gift_card" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id" = any($1)"#,
            &[&ids],
        )
        .await?
    };
    let refused = |reason: &str| V::obj().set("ok", false).set("code", code.clone()).set("reason", reason.to_string()).build();
    if rows.iter().any(|r| r.get::<_, bool>(3)) {
        return Ok(refused("not_applicable"));
    }
    let mut cart_rows: Vec<(Uuid, Option<Uuid>, f64, f64)> = Vec::new();
    for l in lines {
        match l.variant {
            None => cart_rows.push((CUSTOM_LINE_PRODUCT, None, l.quantity, l.price.unwrap_or(0.0))),
            Some(v) => {
                if let Some(r) = rows.iter().find(|r| r.get::<_, Uuid>(0) == v) {
                    let catalogue = r.get::<_, Option<i32>>(2).map(f64::from).unwrap_or(0.0);
                    cart_rows.push((r.get(1), Some(v), l.quantity, l.price.unwrap_or(catalogue)));
                }
            }
        }
    }
    let subtotal: f64 = cart_rows.iter().map(|r| r.2 * r.3).sum();
    let tx = WTx::of(ctx);
    // `checkCodeOn`.
    let Some(rule) = engine(d::find_by_code(&tx, &code).await)? else { return Ok(refused("invalid")) };
    let dc = engine(d::with_collections(&tx, cart_rows, shipping).await)?;
    let shopper = d::Shopper { email: email.map(str::to_string), phone: None, state_code: state.map(str::to_string) };
    let rules = [rule];
    let customer = engine(d::shopper_for(&tx, shopper.email.as_deref(), &rules).await)?;
    let first = engine(d::first_order_for(&tx, &shopper, &rules).await)?;
    let context = engine(d::context_for(&tx, &rules[0], &shopper, &customer, first).await)?;
    let outcome = match d::evaluate(&dc, &rules[0], &context) {
        Ok(o) => o,
        Err(reason) => return Ok(refused(d::code_rejection(reason))),
    };
    // `applyDiscount`.
    let discount = outcome.amount.min(subtotal);
    let waived = outcome.free_shipping && outcome.free_shipping_max.is_none_or(|cap| shipping <= cap);
    Ok(V::obj()
        .set("ok", true)
        .set("discountId", outcome.rule.id.clone())
        .set("code", code.clone())
        .set("label", outcome.label.clone())
        .set("amountPaise", V::F(discount))
        .set("freeShipping", outcome.free_shipping)
        .set("shippingPaise", V::F(if waived { 0.0 } else { shipping }))
        .build())
}

/// The draft lines as the hand-made program parsed them (custom items already refused).
fn code_lines(input: &Value) -> R<Vec<CodeLine>> {
    let mut out = Vec::new();
    for l in input.get("lines").and_then(Value::as_array).cloned().unwrap_or_default() {
        let Some(v) = s_at(&l, "variantId") else { return Err(back("draft line without a variant (zod refine)")) };
        out.push(CodeLine {
            variant: Some(super::kit_writes_d::uid(v)?),
            quantity: l.get("quantity").and_then(Value::as_f64).ok_or_else(|| back("line quantity"))?,
            price: l.get("unitPricePaise").and_then(Value::as_f64),
        });
    }
    Ok(out)
}

/// `orders.checkDraftDiscount` (a read: `check` is a read verb, no activity row).
pub async fn orders_check_draft_discount(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m18_check_draft_discount"), &i)?;
    let lines = code_lines(&input)?;
    let code = s_at(&input, "code").unwrap_or_default().to_string();
    let shipping = input.get("shippingPaise").and_then(Value::as_f64).unwrap_or(0.0);
    check_draft_code(ctx, &code, &lines, s_at(&input, "email"), s_at(&input, "stateCode"), shipping).await
}

// ---- Stock routing: order/routing.ts `routeOrder` + order/routing-service.ts `routeAndReserve` ----
//
// Bundles are read, locked and held through their recipe (money22). Pre-orders route on hold
// when the caller gives their limits (`route_reserve`); the older entry points
// (`route_and_reserve*`, used by orders.reserveDraft) still hand back any line that may sell on
// pre-order. Hands back: no location that fulfils online orders (TS falls back to the default
// location, `defaultLocationId`, which may create one).

const MAX_ROUTING_LOCATIONS: usize = 8;

/// A line to route (`RouteLineInput`): `key` is the caller's own (an order line id).
pub(super) struct RouteLine {
    pub key: String,
    pub variant: Uuid,
    pub quantity: i64,
    pub gift_card: bool,
}

#[derive(Clone)]
struct Loc {
    id: Uuid,
    state: Option<String>,
    gst_state: Option<String>,
    priority: i32,
    is_default: bool,
    composition: bool,
    available: Vec<(Uuid, i64)>,
}

impl Loc {
    fn at(&self, v: Uuid) -> i64 {
        self.available.iter().find(|a| a.0 == v).map_or(0, |a| a.1).max(0)
    }
}

#[derive(Clone)]
struct RLine {
    key: String,
    variant: Uuid,
    quantity: i64,
    tracked: bool,
    /// May sell past stock (`preorder.enabled`).
    preorder: bool,
}

#[derive(Clone)]
pub(super) struct Parcel {
    pub location: Uuid,
    pub needs_transfer: bool,
    pub lines: Vec<(String, i64)>,
    /// `status === 'on_hold'`: pre-order units waiting for stock.
    pub on_hold: bool,
}

enum Routed {
    Parcels(Vec<Parcel>),
    OutOfStock(Uuid),
    NoLocation,
}

/// What `routeAndReserve` throws: `CannotShipToState(buyerState)` (the normalised state),
/// `OutOfStock(variantId)`, `PreorderLimitReached(variantId)` (an `OutOfStock` too).
pub(super) enum RouteErr {
    NoLocation(Option<String>),
    OutOfStock(Uuid),
    PreorderLimit(Uuid),
}

/// `stateCode`: a code, a full name, or None.
pub(super) fn state_code(value: Option<&str>) -> Option<String> {
    let v = value.map(str::trim).filter(|v| !v.is_empty())?;
    let names = konst!("indian_state_names");
    let upper = v.to_uppercase();
    if names.get(&upper).is_some() {
        return Some(upper);
    }
    let lower = v.to_lowercase();
    names.as_object()?.iter().find(|(_, n)| n.as_str().is_some_and(|n| n.to_lowercase() == lower)).map(|(c, _)| c.clone())
}

/// `gstinState`: `BY_GST_CODE[gstin.slice(0, 2)]`.
pub(super) fn gstin_state(gstin: &str) -> Option<String> {
    let two: String = gstin.chars().take(2).collect();
    konst!("gst_state_by_code").get(two.as_str()).and_then(Value::as_str).map(str::to_string)
}

fn needs_of(lines: &[RLine]) -> Vec<(Uuid, i64)> {
    let mut out: Vec<(Uuid, i64)> = Vec::new();
    for l in lines {
        match out.iter_mut().find(|n| n.0 == l.variant) {
            Some(n) => n.1 += l.quantity,
            None => out.push((l.variant, l.quantity)),
        }
    }
    out
}

fn covers(locs: &[&Loc], needs: &[(Uuid, i64)]) -> bool {
    needs.iter().all(|(v, need)| locs.iter().map(|l| l.at(*v)).sum::<i64>() >= *need)
}

/// `combinations(items, k)` in the generator's order.
fn combinations(n: usize, k: usize) -> Vec<Vec<usize>> {
    fn go(n: usize, k: usize, start: usize, cur: &mut Vec<usize>, out: &mut Vec<Vec<usize>>) {
        if k == 0 {
            out.push(cur.clone());
            return;
        }
        if n < k {
            return;
        }
        for i in start..=(n - k) {
            cur.push(i);
            go(n, k - 1, i + 1, cur, out);
            cur.pop();
        }
    }
    let mut out = Vec::new();
    go(n, k, 0, &mut Vec::new(), &mut out);
    out
}

/// `allocate`: parcels in first-use order, and the units no location could give.
fn allocate(lines: &[RLine], locs: &[&Loc], overflow: Option<Uuid>) -> (Vec<Parcel>, i64) {
    let mut left: Vec<(Uuid, Vec<(Uuid, i64)>)> = locs.iter().map(|l| (l.id, l.available.iter().map(|(v, n)| (*v, (*n).max(0))).collect())).collect();
    let get = |left: &Vec<(Uuid, Vec<(Uuid, i64)>)>, loc: Uuid, v: Uuid| left.iter().find(|x| x.0 == loc).and_then(|x| x.1.iter().find(|y| y.0 == v)).map_or(0, |y| y.1);
    fn take(left: &mut [(Uuid, Vec<(Uuid, i64)>)], loc: Uuid, v: Uuid, q: i64) {
        if let Some(stock) = left.iter_mut().find(|x| x.0 == loc) {
            match stock.1.iter_mut().find(|y| y.0 == v) {
                Some(y) => y.1 -= q,
                None => stock.1.push((v, -q)),
            }
        }
    }
    let mut parcels: Vec<Parcel> = Vec::new();
    let add = |parcels: &mut Vec<Parcel>, loc: Uuid, key: &str, q: i64, transfer: bool| {
        if q <= 0 {
            return;
        }
        let p = match parcels.iter_mut().position(|p| p.location == loc) {
            Some(i) => &mut parcels[i],
            None => {
                parcels.push(Parcel { location: loc, needs_transfer: false, lines: vec![], on_hold: false });
                parcels.last_mut().expect("just pushed")
            }
        };
        match p.lines.iter_mut().find(|x| x.0 == key) {
            Some(x) => x.1 += q,
            None => p.lines.push((key.to_string(), q)),
        }
        p.needs_transfer = p.needs_transfer || transfer;
    };
    let mut short = 0;
    for line in lines {
        if let Some(whole) = locs.iter().find(|l| get(&left, l.id, line.variant) >= line.quantity) {
            take(&mut left, whole.id, line.variant, line.quantity);
            add(&mut parcels, whole.id, &line.key, line.quantity, false);
            continue;
        }
        let mut remaining = line.quantity;
        for l in locs {
            let n = remaining.min(get(&left, l.id, line.variant));
            if n <= 0 {
                continue;
            }
            take(&mut left, l.id, line.variant, n);
            add(&mut parcels, l.id, &line.key, n, false);
            remaining -= n;
        }
        if remaining > 0 {
            short += remaining;
            if let Some(o) = overflow {
                add(&mut parcels, o, &line.key, remaining, true);
            }
        }
    }
    (parcels, short)
}

/// `routeOrder`: what no amount of stock covers goes on hold at home when every line of that
/// variant may sell on pre-order, else the order is out of stock (the first such variant).
fn route_order(lines: &[RLine], locations: &[Loc], buyer: Option<&str>, max_parcels: f64) -> Routed {
    let goods: Vec<RLine> = lines.iter().filter(|l| l.quantity > 0).cloned().collect();
    if goods.is_empty() {
        return Routed::Parcels(vec![]);
    }
    let eligible: Vec<&Loc> = locations
        .iter()
        .filter(|l| {
            let billed = l.gst_state.as_deref().or(l.state.as_deref());
            !(l.composition && buyer.is_some() && billed.is_some() && billed != buyer)
        })
        .collect();
    if eligible.is_empty() {
        return Routed::NoLocation;
    }
    let tracked: Vec<RLine> = goods.iter().filter(|l| l.tracked).cloned().collect();
    let mut order_variants: Vec<Uuid> = Vec::new();
    for l in &tracked {
        if !order_variants.contains(&l.variant) {
            order_variants.push(l.variant);
        }
    }
    let order_stock = |l: &Loc| order_variants.iter().map(|v| l.at(*v)).sum::<i64>();
    let in_state = |l: &Loc| i64::from(buyer.is_some() && l.state.as_deref() == buyer);
    let mut preference: Vec<&Loc> = eligible.clone();
    preference.sort_by(|a, b| {
        (in_state(b) - in_state(a))
            .cmp(&0)
            .then((a.priority - b.priority).cmp(&0))
            .then((order_stock(b) - order_stock(a)).cmp(&0))
            .then((i64::from(b.is_default) - i64::from(a.is_default)).cmp(&0))
            .then(a.id.to_string().cmp(&b.id.to_string()))
    });
    let home: &Loc = eligible.iter().find(|l| l.is_default).copied().unwrap_or(preference[0]);
    let totals = needs_of(&tracked);
    let short: Vec<Uuid> = totals.iter().filter(|(v, need)| !covers(&eligible, &[(*v, *need)])).map(|(v, _)| *v).collect();
    for v in &short {
        if tracked.iter().any(|l| l.variant == *v && !l.preorder) {
            return Routed::OutOfStock(*v);
        }
    }
    let on_hold: Vec<RLine> = tracked.iter().filter(|l| short.contains(&l.variant)).cloned().collect();
    let tracked: Vec<RLine> = tracked.iter().filter(|l| !short.contains(&l.variant)).cloned().collect();
    let needs = needs_of(&tracked);
    let mut parcels: Vec<Parcel> = Vec::new();
    if !tracked.is_empty() {
        let maxp = (max_parcels.floor() as i64).max(1) as usize;
        if let Some(single) = preference.iter().find(|l| covers(&[**l], &needs)) {
            parcels = allocate(&tracked, &[*single], None).0;
        } else {
            let tried: Vec<&Loc> = preference.iter().take(MAX_ROUTING_LOCATIONS).copied().collect();
            let mut k = 2;
            while k <= maxp && parcels.is_empty() {
                for set in combinations(tried.len(), k) {
                    let locs: Vec<&Loc> = set.iter().map(|i| tried[*i]).collect();
                    if !covers(&locs, &needs) {
                        continue;
                    }
                    parcels = allocate(&tracked, &locs, None).0;
                    break;
                }
                k += 1;
            }
            if parcels.is_empty() {
                let others: Vec<&Loc> = tried.iter().filter(|l| l.id != home.id).copied().collect();
                let mut best: Option<(Vec<Parcel>, i64)> = None;
                let top = (maxp - 1).min(others.len());
                for k in 0..=top {
                    for set in combinations(others.len(), k) {
                        let mut ordered: Vec<&Loc> = set.iter().map(|i| others[*i]).collect();
                        ordered.push(home);
                        let idx = |l: &Loc| preference.iter().position(|p| p.id == l.id).map_or(-1, |x| x as i64);
                        ordered.sort_by_key(|l| idx(l));
                        let tried_it = allocate(&tracked, &ordered, Some(home.id));
                        if best.as_ref().is_none_or(|b| tried_it.1 < b.1) {
                            best = Some(tried_it);
                        }
                    }
                }
                parcels = best.map(|b| b.0).unwrap_or_default();
            }
        }
    }
    let free: Vec<&RLine> = goods.iter().filter(|l| !l.tracked).collect();
    if !free.is_empty() {
        if parcels.is_empty() {
            parcels.push(Parcel { location: preference[0].id, needs_transfer: false, lines: vec![], on_hold: false });
        }
        for l in free {
            parcels[0].lines.push((l.key.clone(), l.quantity));
        }
    }
    let idx = |id: Uuid| preference.iter().position(|p| p.id == id).map_or(-1, |x| x as i64);
    parcels.sort_by_key(|p| idx(p.location));
    if !on_hold.is_empty() {
        parcels.push(Parcel { location: home.id, needs_transfer: false, lines: on_hold.iter().map(|l| (l.key.clone(), l.quantity)).collect(), on_hold: true });
    }
    Routed::Parcels(parcels)
}

/// `loadRoutingLocations` (without the default-location fallback: that hands back).
async fn routing_locations(ctx: &Ctx<'_>) -> R<Vec<Loc>> {
    let rows = query_c(
        ctx,
        r#"select "location"."id", "location"."state_code", "location"."priority", "location"."is_default", "gst_registration"."gstin", "gst_registration"."registration_type" from "location" left join "gst_registration" on ("gst_registration"."id" = "location"."gst_registration_id" and "gst_registration"."cancelled_at" is null) where ("location"."fulfils_online_orders" = true and "location"."active" = true) order by "location"."priority" asc, "location"."id" asc"#,
        &[],
    )
    .await?;
    if rows.is_empty() {
        return Err(back("routing: no location fulfils online orders (TS falls back to the default one)"));
    }
    let fallback = query_c(
        ctx,
        r#"select "gstin", "registration_type" from "gst_registration" where ("gst_registration"."is_default" = true and "gst_registration"."cancelled_at" is null)"#,
        &[],
    )
    .await?;
    let fb: Option<(String, Option<String>)> = fallback.first().map(|r| (r.get(0), r.get(1)));
    Ok(rows
        .iter()
        .map(|r| {
            let own: Option<String> = r.get(4);
            let gstin = own.clone().or_else(|| fb.as_ref().map(|f| f.0.clone()));
            let kind: Option<String> = if own.is_some() { r.get(5) } else { fb.as_ref().and_then(|f| f.1.clone()) };
            Loc {
                id: r.get(0),
                state: state_code(r.get::<_, Option<String>>(1).as_deref()),
                gst_state: gstin.as_deref().and_then(gstin_state),
                priority: r.get(2),
                is_default: r.get(3),
                composition: kind.as_deref() == Some("composition"),
                available: vec![],
            }
        })
        .collect())
}

/// `draftPreorders` → `routingPreorder`, conservatively: any product that could sell on
/// pre-order (its own switch or a campaign) hands back.
async fn assert_no_preorders(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<()> {
    if ids.is_empty() {
        return Ok(());
    }
    let hit = query_c(
        ctx,
        r#"select 1 from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = any($1) and ("product"."preorder_enabled" = true or "product"."preorder_campaign_id" is not null)) limit 1"#,
        &[&ids],
    )
    .await?;
    if hit.is_empty() { Ok(()) } else { Err(back("routing: a line that may sell on pre-order")) }
}

/// `routeAndReserve` inside `watchStockCrossings`: Ok(held units [(variant, location, qty)]) or
/// the routing refusal TS throws (`CannotShipToState` / `OutOfStock`) as Err(code).
pub(super) async fn route_and_reserve(ctx: &Ctx<'_>, lines: &[RouteLine], buyer_state: Option<&str>) -> R<Result<Vec<(Uuid, Uuid, i64)>, &'static str>> {
    Ok(route_and_reserve_parcels(ctx, lines, buyer_state).await?.map(|(held, _)| held))
}

/// `routeAndReserve` with its parcels (`{ parcels, reserved }`) for callers that route with
/// `preorder: draftPreorders(...)` but have not read them (orders.reserveDraft): a line that may
/// sell on pre-order hands back, so every parcel is `open`.
pub(super) async fn route_and_reserve_parcels(ctx: &Ctx<'_>, lines: &[RouteLine], buyer_state: Option<&str>) -> R<Result<(Vec<(Uuid, Uuid, i64)>, Vec<Parcel>), &'static str>> {
    let ids: Vec<Uuid> = lines.iter().filter(|l| !l.gift_card).map(|l| l.variant).collect();
    assert_no_preorders(ctx, &ids).await?;
    Ok(route_reserve(ctx, lines, &[], buyer_state).await?.map_err(|e| match e {
        RouteErr::NoLocation(_) => "CANNOT_SHIP_TO_STATE",
        RouteErr::OutOfStock(_) | RouteErr::PreorderLimit(_) => "OUT_OF_STOCK",
    }))
}

/// `routeAndReserve` inside `watchStockCrossings`. `pre` lists the lines (by key) that may sell
/// past stock, with their limit (`routingPreorder`); every other line has `preorder: null`.
pub(super) async fn route_reserve(ctx: &Ctx<'_>, lines: &[RouteLine], pre: &[(String, Option<i64>)], buyer_state: Option<&str>) -> R<Result<(Vec<(Uuid, Uuid, i64)>, Vec<Parcel>), RouteErr>> {
    let ids: Vec<Uuid> = lines.iter().filter(|l| !l.gift_card).map(|l| l.variant).collect();
    let watched = super::kit_writes_orders4::family(ctx, &ids).await?;
    let before = super::kit_writes_orders4::sellable(ctx, &watched).await?;
    let held = reserve_route(ctx, lines, pre, buyer_state).await?;
    if held.is_ok() && !before.is_empty() {
        let keys: Vec<Uuid> = before.iter().map(|b| b.0).collect();
        let after = super::kit_writes_orders4::sellable(ctx, &keys).await?;
        super::kit_writes_orders4::write_crossings(ctx, &before, &after).await?;
    }
    Ok(held)
}

/// `bundlesOf`: (variant, components (variant, per unit), broken: a component row lost its variant).
pub(super) async fn bundles_of(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<Vec<(Uuid, Vec<(Uuid, i64)>, bool)>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let rows = query_c(
        ctx,
        r#"select "variant_component"."variant_id", "variant_component"."component_variant_id", "variant_component"."quantity" from "variant_component" where "variant_component"."variant_id" = any($1) order by "variant_component"."variant_id", "variant_component"."component_variant_id""#,
        &[&ids],
    )
    .await?;
    let mut out: Vec<(Uuid, Vec<(Uuid, i64)>, bool)> = Vec::new();
    for r in &rows {
        let id: Uuid = r.get(0);
        let at = match out.iter().position(|b| b.0 == id) {
            Some(i) => i,
            None => {
                out.push((id, vec![], false));
                out.len() - 1
            }
        };
        match r.get::<_, Option<Uuid>>(1) {
            Some(c) => out[at].1.push((c, i64::from(r.get::<_, i32>(2)))),
            None => out[at].2 = true,
        }
    }
    Ok(out)
}

/// `routeStockMove(move, bundle)`: the moves as they land (one per component), without notes.
fn stock_moves(variant: Uuid, quantity: i64, bundles: &[(Uuid, Vec<(Uuid, i64)>, bool)]) -> Vec<(Uuid, i64)> {
    match bundles.iter().find(|b| b.0 == variant) {
        None => vec![(variant, quantity)],
        Some(b) => b.1.iter().map(|(c, per)| (*c, quantity * per)).collect(),
    }
}

/// `levelAt`: (on hand, reserved) of a variant at a location; a bundle's is the fewest whole
/// units its components cover (0 when broken), reserved 0, None when no component has a row.
fn level_at(levels: &[(Uuid, Uuid, i64, i64)], bundles: &[(Uuid, Vec<(Uuid, i64)>, bool)], v: Uuid, loc: Uuid) -> Option<(i64, i64)> {
    let raw = |id: Uuid| levels.iter().find(|l| l.0 == id && l.1 == loc);
    let Some(b) = bundles.iter().find(|b| b.0 == v) else { return raw(v).map(|l| (l.2, l.3)) };
    if !b.1.iter().any(|(c, _)| raw(*c).is_some()) {
        return None;
    }
    let on_hand = if b.2 || b.1.is_empty() {
        0
    } else {
        // `bundleAvailable`: min of `unitsFrom(available, quantity)`.
        b.1.iter().map(|(c, per)| units_from(raw(*c).map_or(0, |l| l.2 - l.3), *per)).min().unwrap_or(0)
    };
    Some((on_hand, 0))
}

/// `unitsFrom(available, quantity)`: whole bundles a component's free stock makes.
fn units_from(available: i64, per: i64) -> i64 {
    if per <= 0 || available <= 0 {
        0
    } else {
        available / per
    }
}

/// `previewRoute(ctx, { lines: [{ key: 'new', variantId, quantity, giftCard: false, preorder: null }],
/// buyerState })` `.kind === 'routed'`: the same plan as `reserve_route`, its stock read without
/// the lock, nothing held (aftercare's `canSendNow`).
pub(super) async fn preview_routed(ctx: &Ctx<'_>, variant: Uuid, quantity: i64, buyer_state: Option<&str>) -> R<bool> {
    if quantity <= 0 {
        return Ok(true);
    }
    let track_rows = query_c(ctx, r#"select "id", "track_inventory" from "variant" where "variant"."id" = any($1)"#, &[&vec![variant]]).await?;
    let tracked = track_rows.first().map_or(true, |r| r.get::<_, bool>(1));
    let shipping = query_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let settings = super::shipping_settings::parse_shipping_settings(shipping.first().and_then(|r| r.get::<_, Option<Value>>(0)).as_ref()).to_value();
    let max_parcels = settings["routing"]["maxParcels"].as_f64().unwrap_or(2.0);
    let mut places = routing_locations(ctx).await?;
    let tracked_ids: Vec<Uuid> = if tracked { vec![variant] } else { vec![] };
    let bundles = bundles_of(ctx, &tracked_ids).await?;
    let mut row_ids: Vec<Uuid> = Vec::new();
    for id in &tracked_ids {
        let ids: Vec<Uuid> = match bundles.iter().find(|b| b.0 == *id) {
            Some(b) => b.1.iter().map(|c| c.0).collect(),
            None => vec![*id],
        };
        for r in ids {
            if !row_ids.contains(&r) {
                row_ids.push(r);
            }
        }
    }
    let loc_ids: Vec<Uuid> = places.iter().map(|p| p.id).collect();
    let levels: Vec<(Uuid, Uuid, i64, i64)> = if row_ids.is_empty() || loc_ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "variant_id", "location_id", "on_hand", "reserved" from "inventory_level" where ("inventory_level"."variant_id" = any($1) and "inventory_level"."location_id" = any($2)) order by "inventory_level"."id" asc"#,
            &[&row_ids, &loc_ids],
        )
        .await?
        .iter()
        .filter_map(|r| r.get::<_, Option<Uuid>>(1).map(|loc| (r.get(0), loc, i64::from(r.get::<_, i32>(2)), i64::from(r.get::<_, i32>(3)))))
        .collect()
    };
    for p in &mut places {
        p.available = tracked_ids.iter().filter_map(|v| level_at(&levels, &bundles, *v, p.id).map(|l| (*v, l.0 - l.1))).collect();
    }
    let buyer = state_code(buyer_state);
    let rlines = vec![RLine { key: "new".into(), variant, quantity, tracked, preorder: false }];
    Ok(matches!(route_order(&rlines, &places, buyer.as_deref(), max_parcels), Routed::Parcels(_)))
}

async fn reserve_route(ctx: &Ctx<'_>, lines: &[RouteLine], pre: &[(String, Option<i64>)], buyer_state: Option<&str>) -> R<Result<(Vec<(Uuid, Uuid, i64)>, Vec<Parcel>), RouteErr>> {
    let goods: Vec<&RouteLine> = lines.iter().filter(|l| !l.gift_card && l.quantity > 0).collect();
    if goods.is_empty() {
        return Ok(Ok((vec![], vec![])));
    }
    let mut variant_ids: Vec<Uuid> = Vec::new();
    for l in &goods {
        if !variant_ids.contains(&l.variant) {
            variant_ids.push(l.variant);
        }
    }
    let track_rows = query_c(ctx, r#"select "id", "track_inventory" from "variant" where "variant"."id" = any($1)"#, &[&variant_ids]).await?;
    // A variant that vanished (or a line without one) is treated as tracked: it comes back out of stock.
    let tracked = |id: Uuid| track_rows.iter().find(|r| r.get::<_, Uuid>(0) == id).map_or(true, |r| r.get::<_, bool>(1));
    let shipping = query_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let settings = super::shipping_settings::parse_shipping_settings(shipping.first().and_then(|r| r.get::<_, Option<Value>>(0)).as_ref()).to_value();
    let max_parcels = settings["routing"]["maxParcels"].as_f64().unwrap_or(2.0);
    let mut places = routing_locations(ctx).await?;
    let tracked_ids: Vec<Uuid> = variant_ids.iter().copied().filter(|v| tracked(*v)).collect();
    let bundles = bundles_of(ctx, &tracked_ids).await?;
    let mut row_ids: Vec<Uuid> = Vec::new();
    for id in &tracked_ids {
        let ids: Vec<Uuid> = match bundles.iter().find(|b| b.0 == *id) {
            Some(b) => b.1.iter().map(|c| c.0).collect(),
            None => vec![*id],
        };
        for r in ids {
            if !row_ids.contains(&r) {
                row_ids.push(r);
            }
        }
    }
    let loc_ids: Vec<Uuid> = places.iter().map(|p| p.id).collect();
    // `readLevels` with the lock.
    let mut levels: Vec<(Uuid, Uuid, i64, i64)> = if row_ids.is_empty() || loc_ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "variant_id", "location_id", "on_hand", "reserved" from "inventory_level" where ("inventory_level"."variant_id" = any($1) and "inventory_level"."location_id" = any($2)) order by "inventory_level"."id" asc for update"#,
            &[&row_ids, &loc_ids],
        )
        .await?
        .iter()
        .filter_map(|r| r.get::<_, Option<Uuid>>(1).map(|loc| (r.get(0), loc, i64::from(r.get::<_, i32>(2)), i64::from(r.get::<_, i32>(3)))))
        .collect()
    };
    for p in &mut places {
        p.available = tracked_ids.iter().filter_map(|v| level_at(&levels, &bundles, *v, p.id).map(|l| (*v, l.0 - l.1))).collect();
    }
    let buyer = state_code(buyer_state);
    let limit_of = |key: &str| pre.iter().find(|p| p.0 == key);
    let rlines: Vec<RLine> = goods
        .iter()
        .map(|l| RLine { key: l.key.clone(), variant: l.variant, quantity: l.quantity, tracked: tracked(l.variant), preorder: limit_of(&l.key).is_some() })
        .collect();
    let parcels = match route_order(&rlines, &places, buyer.as_deref(), max_parcels) {
        Routed::NoLocation => return Ok(Err(RouteErr::NoLocation(buyer))),
        Routed::OutOfStock(v) => return Ok(Err(RouteErr::OutOfStock(v))),
        Routed::Parcels(p) => p,
    };
    let store = ctx.scope.member.store_id;
    let mut held: Vec<(Uuid, Uuid, i64)> = Vec::new();
    for parcel in &parcels {
        for (key, q) in &parcel.lines {
            let Some(line) = rlines.iter().find(|l| l.key == *key) else { continue };
            if !line.tracked {
                continue;
            }
            let level = level_at(&levels, &bundles, line.variant, parcel.location);
            let free = level.map_or(0, |l| l.0 - l.1);
            if parcel.on_hold {
                // A pre-order sells past stock up to its limit; the shortfall it leaves is what counts.
                let limit = limit_of(key).and_then(|p| p.1);
                let shortfall = (*q - free.max(0)).max(0);
                let sold = level.map_or(0, |l| (l.1 - l.0).max(0));
                if limit.is_some_and(|cap| sold + shortfall > cap) {
                    return Ok(Err(RouteErr::PreorderLimit(line.variant)));
                }
            } else if !parcel.needs_transfer && free < *q {
                return Ok(Err(RouteErr::OutOfStock(line.variant)));
            }
            // `holdAt` through `routeStockMove`; `noteHeld` so a later line sees what is left.
            for (v, n) in stock_moves(line.variant, *q, &bundles) {
                let n32 = i32::try_from(n).map_err(|_| back("routing: quantity past an integer"))?;
                super::exec_c(
                    ctx,
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    &format!(r#"insert into "inventory_level" ("id", "store_id", "variant_id", "location_id", "on_hand", "reserved") values ({NEW_ID_SQL}, $1, $2, $3, 0, $4) on conflict ("variant_id", "location_id") do update set "reserved" = "inventory_level"."reserved" + $4"#),
                    &[&store, &v, &parcel.location, &n32],
                )
                .await?;
                if let Some(l) = levels.iter_mut().find(|l| l.0 == v && l.1 == parcel.location) {
                    l.3 += n;
                }
            }
            held.push((line.variant, parcel.location, *q));
        }
    }
    Ok(Ok((held, parcels)))
}

// ---- orders.convertDraft: its refusals ------------------------------------------------------------

/// `orders.convertDraft` (`convertStoreDraft` → `convertDraft`): the refusals before anything is
/// written (unknown, already placed, no lines, no shipping address); a shopper's checkout draft
/// and placing a staff draft are kit_writes_money22.
pub async fn orders_convert_draft(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m18_convert_draft"), &i)?;
    let id = super::kit_writes_d::uid_at(&input, "id")?;
    let o = super::query_opt_c(
        ctx,
        r#"select "status", "store_id", "draft_source", "shipping_address_id" from "order" where "order"."id" = $1 for update"#,
        &[&id],
    )
    .await?;
    let Some(o) = o else { return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Draft not found"))) };
    if o.get::<_, Uuid>(1) != ctx.scope.member.store_id {
        return Err(back("convertDraft: an order of another store (OrderStoreMismatch)"));
    }
    let status: String = o.get(0);
    if status != "draft" {
        return Err(Out::Err(RpcError::new("CONFLICT", 409, "This order has already been placed")));
    }
    if o.get::<_, Option<String>>(2).as_deref() == Some("checkout") {
        return super::kit_writes_money22::convert_checkout_draft(ctx, &i, id).await;
    }
    let lines = query_c(ctx, r#"select 1 from "order_line" where "order_line"."order_id" = $1 limit 1"#, &[&id]).await?;
    if lines.is_empty() {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "Add at least one product first")));
    }
    if o.get::<_, Option<Uuid>>(3).is_none() {
        let ships = query_c(
            ctx,
            r#"select "order_line"."id" from "order_line" left join "variant" on "variant"."id" = "order_line"."variant_id" left join "product" on "product"."id" = "variant"."product_id" where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false and coalesce("product"."is_gift_card", false) = false) limit 1"#,
            &[&id],
        )
        .await?;
        if !ships.is_empty() {
            return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "Add a shipping address before converting")));
        }
    }
    super::kit_writes_money22::place_draft(ctx, &i, &input, id).await
}
