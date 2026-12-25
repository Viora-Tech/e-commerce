//! Courier flows on a booked parcel: the courier's answer saved (`applyTracking`), "ask the
//! courier now" after a tracking number is typed (`trackNow`), Refresh tracking, Cancel at the
//! courier, Send back (RTO) and the failed-delivery (NDR) answers.
//!
//! Sources: core shipping/apply-tracking.ts, shipping/ndr.ts, shipping/shipment-cancel.ts,
//! shipping/courier-lock.ts; api services/track-now.ts, services/shipping.service.ts
//! (`refreshShipmentTracking`, `cancelStoreShipment`, `sendBackStoreShipment`),
//! services/shipments-operations.service.ts (`actOnNdr`), services/shipments-provider.service.ts
//! (`courierToRpc`, `requireProviderById`).
//!
//! A parcel that turns RTO gets its "came back" task here (`recordRtoForShipment`); an order with
//! sold serial units hands back (`noteRtoUnits`).
//! Handed back to TS: a courier lost
//! scan (the claim fields), event times or an expected date in a form other than ISO, and every
//! courier whose adapter is not ported yet (courier_core::factory).

use super::courier_core::{self as cc, Courier, CourierErr};
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::uid_at;
use super::writes::{record_change, returning_list, row_v};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, NaiveDate, Utc};
use serde_json::{json, Map, Value};
use tokio_postgres::Row;
use uuid::Uuid;

fn not_found() -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, "Not Found"))
}

fn no_longer_enabled(provider: &str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, format!("Courier {provider} is no longer enabled.")))
}

/// `new Date(at).toISOString()` for the forms api-rs can read the same way JS does; `Ok(None)`
/// is a value JS drops (not a string), `Err` one JS may read differently.
fn iso_of(at: &Value) -> R<Option<String>> {
    let Value::String(s) = at else { return Ok(None) };
    if let Ok(d) = DateTime::parse_from_rfc3339(s) {
        if s.as_bytes().get(10) == Some(&b'T') {
            return Ok(Some(d.with_timezone(&Utc).format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()));
        }
    }
    if s.len() == 10 {
        if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
            return Ok(Some(format!("{}T00:00:00.000Z", d.format("%Y-%m-%d"))));
        }
    }
    Err(back(format!("tracking event time in a form JS may read differently: {s}")))
}

