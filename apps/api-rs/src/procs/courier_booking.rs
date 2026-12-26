//! The courier booking behind `orders.createShipment` (`bookShipment` → core
//! shipping/shipments.ts `createShipmentForOrder`, then `noteShipmentBooked`).
//!
//! Answered here: a booking that is already live (TS hands the live shipment back as it is,
//! `recordPackedSerials` with no scans writes nothing), a held parcel (`assertNotHeld`, 412
//! through `courierToRpc`), and the booking itself for the whole order (courier_book.rs, couriers
//! round 4): a courier's refusal is a 400 and its timeline note (and the 24-hour mark for "no
//! tracking number") is written after the rollback (procs/after_rollback.rs, TS `refusalWriter`
//! through `context.afterRollback`).
//!
//! Handed back, always before any courier is asked: one named parcel, scanned serials, a missing
//! order or shipping address (a plain `Error`, a 500 in TS), several live bookings or held
//! parcels (TS takes the first in table order), and what courier_book.rs lists.

use super::courier_core as cc;
use super::kit_writes_a::back;
use super::shipping_registry::SHIPPING;
use super::tables::SHIPMENT;
use super::{exec_c, query_c, query_opt_c, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::Value;
use uuid::Uuid;

/// Whether the call carries a scan (`packSerials` then `recordPackedSerials` writes only then).
fn has_scans(options: &Value) -> bool {
    match options.get("serials") {
        None | Some(Value::Null) => false,
        Some(Value::Array(lines)) => !lines.is_empty(),
        Some(_) => true,
    }
}

/// `primaryShippingProvider`: the first active courier that serves India, else the first.
async fn primary_id(ctx: &Ctx<'_>) -> R<Option<String>> {
    Ok(primary(ctx).await?.map(|p| p.id().to_string()))
}

/// [`primary_id`]'s provider itself.
async fn primary(ctx: &Ctx<'_>) -> R<Option<Box<dyn cc::Courier>>> {
    let mut all = cc::providers(ctx, true).await?;
    let serves_in = |p: &dyn cc::Courier| match p.field("coverage") {
        None | Some(Value::Null) => true,
        Some(Value::String(c)) => c == "domestic" || c == "both",
        Some(_) => false,
    };
    let at = all.iter().position(|p| serves_in(p.as_ref())).or(if all.is_empty() { None } else { Some(0) });
    Ok(at.map(|i| all.swap_remove(i)))
}

/// `noteShipmentBooked` → `recordProviderActivity` → `recordAppActivity`: "Booked shipment for
/// #1187" as the courier app's last activity (core couriers have no app row).
async fn note_shipment_booked(ctx: &Ctx<'_>, provider: &str, order: Uuid) -> R<()> {
    let Some(plugin) = SHIPPING.iter().find(|(p, _, _, _)| *p == provider).map(|(_, plugin, _, _)| *plugin) else {
        return Ok(());
    };
    if plugin == "core" {
        return Ok(());
    }
    let number = query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&order]).await?.map(|r| r.get::<_, i32>(0));
    let text = match number {
        Some(n) => format!("Booked shipment for #{n}"),
        None => "Booked a shipment".to_string(),
    };
    // `clip`: trimmed, at most 200 characters.
    let text: String = text.trim().chars().take(200).collect();
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: the id default comes from writes::NEW_ID_SQL, the values are bound
            r#"insert into "app_installation" ("id", "store_id", "plugin_id", "last_activity", "last_activity_at")
               values ({}, $1, $2, $3, date_trunc('milliseconds', clock_timestamp()))
               on conflict ("store_id", "plugin_id") do update set "last_activity" = excluded."last_activity",
                 "last_activity_at" = excluded."last_activity_at""#,
            super::writes::NEW_ID_SQL
        ),
        &[&ctx.scope.member.store_id, &plugin, &text],
    )
    .await?;
    Ok(())
}

/// `bookShipment` from the provider choice on (the route did the provider's refusals).
pub(super) async fn book_shipment(ctx: &Ctx<'_>, provider_id: Option<&str>, order: Uuid, options: &Value) -> R<V> {
    // `select().from(order).where(id).for('update')`.
    let o = query_opt_c(ctx, r#"select "shipping_address_id" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let Some(o) = o else { return Err(back("createShipment: order not found (a plain Error in TS)")) };
    if o.get::<_, Option<Uuid>>(0).is_none() {
        return Err(back("createShipment: order has no shipping address (a plain Error in TS)"));
    }
    // `withCourierPick` only touches the service fields; the parcel and the scans are the call's.
    let parcel_only = options.get("fulfillmentOrderId").and_then(Value::as_str).filter(|s| !s.is_empty());
    let earlier = query_c(ctx, r#"select "id", "status", "fulfillment_order_id" from "shipment" where "shipment"."order_id" = $1"#, &[&order]).await?;
    // `s.fulfillmentOrderId === parcelOnly`: the column's text against the string as sent.
    let live: Vec<(Uuid, Option<Uuid>)> = earlier
        .iter()
        .filter(|r| {
            let status: String = r.get(1);
            let fo: Option<Uuid> = r.get(2);
            let same_parcel = match parcel_only {
                None => true,
                Some(p) => fo.map(|f| f.to_string()).as_deref() == Some(p),
            };
            status != "cancelled" && status != "rto" && same_parcel
        })
        .map(|r| (r.get(0), r.get(2)))
        .collect();
    if live.len() > 1 {
        return Err(back("createShipment: several live bookings (TS returns the first in table order)"));
    }
    if let Some((id, _)) = live.first() {
        if has_scans(options) {
            return Err(back("createShipment: serials scanned for a live booking (recordPackedSerials)"));
        }
        let row = super::kit::table_one(ctx, &SHIPMENT, r#"where "shipment"."id" = $1"#, &[id]).await?;
        let provider = match provider_id {
            Some(p) => p.to_string(),
            None => primary_id(ctx).await?.ok_or_else(|| back("createShipment: no primary courier"))?,
        };
        note_shipment_booked(ctx, &provider, order).await?;
        return Ok(row);
    }
    // `assertNotHeld`: FulfillmentOnHold is a 412 through `courierToRpc`.
    if parcel_only.is_some() {
        let held = query_opt_c(
            ctx,
            r#"select 1 from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" in ('open', 'on_hold') and "fulfillment_order"."held_at" is not null) limit 1"#,
            &[&order],
        )
        .await?;
        if held.is_some() {
            return Err(back("createShipment: a held parcel when one parcel is named (assertNotHeld)"));
        }
    } else if let Err(e) = super::kit_writes_orders7::not_held(ctx, order).await {
        return Err(match e {
            Out::Err(RpcError { code: "BAD_REQUEST", message, .. }) => Out::Err(RpcError::new("PRECONDITION_FAILED", 412, message)),
            other => other,
        });
    }
    if parcel_only.is_some() {
        return Err(back("createShipment: booking one named parcel (loadParcel / separateShippedUnits not in api-rs)"));
    }
    if has_scans(options) {
        return Err(back("createShipment: serials scanned (assertPackSerials / recordPackedSerials)"));
    }
    // The booking itself (courier_book.rs); a refusal's note is kept after the rollback.
    let asked = super::courier_book::asked_from(options)?;
    let provider = match provider_id {
        Some(p) => cc::by_id(ctx, p, true).await?,
        None => primary(ctx).await?,
    };
    let Some(provider) = provider else { return Err(back("createShipment: courier gone between checks")) };
    let row = super::courier_book::create_for_order(ctx, provider.as_ref(), order, &asked).await?;
    note_shipment_booked(ctx, provider.id(), order).await?;
    Ok(row)
}
