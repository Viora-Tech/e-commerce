//! Shipments page lists (services/shipments-operations.service.ts): `shipments.listPickups`,
//! `shipments.listManifests`, `shipments.listNdr` and `shipments.resolveOrderNumbers` (the
//! "book by order number" panel). SQL as Drizzle renders it.
use super::{cell, query_c, In, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use serde_json::Value;

fn obj(r: &tokio_postgres::Row, keys: &[&str]) -> V {
    V::O(keys.iter().enumerate().map(|(i, k)| (k.to_string(), cell(r, i))).collect())
}

/// `listPickupsForStore`: every pickup row, newest first.
pub async fn pickups(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let rows = query_c(
        ctx,
        // rust-api-ok: every pickup of the store, like TS (no paging in listPickupsForStore).
        r#"select "id", "store_id", "provider", "scheduled_for"::text, "time_from", "time_to", "expected_package_count", "pickup_location_name", "status", "provider_ref", "error", "created_at", "updated_at" from "shipment_pickup" where "shipment_pickup"."store_id" = $1 order by "shipment_pickup"."created_at" desc"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let keys = [
        "id", "storeId", "provider", "scheduledFor", "timeFrom", "timeTo", "expectedPackageCount", "pickupLocationName", "status", "providerRef", "error", "createdAt", "updatedAt",
    ];
    Ok(V::A(rows.iter().map(|r| obj(r, &keys)).collect()))
}

/// `listManifestsForStore`: every manifest row, newest first.
pub async fn manifests(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let rows = query_c(
        ctx,
        // rust-api-ok: every manifest of the store, like TS (no paging in listManifestsForStore).
        r#"select "id", "store_id", "provider", "pickup_id", "shipment_ids", "provider_ref", "created_at" from "shipment_manifest" where "shipment_manifest"."store_id" = $1 order by "shipment_manifest"."created_at" desc"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let keys = ["id", "storeId", "provider", "pickupId", "shipmentIds", "providerRef", "createdAt"];
    Ok(V::A(rows.iter().map(|r| obj(r, &keys)).collect()))
}

/// `listNdrForStore`: parcels whose failed delivery waits on a decision, latest first.
pub async fn ndr(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let rows = query_c(
        ctx,
        // rust-api-ok: the pending failed deliveries, like TS (no paging in listNdrForStore).
        r#"select "shipment"."id", "shipment"."order_id", "order"."number", "shipment"."waybill", "shipment"."provider", "shipment"."ndr_reason", "shipment"."ndr_raised_at" from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" where ("shipment"."store_id" = $1 and "shipment"."ndr_status" = 'pending') order by "shipment"."ndr_raised_at" desc"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let keys = ["id", "orderId", "orderNumber", "waybill", "provider", "ndrReason", "ndrRaisedAt"];
    Ok(V::A(rows.iter().map(|r| obj(r, &keys)).collect()))
}

/// `resolveOrderNumbers`: `{ id, number }` for each number that is an order (no order, like TS).
pub async fn resolve_order_numbers(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let Some(Value::Array(items)) = i.raw().get("numbers") else { return Err(super::bad_input("numbers")) };
    if items.is_empty() || items.len() > 200 {
        return Err(super::bad_input("numbers"));
    }
    let mut numbers: Vec<i32> = Vec::with_capacity(items.len());
    for x in items {
        // z.number().int(): a safe integer. One past int4 fails in Postgres for TS: leave it to TS.
        let f = x.as_f64().ok_or_else(|| super::bad_input("numbers"))?;
        // dev 27 Dec (#1916): .min(1).max(2_147_483_647); a bigger number goes to TS below.
        if f.fract() != 0.0 || f.abs() > 9_007_199_254_740_991.0 || f < 1.0 {
            return Err(super::bad_input("numbers"));
        }
        if f < i32::MIN as f64 || f > i32::MAX as f64 {
            return Err(Out::Fallback("order number beyond int4".into()));
        }
        numbers.push(f as i32);
    }
    let rows = query_c(ctx, r#"select "id", "number" from "order" where "order"."number" = any($1)"#, &[&numbers]).await?;
    Ok(V::A(rows.iter().map(|r| obj(r, &["id", "number"])).collect()))
}