/// `storableTracking`.
pub(super) fn storable(answer: &Value) -> R<Value> {
    let Value::Object(m) = answer else { return Err(back("tracking answer not an object")) };
    let mut out = Map::new();
    for (k, v) in m {
        match k.as_str() {
            "expectedDate" => {}
            "events" => {
                let Value::Array(evs) = v else { return Err(back("tracking events not a list")) };
                let mut kept = Vec::new();
                for e in evs {
                    let Some(at) = iso_of(e.get("at").unwrap_or(&Value::Null))? else { continue };
                    let mut ev = e.as_object().cloned().unwrap_or_default();
                    ev.insert("at".into(), Value::String(at));
                    kept.push(Value::Object(ev));
                }
                out.insert(k.clone(), Value::Array(kept));
            }
            _ => {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    match m.get("expectedDate") {
        None | Some(Value::Null) => {}
        Some(Value::String(s)) if s.len() == 10 && NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok() => {
            out.insert("expectedDate".into(), Value::String(s.clone()));
        }
        Some(_) => return Err(back("expected delivery date not a plain YYYY-MM-DD")),
    }
    Ok(Value::Object(out))
}

const NDR_PHRASES: &[&str] = &[
    "ndr", "non-delivery", "non delivery", "undelivered", "not delivered", "delivery attempt failed", "failed delivery attempt",
    "consignee not available", "consignee unavailable", "consignee refused", "customer refused", "refused to accept", "refused delivery",
    "address incorrect", "incomplete address", "address not found", "incorrect address", "not reachable", "unreachable",
    "no response from consignee", "cod not ready", "cod amount not ready", "door locked", "shop closed",
];

/// `applyTracking`: the courier's answer on the parcel; statuses and the failed-delivery list
/// follow. Answers the final row and whether it became delivered.
pub(super) async fn apply_tracking(ctx: &Ctx<'_>, id: Uuid, answer: &Value) -> R<(Row, bool)> {
    let tracking = storable(answer)?;
    let t_status = tracking.get("status").and_then(Value::as_str).unwrap_or("").to_string();
    let events: Vec<Value> = tracking.get("events").and_then(Value::as_array).cloned().unwrap_or_default();
    let before = query_opt_c(
        ctx,
        r#"select "status", "delivered_at" is not null, "tracking_url", "ndr_status", "ndr_reason", "order_id", "fulfillment_order_id" from "shipment" where "shipment"."id" = $1"#,
        &[&id],
    )
    .await?
    .ok_or_else(|| back("applyTracking: shipment not found (TS throws)"))?;
    let b_status: String = before.get(0);
    let had_delivered: bool = before.get(1);
    let b_url: Option<String> = before.get(2);
    let (ndr_status, ndr_reason): (Option<String>, Option<String>) = (before.get(3), before.get(4));
    let (order_id, fo): (Uuid, Option<Uuid>) = (before.get(5), before.get(6));
    let found = t_status == "delivered" || t_status == "rto";
    let status = if b_status == "lost" && !found { "lost".to_string() } else { t_status.clone() };
    if b_status != "lost" && status == "lost" {
        return Err(back("courier lost scan (claim fields)"));
    }
    let tracking_url: Option<String> = match tracking.get("trackingUrl") {
        Some(Value::String(u)) => Some(u.clone()),
        None | Some(Value::Null) => b_url,
        Some(_) => return Err(back("trackingUrl not a string")),
    };
    let delivered_at: Option<DateTime<Utc>> = if t_status == "delivered" && !had_delivered {
        let at = events
            .iter()
            .rev()
            .find(|e| e.get("status").and_then(Value::as_str) == Some("delivered"))
            .and_then(|e| e.get("at").and_then(Value::as_str))
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|d| d.with_timezone(&Utc));
        Some(at.unwrap_or_else(now))
    } else {
        None
    };
    let cols = returning_list(ctx, "shipment").await?;
    // rust-api-ok: the column list comes from the table itself
    let sql = format!(
        // rust-api-ok: placeholders only; fixed fragments (column lists from the table)
        r#"update "shipment" set "status" = $1, "tracking" = $2, "tracking_url" = $3, "delivered_at" = coalesce($4, "shipment"."delivered_at"), "updated_at" = $5 where "shipment"."id" = $6 returning {cols}"#
    );
    let row = query_opt_c(ctx, &sql, &[&status, &tracking, &tracking_url, &delivered_at, &now(), &id]).await?.ok_or_else(|| back("shipment gone"))?;
    let became_delivered = b_status != "delivered" && t_status == "delivered";
    let became_ofd = b_status != "out_for_delivery" && status == "out_for_delivery";
    if b_status != status {
        let waybill: String = query_opt_c(ctx, r#"select "waybill" from "shipment" where "shipment"."id" = $1"#, &[&id]).await?.map(|r| r.get(0)).unwrap_or_default();
        let carried = carried_orders(ctx, id, order_id, fo).await?;
        for (o, o_fo) in carried {
            super::order_recompute::recompute(ctx, o).await?;
            if became_ofd {
                outbox(ctx, "shipment.out_for_delivery", json!({ "orderId": o.to_string() })).await?;
            }
            if became_delivered {
                outbox(ctx, "order.delivered", json!({ "orderId": o.to_string() })).await?;
            }
            if b_status != "rto" && status == "rto" {
                record_rto(ctx, id, &waybill, o, o_fo).await?;
            }
        }
    }
    // `syncNdrFromTracking`.
    let open = matches!(ndr_status.as_deref(), Some("pending") | Some("action_taken"));
    if found {
        if !open {
            return Ok((row, became_delivered));
        }
        // rust-api-ok: the column list comes from the table itself
        let sql = format!(
            // rust-api-ok: placeholders only; fixed fragments (column lists from the table)
            r#"update "shipment" set "ndr_status" = 'resolved', "updated_at" = $1 where ("shipment"."id" = $2 and "shipment"."store_id" = $3 and "shipment"."ndr_status" in ('pending', 'action_taken')) returning {cols}"#
        );
        return Ok(match query_opt_c(ctx, &sql, &[&now(), &id, &ctx.scope.member.store_id]).await? {
            Some(r) => {
                outbox(ctx, "shipment.ndr_resolved", json!({ "orderId": order_id.to_string() })).await?;
                (r, became_delivered)
            }
            None => (row, became_delivered),
        });
    }
    if t_status == "cancelled" {
        return Ok((row, became_delivered));
    }
    let latest = events.last().and_then(|e| e.get("description")).and_then(Value::as_str).map(super::mo_values::js_trim).unwrap_or("");
    let lower = latest.to_lowercase();
    if lower.is_empty() || !NDR_PHRASES.iter().any(|p| lower.contains(p)) {
        return Ok((row, became_delivered));
    }
    if open && ndr_reason.as_deref() == Some(latest) {
        return Ok((row, became_delivered));
    }
    // `raiseNdr`.
    let at = now();
    exec_c(
        ctx,
        r#"update "shipment" set "ndr_status" = 'pending', "ndr_reason" = $1, "ndr_raised_at" = $2, "updated_at" = $3 where ("shipment"."id" = $4 and "shipment"."store_id" = $5)"#,
        &[&latest, &at, &at, &id, &ctx.scope.member.store_id],
    )
    .await?;
    // rust-api-ok: the column list comes from the table itself
    let sql = format!(r#"select {cols} from "shipment" where "shipment"."id" = $1"#);
    let Some(fresh) = query_opt_c(ctx, &sql, &[&id]).await? else { return Ok((row, became_delivered)) };
    outbox(ctx, "shipment.ndr_raised", json!({ "orderId": order_id.to_string() })).await?;
    Ok((fresh, became_delivered))
}

/// `trackNow`: asks the courier right after a tracking number is saved by hand; a slow or failed
/// courier is quiet (the hourly poll follows). Answers the fresh row when something was saved.
pub(super) async fn track_now(ctx: &Ctx<'_>, id: Uuid) -> R<Option<Row>> {
    let Some(row) = query_opt_c(ctx, r#"select "status", "provider", "waybill" from "shipment" where "shipment"."id" = $1"#, &[&id]).await? else {
        return Ok(None);
    };
    let (status, provider, waybill): (String, String, String) = (row.get(0), row.get(1), row.get(2));
    if status == "cancelled" {
        return Ok(None);
    }
    let reg = cc::registry(ctx).await?;
    if reg.get(&provider).is_none() {
        return Ok(None);
    }
    let Some(courier) = cc::connected(ctx, &provider).await? else { return Ok(None) };
    if courier.field("tracksManually") == Some(Value::Bool(true)) {
        return Ok(None);
    }
    let asked = tokio::time::timeout(std::time::Duration::from_millis(5_000), courier.track(&waybill)).await;
    let tracking = match asked {
        Err(_) => return Ok(None),
        Ok(Err(CourierErr::Port(why))) => return Err(back(why)),
        Ok(Err(_)) => return Ok(None),
        Ok(Ok(t)) => t,
    };
    Ok(Some(apply_tracking(ctx, id, &tracking).await?.0))
}

/// The provider behind a shipment, or `Courier X is no longer enabled.`
async fn provider_for(ctx: &Ctx<'_>, provider: &str) -> R<Box<dyn Courier>> {
    cc::connected(ctx, provider).await?.ok_or_else(|| no_longer_enabled(provider))
}

/// The row TS reads first (`select().from(shipment).where(id)`), the fields these flows use.
struct Ship {
    order_id: Uuid,
    provider: String,
    status: String,
    waybill: String,
    provider_ref: Option<String>,
    ndr_status: Option<String>,
}

async fn ship(ctx: &Ctx<'_>, id: Uuid) -> R<Option<Ship>> {
    Ok(query_opt_c(
        ctx,
        r#"select "order_id", "provider", "status", "waybill", "provider_ref", "ndr_status" from "shipment" where "shipment"."id" = $1"#,
        &[&id],
    )
    .await?
    .map(|r| Ship { order_id: r.get(0), provider: r.get(1), status: r.get(2), waybill: r.get(3), provider_ref: r.get(4), ndr_status: r.get(5) }))
}

/// `{ waybill, providerRef }` as `CancelRef`, and the id couriers cancel by
/// (`row.providerRef || row.waybill`).
fn cancel_ref(s: &Ship) -> (String, Value) {
    let by = s.provider_ref.clone().filter(|r| !r.is_empty()).unwrap_or_else(|| s.waybill.clone());
    (by, json!({ "waybill": s.waybill, "providerRef": s.provider_ref }))
}

// ---- orders.refreshTracking ----------------------------------------------------------------------

/// `orders.refreshTracking`: the latest events from the parcel's courier.
pub async fn orders_refresh_tracking(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cf1_shipment_id"), &i)?;
    let id = uid_at(&input, "shipmentId")?;
    let s = ship(ctx, id).await?.ok_or_else(not_found)?;
    let courier = provider_for(ctx, &s.provider).await?;
    let tracking = courier.track(&s.waybill).await.map_err(cc::to_rpc)?;
    let (row, became) = apply_tracking(ctx, id, &tracking).await?;
    let out = V::obj().set("shipment", row_v(&row)).set("becameDelivered", V::Bool(became)).build();
    record_change(ctx, "orders.refreshTracking", &i, &out).await;
    Ok(out)
}

// ---- orders.cancelShipment -----------------------------------------------------------------------

/// `ShipmentNotCancellable` through shipping.service's `courierToRpc`: 412 with `{ block }`.
fn not_cancellable(block: &str, msg: &str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg).with_data(json!({ "block": block })))
}

/// `ShipmentActionRefused` through shipping.service's `courierToRpc`: 412 with the message.
fn action_refused(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

/// `cancelBlock` as `ShipmentNotCancellable`.
fn cancel_block(status: &str, courier_cancels: bool) -> Option<Out> {
    let (block, msg) = match status {
        "cancelled" => ("cancelled", "This shipment is already cancelled."),
        "delivered" | "rto" => ("settled", "This parcel was delivered or returned, so there is nothing to cancel."),
        "picked_up" | "in_transit" | "out_for_delivery" => ("picked_up", "The courier has already collected this parcel, so it can no longer be cancelled."),
        _ if !courier_cancels => ("not_supported", "This courier does not take cancellations here. Cancel it on the courier’s own site."),
        _ => return None,
    };
    Some(not_cancellable(block, msg))
}

/// `orders.cancelShipment` (`cancelStoreShipment` → core `cancelShipment`): cancelled with the
/// courier before pickup; the items go back to Unfulfilled and in stock.
pub async fn orders_cancel_shipment(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cf1_shipment_id"), &i)?;
    let id = uid_at(&input, "shipmentId")?;
    let s = ship(ctx, id).await?.ok_or_else(not_found)?;
    let courier = provider_for(ctx, &s.provider).await?;
    let (_, caps) = cc::capabilities(ctx, &s.provider).await?;
    let courier_cancels = caps.iter().any(|c| c == "cancel");
    if let Some(e) = cancel_block(&s.status, courier_cancels) {
        return Err(e);
    }
    let (by, cref) = cancel_ref(&s);
    // TS asks the courier first, then writes. Here the writes go first (any branch api-rs does not
    // have hands back while nothing was sent) and the courier is asked last; a refusal still rolls
    // every write back, so rows and answers are the same.
    let s3 = super::kit_writes_orders3::load_ship(ctx, id).await?;
    super::kit_writes_orders3::leave_pickup(ctx, &s3).await?;
    exec_c(ctx, r#"update "shipment" set "status" = 'cancelled', "pickup_id" = null, "updated_at" = $1 where "shipment"."id" = $2"#, &[&now(), &id]).await?;
    let author = ctx.session.email.clone();
    super::kit_writes_orders3::order_note(
        ctx,
        s.order_id,
        &format!("Cancelled the {} shipment (AWB {}). Its items are back in Unfulfilled and in stock.", courier.label(), s.waybill),
        Some(author.as_str()),
    )
    .await?;
    super::kit_writes_orders3::unpack_cancelled(ctx, &s3, &author).await?;
    let out = super::kit_writes_orders1::shipment_row(ctx, id).await?;
    cc::changing(courier.cancel(&by, Some(&cref))).await.map_err(cc::to_rpc)?;
    record_change(ctx, "orders.cancelShipment", &i, &out).await;
    Ok(out)
}

// ---- orders.sendBackShipment / shipments.ndrAction ----------------------------------------------

const MOVING: &[&str] = &["picked_up", "in_transit", "out_for_delivery"];

/// `pg_advisory_xact_lock` on `courier_request:<store>:<key>` (`lockCourierRequest`).
pub(super) async fn lock_courier(ctx: &Ctx<'_>, key: &str) -> R<()> {
    let k = format!("courier_request:{}:{key}", ctx.scope.member.store_id);
    exec_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))", &[&k]).await?;
    Ok(())
}

/// `sendBackStoreShipment` → `returnShipmentToSender`: the refusals answer here; the RTO itself
/// (the courier asked, then the RTO task's return) hands back.
async fn send_back(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    let seen = ship(ctx, id).await?.ok_or_else(not_found)?;
    let courier = provider_for(ctx, &seen.provider).await?;
    let (_, caps) = cc::capabilities(ctx, &seen.provider).await?;
    lock_courier(ctx, &format!("parcel:{id}")).await?;
    // A plain `Error('shipment not found')` is not mapped by courierToRpc: TS answers it.
    let row = ship(ctx, id).await?.ok_or_else(|| back("send back: shipment gone (plain Error)"))?;
    if row.status == "rto" && MOVING.contains(&seen.status.as_str()) {
        return Ok(super::kit_writes_orders1::shipment_row(ctx, id).await?);
    }
    if !MOVING.contains(&row.status.as_str()) {
        return Err(action_refused("Only a parcel the courier has collected can be sent back. Cancel it instead."));
    }
    if !caps.iter().any(|c| c == "cancel") {
        return Err(not_cancellable("not_supported", "This courier does not take cancellations here. Cancel it on the courier’s own site."));
    }
    if !caps.iter().any(|c| c == "rto_after_pickup") {
        let l = courier.label();
        return Err(action_refused(format!("{l} takes no return (RTO) request from here. Ask {l} for an RTO in their panel.")));
    }
    let (by, cref) = cancel_ref(&row);
    // Writes first, the courier asked last (see `orders_cancel_shipment`).
    let ndr_taken = row.ndr_status.as_deref() == Some("pending");
    exec_c(
        ctx,
        r#"update "shipment" set "status" = 'rto', "ndr_status" = case when $1 then 'action_taken' else "shipment"."ndr_status" end, "updated_at" = $2 where "shipment"."id" = $3"#,
        &[&ndr_taken, &now(), &id],
    )
    .await?;
    // `updated ?? row` is what TS answers: read before the RTO task stamps `rto_delivered_at`.
    let moved = super::kit_writes_orders1::shipment_row(ctx, id).await?;
    let fo: Option<Uuid> = query_opt_c(ctx, r#"select "fulfillment_order_id" from "shipment" where "shipment"."id" = $1"#, &[&id]).await?.and_then(|r| r.get(0));
    for (o, o_fo) in carried_orders(ctx, id, row.order_id, fo).await? {
        super::order_recompute::recompute(ctx, o).await?;
        record_rto(ctx, id, &row.waybill, o, o_fo).await?;
    }
    let author = ctx.session.email.clone();
    super::kit_writes_orders3::order_note(ctx, row.order_id, &format!("Asked {} to send AWB {} back. It is in Returned (RTO).", courier.label(), row.waybill), Some(author.as_str())).await?;
    cc::changing(courier.cancel(&by, Some(&cref))).await.map_err(cc::to_rpc)?;
    Ok(moved)
}

/// The parcel's own order, then the orders riding in it (`sharedOrdersOf`).
async fn carried_orders(ctx: &Ctx<'_>, id: Uuid, order: Uuid, fo: Option<Uuid>) -> R<Vec<(Uuid, Option<Uuid>)>> {
    let mut out = vec![(order, fo)];
    for s in query_c(ctx, r#"select "order_id", "fulfillment_order_id" from "shipment_shared_order" where "shipment_shared_order"."shipment_id" = $1"#, &[&id]).await? {
        out.push((s.get(0), s.get(1)));
    }
    Ok(out)
}

/// `recordRtoForShipment`: the "came back" task for one carried order (once per parcel and
/// order), its lines, the timeline line and the `order.rto` outbox row. Hands back when the order
/// has sold serial units (`noteRtoUnits` marks them returned).
pub(super) async fn record_rto(ctx: &Ctx<'_>, shipment: Uuid, waybill: &str, order: Uuid, fo: Option<Uuid>) -> R<()> {
    let store = ctx.scope.member.store_id;
    let existing = query_opt_c(
        ctx,
        r#"select "id" from "return_request" where ("return_request"."shipment_id" = $1 and "return_request"."order_id" = $2 and "return_request"."kind" = 'rto')"#,
        &[&shipment, &order],
    )
    .await?;
    if existing.is_some() {
        return Ok(());
    }
    let sold = query_opt_c(ctx, r#"select 1 from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."order_id" = $2 and "serial_unit"."status" = 'sold') limit 1"#, &[&store, &order]).await?;
    if sold.is_some() {
        return Err(back("RTO: the order has sold serial units (noteRtoUnits)"));
    }
    let at = now();
    exec_c(ctx, r#"update "shipment" set "rto_delivered_at" = $1 where ("shipment"."id" = $2 and "shipment"."rto_delivered_at" is null)"#, &[&at, &shipment]).await?;
    // `parcelUnits`.
    let mut units: Vec<(Uuid, i32)> = Vec::new();
    if let Some(p) = fo {
        let rows = query_c(
            ctx,
            r#"select "fulfillment_order_line"."order_line_id", "fulfillment_order_line"."fulfilled_quantity", "fulfillment_order_line"."quantity" from "fulfillment_order_line" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where ("fulfillment_order_line"."fulfillment_order_id" = $1 and "order_line"."gift_card" = false)"#,
            &[&p],
        )
        .await?;
        if !rows.is_empty() {
            let packed = rows.iter().any(|r| r.get::<_, i32>(1) > 0);
            units = rows.iter().map(|r| (r.get(0), if packed { r.get(1) } else { r.get(2) })).collect();
        }
    }
    if units.is_empty() {
        units = query_c(ctx, r#"select "id", "fulfilled_quantity" from "order_line" where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false)"#, &[&order])
            .await?
            .iter()
            .map(|r| (r.get(0), r.get(1)))
            .collect();
    }
    let shipped: Vec<(Uuid, i32)> = units.into_iter().filter(|u| u.1 > 0).collect();
    // `nextReturnNumber`.
    let key = format!("return_number:{store}");
    exec_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))", &[&key]).await?;
    let number: i32 = query_opt_c(ctx, r#"select coalesce(max("number"), 0)::int from "return_request" where "return_request"."store_id" = $1"#, &[&store]).await?.map(|r| r.get(0)).unwrap_or(0) + 1;
    let task = query_opt_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "return_request" ("id", "store_id", "order_id", "number", "kind", "status", "shipment_id", "restock", "requested_by", "requested_at", "received_at") values ({}, $1, $2, $3, 'rto', 'received', $4, false, 'system', $5, $5) on conflict do nothing returning "id""#,
            super::writes::NEW_ID_SQL
        ),
        &[&store, &order, &number, &shipment, &at],
    )
    .await?;
    let Some(task) = task else { return Ok(()) };
    let task: Uuid = task.get(0);
    for (line, q) in &shipped {
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "return_request_line" ("id", "store_id", "return_request_id", "order_line_id", "quantity") values ({}, $1, $2, $3, $4)"#, super::writes::NEW_ID_SQL),
            &[&store, &task, line, q],
        )
        .await?;
    }
    super::kit_writes_orders3::order_note(ctx, order, &format!("Parcel {waybill} came back to you (RTO). Task R-{number}: restock the items, then refund or re-ship."), None).await?;
    outbox(ctx, "order.rto", json!({ "orderId": order.to_string(), "returnId": task.to_string() })).await?;
    Ok(())
}

/// `orders.sendBackShipment`.
pub async fn orders_send_back_shipment(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cf1_shipment_id"), &i)?;
    let id = uid_at(&input, "shipmentId")?;
    let out = send_back(ctx, id).await?;
    record_change(ctx, "orders.sendBackShipment", &i, &out).await;
    Ok(out)
}

/// `shipments.ndrAction` (`actOnNdr` → `applyNdrAction`): the answer to a failed delivery sent
/// to the courier.
pub async fn shipments_ndr_action(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cf1_ndr_action"), &i)?;
    let id = uid_at(&input, "shipmentId")?;
    let action = s_at(&input, "action").ok_or_else(|| back("action"))?.to_string();
    let first = ship(ctx, id).await?.ok_or_else(not_found)?;
    let (_, caps) = cc::capabilities(ctx, &first.provider).await?;
    if action == "rto" && caps.iter().any(|c| c == "rto_after_pickup") {
        let out = send_back(ctx, id).await?;
        record_change(ctx, "shipments.ndrAction", &i, &out).await;
        return Ok(out);
    }
    let courier = provider_for(ctx, &first.provider).await?;
    if !courier.has("ndrAction") {
        return Err(cc::refusal(format!("{} does not support NDR actions through this app.", courier.id())));
    }
    let read = || async {
        query_opt_c(ctx, r#"select "ndr_action_at", "status", "ndr_status", "ndr_action", "waybill" from "shipment" where "shipment"."id" = $1"#, &[&id]).await
    };
    let seen = read().await?;
    lock_courier(ctx, &format!("parcel:{id}")).await?;
    let row = read().await?;
    let (Some(seen), Some(row)) = (seen, row) else { return Err(cc::refusal("shipment not found")) };
    let (s_at_, s_status): (Option<DateTime<Utc>>, String) = (seen.get(0), seen.get(1));
    let (r_at, r_status, r_ndr, r_action, waybill): (Option<DateTime<Utc>>, String, Option<String>, Option<String>, String) =
        (row.get(0), row.get(1), row.get(2), row.get(3), row.get(4));
    let ms = |d: Option<DateTime<Utc>>| d.map(|d| d.timestamp_millis());
    let meanwhile = ms(r_at) != ms(s_at_) || (r_status == "rto" && s_status != "rto");
    if meanwhile && r_ndr.as_deref() == Some("action_taken") {
        if r_action.as_deref() == Some(action.as_str()) && action != "change_address" {
            let out = super::kit_writes_orders1::shipment_row(ctx, id).await?;
            record_change(ctx, "shipments.ndrAction", &i, &out).await;
            return Ok(out);
        }
        return Err(cc::refusal("Someone just answered this failed delivery. Refresh the page to see what was sent to the courier."));
    }
    // `{ waybill, action, ...input }`: the input's own keys follow (shipmentId included).
    let mut ask = Map::new();
    ask.insert("waybill".into(), json!(waybill));
    ask.insert("action".into(), json!(action));
    if let Value::Object(m) = &input {
        for (k, v) in m {
            ask.insert(k.clone(), v.clone());
        }
    }
    let result = cc::changing(courier.ndr_action(&Value::Object(ask))).await.map_err(cc::to_rpc)?;
    let accepted = result.get("accepted").and_then(Value::as_bool).unwrap_or(false);
    let pref: Option<String> = match result.get("providerRef") {
        Some(Value::String(r)) => Some(r.clone()),
        None | Some(Value::Null) => None,
        // The courier already took the answer: never hand back (TS would send it again).
        Some(_) => return Err(cc::refusal("The courier took the answer, but its reference could not be read here. Check the courier's panel.")),
    };
    let at = now();
    exec_c(
        ctx,
        r#"update "shipment" set "ndr_status" = $1, "ndr_action" = $2, "ndr_action_at" = $3, "ndr_action_ref" = $4, "updated_at" = $5 where "shipment"."id" = $6"#,
        &[&(if accepted { "action_taken" } else { "pending" }), &action, &at, &pref, &at, &id],
    )
    .await?;
    let out = super::kit_writes_orders1::shipment_row(ctx, id).await?;
    record_change(ctx, "shipments.ndrAction", &i, &out).await;
    Ok(out)
}
