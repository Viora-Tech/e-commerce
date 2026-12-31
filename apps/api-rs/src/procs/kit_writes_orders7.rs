//! Orders writes, round 5 part 7: the list's bulk "Mark as fulfilled" (`orders.fulfilAll`),
//! "Add tracking" on a packed parcel (`orders.addTracking`) and a shipment's tracking edit
//! (`shipments.updateTracking`).
//!
//! Sources: api routers/order-undo.ts, routers/shipments.ts, services/order-fulfil.service.ts
//! (`fulfilRpcError`, `connectedCourierApp`), services/track-now.ts (`trackNow`,
//! `editShipmentTracking`), core order/fulfil.ts (`fulfilOrderLines`, `fulfilAllLines`),
//! order/fulfillment-orders.ts (`ensureFulfillmentOrders`, `packFulfillmentOrderLines`),
//! order/committed-stock.ts (`shipCommittedStock`), order/fulfillment-hold.ts,
//! order/waybill-owner.ts, order/profit-parcels.ts (`packingSnapshot`),
//! shipping/tracking-numbers.ts (`resolveTracking`), shipping/add-tracking.ts,
//! shipping/tracking-edit.ts.
//!
//! A courier name that is a connected app moves the parcel under it and the courier is asked at
//! once (courier_flows1 `track_now`; an unported adapter hands back).
//! Handed back to TS: tracking links (the AWB is read out of the URL),
//! serial numbers scanned, an order with no parcels yet (they are created or adopted first), a
//! deposit balance still due (the refusal formats money), several held parcels, a pick that
//! finds no parcel row, an upper-case order id (TS writes the string as typed into outbox rows)
//! and inputs the hand-made programs' refines would refuse.

