//! A cart that ships as more than one parcel, as checkout prices it:
//! - by location: core order/parcel-view.ts `previewCartParcels` (order/routing-service.ts
//!   `previewRoute` → `planRoute` without locks, order/routing.ts `routeOrder`, bundles read
//!   through their recipe) and delivery-options/cart-parcels.ts `cartDeliveryParcels`;
//! - by product rules: delivery-options/rule-split.ts `ruleGroups` and rule-split-parcels.ts
//!   `ruleSplitter`.
//!
//! Read only: the preview never holds stock. One case hands back to Next: a store where no
//! active location ships online orders and none is the default (TS then makes the default
//! location, a write).
use super::super::db::WTx;
use super::super::delivery::{
    pick::option_candidates,
    routes::{routes_from_answers, selector_matches, Route},
    rules::match_rules,
    CartItem, DeliveryConfig, DeliveryOption, ProviderAnswer, RouteRule,
};
use super::super::zodish::J;
use super::delivery_db as db;
use super::gst::state_code;
use crate::AnyErr;
use serde_json::Value;
use uuid::Uuid;

const MAX_ROUTING_LOCATIONS: usize = 8;

/// `GST_STATE_CODES` read backwards (`BY_GST_CODE`).
const GST_CODES: &[(&str, &str)] = &[
    ("01", "JK"), ("02", "HP"), ("03", "PB"), ("04", "CH"), ("05", "UK"), ("06", "HR"), ("07", "DL"), ("08", "RJ"), ("09", "UP"), ("10", "BR"),
    ("11", "SK"), ("12", "AR"), ("13", "NL"), ("14", "MN"), ("15", "MZ"), ("16", "TR"), ("17", "ML"), ("18", "AS"), ("19", "WB"), ("20", "JH"),
    ("21", "OD"), ("22", "CG"), ("23", "MP"), ("24", "GJ"), ("26", "DN"), ("27", "MH"), ("29", "KA"), ("30", "GA"), ("31", "LD"), ("32", "KL"),
    ("33", "TN"), ("34", "PY"), ("35", "AN"), ("36", "TS"), ("37", "AP"), ("38", "LA"),
];

/// `gstinState`.
pub(crate) fn gstin_state(gstin: &str) -> Option<String> {
    let two: String = gstin.encode_utf16().take(2).map(|u| char::from_u32(u as u32).unwrap_or('\u{fffd}')).collect();
    GST_CODES.iter().find(|(d, _)| *d == two).map(|(_, s)| s.to_string())
}

#[derive(Clone, Debug)]
pub struct Loc {
    pub id: Uuid,
    pub state: Option<String>,
    pub gst_state: Option<String>,
    pub priority: i64,
    pub is_default: bool,
    pub composition: bool,
    pub available: Vec<(Uuid, i64)>,
}

impl Loc {
    fn at(&self, v: Uuid) -> i64 {
        self.available.iter().find(|a| a.0 == v).map_or(0, |a| a.1).max(0)
    }
}

