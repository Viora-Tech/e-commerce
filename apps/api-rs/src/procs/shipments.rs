//! Shipments reads: `shipments.list`, `shipments.counts`, `shipments.get`
//! (services/shipments-workspace.service.ts, shipping.service.ts shipmentDetails).
use super::dashboard::apps_installed;
use super::input::{enum_item, raw_str_item};
use super::order_where::Sql;
use super::orders_get::{describe_shipment, Registry};
use super::tables::SHIPMENT;
use super::{bad_input, cell, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::Ctx;
use chrono::{DateTime, FixedOffset, TimeZone, Utc};
use serde_json::Value;

const NDR: &[&str] = &["none", "pending", "action_taken", "resolved"];

/// `storeRegistries(...).shipping`: core couriers + the store's installed apps.
async fn registry(ctx: &Ctx<'_>) -> R<Registry> {
    let apps: Option<Value> = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .and_then(|r| r.get(0));
    Ok(Registry(apps_installed(apps.as_ref())))
}

/// `lastScanAt(tracking)` in ms. Err when an event's time is one JS `Date.parse` might read
/// differently (only strict ISO with a zone is read here).
fn last_scan_ms(tracking: &Option<Value>) -> Result<Option<i64>, Out> {
    let Some(Value::Object(t)) = tracking else { return Ok(None) };
    let Some(Value::Array(events)) = t.get("events") else { return Ok(None) };
    let re = regex::Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$").expect("re");
    let mut latest: Option<i64> = None;
    for e in events {
        let at = match e.get("at") {
            None | Some(Value::Null) | Some(Value::Bool(false)) => continue,
            Some(Value::String(x)) if x.is_empty() => continue,
            Some(Value::String(x)) if re.is_match(x) => x,
            Some(_) => return Err(Out::Fallback("tracking event time not strict ISO".into())),
        };
        let ms = DateTime::parse_from_rfc3339(at).map_err(|_| Out::Fallback("tracking event time".into()))?.timestamp_millis();
        latest = Some(latest.map_or(ms, |l: i64| l.max(ms)));
    }
    Ok(latest)
}

/// `shipments.list`: the Shipments workspace's rows.
pub async fn list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let offset = (page - 1).checked_mul(per).ok_or_else(|| bad_input("page"))?;
    let search = i.opt_str("search", 0, 200)?.filter(|s| !s.is_empty());
    let status = i.opt_arr("status", 0, usize::MAX, raw_str_item(usize::MAX))?.unwrap_or_default();
    let on_pickup = i.opt_bool("onPickup")?;
    let ndr = i.opt_arr("ndrStatus", 0, NDR.len(), enum_item(NDR))?.unwrap_or_default();
    let provider = i.opt_str("provider", 1, 60)?;
    let from = i.opt_iso("bookedFrom")?;
    let to = i.opt_iso("bookedTo")?;
    let pay = i.opt_enum("paymentMethod", &["cod", "prepaid"])?;
    let iso = |v: &str| DateTime::parse_from_rfc3339(v).map(|d| d.with_timezone(&Utc)).map_err(|_| bad_input("date"));
    let reg = registry(ctx).await?;

    let mut s = Sql { params: vec![] };
    let mut parts: Vec<String> = vec![];
    if let Some(q) = &search {
        let like = format!("%{q}%");
        let (a, b, c, d) = (s.p(like.clone()), s.p(like.clone()), s.p(like.clone()), s.p(like));
        let mut or = format!(r#""shipment"."waybill" ilike {a} or "order"."email" ilike {b} or "address"."name" ilike {c} or "address"."pincode" ilike {d}"#);
        let re = regex::Regex::new(r"^#?[0-9]{1,9}$").expect("re");
        if re.is_match(q) {
            let n: i32 = q.replace('#', "").parse().map_err(|_| bad_input("search"))?;
            or.push_str(&format!(r#" or "order"."number" = {}"#, s.p(n)));
        }
        parts.push(format!("({or})"));
    }
    if !status.is_empty() {
        parts.push(format!(r#""shipment"."status" = any({})"#, s.p(status.clone())));
    }
    match on_pickup {
        Some(true) => parts.push(r#""shipment"."pickup_id" is not null"#.into()),
        Some(false) => parts.push(r#""shipment"."pickup_id" is null"#.into()),
        None => {}
    }
    if !ndr.is_empty() {
        parts.push(format!(r#""shipment"."ndr_status" = any({})"#, s.p(ndr.clone())));
    }
    if let Some(p) = &provider {
        parts.push(format!(r#""shipment"."provider" = {}"#, s.p(p.clone())));
    }
    if let Some(f) = &from {
        parts.push(format!(r#""shipment"."created_at" >= {}"#, s.p(iso(f)?)));
    }
    if let Some(t) = &to {
        parts.push(format!(r#""shipment"."created_at" < {}"#, s.p(iso(t)?)));
    }
    match pay.as_deref() {
        Some("cod") => parts.push(r#""order"."payment_method" = 'cod'"#.into()),
        Some(_) => parts.push(r#""order"."payment_method" <> 'cod'"#.into()),
        None => {}
    }
    let wh = if parts.is_empty() { "true".to_string() } else { parts.join(" and ") };
    const JOINS: &str = r#"from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" left join "address" on "address"."id" = "order"."shipping_address_id" left join "customer" on "customer"."id" = "order"."customer_id""#;
    let total: i64 = ctx
        .tx // rust-api-ok: filters change the SQL shape per call
        .query_one(&format!("select count(*) {JOINS} where ({wh})"), &s.refs()) // rust-api-ok: filters change the SQL shape per call (values are $n)
        .await
        .map_err(super::db_err)?
        .get(0);
    let (lim, off) = (s.p(per), s.p(offset));
    let rows = ctx
        .tx // rust-api-ok: filters change the SQL shape per call
        .query( // rust-api-ok: filters change the SQL shape per call; the TS API pages with `page` (parity)
            &format!(r#"select "shipment"."id", "shipment"."order_id", "order"."number", "order"."placed_at", "order"."email", coalesce("address"."name", "customer"."name"), "address"."city", "address"."state_code", "address"."pincode", "shipment"."weight_grams", "shipment"."provider", "shipment"."service_label", "shipment"."waybill", "shipment"."status", "shipment"."pickup_id", "shipment"."ndr_status", "shipment"."insured", "shipment"."label_url", "shipment"."tracking_url", "shipment"."created_at", "shipment"."updated_at", "shipment"."lost_at", "shipment"."reshipped_at", "shipment"."claim_status", "shipment"."claim_amount_paise", "shipment"."claim_note", (select coalesce(vm.url, (select m.url from "product_media" pm join "media" m on m.id = pm.media_id where pm.product_id = v.product_id order by pm.position limit 1)) from "order_line" ol join "variant" v on v.id = ol.variant_id left join "media" vm on vm.id = v.media_id where ol.order_id = "order"."id" order by ol.id limit 1), (select string_agg(ol.title || case when ol.quantity > 1 then ' ×' || ol.quantity else '' end, ', ' order by ol.id) from "order_line" ol where ol.order_id = "order"."id"), "shipment"."tracking" {JOINS} where ({wh}) order by "shipment"."created_at" desc limit {lim} offset {off}"#), // rust-api-ok: filters change the SQL shape per call; the TS API pages with `page` (parity)
            &s.refs(),
        )
        .await
        .map_err(super::db_err)?;
    const K: [&str; 28] = [
        "id", "orderId", "orderNumber", "placedAt", "email", "shipToName", "city", "stateCode", "pincode", "weightGrams", "provider", "serviceLabel", "waybill", "status", "pickupId", "ndrStatus", "insured", "labelUrl", "trackingUrl", "createdAt", "updatedAt", "lostAt", "reshippedAt", "claimStatus", "claimAmountPaise", "claimNote", "imageUrl", "products",
    ];
    let now_ms = Utc::now().timestamp_millis();
    let keyed = regex::Regex::new(r"(?i)^https://[^/]*delhivery\.com/api/p/packing_slip").expect("re");
    let mut items = vec![];
    for r in &rows {
        let mut f: Vec<(String, V)> = K.iter().enumerate().map(|(n, k)| (k.to_string(), cell(r, n))).collect();
        let id: uuid::Uuid = r.get(0);
        let provider: String = r.get(10);
        let status: String = r.get(13);
        let pickup: Option<uuid::Uuid> = r.get(14);
        let label: Option<String> = r.get(17);
        let created: DateTime<Utc> = r.get(19);
        let tracking: Option<Value> = r.get(28);
        let days = if ["picked_up", "in_transit", "out_for_delivery"].contains(&status.as_str()) {
            let since = last_scan_ms(&tracking)?.unwrap_or(created.timestamp_millis());
            V::I(((now_ms - since) as f64 / 86_400_000.0).floor().max(0.0) as i64)
        } else {
            V::Null
        };
        let stored = format!("/api/shipments/{id}/label");
        let label_url = if provider == "rapidshyp" && status != "cancelled" {
            V::S(stored)
        } else {
            match label.filter(|u| !u.is_empty()) {
                None => V::Null,
                Some(u) => V::S(if keyed.is_match(&u) { stored } else { u }),
            }
        };
        super::put(&mut f, "labelUrl", label_url);
        let registered = reg.get(&provider);
        f.push(("daysWithoutScan".into(), days));
        f.push(("providerLabel".into(), V::S(registered.map(|(l, _)| l.to_string()).unwrap_or(provider.clone()))));
        f.push(("courierCancels".into(), V::Bool(registered.map(|(_, c)| c.contains(&"cancel")).unwrap_or(true))));
        f.push(("courierReturns".into(), V::Bool(reg.has(&provider, "rto_after_pickup"))));
        let by_courier = registered.filter(|(_, c)| c.contains(&"pickup_at_booking")).map(|(l, _)| V::S(l.to_string())).unwrap_or(V::Null);
        f.push(("pickupByCourier".into(), if pickup.is_some() { by_courier } else { V::Null }));
        items.push(V::O(f));
    }
    Ok(V::obj().set("items", V::A(items)).set("total", V::I(total)).build())
}

/// `shipments.get`: one shipment for its details view.
pub async fn get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid::Uuid::parse_str(&i.uuid("id")?).map_err(|_| bad_input("id"))?;
    let reg = registry(ctx).await?;
    let q = format!(r#"{} where "shipment"."id" = $1"#, SHIPMENT.select());
    let Some(row) = query_opt_c(ctx, &q, &[&id]).await? else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Shipment not found.")));
    };
    Ok(V::O(describe_shipment(ctx, &reg, &row).await?))
}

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

#[cfg(test)]
mod tests {
    use super::last_scan_ms;
    use serde_json::json;

    #[test]
    fn last_scan_reads_strict_iso_and_hands_back_the_rest() {
        let t = Some(json!({ "events": [{ "at": "2026-12-20T10:00:00Z" }, { "at": "2026-12-21T09:30:00.123456+05:30" }, { "at": null }, { "at": "" }, {}] }));
        assert_eq!(last_scan_ms(&t).ok().flatten(), Some(1_797_825_600_123));
        assert_eq!(last_scan_ms(&Some(json!({ "events": "no" }))).ok().flatten(), None);
        assert_eq!(last_scan_ms(&None).ok().flatten(), None);
        assert!(last_scan_ms(&Some(json!({ "events": [{ "at": "20 Dec 2026" }] }))).is_err());
        assert!(last_scan_ms(&Some(json!({ "events": [{ "at": 5 }] }))).is_err());
    }
}