use super::kit_writes_a::{back, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::uid_at;
use super::kit_writes_orders4::{bundle_note, bundle_of, not_imported};
use super::orders_get::{describe_shipment, Registry};
use super::shipping_registry::SHIPPING;
use super::tables::SHIPMENT;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn upper(s: &str) -> bool {
    s.chars().any(|c| c.is_ascii_uppercase())
}

/// `isTrackingLink`.
fn is_link(raw: &str) -> bool {
    let t = super::mo_values::js_trim(raw).to_ascii_lowercase();
    t.starts_with("http://") || t.starts_with("https://")
}

/// `trackingNumberInput`'s refine: at most 60 characters unless it is a link.
fn number_ok(v: &str) -> R<()> {
    if v.encode_utf16().count() > 60 && !is_link(v) {
        return Err(back("trackingNumber: over 60 characters (zod refine)"));
    }
    Ok(())
}

/// A web link `z.url({ protocol: /^https?$/ })` surely takes; anything else hands back.
fn plain_url(u: &str) -> bool {
    regex::Regex::new(r"^https?://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:[0-9]{1,5})?(/[A-Za-z0-9._~%!$&'()*+,;=:@/?#-]*)?$").expect("re").is_match(u)
}

/// `courierOfLink` for a plain link: RapidShyp's own pages name the courier.
fn courier_of_link(u: &str) -> R<Option<String>> {
    if !plain_url(u) {
        return Err(back("tracking link: not a plain URL"));
    }
    let rest = u.split_once("://").map(|x| x.1).unwrap_or("");
    let host = rest.split(['/', ':', '?', '#']).next().unwrap_or("").to_ascii_lowercase();
    Ok((host == "rapidshyp.com" || host.ends_with(".rapidshyp.com")).then(|| "RapidShyp".to_string()))
}

struct Resolved {
    waybill: String,
    tracking_url: Option<String>,
    courier: Option<String>,
}

/// `resolveTracking` without links in the number box (those hand back).
fn resolve(number: Option<&str>, url: Option<&str>, courier: Option<&str>) -> R<Resolved> {
    let js = super::mo_values::js_trim;
    let typed = js(number.unwrap_or("")).to_string();
    let url = js(url.unwrap_or("")).to_string();
    if is_link(&typed) {
        return Err(back("tracking number is a link (AWB read from the URL)"));
    }
    if typed.is_empty() && !url.is_empty() {
        return Err(back("tracking number empty, link given (AWB read from the URL)"));
    }
    let courier = match courier.map(js).filter(|c| !c.is_empty()) {
        Some(c) => Some(c.to_string()),
        None if !url.is_empty() => courier_of_link(&url)?,
        None => None,
    };
    Ok(Resolved { waybill: typed, tracking_url: (!url.is_empty()).then_some(url), courier })
}

struct Couriers {
    reg: Registry,
    enabled: Vec<String>,
}

async fn couriers(ctx: &Ctx<'_>) -> R<Couriers> {
    let reg = Registry(super::kit::installed(ctx).await?);
    let raw: Option<Value> = query_opt_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    Ok(Couriers { reg, enabled: super::shipping_settings::enabled(raw.as_ref()) })
}

impl Couriers {
    /// `connectedCourierApp`: the registry id when the name (id or label, any case) is a courier
    /// app connected here with valid settings (courier_core decides, as `connectedProviderById`).
    async fn app(&self, ctx: &Ctx<'_>, courier: Option<&str>) -> R<Option<String>> {
        let name = super::mo_values::js_trim(courier.unwrap_or("")).to_lowercase();
        if name.is_empty() {
            return Ok(None);
        }
        let hit = SHIPPING.iter().find(|(id, _, label, _)| self.reg.get(id).is_some() && (id.to_lowercase() == name || label.to_lowercase() == name));
        let Some((id, ..)) = hit else { return Ok(None) };
        Ok(super::courier_core::connected(ctx, id).await?.map(|_| id.to_string()))
    }
}

/// `assertWaybillFree`: another order's AWB is refused (CONFLICT naming that order).
pub(super) async fn waybill_free(ctx: &Ctx<'_>, provider: &str, waybill: &str, order: Uuid) -> R<()> {
    let taken = query_opt_c(
        ctx,
        r#"select "shipment"."order_id", "order"."number", "shipment"."status" from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" where ("shipment"."provider" = $1 and "shipment"."waybill" = $2 and "shipment"."order_id" <> $3) limit 1"#,
        &[&provider, &waybill, &order],
    )
    .await?;
    let Some(t) = taken else { return Ok(()) };
    let (other, number, status): (Uuid, i32, String) = (t.get(0), t.get(1), t.get(2));
    let live = status != "cancelled" && status != "rto";
    let message = if live {
        format!("Tracking number {waybill} is already on order #{number}. To send this order in the same box, choose \"Same box as #{number}\" when you fulfil it.")
    } else {
        format!("Tracking number {waybill} was used on order #{number}. Use a new tracking number for this order.")
    };
    Err(Out::Err(RpcError::new("CONFLICT", 409, message).with_data(json!({
        "reason": "awb_on_another_order",
        "waybill": waybill,
        "orderId": other.to_string(),
        "orderNumber": number,
        "live": live,
    }))))
}

fn taken_message(waybill: &str) -> String {
    format!("Tracking number {waybill} is already used by another shipment. Check the number.")
}

/// `shipCommittedStock`: packed units leave on hand and committed together, logged as sold.
pub(super) async fn ship_stock(ctx: &Ctx<'_>, variant: Uuid, quantity: i32, location: Uuid) -> R<()> {
    if quantity <= 0 {
        return Ok(());
    }
    let tracked = query_opt_c(ctx, r#"select "track_inventory" from "variant" where "variant"."id" = $1"#, &[&variant])
        .await?
        .and_then(|x| x.get::<_, Option<bool>>(0))
        .unwrap_or(false);
    if !tracked {
        return Ok(());
    }
    let lands: Vec<(Uuid, i32, Option<String>)> = match bundle_of(ctx, variant).await? {
        None => vec![(variant, quantity, None)],
        Some(b) => b.components.iter().map(|(c, per)| (*c, quantity * per, Some(bundle_note(None, &b.title, *per)))).collect(),
    };
    for (v, q, note) in lands {
        let level = query_opt_c(
            ctx,
            r#"update "inventory_level" set "on_hand" = greatest(0, "inventory_level"."on_hand" - $1), "reserved" = greatest(0, "inventory_level"."reserved" - $1) where ("inventory_level"."variant_id" = $2 and "inventory_level"."location_id" = $3) returning "location_id""#,
            &[&q, &v, &location],
        )
        .await?;
        let Some(l) = level else { continue };
        let loc: Uuid = l.get(0);
        let delta = -q;
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "inventory_adjustment" ("id", "store_id", "variant_id", "location_id", "delta", "reason", "note") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'sold', $5)"#),
            &[&ctx.scope.member.store_id, &v, &loc, &delta, &note],
        )
        .await?;
    }
    Ok(())
}

