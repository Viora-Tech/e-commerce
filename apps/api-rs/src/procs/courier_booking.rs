//! The courier booking behind `orders.createShipment` (`bookShipment` → core
//! shipping/shipments.ts `createShipmentForOrder`, then `noteShipmentBooked`).
//!
//! Answered here: a booking that is already live (TS hands the live shipment back as it is,
//! `recordPackedSerials` with no scans writes nothing) and a held parcel (`assertNotHeld`, 412
//! through `courierToRpc`).
//!
//! Handed back, always before any courier is asked: an actual booking. When the courier says
//! no, TS writes a timeline line (and for "no tracking number" a 24-hour mark) once the booking's
//! transaction has rolled back (`refusalWriter` through `context.afterRollback`). api-rs has no
//! write after a rolled-back call (main.rs drops the transaction on any error and `Ctx` holds no
//! pool), and whether the courier refuses is only known after asking it, so every booking that
//! would reach the courier goes to TS whole. Also handed back: scanned serials, a missing order
//! or shipping address (a plain `Error`, a 500 in TS), several live bookings or held parcels
//! (TS takes the first in table order).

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
    let all = cc::providers(ctx, true).await?;
    let serves_in = |p: &dyn cc::Courier| match p.field("coverage") {
        None | Some(Value::Null) => true,
        Some(Value::String(c)) => c == "domestic" || c == "both",
        Some(_) => false,
    };
    Ok(all.iter().find(|p| serves_in(p.as_ref())).or_else(|| all.first()).map(|p| p.id().to_string()))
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
    Err(back(
        "createShipment: the booking itself (a courier refusal is written after the rollback by refusalWriter, which api-rs cannot do)",
    ))
}