#[derive(Clone, Debug)]
pub struct RLine {
    pub key: String,
    pub variant: Uuid,
    pub quantity: i64,
    pub tracked: bool,
    pub preorder: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct RParcel {
    pub location: Uuid,
    pub on_hold: bool,
    pub needs_transfer: bool,
    pub lines: Vec<(String, i64)>,
}

#[derive(Debug, PartialEq)]
pub enum Routed {
    Parcels(Vec<RParcel>),
    OutOfStock(Uuid),
    NoLocation,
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

/// `combinations(items, k)` in the generator's order (indexes).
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

/// `allocate`: parcels by location in first-use order, and the units none could give.
fn allocate(lines: &[RLine], locs: &[&Loc], overflow: Option<Uuid>) -> (Vec<RParcel>, i64) {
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
    let mut parcels: Vec<RParcel> = Vec::new();
    let add = |parcels: &mut Vec<RParcel>, loc: Uuid, key: &str, q: i64, transfer: bool| {
        if q <= 0 {
            return;
        }
        let i = match parcels.iter().position(|p| p.location == loc) {
            Some(i) => i,
            None => {
                parcels.push(RParcel { location: loc, on_hold: false, needs_transfer: false, lines: vec![] });
                parcels.len() - 1
            }
        };
        let p = &mut parcels[i];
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

/// `routeOrder` (order/routing.ts ROUTING_RULES).
pub fn route_order(lines: &[RLine], locations: &[Loc], buyer: Option<&str>, max_parcels: f64) -> Routed {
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
    // `a.id.localeCompare(b.id)`: uuids are lower-case hex with dashes in the same places.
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
    let stocked: Vec<RLine> = tracked.iter().filter(|l| !short.contains(&l.variant)).cloned().collect();
    let needs = needs_of(&stocked);
    let mut parcels: Vec<RParcel> = Vec::new();
    if !stocked.is_empty() {
        let maxp = if max_parcels.is_finite() { (max_parcels.floor() as i64).max(1) as usize } else { 1 };
        if let Some(single) = preference.iter().find(|l| covers(&[**l], &needs)) {
            parcels = allocate(&stocked, &[*single], None).0;
        } else {
            let tried: Vec<&Loc> = preference.iter().take(MAX_ROUTING_LOCATIONS).copied().collect();
            let mut k = 2;
            while k <= maxp && parcels.is_empty() {
                for set in combinations(tried.len(), k) {
                    let locs: Vec<&Loc> = set.iter().map(|i| tried[*i]).collect();
                    if !covers(&locs, &needs) {
                        continue;
                    }
                    parcels = allocate(&stocked, &locs, None).0;
                    break;
                }
                k += 1;
            }
            if parcels.is_empty() {
                let others: Vec<&Loc> = tried.iter().filter(|l| l.id != home.id).copied().collect();
                let mut best: Option<(Vec<RParcel>, i64)> = None;
                let top = (maxp - 1).min(others.len());
                for k in 0..=top {
                    for set in combinations(others.len(), k) {
                        let mut ordered: Vec<&Loc> = set.iter().map(|i| others[*i]).collect();
                        ordered.push(home);
                        let idx = |l: &Loc| preference.iter().position(|p| p.id == l.id).map_or(-1, |x| x as i64);
                        ordered.sort_by_key(|l| idx(l));
                        let tried_it = allocate(&stocked, &ordered, Some(home.id));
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
            parcels.push(RParcel { location: preference[0].id, on_hold: false, needs_transfer: false, lines: vec![] });
        }
        for l in free {
            parcels[0].lines.push((l.key.clone(), l.quantity));
        }
    }
    let idx = |id: Uuid| preference.iter().position(|p| p.id == id).map_or(-1, |x| x as i64);
    parcels.sort_by_key(|p| idx(p.location));
    if !on_hold.is_empty() {
        parcels.push(RParcel { location: home.id, on_hold: true, needs_transfer: false, lines: on_hold.iter().map(|l| (l.key.clone(), l.quantity)).collect() });
    }
    Routed::Parcels(parcels)
}

fn loc_rows_to(rows: &[tokio_postgres::Row], fb: &Option<(String, Option<String>)>) -> Vec<Loc> {
    rows.iter()
        .map(|r| {
            let own: Option<String> = r.get(4);
            let gstin = own.clone().or_else(|| fb.as_ref().map(|f| f.0.clone()));
            let kind: Option<String> = if own.is_some() { r.get(5) } else { fb.as_ref().and_then(|f| f.1.clone()) };
            Loc {
                id: r.get(0),
                state: state_code(r.get::<_, Option<String>>(1).as_deref()).map(str::to_string),
                gst_state: gstin.as_deref().and_then(gstin_state),
                priority: i64::from(r.get::<_, i32>(2)),
                is_default: r.get(3),
                composition: kind.as_deref() == Some("composition"),
                available: vec![],
            }
        })
        .collect()
}

const LOC_COLS: &str = r#"select "location"."id", "location"."state_code", "location"."priority", "location"."is_default", "gst_registration"."gstin", "gst_registration"."registration_type" from "location" left join "gst_registration" on ("gst_registration"."id" = "location"."gst_registration_id" and "gst_registration"."cancelled_at" is null)"#;

/// `loadRoutingLocations`; None where TS would create the default location.
async fn routing_locations(tx: &WTx<'_>) -> Result<Option<Vec<Loc>>, AnyErr> {
    let mut rows = tx
        .query(&format!(r#"{LOC_COLS} where ("location"."fulfils_online_orders" = true and "location"."active" = true) order by "location"."priority" asc, "location"."id" asc"#), &[])
        .await?;
    if rows.is_empty() {
        // `defaultLocationId` → `ensure_default_location`: the default one, made when missing.
        let home = tx.query(r#"select "id" from "location" where "location"."is_default""#, &[]).await?;
        let Some(home) = home.first().map(|r| r.get::<_, Uuid>(0)) else { return Ok(None) };
        rows = tx.query(&format!(r#"{LOC_COLS} where "location"."id" = $1"#), &[&home]).await?;
    }
    let fallback = tx
        .query(r#"select "gstin", "registration_type" from "gst_registration" where ("gst_registration"."is_default" = true and "gst_registration"."cancelled_at" is null)"#, &[])
        .await?;
    let fb: Option<(String, Option<String>)> = fallback.first().map(|r| (r.get(0), r.get(1)));
    Ok(Some(loc_rows_to(&rows, &fb)))
}

/// `bundlesOf`: (variant, components (variant, per unit), broken).
async fn bundles_of(tx: &WTx<'_>, ids: &[Uuid]) -> Result<Vec<(Uuid, Vec<(Uuid, i64)>, bool)>, AnyErr> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let rows = tx
        .query(
            r#"select "variant_component"."variant_id", "variant_component"."component_variant_id", "variant_component"."quantity" from "variant_component" inner join "variant" on "variant"."id" = "variant_component"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where "variant_component"."variant_id" = any($1) order by "variant_component"."variant_id", "variant_component"."component_variant_id""#,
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

fn units_from(available: i64, per: i64) -> i64 {
    if per < 1 {
        0
    } else {
        available.max(0) / per
    }
}

/// `levelAt`: (on hand, reserved); a bundle's is the fewest whole units its components cover.
fn level_at(levels: &[(Uuid, Uuid, i64, i64)], bundles: &[(Uuid, Vec<(Uuid, i64)>, bool)], v: Uuid, loc: Uuid) -> Option<(i64, i64)> {
    let raw = |id: Uuid| levels.iter().find(|l| l.0 == id && l.1 == loc);
    let Some(b) = bundles.iter().find(|b| b.0 == v) else { return raw(v).map(|l| (l.2, l.3)) };
    if !b.1.iter().any(|(c, _)| raw(*c).is_some()) {
        return None;
    }
    let on_hand = if b.2 || b.1.is_empty() { 0 } else { b.1.iter().map(|(c, per)| units_from(raw(*c).map_or(0, |l| l.2 - l.3), *per)).min().unwrap_or(0) };
    Some((on_hand, 0))
}

/// A cart line as `previewCartParcels` reads it.
struct PLine {
    variant: Uuid,
    quantity: i64,
    gift_card: bool,
    preorder: Option<(bool, Option<i64>)>,
}

/// `previewRoute` (no locks). None: hand back (TS would create the default location).
async fn preview_route(tx: &WTx<'_>, settings: &J, lines: &[PLine], buyer_state: Option<&str>) -> Result<Option<Routed>, AnyErr> {
    if !lines.iter().any(|l| !l.gift_card && l.quantity > 0) {
        return Ok(Some(Routed::Parcels(vec![])));
    }
    let goods: Vec<(usize, &PLine)> = lines.iter().enumerate().filter(|(_, l)| !l.gift_card && l.quantity > 0).collect();
    let mut variant_ids: Vec<Uuid> = Vec::new();
    for (_, l) in &goods {
        if !variant_ids.contains(&l.variant) {
            variant_ids.push(l.variant);
        }
    }
    let track_rows = tx.query(r#"select "id", "track_inventory" from "variant" where "variant"."id" = any($1)"#, &[&variant_ids]).await?;
    let tracked = |id: Uuid| track_rows.iter().find(|r| r.get::<_, Uuid>(0) == id).is_none_or(|r| r.get::<_, bool>(1));
    let max_parcels = settings.get("routing").and_then(|r| r.get("maxParcels")).and_then(J::as_f64).unwrap_or(2.0);
    let Some(mut places) = routing_locations(tx).await? else { return Ok(None) };
    let tracked_ids: Vec<Uuid> = variant_ids.iter().copied().filter(|v| tracked(*v)).collect();
    let bundles = bundles_of(tx, &tracked_ids).await?;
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
        tx.query(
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
    let rlines: Vec<RLine> = goods
        .iter()
        .map(|(i, l)| RLine { key: i.to_string(), variant: l.variant, quantity: l.quantity, tracked: tracked(l.variant), preorder: l.preorder.is_some_and(|p| p.0) })
        .collect();
    Ok(Some(route_order(&rlines, &places, buyer, max_parcels)))
}

/// One order line as placeOrder's `reserveStock` routes it: (variant, quantity, gift card,
/// pre-order (enabled, limit)). Keys are the lines' indexes, as TS's `String(i)`.
pub type OrderRouteLine = (Uuid, i64, bool, Option<(bool, Option<i64>)>);

/// `planRoute` as `routeAndReserve` runs it, without the locks or the holds (place_plan.rs).
/// None: hand back (TS would create the default location).
pub async fn route_for_order(tx: &WTx<'_>, settings: &J, lines: &[OrderRouteLine], buyer_state: Option<&str>) -> Result<Option<Routed>, AnyErr> {
    let lines: Vec<PLine> = lines.iter().map(|l| PLine { variant: l.0, quantity: l.1, gift_card: l.2, preorder: l.3 }).collect();
    preview_route(tx, settings, &lines, buyer_state).await
}

/// `ParcelPreview` as cart-parcels.ts needs it.
pub struct Preview {
    pub location: Uuid,
    pub on_hold: bool,
    pub lines: Vec<(Uuid, i64)>,
}

/// `previewCartParcels`. None: hand back.
pub async fn preview_cart_parcels(tx: &WTx<'_>, cart: Uuid, buyer_state: Option<&str>, settings: &J) -> Result<Option<Vec<Preview>>, AnyErr> {
    let rows = tx
        .query(
            r#"select "cart_line"."variant_id", "cart_line"."quantity", "product"."is_gift_card", "variant"."requires_shipping", "variant"."preorder_override", "product"."preorder_enabled", "product"."preorder_limit" from "cart_line" inner join "variant" on "variant"."id" = "cart_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where "cart_line"."cart_id" = $1"#,
            &[&cart],
        )
        .await?;
    let lines: Vec<PLine> = rows
        .iter()
        .map(|r| {
            let over: Option<Value> = r.get(4);
            let p = commerce_rules::preorder::ProductPre { enabled: r.get(5), limit: r.get::<_, Option<i32>>(6).map(i64::from), own: vec![] };
            let (enabled, limit) = commerce_rules::preorder::settings(&p, over.as_ref(), None);
            PLine {
                variant: r.get(0),
                quantity: i64::from(r.get::<_, i32>(1)),
                gift_card: r.get::<_, bool>(2) || !r.get::<_, bool>(3),
                preorder: enabled.then_some((true, limit)),
            }
        })
        .collect();
    let Some(result) = preview_route(tx, settings, &lines, buyer_state).await? else { return Ok(None) };
    let Routed::Parcels(parcels) = result else { return Ok(Some(vec![])) };
    if parcels.is_empty() {
        return Ok(Some(vec![]));
    }
    let ids: Vec<Uuid> = parcels.iter().map(|p| p.location).collect();
    let found: Vec<Uuid> = tx.query(r#"select "id" from "location" where "location"."id" = any($1)"#, &[&ids]).await?.iter().map(|r| r.get(0)).collect();
    Ok(Some(
        parcels
            .iter()
            .filter(|p| found.contains(&p.location))
            .map(|p| Preview {
                location: p.location,
                on_hold: p.on_hold,
                lines: p.lines.iter().filter_map(|(k, q)| k.parse::<usize>().ok().and_then(|i| lines.get(i)).map(|l| (l.variant, *q))).collect(),
            })
            .collect(),
    ))
}

/// `shareValue`.
pub fn share_value(value: f64, weights: &[f64]) -> Vec<f64> {
    let total: f64 = weights.iter().sum();
    if total <= 0.0 {
        return weights.iter().enumerate().map(|(i, _)| if i == 0 { value } else { 0.0 }).collect();
    }
    let mut shares: Vec<f64> = weights.iter().map(|w| ((value * w) / total).floor()).collect();
    let given: f64 = shares.iter().sum();
    if let Some(last) = shares.last_mut() {
        *last += value - given;
    }
    shares
}

/// Unit prices of the cart's lines by variant (`new Map(...)`: a later line wins).
async fn unit_prices(tx: &WTx<'_>, cart: Uuid) -> Result<Vec<(Uuid, f64)>, AnyErr> {
    let rows = tx.query(r#"select "variant_id", "unit_price_paise" from "cart_line" where "cart_line"."cart_id" = $1"#, &[&cart]).await?;
    let mut out: Vec<(Uuid, f64)> = vec![];
    for r in &rows {
        let v: Uuid = r.get(0);
        let p = f64::from(r.get::<_, i32>(1));
        match out.iter_mut().find(|x| x.0 == v) {
            Some(x) => x.1 = p,
            None => out.push((v, p)),
        }
    }
    Ok(out)
}

fn unit_of(units: &[(Uuid, f64)], v: Uuid) -> f64 {
    units.iter().find(|x| x.0 == v).map_or(0.0, |x| x.1)
}

/// `CartDeliveryParcel`.
pub struct DeliveryParcel {
    pub key: String,
    pub origin: String,
    pub lines: Vec<(Uuid, i64)>,
    pub value: f64,
    pub parcel: db::Parcel,
}

/// `pickupPincodeOf`.
fn pickup_pincode(pickup: bool, line1: Option<&str>, city: Option<&str>, state: Option<&str>, pincode: Option<&str>, store_pin: &str) -> String {
    let filled = |s: Option<&str>| s.is_some_and(|x| !super::gst::js_trim(x).is_empty());
    let has_address = filled(line1) && filled(city) && filled(state) && filled(pincode);
    match pincode {
        Some(p) if pickup && has_address && !p.is_empty() => super::gst::js_trim(p).to_string(),
        _ => store_pin.to_string(),
    }
}

/// `cartDeliveryParcels`. None: hand back.
pub async fn cart_delivery_parcels(tx: &WTx<'_>, cart: Uuid, buyer_state: Option<&str>, value: f64, store_pin: &str, settings: &J, keep_one: bool) -> Result<Option<Vec<DeliveryParcel>>, AnyErr> {
    let Some(previews) = preview_cart_parcels(tx, cart, buyer_state, settings).await? else { return Ok(None) };
    if previews.is_empty() || (previews.len() == 1 && !keep_one) {
        return Ok(Some(vec![]));
    }
    let ids: Vec<Uuid> = previews.iter().map(|p| p.location).collect();
    let places = tx.query(r#"select "id", "courier_pickup", "line1", "city", "state_code", "pincode" from "location" where "location"."id" = any($1)"#, &[&ids]).await?;
    let units = unit_prices(tx, cart).await?;
    let weights: Vec<f64> = previews.iter().map(|p| p.lines.iter().map(|(v, q)| unit_of(&units, *v) * *q as f64).sum()).collect();
    let values = share_value(value, &weights);
    let mut out = vec![];
    for (i, p) in previews.iter().enumerate() {
        let at = places.iter().find(|r| r.get::<_, Uuid>(0) == p.location);
        let origin = match at {
            Some(r) => {
                let pickup: Option<Value> = r.get(1);
                pickup_pincode(
                    pickup.as_ref().is_some_and(|v| !v.is_null() && v.as_bool() != Some(false)),
                    r.get::<_, Option<String>>(2).as_deref(),
                    r.get::<_, Option<String>>(3).as_deref(),
                    r.get::<_, Option<String>>(4).as_deref(),
                    r.get::<_, Option<String>>(5).as_deref(),
                    store_pin,
                )
            }
            None => store_pin.to_string(),
        };
        out.push(DeliveryParcel {
            key: format!("{}:{}", p.location, if p.on_hold { "on_hold" } else { "open" }),
            origin,
            lines: p.lines.clone(),
            value: values.get(i).copied().unwrap_or(0.0),
            parcel: db::cart_parcel_for(tx, &p.lines, settings).await?,
        });
    }
    Ok(Some(out))
}

/// `ruleSplitOption`.
fn rule_split_option(config: &DeliveryConfig) -> Option<&DeliveryOption> {
    let mut sorted: Vec<&DeliveryOption> = config.options.iter().collect();
    sorted.sort_by(|a, b| a.position.partial_cmp(&b.position).unwrap_or(std::cmp::Ordering::Equal));
    if config.layout.as_deref() == Some("list") {
        sorted.into_iter().find(|o| o.enabled)
    } else {
        sorted.into_iter().find(|o| o.enabled && o.speed == "standard")
    }
}

/// `lineKey`.
pub fn line_key(item: &CartItem) -> String {
    item.variant_id.clone().unwrap_or_else(|| item.product_id.clone())
}

/// `ruleGroups`: the line keys of each parcel this parcel should ship as, or None (keep whole).
pub fn rule_groups(config: &DeliveryConfig, items: &[CartItem], answers: &[ProviderAnswer], weight: f64) -> Option<Vec<Vec<String>>> {
    let option = rule_split_option(config)?;
    if items.len() < 2 {
        return None;
    }
    let listed = config.layout.as_deref() == Some("list") || option.couriers.show == "list";
    let all = match_rules(&config.rules, &option.id, items).winners;
    let routes = routes_from_answers(answers, &config.route_settings, weight);
    let candidates = option_candidates(&routes, option, listed, &all);
    if candidates.is_empty() {
        return None;
    }
    let pool_of = |rules: &[&RouteRule], cands: &[Route]| -> Vec<String> {
        let mut keys: Vec<String> = vec![];
        for r in cands.iter().filter(|route| rules.iter().all(|rule| rule.routes.iter().any(|s| selector_matches(route, s)))) {
            if !keys.contains(&r.key) {
                keys.push(r.key.clone());
            }
        }
        keys
    };
    if all.is_empty() || !pool_of(&all, &candidates).is_empty() {
        return None;
    }
    // (rule ids key, products, pool), in first-seen order.
    let mut by_rules: Vec<(String, Vec<String>, Vec<String>)> = vec![];
    let mut loose: Vec<String> = vec![];
    for item in items {
        let winners = match_rules(&config.rules, &option.id, std::slice::from_ref(item)).winners;
        if winners.is_empty() {
            loose.push(line_key(item));
            continue;
        }
        let mut ids: Vec<&str> = winners.iter().map(|r| r.id.as_str()).collect();
        ids.sort();
        let key = ids.join(",");
        match by_rules.iter_mut().find(|g| g.0 == key) {
            Some(g) => g.1.push(line_key(item)),
            None => by_rules.push((key, vec![line_key(item)], pool_of(&winners, &candidates))),
        }
    }
    // Stable, largest first.
    by_rules.sort_by(|a, b| b.1.len().cmp(&a.1.len()));
    let mut merged: Vec<(Vec<String>, Vec<String>)> = vec![];
    for (_, products, pool) in by_rules {
        match merged.iter_mut().find(|m| m.1.iter().any(|k| pool.contains(k))) {
            Some(into) => {
                into.0.extend(products);
                into.1.retain(|k| pool.contains(k));
            }
            None => merged.push((products, pool)),
        }
    }
    if merged.len() < 2 {
        return None;
    }
    let mut largest = 0;
    for (i, m) in merged.iter().enumerate() {
        if m.0.len() > merged[largest].0.len() {
            largest = i;
        }
    }
    merged[largest].0.extend(loose);
    Some(merged.into_iter().map(|m| m.0).collect())
}

/// `QuoteParcel`.
#[derive(Clone, Debug)]
pub struct QuoteParcel {
    pub key: String,
    pub lines: Vec<(Uuid, i64)>,
    pub origin: String,
    pub value: f64,
    pub weight: f64,
    pub dims: Option<db::Dims>,
    /// The engine cart's items, as JSON (`cartItemFacts`) and typed.
    pub items_j: Vec<J>,
    pub items: Vec<CartItem>,
}

impl QuoteParcel {
    pub fn cart_j(&self) -> J {
        let mut c = J::obj();
        c.set("valuePaise", J::Num(self.value));
        c.set("weightGrams", J::Num(self.weight));
        c.set("items", J::Arr(self.items_j.clone()));
        c
    }
}

/// `ruleSplitter(tx, {cartId, config, boxPresets})(parcel, answers)`.
pub async fn rule_split(tx: &WTx<'_>, cart: Uuid, config: &DeliveryConfig, settings: &J, parcel: &QuoteParcel, answers: &[ProviderAnswer]) -> Result<Option<Vec<QuoteParcel>>, AnyErr> {
    let Some(groups) = rule_groups(config, &parcel.items, answers, parcel.weight) else { return Ok(None) };
    let mut ids: Vec<Uuid> = vec![];
    for (v, _) in &parcel.lines {
        if !ids.contains(v) {
            ids.push(*v);
        }
    }
    let owners = tx.query(r#"select "id", "product_id" from "variant" where "variant"."id" = any($1)"#, &[&ids]).await?;
    let product_of = |v: Uuid| owners.iter().find(|r| r.get::<_, Uuid>(0) == v).map(|r| r.get::<_, Uuid>(1).to_string());
    let units = unit_prices(tx, cart).await?;
    let group_of = |v: Uuid| {
        let vs = v.to_string();
        let ps = product_of(v).unwrap_or_default();
        groups.iter().position(|g| g.contains(&vs) || g.contains(&ps)).unwrap_or(0)
    };
    let parts: Vec<(&Vec<String>, Vec<(Uuid, i64)>)> =
        groups.iter().enumerate().map(|(g, products)| (products, parcel.lines.iter().filter(|l| group_of(l.0) == g).cloned().collect::<Vec<_>>())).filter(|p| !p.1.is_empty()).collect();
    if parts.len() < 2 {
        return Ok(None);
    }
    let weights: Vec<f64> = parts.iter().map(|p| p.1.iter().map(|(v, q)| unit_of(&units, *v) * *q as f64).sum()).collect();
    let values = share_value(parcel.value, &weights);
    let mut out = vec![];
    for (i, (products, lines)) in parts.iter().enumerate() {
        let bx = db::cart_parcel_for(tx, lines, settings).await?;
        let keep: Vec<usize> = parcel.items.iter().enumerate().filter(|(_, it)| products.contains(&line_key(it))).map(|(j, _)| j).collect();
        out.push(QuoteParcel {
            key: format!("{}:{}", parcel.key, i + 1),
            lines: lines.clone(),
            origin: parcel.origin.clone(),
            value: values.get(i).copied().unwrap_or(0.0),
            weight: bx.billed,
            dims: bx.dims.clone(),
            items_j: keep.iter().map(|j| parcel.items_j[*j].clone()).collect(),
            items: keep.iter().map(|j| parcel.items[*j].clone()).collect(),
        });
    }
    Ok(Some(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(n: u8) -> Uuid {
        Uuid::from_bytes([n; 16])
    }
    fn loc(n: u8, state: &str, priority: i64, default: bool, stock: &[(u8, i64)]) -> Loc {
        Loc { id: u(n), state: Some(state.into()), gst_state: None, priority, is_default: default, composition: false, available: stock.iter().map(|(v, q)| (u(*v), *q)).collect() }
    }
    fn line(k: &str, v: u8, q: i64) -> RLine {
        RLine { key: k.into(), variant: u(v), quantity: q, tracked: true, preorder: false }
    }

    #[test]
    fn one_location_in_buyers_state_first() {
        let locs = [loc(1, "HR", 0, true, &[(9, 5)]), loc(2, "MH", 0, false, &[(9, 5)])];
        let Routed::Parcels(p) = route_order(&[line("0", 9, 2)], &locs, Some("MH"), 2.0) else { panic!() };
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].location, u(2));
    }

    #[test]
    fn split_over_two_then_transfer_then_preorder() {
        let locs = [loc(1, "HR", 0, true, &[(9, 1), (8, 0)]), loc(2, "MH", 1, false, &[(9, 0), (8, 3)])];
        let Routed::Parcels(p) = route_order(&[line("0", 9, 1), line("1", 8, 2)], &locs, Some("KA"), 2.0) else { panic!() };
        assert_eq!(p.iter().map(|x| x.location).collect::<Vec<_>>(), vec![u(1), u(2)]);
        // One parcel allowed: home takes the rest past its stock.
        let Routed::Parcels(p) = route_order(&[line("0", 9, 1), line("1", 8, 2)], &locs, Some("KA"), 1.0) else { panic!() };
        assert_eq!(p.len(), 1);
        assert!(p[0].needs_transfer);
        // Not enough anywhere: out of stock, or on hold when pre-order.
        assert_eq!(route_order(&[line("0", 9, 5)], &locs, None, 2.0), Routed::OutOfStock(u(9)));
        let mut pre = line("0", 9, 5);
        pre.preorder = true;
        let Routed::Parcels(p) = route_order(&[pre, line("1", 8, 1)], &locs, None, 2.0) else { panic!() };
        assert_eq!(p.len(), 2);
        assert!(p[1].on_hold && p[1].location == u(1));
    }

    #[test]
    fn composition_out_of_state_is_not_eligible() {
        let mut l = loc(1, "HR", 0, true, &[(9, 5)]);
        l.composition = true;
        assert_eq!(route_order(&[line("0", 9, 1)], &[l.clone()], Some("MH"), 2.0), Routed::NoLocation);
        assert!(matches!(route_order(&[line("0", 9, 1)], &[l], Some("HR"), 2.0), Routed::Parcels(_)));
    }

    #[test]
    fn share_value_like_js() {
        assert_eq!(share_value(1000.0, &[1.0, 2.0]), vec![333.0, 667.0]);
        assert_eq!(share_value(1000.0, &[0.0, 0.0]), vec![1000.0, 0.0]);
    }

    #[test]
    fn gstin_and_pickup() {
        assert_eq!(gstin_state("27AAAAA0000A1Z5").as_deref(), Some("MH"));
        assert_eq!(gstin_state("25X"), None);
        assert_eq!(pickup_pincode(true, Some("a"), Some("b"), Some("MH"), Some(" 400001 "), "110001"), "400001");
        assert_eq!(pickup_pincode(true, Some(" "), Some("b"), Some("MH"), Some("400001"), "110001"), "110001");
        assert_eq!(pickup_pincode(false, Some("a"), Some("b"), Some("MH"), Some("400001"), "110001"), "110001");
    }
}