/// `packingSnapshot`: the box the packed products pick (else the store's main box) and its cost.
async fn packing_snapshot(ctx: &Ctx<'_>, picks: &[(Uuid, i32)]) -> R<(Option<i32>, Option<String>)> {
    let mut ids: Vec<Uuid> = Vec::new();
    for (v, _) in picks {
        if !ids.contains(v) {
            ids.push(*v);
        }
    }
    let boxes = if ids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "id", "box_preset_id" from "variant" where "variant"."id" = any($1)"#, &[&ids]).await?
    };
    let box_of = |v: &Uuid| boxes.iter().find(|r| r.get::<_, Uuid>(0) == *v).and_then(|r| r.get::<_, Option<String>>(1));
    let raw: Option<Value> = query_opt_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let settings = super::shipping_settings::parse_shipping_settings(raw.as_ref()).to_value();
    let presets = settings.get("boxPresets").and_then(Value::as_array).cloned().unwrap_or_default();
    let wanted: Vec<Option<String>> = picks.iter().filter(|(_, q)| *q > 0).map(|(v, _)| box_of(v)).collect();
    let num = |b: &Value, k: &str| b.get(k).and_then(Value::as_f64).unwrap_or(0.0);
    let volume = |b: &Value| num(b, "lengthCm") * num(b, "widthCm") * num(b, "heightCm");
    let mut big: Option<&Value> = None;
    for b in presets.iter().filter(|b| wanted.iter().any(|w| w.as_deref() == b.get("id").and_then(Value::as_str))) {
        if big.is_none_or(|g| volume(b) > volume(g)) {
            big = Some(b);
        }
    }
    let chosen = big.or_else(|| presets.iter().find(|b| b.get("isDefault") == Some(&Value::Bool(true)))).or_else(|| presets.first());
    Ok(match chosen {
        None => (None, None),
        Some(b) => {
            let cost = match b.get("costPaise") {
                None | Some(Value::Null) => None,
                Some(c) => Some(c.as_i64().and_then(|c| i32::try_from(c).ok()).ok_or_else(|| back("box cost not a whole number"))?),
            };
            (cost, b.get("id").and_then(Value::as_str).map(str::to_string))
        }
    })
}

/// `recomputeOrderStatuses(ctx, orderId, { notifyCustomer })`: the shared recount, then the
/// `order.fulfilled` row it wrote in this transaction carries `notifyCustomer: false`.
async fn recount(ctx: &Ctx<'_>, order: Uuid, notify: Option<bool>) -> R<()> {
    super::order_recompute::recompute(ctx, order).await?;
    if notify == Some(false) {
        exec_c(
            ctx,
            r#"update "outbox_event" set "payload" = "outbox_event"."payload" || '{"notifyCustomer": false}'::jsonb where ("outbox_event"."store_id" = $1 and "outbox_event"."type" = 'order.fulfilled' and "outbox_event"."payload"->>'orderId' = $2 and "outbox_event"."created_at" = now())"#,
            &[&ctx.scope.member.store_id, &order.to_string()],
        )
        .await?;
    }
    Ok(())
}

const HOLD_WORDS: &[(&str, &str)] = &[
    ("awaiting_stock", "Awaiting stock"),
    ("address_check", "Address check"),
    ("payment_check", "Payment check"),
    ("customer_request", "Customer request"),
    ("other", "Other"),
];

/// `assertNotHeld`: a held parcel refuses packing by hand.
pub(super) async fn not_held(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    not_held_in(ctx, order, None).await
}

/// `assertNotHeld(ctx, orderId, fulfillmentOrderId)`: the named parcel when held, else (none
/// named) any held parcel of the order.
pub(super) async fn not_held_in(ctx: &Ctx<'_>, order: Uuid, parcel: Option<Uuid>) -> R<()> {
    let held = query_c(
        ctx,
        r#"select "hold_reason", "hold_code" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" in ('open', 'on_hold') and "fulfillment_order"."held_at" is not null and ($2::uuid is null or "fulfillment_order"."id" = $2))"#,
        &[&order, &parcel],
    )
    .await?;
    if held.is_empty() {
        return Ok(());
    }
    if held.len() > 1 {
        return Err(back("several held parcels (TS names the first it reads)"));
    }
    let (reason, code): (Option<String>, Option<String>) = (held[0].get(0), held[0].get(1));
    let picked = code.as_deref().and_then(|c| HOLD_WORDS.iter().find(|(k, _)| *k == c)).map(|(_, w)| *w);
    let words = match (picked, reason.as_deref().filter(|r| !r.is_empty())) {
        (Some(p), Some(r)) => Some(format!("{p}: {r}")),
        (Some(p), None) => Some(p.to_string()),
        (None, _) => reason.clone(),
    };
    let number = query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&order]).await?.map(|r| r.get::<_, i32>(0));
    let which = number.map_or("This order".to_string(), |n| format!("Order #{n}"));
    let why = words.filter(|w| !w.is_empty()).map(|w| format!(" ({w})")).unwrap_or_default();
    Err(bad(format!("{which} is on hold{why}. Release the hold before shipping it.")))
}

// ---- orders.fulfilAll ----------------------------------------------------------------------------

/// `orders.fulfilAll` (`fulfilAllLines` → `fulfilOrderLines`): every unpacked unit packed under
/// the courier picked for the selection, with this order's tracking number when one was typed.
pub async fn orders_fulfil_all(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord7_fulfil_all"), &i)?;
    fulfil_lines(ctx, i, input, "orders.fulfilAll", None).await
}

