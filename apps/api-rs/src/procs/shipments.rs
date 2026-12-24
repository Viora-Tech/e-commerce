//! Shipments reads: `shipments.counts` (services/shipments-workspace.service.ts shipmentCounts
//! + ready-to-ship.service.ts countReadyToShip).
use super::{query_one_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{FixedOffset, TimeZone, Utc};

const TABS: &str = r#"count(*) filter (where ("shipment"."status" in ('created') and "shipment"."pickup_id" is null)), count(*) filter (where ("shipment"."status" in ('created') and "shipment"."pickup_id" is not null)), count(*) filter (where "shipment"."status" in ('picked_up', 'in_transit', 'out_for_delivery')), count(*) filter (where "shipment"."status" in ('delivered')), count(*) filter (where "shipment"."status" in ('rto')), count(*) filter (where "shipment"."status" in ('lost')), count(*) filter (where ("shipment"."status" in ('picked_up', 'in_transit', 'out_for_delivery') and "shipment"."ndr_status" = 'pending')), count(*) filter (where "shipment"."created_at" >= $1)"#;

/// `countReadyToShip()`: the Ready to ship tab's orders.
const READY_TO_SHIP: &str = r#"select count(*) from "order" inner join "address" on "address"."id" = "order"."shipping_address_id" left join "customer" on "customer"."id" = "order"."customer_id" left join "fulfillment_order" "open_parcel" on ("open_parcel"."order_id" = "order"."id" and "open_parcel"."status" in ('open', 'on_hold') and "open_parcel"."held_at" is null and exists (select 1 from "fulfillment_order_line" fol where fol.fulfillment_order_id = "open_parcel"."id" and fol.quantity > fol.fulfilled_quantity)) where ("order"."payment_status" in ('paid', 'partially_paid') and "order"."fulfillment_status" in ('unfulfilled', 'partially_fulfilled') and "order"."status" != 'cancelled' and exists (select 1 from "order_line" l where l.order_id = "order"."id" and l.requires_shipping and not l.gift_card) and not exists (select 1 from "fulfillment_order" where "fulfillment_order"."order_id" = "order"."id" and "fulfillment_order"."held_at" is not null and "fulfillment_order"."status" in ('open', 'on_hold')) and not ("order"."tags" && array['hold', 'on-hold']::text[]))"#;

/// `shipments.counts`: rows per Shipments tab and the summary line; `provider`: one courier's.
pub async fn counts(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let provider = i.opt_str("provider", 1, 60)?;
    let ist = FixedOffset::east_opt(5 * 3600 + 1800).expect("ist");
    let wall = Utc::now().with_timezone(&ist).date_naive();
    let today = ist.from_local_datetime(&wall.and_hms_opt(0, 0, 0).expect("m")).single().expect("m").with_timezone(&Utc);
    let row = match &provider {
        Some(p) => {
            let q = format!(r#"select {TABS} from "shipment" where "shipment"."provider" = $2"#); // rust-api-ok: const fragment, one text, cached
            query_one_c(ctx, &q, &[&today, p]).await?
        }
        None => {
            let q = format!(r#"select {TABS} from "shipment" where true"#); // rust-api-ok: const fragment, one text, cached
            query_one_c(ctx, &q, &[&today]).await?
        }
    };
    let n = |i: usize| V::I(row.get::<_, i64>(i));
    let to_book: i64 = query_one_c(ctx, READY_TO_SHIP, &[]).await?.get(0);
    Ok(V::obj()
        .set("toBook", V::I(to_book))
        .set("booked", n(0))
        .set("toPickUp", n(1))
        .set("inTransit", n(2))
        .set("delivered", n(3))
        .set("rto", n(4))
        .set("lost", n(5))
        .set("needsAttention", n(6))
        .set("bookedToday", n(7))
        .build())
}
