//! `orders.get`, the order detail page (routers/orders.ts): `getOrder` (order.service.ts) with
//! line thumbnails, payments, refunds, notes, messages, gateway events, customer, addresses,
//! parcels and their booking charges, hold, untracked parcels; then the shipment panel
//! (`shipmentDetailsForOrder` / `describeShipment`), money balance, the customer's order count
//! and index, courier pending orders, and the part-shipping card (part_shipping.rs). A taken
//! payment in another currency gets `received` (`withReceived`, profit.rs `payment_received`).
use super::dashboard::{apps_installed, iso_day, ms};
use super::input::In;
use super::shipping_registry::SHIPPING;
use super::tables::{ADDRESS, CUSTOMER, NOTIFICATION, ORDER, ORDER_LINE, ORDER_NOTE, PAYMENT, REFUND, SHIPMENT};
use super::{cell, db_err, field, put, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use chrono::{DateTime, Duration, Utc};
use serde_json::Value;
use std::collections::HashMap;
use tokio_postgres::Row;

const CUSTOM_ITEM_HANDLE: &str = "__custom-item";
const EVENT_LEAD_MS: i64 = 86_400_000;
const STATES: &[(&str, &str)] = &[
    ("AN", "Andaman and Nicobar Islands"), ("AP", "Andhra Pradesh"), ("AR", "Arunachal Pradesh"), ("AS", "Assam"),
    ("BR", "Bihar"), ("CG", "Chhattisgarh"), ("CH", "Chandigarh"), ("DL", "Delhi"),
    ("DN", "Dadra and Nagar Haveli and Daman and Diu"), ("GA", "Goa"), ("GJ", "Gujarat"), ("HP", "Himachal Pradesh"),
    ("HR", "Haryana"), ("JH", "Jharkhand"), ("JK", "Jammu and Kashmir"), ("KA", "Karnataka"), ("KL", "Kerala"),
    ("LA", "Ladakh"), ("LD", "Lakshadweep"), ("MH", "Maharashtra"), ("ML", "Meghalaya"), ("MN", "Manipur"),
    ("MP", "Madhya Pradesh"), ("MZ", "Mizoram"), ("NL", "Nagaland"), ("OD", "Odisha"), ("PB", "Punjab"),
    ("PY", "Puducherry"), ("RJ", "Rajasthan"), ("SK", "Sikkim"), ("TN", "Tamil Nadu"), ("TR", "Tripura"),
    ("TS", "Telangana"), ("UK", "Uttarakhand"), ("UP", "Uttar Pradesh"), ("WB", "West Bengal"),
];

/// The store's shipping registry (`registriesForStore(...).shipping`): core + installed apps.
pub(super) struct Registry(pub(super) Vec<String>);
impl Registry {
    pub(super) fn get(&self, id: &str) -> Option<(&'static str, &'static [&'static str])> {
        SHIPPING
            .iter()
            .find(|(p, plugin, _, _)| *p == id && (*plugin == "core" || self.0.iter().any(|x| x == plugin)))
            .map(|(_, _, label, caps)| (*label, *caps))
    }
    pub(super) fn has(&self, id: &str, cap: &str) -> bool {
        self.get(id).map(|(_, c)| c.contains(&cap)).unwrap_or(false)
    }
}

fn s(v: &V) -> Option<&str> {
    match v {
        V::S(x) => Some(x.as_str()),
        _ => None,
    }
}
fn i(v: &V) -> Option<i64> {
    match v {
        V::I(x) => Some(*x),
        _ => None,
    }
}
fn date(v: &V) -> Option<DateTime<Utc>> {
    match v {
        V::Date(d) => Some(*d),
        _ => None,
    }
}

fn uuid_of(s: &str) -> uuid::Uuid {
    s.parse().unwrap_or_default()
}

pub async fn get(ctx: &Ctx<'_>, inp: In) -> R<V> {
    inp.object(false)?;
    let id = uuid_of(&inp.uuid("id")?);
    let tx = ctx.tx;
    let q = |t: &super::Table, rest: &str| format!("{} {rest}", t.select());
    let Some(orow) = tx
        .query_opt(&q(&ORDER, r#"where ("order"."id" = $1 and "order"."status" <> 'draft')"#), &[&id])
        .await
        .map_err(db_err)?
    else {
        return Ok(V::Null);
    };
    let mut o = ORDER.fields(&orow);
    let lines = tx.query(&q(&ORDER_LINE, r#"where "order_line"."order_id" = $1"#), &[&id]).await.map_err(db_err)?;
    let payments = tx.query(&q(&PAYMENT, r#"where "payment"."order_id" = $1"#), &[&id]).await.map_err(db_err)?;
    let refunds = tx
        .query(&q(&REFUND, r#"where "refund"."order_id" = $1 order by "refund"."created_at" asc"#), &[&id])
        .await
        .map_err(db_err)?;
    let notes = tx
        .query(&q(&ORDER_NOTE, r#"where "order_note"."order_id" = $1 order by "order_note"."created_at" asc"#), &[&id])
        .await
        .map_err(db_err)?;
    let notifications = tx
        .query(&q(&NOTIFICATION, r#"where "notification"."order_id" = $1 order by "notification"."created_at" asc"#), &[&id])
        .await
        .map_err(db_err)?;
    let pay_fields: Vec<Vec<(String, V)>> = payments.iter().map(|r| PAYMENT.fields(r)).collect();
    // withReceived: what a taken payment in another currency really landed (profit maths).
    let foreign_taken = |p: &Vec<(String, V)>| {
        let foreign = s(field(p, "currency")).map(|c| !c.is_empty() && c.to_uppercase() != "INR").unwrap_or(false);
        let taken = matches!(s(field(p, "status")), Some("captured") | Some("refunded"));
        foreign && taken
    };
    let received_apps: Option<Option<Value>> = if pay_fields.iter().any(foreign_taken) {
        Some(super::query_opt_c(ctx, r#"select "apps" from "store" limit 1"#, &[]).await?.and_then(|r| r.get(0)))
    } else {
        None
    };
    let customer_id = s(field(&o, "customerId")).map(uuid_of);
    let ship_id = s(field(&o, "shippingAddressId")).map(uuid_of);
    let bill_id = s(field(&o, "billingAddressId")).map(uuid_of);
    let one = |t: &'static super::Table, idv: Option<uuid::Uuid>| async move {
        match idv {
            None => Ok::<V, Out>(V::Null),
            Some(x) => Ok(tx
                .query_opt(&format!("{} where {}.\"id\" = $1", t.select(), t.from), &[&x])
                .await
                .map_err(db_err)?
                .map(|r| t.obj(&r))
                .unwrap_or(V::Null)),
        }
    };
    let cust = one(&CUSTOMER, customer_id).await?;
    let ship = one(&ADDRESS, ship_id).await?;
    let bill = if bill_id.is_some() && bill_id != ship_id { one(&ADDRESS, bill_id).await? } else { V::Null };

    // withThumbnails
    let mut line_out: Vec<V> = Vec::new();
    if !lines.is_empty() {
        let vids: Vec<uuid::Uuid> = lines.iter().map(|r| ORDER_LINE.fields(r)).filter_map(|f| s(field(&f, "variantId")).map(uuid_of)).collect();
        let rows = tx
            .query(
                r#"select "variant"."id", "variant"."product_id", "product"."handle", "variant"."sku", "media"."url", (
        select m.url from "product_media" pm join "media" m on m.id = pm.media_id
        where pm.product_id = "variant"."product_id" order by pm.position limit 1) from "variant" inner join "product" on "product"."id" = "variant"."product_id" left join "media" on "media"."id" = "variant"."media_id" where "variant"."id" = any($1)"#,
                &[&vids],
            )
            .await
            .map_err(db_err)?;
        let by: HashMap<String, &Row> = rows.iter().map(|r| (r.get::<_, uuid::Uuid>(0).to_string(), r)).collect();
        for l in &lines {
            let mut f = ORDER_LINE.fields(l);
            let v = s(field(&f, "variantId")).and_then(|x| by.get(x)).copied();
            let product_id = v.filter(|r| r.get::<_, String>(2) != CUSTOM_ITEM_HANDLE).map(|r| V::S(r.get::<_, uuid::Uuid>(1).to_string()));
            put(&mut f, "productId", product_id.unwrap_or(V::Null));
            put(&mut f, "sku", v.and_then(|r| r.get::<_, Option<String>>(3)));
            put(&mut f, "imageUrl", v.and_then(|r| r.get::<_, Option<String>>(4).or(r.get::<_, Option<String>>(5))));
            line_out.push(V::O(f));
        }
    }
    let pay_out: Vec<V> = pay_fields
        .iter()
        .map(|p| {
            let mut f = p.clone();
            let received = match &received_apps {
                Some(apps) if foreign_taken(p) => {
                    let f64_of = |k: &str| i(field(p, k)).map(|x| x as f64);
                    let detail = match field(p, "methodDetail") {
                        V::J(j) => Some(j.clone()),
                        _ => None,
                    };
                    super::profit::payment_received(
                        apps.as_ref(),
                        s(field(p, "provider")).unwrap_or("").to_string(),
                        f64_of("amountPaise").unwrap_or(0.0),
                        f64_of("feePaise"),
                        f64_of("feeTaxPaise"),
                        detail.as_ref(),
                        s(field(p, "currency")).unwrap_or("").to_string(),
                        f64_of("settledBasePaise"),
                    )
                }
                _ => V::Null,
            };
            put(&mut f, "received", received);
            V::O(f)
        })
        .collect();

    let market_name = match s(field(&o, "marketId")).map(uuid_of) {
        None => V::Null,
        Some(m) => tx
            .query_opt(r#"select "name", "is_primary" from "market" where "market"."id" = $1"#, &[&m])
            .await
            .map_err(db_err)?
            .filter(|r| !r.get::<_, bool>(1))
            .map(|r| V::S(r.get(0)))
            .unwrap_or(V::Null),
    };

    // eventsForPayments
    let refs: Vec<String> = pay_fields
        .iter()
        .flat_map(|p| [s(field(p, "providerRef")), s(field(p, "providerPaymentId"))])
        .flatten()
        .filter(|x| !x.is_empty())
        .map(String::from)
        .collect();
    let mut events = Vec::new();
    if !refs.is_empty() {
        let first = pay_fields.iter().filter_map(|p| date(field(p, "createdAt"))).map(ms).min().expect("payments");
        let since = first - Duration::milliseconds(EVENT_LEAD_MS);
        let likes: Vec<String> = refs.iter().map(|r| format!("%{r}%")).collect();
        let ors: Vec<String> = (0..likes.len()).map(|k| format!(r#""payment_event"."payload"::text like ${}"#, k + 2)).collect();
        let mut params: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = vec![&since];
        for l in &likes {
            params.push(l);
        }
        let rows = tx
            .query(
                &format!(
                    r#"select "id", "provider", "type", "status", "error", "received_at" from "payment_event" where ("payment_event"."received_at" >= $1 and ({})) order by "payment_event"."received_at" asc"#,
                    ors.join(" or ")
                ),
                &params,
            )
            .await
            .map_err(db_err)?;
        for r in &rows {
            events.push(
                V::obj()
                    .set("id", cell(r, 0))
                    .set("provider", cell(r, 1))
                    .set("type", cell(r, 2))
                    .set("status", cell(r, 3))
                    .set("error", cell(r, 4))
                    .set("receivedAt", cell(r, 5))
                    .build(),
            );
        }
    }

    // orderParcelsView
    let parcel_rows = tx
        .query(
            r#"select "fulfillment_order"."id", "fulfillment_order"."position", "fulfillment_order"."status", "fulfillment_order"."needs_transfer", "fulfillment_order"."total_paise", "fulfillment_order"."delivery_estimate", "location"."id", "location"."name", "location"."city", "location"."state_code", "gst_registration"."gstin" from "fulfillment_order" inner join "location" on "location"."id" = "fulfillment_order"."location_id" left join "gst_registration" on "gst_registration"."id" = "fulfillment_order"."gst_registration_id" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" asc"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let mut parcels: Vec<(String, String, Vec<(i64, i64)>, V)> = Vec::new(); // id, status, (qty, fulfilled), view
    if !parcel_rows.is_empty() {
        let pl = tx
            .query(
                r#"select "fulfillment_order_line"."fulfillment_order_id", "fulfillment_order_line"."order_line_id", "order_line"."title", "order_line"."variant_title", "fulfillment_order_line"."quantity", "fulfillment_order_line"."fulfilled_quantity" from "fulfillment_order_line" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where "order_line"."order_id" = $1 order by "order_line"."id" asc"#,
                &[&id],
            )
            .await
            .map_err(db_err)?;
        for p in &parcel_rows {
            let pid: uuid::Uuid = p.get(0);
            let state = p.get::<_, Option<String>>(9).map(|x| super::dashboard::js_trim(&x).to_uppercase()).filter(|x| !x.is_empty());
            let state_name = state.as_ref().and_then(|c| STATES.iter().find(|(k, _)| k == c)).map(|(_, n)| *n);
            let mine: Vec<&Row> = pl.iter().filter(|l| l.get::<_, uuid::Uuid>(0) == pid).collect();
            let status: String = p.get(2);
            let view = V::obj()
                .set("id", pid.to_string())
                .set("position", cell(p, 1))
                .set("status", status.clone())
                .set("needsTransfer", cell(p, 3))
                .set("totalPaise", cell(p, 4))
                .set("deliveryEstimate", cell(p, 5))
                .set("locationId", cell(p, 6))
                .set("locationName", cell(p, 7))
                .set("city", cell(p, 8))
                .set("stateCode", state.clone())
                .set("gstin", cell(p, 10))
                .set("stateName", state_name)
                .set(
                    "lines",
                    V::A(
                        mine.iter()
                            .map(|l| {
                                V::obj()
                                    .set("orderLineId", cell(l, 1))
                                    .set("title", cell(l, 2))
                                    .set("variantTitle", cell(l, 3))
                                    .set("quantity", cell(l, 4))
                                    .set("fulfilledQuantity", cell(l, 5))
                                    .build()
                            })
                            .collect(),
                    ),
                )
                .build();
            let q: Vec<(i64, i64)> = mine.iter().map(|l| (l.get::<_, i32>(4) as i64, l.get::<_, i32>(5) as i64)).collect();
            if status != "cancelled" || !mine.is_empty() {
                parcels.push((pid.to_string(), status, q, view));
            }
        }
    }
    // parcelBookings
    let mut charges: Vec<(String, V)> = Vec::new();
    let mut insurance: Vec<(String, V)> = Vec::new();
    let has_routes = match field(&o, "shipping") {
        V::J(j) => j.get("delivery").and_then(|d| d.get("parcels")).and_then(|p| p.as_array()).map(|a| !a.is_empty()).unwrap_or(false),
        _ => false,
    };
    if has_routes {
        for r in tx
            .query(
                r#"select "fulfillment_order_id", "courier_charge_paise", "insurance_paise", "status" from "shipment" where "shipment"."order_id" = $1 order by "shipment"."created_at" asc"#,
                &[&id],
            )
            .await
            .map_err(db_err)?
        {
            let Some(pid) = r.get::<_, Option<uuid::Uuid>>(0) else { continue };
            if r.get::<_, String>(3) == "cancelled" {
                continue;
            }
            if let Some(c) = r.get::<_, Option<i32>>(1) {
                put(&mut charges, &pid.to_string(), c);
            }
            if let Some(c) = r.get::<_, Option<i32>>(2) {
                put(&mut insurance, &pid.to_string(), c);
            }
        }
    }
    // orderHold
    let held = tx
        .query(
            r#"select "id", "hold_reason", "hold_code", "held_by", "held_at" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" in ('open', 'on_hold') and "fulfillment_order"."held_at" is not null)"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let hold = held
        .first()
        .map(|h| {
            V::obj()
                .set("code", cell(h, 2))
                .set("note", cell(h, 1))
                .set("heldBy", cell(h, 3))
                .set("heldAt", cell(h, 4))
                .set("parcels", held.len() as i64)
                .build()
        })
        .unwrap_or(V::Null);
    let untracked = untracked_parcels(ctx, id).await?;

    let status = field(&o, "status").clone();
    put(&mut o, "status", status);
    put(&mut o, "lines", V::A(line_out));
    put(&mut o, "payments", V::A(pay_out));
    put(&mut o, "marketName", market_name);
    put(&mut o, "refunds", V::A(refunds.iter().map(|r| REFUND.obj(r)).collect()));
    put(&mut o, "notes", V::A(notes.iter().map(|r| ORDER_NOTE.obj(r)).collect()));
    put(&mut o, "notifications", V::A(notifications.iter().map(|r| NOTIFICATION.obj(r)).collect()));
    put(&mut o, "paymentEvents", V::A(events));
    put(&mut o, "customer", cust);
    put(&mut o, "shippingAddress", ship);
    put(&mut o, "billingAddress", bill);
    put(&mut o, "parcels", V::A(parcels.iter().map(|p| p.3.clone()).collect()));
    put(&mut o, "parcelCourierCharges", V::O(charges));
    put(&mut o, "parcelInsuranceCosts", V::O(insurance));
    put(&mut o, "hold", hold);
    put(&mut o, "untrackedParcels", untracked);

    // The router's extras.
    let apps: Option<Value> = tx
        .query_opt(r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await
        .map_err(db_err)?
        .and_then(|r| r.get(0));
    let reg = Registry(apps_installed(apps.as_ref()));
    let views: Vec<super::part_shipping::ParcelIn> = parcels.iter().map(|p| parcel_in(&p.3)).collect();
    let part_shipping = super::part_shipping::part_shipping(ctx, id, &views, &reg).await?;
    let shipment = shipment_details(ctx, &reg, id).await?;
    let total = i(field(&o, "totalPaise")).unwrap_or(0);
    let balance = order_balance(ctx, id, total).await?;
    let (count, index) = match customer_id {
        None => (0, 0),
        Some(c) => {
            let base = r#""order"."customer_id" = $1 and "order"."status" <> 'draft' and "order"."is_test" = false"#;
            let n: i64 = tx
                .query_one(&format!(r#"select count(*) from "order" where ({base})"#), &[&c])
                .await
                .map_err(db_err)?
                .get(0);
            let k: i64 = tx
                .query_one(
                    &format!(r#"select count(*) from "order" where (({base}) and ("order"."placed_at", "order"."id") <= (select x.placed_at, x.id from "order" x where x.id = $2))"#),
                    &[&c, &id],
                )
                .await
                .map_err(db_err)?
                .get(0);
            (n, k)
        }
    };
    let courier_orders = tx
        .query(r#"select "provider", "status", "error", "updated_at" from "courier_order" where "courier_order"."order_id" = $1"#, &[&id])
        .await
        .map_err(db_err)?
        .iter()
        .map(|r| V::obj().set("provider", cell(r, 0)).set("status", cell(r, 1)).set("error", cell(r, 2)).set("updatedAt", cell(r, 3)).build())
        .collect();
    put(&mut o, "shipment", shipment);
    put(&mut o, "balance", balance);
    put(&mut o, "customerOrders", count);
    put(&mut o, "customerOrderNumber", index);
    put(&mut o, "courierOrders", V::A(courier_orders));
    put(&mut o, "partShipping", part_shipping);
    Ok(V::O(o))
}

/// The parts of a parcel view `orderPartShipping` reads.
fn parcel_in(view: &V) -> super::part_shipping::ParcelIn {
    let V::O(f) = view else { unreachable!("parcel view is an object") };
    let text = |v: &V| match v {
        V::S(x) => Some(x.clone()),
        _ => None,
    };
    let latest = match field(f, "deliveryEstimate") {
        V::J(j) => j.get("latest").and_then(Value::as_str).map(str::to_string),
        _ => None,
    };
    let lines = match field(f, "lines") {
        V::A(a) => a
            .iter()
            .filter_map(|l| match l {
                V::O(lf) => Some((text(field(lf, "orderLineId")).unwrap_or_default(), i(field(lf, "quantity")).unwrap_or(0), i(field(lf, "fulfilledQuantity")).unwrap_or(0))),
                _ => None,
            })
            .collect(),
        _ => vec![],
    };
    super::part_shipping::ParcelIn {
        id: text(field(f, "id")).unwrap_or_default(),
        status: text(field(f, "status")).unwrap_or_default(),
        location_id: text(field(f, "locationId")),
        latest,
        lines,
    }
}

/// `untrackedParcels` (core shipping/add-tracking.ts).
async fn untracked_parcels(ctx: &Ctx<'_>, id: uuid::Uuid) -> R<V> {
    let tx = ctx.tx;
    let Some(o) = tx
        .query_opt(r#"select "status", "delivered_at" from "order" where "order"."id" = $1"#, &[&id])
        .await
        .map_err(db_err)?
    else {
        return Ok(V::A(vec![]));
    };
    let st: String = o.get(0);
    if st == "draft" || st == "cancelled" || o.get::<_, Option<DateTime<Utc>>>(1).is_some() {
        return Ok(V::A(vec![]));
    }
    let parcels = tx
        .query(
            r#"select "fulfillment_order"."id", "fulfillment_order"."position", coalesce(sum("fulfillment_order_line"."fulfilled_quantity"), 0)::int from "fulfillment_order" inner join "fulfillment_order_line" on "fulfillment_order_line"."fulfillment_order_id" = "fulfillment_order"."id" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" <> 'cancelled') group by "fulfillment_order"."id", "fulfillment_order"."position" order by "fulfillment_order"."position" asc"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    let packed: Vec<&Row> = parcels.iter().filter(|p| p.get::<_, i32>(2) > 0).collect();
    if packed.is_empty() {
        return Ok(V::A(vec![]));
    }
    let mut covering: Vec<Option<uuid::Uuid>> = tx
        .query(r#"select "fulfillment_order_id" from "shipment" where ("shipment"."order_id" = $1 and "shipment"."status" <> 'cancelled')"#, &[&id])
        .await
        .map_err(db_err)?
        .iter()
        .map(|r| r.get(0))
        .collect();
    covering.extend(
        tx.query(r#"select "fulfillment_order_id" from "shipment_shared_order" where "shipment_shared_order"."order_id" = $1"#, &[&id])
            .await
            .map_err(db_err)?
            .iter()
            .map(|r| r.get::<_, Option<uuid::Uuid>>(0)),
    );
    if covering.iter().any(|c| c.is_none()) {
        return Ok(V::A(vec![]));
    }
    Ok(V::A(
        packed
            .iter()
            .filter(|p| !covering.contains(&Some(p.get::<_, uuid::Uuid>(0))))
            .map(|p| V::obj().set("id", cell(p, 0)).set("position", cell(p, 1)).build())
            .collect(),
    ))
}

/// `orderBalance` (order-fulfil.service.ts).
async fn order_balance(ctx: &Ctx<'_>, id: uuid::Uuid, total: i64) -> R<V> {
    let rows = ctx
        .tx
        .query(r#"select "id", "status", "amount_paise" from "payment" where "payment"."order_id" = $1"#, &[&id])
        .await
        .map_err(db_err)?;
    let amt = |r: &Row| r.get::<_, i32>(2) as i64;
    let captured: i64 = rows.iter().filter(|r| matches!(r.get::<_, &str>(1), "captured" | "refunded")).map(amt).sum();
    let pending: i64 = rows.iter().filter(|r| r.get::<_, &str>(1) == "pending").map(amt).sum();
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let back: i64 = if ids.is_empty() {
        0
    } else {
        ctx.tx
            .query_one(r#"select sum("amount_paise")::bigint from "refund" where ("refund"."payment_id" = any($1) and "refund"."status" <> 'failed')"#, &[&ids])
            .await
            .map_err(db_err)?
            .get::<_, Option<i64>>(0)
            .unwrap_or(0)
    };
    let due = total - captured;
    let balance = if due >= 0 { due } else { 0.min(due + back) };
    Ok(V::obj()
        .set("capturedPaise", captured)
        .set("pendingPaise", pending)
        .set("refundedPaise", back)
        .set("balancePaise", balance)
        .build())
}

/// `shipmentDetailsForOrder` + `describeShipment`.
async fn shipment_details(ctx: &Ctx<'_>, reg: &Registry, id: uuid::Uuid) -> R<V> {
    let tx = ctx.tx;
    let Some(row) = tx
        .query_opt(
            &format!(
                r#"{} where ("shipment"."order_id" = $1 or exists (select 1 from "shipment_shared_order" sso where sso.shipment_id = "shipment"."id" and sso.order_id = $1)) order by "shipment"."created_at" desc limit 1"#,
                SHIPMENT.select()
            ),
            &[&id],
        )
        .await
        .map_err(db_err)?
    else {
        return Ok(V::Null);
    };
    let mut f = describe_shipment(ctx, reg, &row).await?;
    let sid = s(field(&f, "id")).unwrap_or("").to_string();
    let booked_for = s(field(&f, "orderId")).map(uuid_of);
    if booked_for != Some(id) {
        let booked = tx
            .query_opt(r#"select "id", "number" from "order" where "order"."id" = $1"#, &[&booked_for.unwrap_or_default()])
            .await
            .map_err(db_err)?;
        put(&mut f, "canEditTracking", false);
        put(&mut f, "canRequestPickup", false);
        put(
            &mut f,
            "sameBoxAs",
            booked.map(|r| V::obj().set("orderId", cell(&r, 0)).set("number", cell(&r, 1)).build()).unwrap_or(V::Null),
        );
        put(&mut f, "alsoCarries", V::A(vec![]));
        return Ok(V::O(f));
    }
    let riders = tx
        .query(
            r#"select "order"."id", "order"."number" from "shipment_shared_order" inner join "order" on "order"."id" = "shipment_shared_order"."order_id" where "shipment_shared_order"."shipment_id" = $1 order by "order"."number""#,
            &[&uuid_of(&sid)],
        )
        .await
        .map_err(db_err)?;
    put(&mut f, "sameBoxAs", V::Null);
    put(
        &mut f,
        "alsoCarries",
        V::A(riders.iter().map(|r| V::obj().set("orderId", cell(r, 0)).set("number", cell(r, 1)).build()).collect()),
    );
    Ok(V::O(f))
}

/// `describeShipment`: a shipment row with the details view's extras.
pub(super) async fn describe_shipment(ctx: &Ctx<'_>, reg: &Registry, row: &tokio_postgres::Row) -> R<Vec<(String, V)>> {
    let tx = ctx.tx;
    let mut f = SHIPMENT.fields(row);
    let provider = s(field(&f, "provider")).unwrap_or("").to_string();
    let status = s(field(&f, "status")).unwrap_or("").to_string();
    let pickup_id = s(field(&f, "pickupId")).map(uuid_of);
    let pickup = match pickup_id {
        None => None,
        Some(p) => tx
            .query_opt(r#"select "scheduled_for"::text, "time_from", "status" from "shipment_pickup" where "shipment_pickup"."id" = $1"#, &[&p])
            .await
            .map_err(db_err)?,
    };
    let today = iso_day(Utc::now());
    let missed = status == "created" && pickup.as_ref().map(|p| p.get::<_, String>(0) < today).unwrap_or(false);
    let registered = reg.get(&provider);
    let by_courier = registered.filter(|(_, c)| c.contains(&"pickup_at_booking")).map(|(l, _)| l);
    // shipmentLabelUrl
    let sid = s(field(&f, "id")).unwrap_or("").to_string();
    let stored = format!("/api/shipments/{sid}/label");
    let label_url = if provider == "rapidshyp" && status != "cancelled" {
        V::S(stored)
    } else {
        match s(field(&f, "labelUrl")).filter(|u| !u.is_empty()) {
            None => V::Null,
            Some(u) => {
                let keyed = regex::Regex::new(r"(?i)^https://[^/]*delhivery\.com/api/p/packing_slip").expect("re").is_match(u);
                V::S(if keyed { stored } else { u.to_string() })
            }
        }
    };
    let editable = if registered.is_some() {
        ["created", "picked_up", "in_transit", "out_for_delivery"].contains(&status.as_str())
    } else {
        status != "cancelled"
    };
    let cancel_block = match status.as_str() {
        "cancelled" => V::from("cancelled"),
        "delivered" | "rto" => V::from("settled"),
        "picked_up" | "in_transit" | "out_for_delivery" => V::from("picked_up"),
        _ if !reg.has(&provider, "cancel") => V::from("not_supported"),
        _ => V::Null,
    };
    let num = |k: &str| i(field(&f, k));
    let extra = match (num("billedChargePaise"), num("bookedChargePaise")) {
        (Some(b), Some(k)) => b - k,
        _ => 0,
    };
    let up = match (num("chargedWeightGrams"), num("weightGrams")) {
        (Some(c), Some(w)) if w > 0 => c - w,
        _ => 0,
    };
    let can_request = (pickup_id.is_none() || (missed && by_courier.is_none())) && status == "created" && reg.has(&provider, "pickup");
    put(&mut f, "labelUrl", label_url);
    put(&mut f, "providerLabel", registered.map(|(l, _)| l.to_string()).unwrap_or(provider.clone()));
    put(&mut f, "enteredByHand", registered.is_none());
    put(&mut f, "canEditTracking", editable);
    put(
        &mut f,
        "pickup",
        pickup
            .as_ref()
            .map(|p| V::obj().set("date", cell(p, 0)).set("timeFrom", cell(p, 1)).set("status", cell(p, 2)).build())
            .unwrap_or(V::Null),
    );
    put(&mut f, "pickupMissed", missed);
    put(&mut f, "canRequestPickup", can_request);
    put(&mut f, "pickupByCourier", if pickup_id.is_some() { V::from(by_courier) } else { V::Null });
    put(&mut f, "cancelBlock", cancel_block);
    put(&mut f, "courierReturns", reg.has(&provider, "rto_after_pickup"));
    put(
        &mut f,
        "recharge",
        V::obj().set("extraPaise", extra.max(0)).set("weightUpGrams", up.max(0)).set("recharged", extra >= 100 || up > 50).build(),
    );
    Ok(f)
}