/// `fulfilOrderLines` for `orders.fulfilAll` (`picked` None: every unpacked unit) and
/// `orders.fulfil` (kit_writes_money17: the lines asked for, quantities above 0 only).
pub(super) async fn fulfil_lines(ctx: &Ctx<'_>, i: In, input: Value, path: &str, picked: Option<Vec<(Uuid, i32)>>) -> R<V> {
    let order_s = s_at(&input, "orderId").ok_or_else(|| back("orderId"))?.to_string();
    if upper(&order_s) {
        return Err(back("upper-case orderId (TS writes it as typed)"));
    }
    let order = uid_at(&input, "orderId")?;
    let number_in = s_at(&input, "trackingNumber");
    if let Some(n) = number_in {
        number_ok(n)?;
    }
    let url_in = s_at(&input, "trackingUrl");
    if url_in.is_some_and(|u| !plain_url(u)) {
        return Err(back("trackingUrl: not a plain web link"));
    }
    let scanned = input.get("serials").and_then(Value::as_array).is_some_and(|a| a.iter().any(|l| l.get("serials").and_then(Value::as_array).is_some_and(|s| !s.is_empty())));
    if scanned {
        return Err(back("serial numbers scanned"));
    }
    let notify = input.get("notifyCustomer").and_then(Value::as_bool);
    let tracking = resolve(number_in, url_in, s_at(&input, "courier"))?;
    let c = couriers(ctx).await?;
    let waybill = tracking.waybill.clone();
    not_imported(ctx, order).await?;
    let app = if waybill.is_empty() { None } else { c.app(ctx, tracking.courier.as_deref()).await? };
    let provider = app.or_else(|| tracking.courier.clone()).unwrap_or_else(|| "manual".to_string());

    // `fulfilAllLines`: what is left on each line (read before the lock, as TS does).
    let left: Vec<(Uuid, i32)> = match picked {
        Some(p) => p,
        None => query_c(ctx, r#"select "id", "quantity", "fulfilled_quantity" from "order_line" where "order_line"."order_id" = $1"#, &[&order])
            .await?
            .iter()
            .filter(|r| r.get::<_, i32>(1) > r.get::<_, i32>(2))
            .map(|r| (r.get(0), r.get::<_, i32>(1) - r.get::<_, i32>(2)))
            .collect(),
    };

    // `lockOrder` → `ensureFulfillmentOrders`.
    let o = query_opt_c(ctx, r#"select "status" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    if let Some(o) = &o {
        if o.get::<_, String>(0) != "draft" {
            let parcels = query_opt_c(ctx, r#"select "id" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 limit 1"#, &[&order]).await?;
            if parcels.is_none() {
                return Err(back("order without parcels (TS adopts or creates them first)"));
            }
        }
    }
    let o = query_opt_c(
        ctx,
        r#"select "status", "balance_due_paise", "balance_paid_at" is not null, "deposit_paise" from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?;
    let lines = query_c(ctx, r#"select "id", "quantity", "fulfilled_quantity", "gift_card", "variant_id" from "order_line" where "order_line"."order_id" = $1 for update"#, &[&order]).await?;
    if let Some(o) = &o {
        let status: String = o.get(0);
        if status == "draft" || status == "cancelled" {
            return Err(bad(format!("Order {order_s} is {status} and cannot be packed")));
        }
        let (due, paid, deposit): (Option<i32>, bool, Option<i32>) = (o.get(1), o.get(2), o.get(3));
        if deposit.is_some() && due.unwrap_or(0) > 0 && !paid {
            return Err(back("deposit balance still due (refusal formats money)"));
        }
    }
    not_held(ctx, order).await?;
    if !waybill.is_empty() {
        waybill_free(ctx, &provider, &waybill, order).await?;
    }
    if left.is_empty() {
        return Err(bad(format!("Order {order_s} has nothing left to pack")));
    }
    struct L {
        quantity: i32,
        fulfilled: i32,
        gift: bool,
        variant: Option<Uuid>,
    }
    let by_id = |id: Uuid| {
        lines.iter().find(|r| r.get::<_, Uuid>(0) == id).map(|r| L { quantity: r.get(1), fulfilled: r.get(2), gift: r.get(3), variant: r.get(4) })
    };
    let mut packing: Vec<(Uuid, i32)> = Vec::new();
    for (line_id, q) in &left {
        let Some(line) = by_id(*line_id) else { return Err(bad(format!("You cannot pack more of line {line_id} than was ordered"))) };
        let total = packing.iter().find(|p| p.0 == *line_id).map_or(0, |p| p.1) + q;
        if line.fulfilled + total > line.quantity {
            return Err(bad(format!("You cannot pack more of line {line_id} than was ordered")));
        }
        match packing.iter_mut().find(|p| p.0 == *line_id) {
            Some(p) => p.1 = total,
            None => packing.push((*line_id, total)),
        }
    }
    // Every pick needs a variant and a parcel row (decided before anything moves).
    let mut picks: Vec<(Uuid, Uuid, i32)> = Vec::new();
    for (line_id, q) in &left {
        let line = by_id(*line_id).ok_or_else(|| back("line"))?;
        if !line.gift {
            let v = line.variant.ok_or_else(|| back("a packed line without a variant"))?;
            picks.push((*line_id, v, *q));
        }
    }
    // `lockParcelLines`, checked for room before writing.
    let rows = query_c(
        ctx,
        r#"select "fulfillment_order_line"."id", "fulfillment_order_line"."fulfillment_order_id", "fulfillment_order_line"."order_line_id", "fulfillment_order_line"."quantity", "fulfillment_order_line"."fulfilled_quantity", "fulfillment_order"."location_id", "fulfillment_order"."status" from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" asc, "fulfillment_order_line"."id" asc for update of "fulfillment_order_line""#,
        &[&order],
    )
    .await?;
    struct P {
        id: Uuid,
        parcel: Uuid,
        line: Uuid,
        quantity: i32,
        packed: i32,
        location: Option<Uuid>,
        cancelled: bool,
    }
    let mut parcels: Vec<P> = rows
        .iter()
        .map(|r| P { id: r.get(0), parcel: r.get(1), line: r.get(2), quantity: r.get(3), packed: r.get(4), location: r.get(5), cancelled: r.get::<_, String>(6) == "cancelled" })
        .collect();
    let mut plan: Vec<(usize, i32, Uuid)> = Vec::new();
    {
        let mut room: Vec<i32> = parcels.iter().map(|p| p.quantity - p.packed).collect();
        for (line_id, variant, q) in &picks {
            let mut remaining = *q;
            for (k, p) in parcels.iter().enumerate() {
                if remaining <= 0 {
                    break;
                }
                if p.line != *line_id || p.cancelled {
                    continue;
                }
                let take = remaining.min(room[k]);
                if take <= 0 {
                    continue;
                }
                room[k] -= take;
                plan.push((k, take, *variant));
                remaining -= take;
            }
            if remaining > 0 {
                return Err(back("units with no parcel row (TS takes them from the primary selling level)"));
            }
        }
    }
    if plan.iter().any(|(k, ..)| parcels[*k].location.is_none()) {
        return Err(back("parcel without a location"));
    }

    for (line_id, q) in &left {
        exec_c(
            ctx,
            r#"update "order_line" set "fulfilled_quantity" = "order_line"."fulfilled_quantity" + $1 where ("order_line"."id" = $2 and "order_line"."order_id" = $3)"#,
            &[q, line_id, &order],
        )
        .await?;
    }
    // `packFulfillmentOrderLines`.
    let mut packed_parcels: Vec<Uuid> = Vec::new();
    for (k, take, variant) in &plan {
        let p = &mut parcels[*k];
        exec_c(ctx, r#"update "fulfillment_order_line" set "fulfilled_quantity" = "fulfillment_order_line"."fulfilled_quantity" + $1 where "fulfillment_order_line"."id" = $2"#, &[take, &p.id]).await?;
        p.packed += take;
        let location = p.location.ok_or_else(|| back("parcel location"))?;
        let parcel = p.parcel;
        ship_stock(ctx, *variant, *take, location).await?;
        if !packed_parcels.contains(&parcel) {
            packed_parcels.push(parcel);
        }
    }
    if !packed_parcels.is_empty() {
        exec_c(
            ctx,
            r#"update "fulfillment_order" set "status" = case when not exists (
        select 1 from "fulfillment_order_line" l
        where l.fulfillment_order_id = "fulfillment_order"."id" and l.fulfilled_quantity < l.quantity
      ) then 'fulfilled' else "fulfillment_order"."status" end, "updated_at" = $1 where ("fulfillment_order"."id" = any($2) and "fulfillment_order"."status" <> 'cancelled')"#,
            &[&super::kit_writes_a::now(), &packed_parcels],
        )
        .await?;
    }
    let parcel_id = if packed_parcels.len() == 1 { Some(packed_parcels[0]) } else { None };
    let after = query_c(ctx, r#"select "quantity", "fulfilled_quantity" from "order_line" where "order_line"."order_id" = $1"#, &[&order]).await?;
    let complete = after.iter().all(|r| r.get::<_, i32>(1) >= r.get::<_, i32>(0));

    let mut shipment_id: Option<Uuid> = None;
    if !waybill.is_empty() {
        let snap_picks: Vec<(Uuid, i32)> = picks.iter().map(|(_, v, q)| (*v, *q)).collect();
        let (cost, preset) = packing_snapshot(ctx, &snap_picks).await?;
        let row = query_opt_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(
                // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL, column lists from the table)
                r#"insert into "shipment" ("id", "store_id", "order_id", "fulfillment_order_id", "provider", "waybill", "status", "tracking_url", "packing_cost_paise", "box_preset_id") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, 'created', $6, $7, $8) on conflict ("provider", "waybill") do update set "fulfillment_order_id" = $3, "status" = case when "shipment"."status" = 'cancelled' then 'created' else "shipment"."status" end, "updated_at" = $9 where "shipment"."order_id" = $2 returning "id""#
            ),
            &[&ctx.scope.member.store_id, &order, &parcel_id, &provider, &waybill, &tracking.tracking_url, &cost, &preset, &super::kit_writes_a::now()],
        )
        .await?;
        let Some(row) = row else {
            waybill_free(ctx, &provider, &waybill, order).await?;
            return Err(bad(taken_message(&waybill)));
        };
        shipment_id = Some(row.get(0));
    }
    recount(ctx, order, notify).await?;
    let out = V::obj()
        .set("orderId", V::S(order_s))
        .set("complete", V::Bool(complete))
        .set("fulfilledLines", V::I(left.len() as i64))
        .set("shipmentId", shipment_id.map_or(V::Null, |s| V::S(s.to_string())))
        .build();
    if !waybill.is_empty() {
        if let Some(sid) = shipment_id {
            super::courier_flows1::track_now(ctx, sid).await?;
        }
    }
    record_change(ctx, path, &i, &out).await;
    Ok(out)
}

// ---- orders.addTracking --------------------------------------------------------------------------

/// `untrackedParcels`: packed parcels of a live order with no shipment yet, by position.
async fn untracked_parcels(ctx: &Ctx<'_>, order: Uuid) -> R<Vec<Uuid>> {
    let o = query_opt_c(ctx, r#"select "status", "delivered_at" is not null from "order" where "order"."id" = $1"#, &[&order]).await?;
    let Some(o) = o else { return Ok(vec![]) };
    let status: String = o.get(0);
    if status == "draft" || status == "cancelled" || o.get::<_, bool>(1) {
        return Ok(vec![]);
    }
    let parcels = query_c(
        ctx,
        r#"select "fulfillment_order"."id", "fulfillment_order"."position", coalesce(sum("fulfillment_order_line"."fulfilled_quantity"), 0)::int from "fulfillment_order" inner join "fulfillment_order_line" on "fulfillment_order_line"."fulfillment_order_id" = "fulfillment_order"."id" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" <> 'cancelled') group by "fulfillment_order"."id", "fulfillment_order"."position" order by "fulfillment_order"."position" asc"#,
        &[&order],
    )
    .await?;
    let packed: Vec<Uuid> = parcels.iter().filter(|r| r.get::<_, i32>(2) > 0).map(|r| r.get(0)).collect();
    if packed.is_empty() {
        return Ok(vec![]);
    }
    let mut covering: Vec<Option<Uuid>> = query_c(ctx, r#"select "fulfillment_order_id" from "shipment" where ("shipment"."order_id" = $1 and "shipment"."status" <> 'cancelled')"#, &[&order])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    covering.extend(query_c(ctx, r#"select "fulfillment_order_id" from "shipment_shared_order" where "shipment_shared_order"."order_id" = $1"#, &[&order]).await?.iter().map(|r| r.get::<_, Option<Uuid>>(0)));
    if covering.iter().any(Option::is_none) {
        return Ok(vec![]);
    }
    Ok(packed.into_iter().filter(|p| !covering.contains(&Some(*p))).collect())
}

/// `orders.addTracking` (`addTrackingToParcel`): a courier and AWB for a parcel shipped without.
pub async fn orders_add_tracking(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord7_add_tracking"), &i)?;
    let order_s = s_at(&input, "orderId").ok_or_else(|| back("orderId"))?.to_string();
    if upper(&order_s) {
        return Err(back("upper-case orderId (TS writes it as typed)"));
    }
    let order = uid_at(&input, "orderId")?;
    let number_in = s_at(&input, "trackingNumber").unwrap_or("");
    number_ok(number_in)?;
    let url_in = s_at(&input, "trackingUrl");
    if url_in.is_some_and(|u| !plain_url(u)) {
        return Err(back("trackingUrl: not a plain web link"));
    }
    let tracking = resolve(Some(number_in), url_in, s_at(&input, "courier"))?;
    let c = couriers(ctx).await?;
    not_imported(ctx, order).await?;
    let app = c.app(ctx, tracking.courier.as_deref()).await?;
    let provider = app.or_else(|| tracking.courier.clone()).unwrap_or_else(|| "manual".to_string());
    let waybill = tracking.waybill.clone();
    if waybill.is_empty() {
        return Err(bad("Enter a tracking number."));
    }
    query_opt_c(ctx, r#"select "id" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let open = untracked_parcels(ctx, order).await?;
    let parcel = match s_at(&input, "fulfillmentOrderId") {
        Some(want) => open.iter().find(|p| p.to_string() == want).copied(),
        None => open.first().copied(),
    };
    let Some(parcel) = parcel else {
        return Err(bad("This parcel is not packed, or it already has a shipment. Edit that shipment’s tracking instead."));
    };
    waybill_free(ctx, &provider, &waybill, order).await?;
    let units: Vec<(Uuid, i32)> = query_c(
        ctx,
        r#"select "order_line"."variant_id", "fulfillment_order_line"."fulfilled_quantity" from "fulfillment_order_line" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where ("fulfillment_order_line"."fulfillment_order_id" = $1 and "fulfillment_order_line"."fulfilled_quantity" > 0 and "order_line"."gift_card" = false)"#,
        &[&parcel],
    )
    .await?
    .iter()
    .map(|r| r.get::<_, Option<Uuid>>(0).map(|v| (v, r.get::<_, i32>(1))).ok_or_else(|| back("a packed line without a variant")))
    .collect::<R<_>>()?;
    let (cost, preset) = packing_snapshot(ctx, &units).await?;
    let now = super::kit_writes_a::now();
    let row = query_opt_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL, column lists from the table)
            r#"insert into "shipment" ("id", "store_id", "order_id", "fulfillment_order_id", "provider", "waybill", "carrier", "status", "tracking_url", "packing_cost_paise", "box_preset_id") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, 'created', $7, $8, $9) on conflict ("provider", "waybill") do update set "fulfillment_order_id" = $3, "status" = 'created', "carrier" = $6, "tracking_url" = $7, "updated_at" = $10 where "shipment"."order_id" = $2 and "shipment"."status" = 'cancelled' returning "id""#
        ),
        &[&ctx.scope.member.store_id, &order, &parcel, &provider, &waybill, &tracking.courier, &tracking.tracking_url, &cost, &preset, &now],
    )
    .await?;
    let Some(row) = row else {
        let mine = query_opt_c(
            ctx,
            r#"select "id" from "shipment" where ("shipment"."order_id" = $1 and "shipment"."provider" = $2 and "shipment"."waybill" = $3)"#,
            &[&order, &provider, &waybill],
        )
        .await?;
        if mine.is_some() {
            return Err(bad("Another shipment on this order already uses this tracking number."));
        }
        return Err(bad(taken_message(&waybill)));
    };
    let shipment: Uuid = row.get(0);
    let author = ctx.session.email.clone();
    super::kit_writes_orders3::order_note(
        ctx,
        order,
        &format!("Tracking added: {}, AWB {waybill}.", tracking.courier.as_deref().unwrap_or("courier not named")),
        Some(author.as_str()),
    )
    .await?;
    if input.get("notifyCustomer").and_then(Value::as_bool) == Some(true) {
        let told = query_opt_c(
            ctx,
            r#"select "id" from "notification" where ("notification"."order_id" = $1 and "notification"."template" = 'order_shipped' and "notification"."status" = 'sent') limit 1"#,
            &[&order],
        )
        .await?;
        if told.is_some() {
            outbox(ctx, "shipment.tracking_updated", json!({ "orderId": order_s, "shipmentId": shipment.to_string() })).await?;
        } else {
            outbox(ctx, "automation.order_update", json!({ "orderId": order_s, "notificationTemplate": "order_shipped" })).await?;
        }
    }
    recount(ctx, order, Some(false)).await?;
    super::courier_flows1::track_now(ctx, shipment).await?;
    let out = V::obj().set("shipmentId", V::S(shipment.to_string())).build();
    record_change(ctx, "orders.addTracking", &i, &out).await;
    Ok(out)
}

// ---- shipments.updateTracking --------------------------------------------------------------------

async fn shipment_v(ctx: &Ctx<'_>, reg: &Registry, id: Uuid) -> R<V> {
    // rust-api-ok: the column list comes from the generated table
    let row = query_opt_c(ctx, &format!(r#"{} where "shipment"."id" = $1"#, SHIPMENT.select()), &[&id]).await?.ok_or_else(|| back("shipment gone"))?;
    Ok(V::O(describe_shipment(ctx, reg, &row).await?))
}

/// `shipments.updateTracking` (`editShipmentTracking` → `updateShipmentTracking`).
pub async fn shipments_update_tracking(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_shp7_update_tracking"), &i)?;
    let id = uid_at(&input, "shipmentId")?;
    let waybill_in = s_at(&input, "waybill").unwrap_or("");
    number_ok(waybill_in)?;
    if is_link(waybill_in) {
        return Err(back("tracking number is a link (AWB read from the URL)"));
    }
    let c = couriers(ctx).await?;
    let exists = query_opt_c(ctx, r#"select "provider" from "shipment" where "shipment"."id" = $1"#, &[&id]).await?;
    let Some(exists) = exists else { return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Shipment not found."))) };
    let booked = c.reg.get(&exists.get::<_, String>(0)).is_some();
    let before = query_opt_c(
        ctx,
        r#"select "status", "provider", "waybill", "carrier", "tracking_url", "order_id" from "shipment" where "shipment"."id" = $1 for update"#,
        &[&id],
    )
    .await?
    .ok_or_else(|| bad("Shipment not found."))?;
    let (status, provider, b_waybill, b_carrier, b_url, order): (String, String, String, Option<String>, Option<String>, Uuid) =
        (before.get(0), before.get(1), before.get(2), before.get(3), before.get(4), before.get(5));
    if status == "cancelled" {
        return Err(bad("This shipment was cancelled."));
    }
    let editable = if booked { ["created", "picked_up", "in_transit", "out_for_delivery"].contains(&status.as_str()) } else { true };
    if !editable {
        return Err(bad("This parcel is no longer on its way, so its tracking number stays as the courier has it."));
    }
    let js = super::mo_values::js_trim;
    let sent_url: Option<String> = s_at(&input, "trackingUrl").map(|u| js(u).to_string());
    let new_url = sent_url.as_deref().is_some_and(|u| !u.is_empty() && Some(u) != b_url.as_deref());
    let waybill = js(waybill_in).to_string();
    if waybill.is_empty() && sent_url.as_deref().is_some_and(|u| !u.is_empty()) {
        return Err(back("tracking number empty, link given (AWB read from the URL)"));
    }
    if waybill.is_empty() {
        return Err(bad("Enter a tracking number."));
    }
    let chosen: Option<String> = match input.get("courier") {
        None => b_carrier.clone(),
        Some(v) => v.as_str().map(js).filter(|c| !c.is_empty()).map(str::to_string),
    };
    let carrier = match chosen {
        Some(c) => Some(c),
        None if new_url => courier_of_link(sent_url.as_deref().unwrap_or(""))?,
        None => None,
    };
    let app = if !booked && carrier.is_some() { c.app(ctx, carrier.as_deref()).await? } else { None };
    let b_provider = provider.clone();
    let provider = app.unwrap_or(provider);
    let typed_url: Option<String> = match &sent_url {
        None => b_url.clone(),
        Some(u) if u.is_empty() => None,
        Some(u) => Some(u.clone()),
    };
    let tracking_url = match &typed_url {
        Some(t) if booked && waybill != b_waybill && Some(t) == b_url.as_ref() => {
            if b_waybill.is_empty() {
                return Err(back("old AWB empty"));
            }
            Some(t.replace(&b_waybill, &waybill))
        }
        _ => typed_url.clone(),
    };
    let same = waybill == b_waybill && carrier == b_carrier && tracking_url == b_url;
    if same && provider == b_provider {
        let out = shipment_v(ctx, &c.reg, id).await?;
        record_change(ctx, "shipments.updateTracking", &i, &out).await;
        return Ok(out);
    }
    if waybill != b_waybill || provider != b_provider {
        let taken = query_opt_c(
            ctx,
            r#"select "shipment"."id", "shipment"."order_id", "order"."number" from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" where ("shipment"."provider" = $1 and "shipment"."waybill" = $2 and "shipment"."id" <> $3) limit 1"#,
            &[&provider, &waybill, &id],
        )
        .await?;
        if let Some(t) = taken {
            let (other, number): (Uuid, i32) = (t.get(1), t.get(2));
            return Err(bad(if other == order {
                "Another shipment on this order already uses this tracking number.".to_string()
            } else {
                format!("Tracking number {waybill} is already on order #{number}.")
            }));
        }
    }
    let clear = booked && waybill != b_waybill;
    exec_c(
        ctx,
        r#"update "shipment" set "provider" = $1, "waybill" = $2, "carrier" = $3, "tracking_url" = $4, "tracking" = case when $5 then null else "shipment"."tracking" end, "updated_at" = $6 where "shipment"."id" = $7"#,
        &[&provider, &waybill, &carrier, &tracking_url, &clear, &super::kit_writes_a::now(), &id],
    )
    .await?;
    if same {
        // Only linked to the courier app: no timeline line, no message; the courier is asked.
        super::courier_flows1::track_now(ctx, id).await?;
        let out = shipment_v(ctx, &c.reg, id).await?;
        record_change(ctx, "shipments.updateTracking", &i, &out).await;
        return Ok(out);
    }
    let mut parts: Vec<String> = Vec::new();
    if b_waybill != waybill {
        parts.push(format!("AWB {b_waybill} → {waybill}"));
    }
    if b_carrier.as_deref().unwrap_or("") != carrier.as_deref().unwrap_or("") {
        let none = |c: &Option<String>| c.as_deref().filter(|s| !s.is_empty()).unwrap_or("none").to_string();
        parts.push(format!("courier {} → {}", none(&b_carrier), none(&carrier)));
    }
    if b_url.as_deref().unwrap_or("") != tracking_url.as_deref().unwrap_or("") {
        parts.push("tracking link changed".into());
    }
    let author = ctx.session.email.clone();
    super::kit_writes_orders3::order_note(ctx, order, &format!("Tracking changed: {}.", parts.join(", ")), Some(author.as_str())).await?;
    outbox(ctx, "shipment.tracking_updated", json!({ "orderId": order.to_string(), "shipmentId": id.to_string() })).await?;
    // `trackNow`: the courier asked at once (quietly; the hourly poll follows).
    super::courier_flows1::track_now(ctx, id).await?;
    let out = shipment_v(ctx, &c.reg, id).await?;
    record_change(ctx, "shipments.updateTracking", &i, &out).await;
    Ok(out)
}
