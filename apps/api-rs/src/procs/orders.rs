//! Orders reads: `orders.stats`, `tabCounts`, `tiles`, `toShipCount`, `couriers`, `facets`,
//! `linePeek`, `list`, `ids` (services/order.service.ts, order-list-page.service.ts,
//! order-list-where.ts).
use super::order_where::{
    order_list_where, pending_upi_tile, view_filter, Filters, Sql, COUNTS_AS_ORDER, NEW_MONEY, NOT_DRAFT,
};
use super::order_where::not_test_order;
use super::{cell, db_err, In, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Duration, FixedOffset, TimeZone, Utc};

const DAY: i64 = 86_400_000;

/// `orders.stats`: last 7 days against the 7 before (`orderStats`).
pub async fn stats(ctx: &Ctx<'_>) -> R<V> {
    let now = Utc::now();
    let this_start = now - Duration::milliseconds(7 * DAY);
    let last_start = now - Duration::milliseconds(14 * DAY);
    let unpaid = r#""order"."status" = 'open' and "order"."payment_status" in ('unpaid', 'authorized', 'partially_paid')"#;
    let delivered = r#""order"."status" <> 'cancelled' and "order"."fulfillment_status" = 'delivered'"#;
    let cancelled = r#""order"."status" = 'cancelled'"#;
    let pair = |w: &str| {
        format!(
            r#"(count(*) filter (where "order"."placed_at" >= $1 and {w}))::int, (count(*) filter (where "order"."placed_at" < $1 and {w}))::int"#
        )
    };
    let q = format!(
        r#"select {}, {}, {}, {} from "order" where {NOT_DRAFT} and {} and "order"."placed_at" >= $2"#,
        pair(COUNTS_AS_ORDER),
        pair(unpaid),
        pair(delivered),
        pair(cancelled),
        not_test_order()
    );
    let r = ctx.tx.query_one(&q, &[&this_start, &last_start]).await.map_err(db_err)?;
    let w = |i: usize| {
        V::obj().set("value", r.get::<_, i32>(i)).set("previous", r.get::<_, i32>(i + 1)).build()
    };
    Ok(V::obj()
        .set("total", w(0))
        .set("unpaid", w(2))
        .set("delivered", w(4))
        .set("cancelled", w(6))
        .build())
}

fn count_where(w: Option<String>) -> String {
    format!("(count(*) filter (where {}))::int", w.unwrap_or_else(|| "true".into()))
}

/// The tab badges: each tab's own where clause (`tabCountColumns`).
fn tab_columns() -> String {
    let tab = |view: Option<&str>| {
        let mut s = Sql::default();
        let f = Filters { view: view.map(String::from), ..Default::default() };
        count_where(Some(order_list_where(&mut s, &f)))
    };
    format!(
        r#"{} as "all", {} as "unpaid", {} as "unfulfilled", {} as "pendingUpi""#,
        tab(None),
        tab(Some("unpaid")),
        tab(Some("unfulfilled")),
        tab(Some("pending_upi"))
    )
}

pub async fn tab_counts(ctx: &Ctx<'_>) -> R<V> {
    let q = format!(r#"select {} from "order" where {NOT_DRAFT}"#, tab_columns());
    let r = ctx.tx.query_one(&q, &[]).await.map_err(db_err)?;
    Ok(V::obj()
        .set("all", r.get::<_, i32>(0))
        .set("unpaid", r.get::<_, i32>(1))
        .set("unfulfilled", r.get::<_, i32>(2))
        .set("pendingUpi", r.get::<_, i32>(3))
        .build())
}

/// `readyToShipWhere()`.
fn ready_to_ship_where() -> String {
    r#"("order"."status" = 'open' and "order"."archived_at" is null and "order"."fulfillment_status" in ('unfulfilled', 'partially_fulfilled') and ("order"."payment_status" not in ('unpaid', 'authorized', 'partially_paid') or "order"."payment_status" = 'authorized' or "order"."payment_method" = 'cod'))"#.into()
}

pub async fn to_ship_count(ctx: &Ctx<'_>) -> R<V> {
    let q = format!(r#"select count(*) from "order" where {}"#, ready_to_ship_where());
    let r = ctx.tx.query_one(&q, &[]).await.map_err(db_err)?;
    Ok(V::I(r.get::<_, i64>(0)))
}

/// `startOfDay(now, 'Asia/Kolkata', days)`: IST has no daylight saving, a fixed +05:30.
fn ist_start_of_day(now: DateTime<Utc>, days: i64) -> DateTime<Utc> {
    let ist = FixedOffset::east_opt(5 * 3600 + 1800).expect("ist");
    let wall = now.with_timezone(&ist).date_naive();
    let midnight = ist
        .from_local_datetime(&wall.and_hms_opt(0, 0, 0).expect("midnight"))
        .single()
        .expect("ist midnight");
    midnight.with_timezone(&Utc) + Duration::days(days)
}

pub async fn tiles(ctx: &Ctx<'_>) -> R<V> {
    let now = Utc::now();
    let today = ist_start_of_day(now, 0);
    let yesterday = ist_start_of_day(now, -1);
    let same_time_yesterday = now - Duration::milliseconds(DAY);
    let week = now - Duration::milliseconds(7 * DAY);
    let last_week = now - Duration::milliseconds(14 * DAY);
    let live = format!(
        r#"({NOT_DRAFT} and "order"."status" <> 'cancelled' and {} and {COUNTS_AS_ORDER})"#,
        not_test_order()
    );
    let paise = |w: &str| format!("coalesce(sum({NEW_MONEY}) filter (where {w}), 0)::bigint");
    let q = format!(
        r#"select {}, {}, {}, {}, {}, {} from "order""#,
        count_where(Some(format!(r#"({live} and "order"."placed_at" >= $1)"#))),
        count_where(Some(format!(
            r#"({live} and "order"."placed_at" >= $2 and "order"."placed_at" <= $3)"#
        ))),
        count_where(Some(ready_to_ship_where())),
        count_where(Some(pending_upi_tile())),
        paise(&format!(r#"({live} and "order"."placed_at" >= $4)"#)),
        paise(&format!(r#"({live} and "order"."placed_at" >= $5 and "order"."placed_at" < $4)"#)),
    );
    let r = ctx
        .tx
        .query_one(&q, &[&today, &yesterday, &same_time_yesterday, &week, &last_week])
        .await
        .map_err(db_err)?;
    Ok(V::obj()
        .set("newToday", V::obj().set("value", r.get::<_, i32>(0)).set("previous", r.get::<_, i32>(1)).build())
        .set("readyToShip", r.get::<_, i32>(2))
        .set("pendingUpi", r.get::<_, i32>(3))
        .set(
            "salesWeek",
            V::obj().set("paise", r.get::<_, i64>(4)).set("previousPaise", r.get::<_, i64>(5)).build(),
        )
        .build())
}

async fn courier_list(ctx: &Ctx<'_>) -> R<Vec<V>> {
    let rows = ctx
        .tx
        .query(r#"select distinct "provider" from "shipment" order by "shipment"."provider""#, &[])
        .await
        .map_err(db_err)?;
    Ok(rows.iter().map(|r| cell(r, 0)).collect())
}

pub async fn couriers(ctx: &Ctx<'_>) -> R<V> {
    Ok(V::A(courier_list(ctx).await?))
}

pub async fn facets(ctx: &Ctx<'_>) -> R<V> {
    let tags = ctx
        .tx
        .query(
            &format!(r#"select distinct unnest("order"."tags") from "order" where {NOT_DRAFT} order by 1 limit 500"#),
            &[],
        )
        .await
        .map_err(db_err)?;
    let codes = ctx
        .tx
        .query(
            &format!(
                r#"select distinct upper("order"."discount_code") from "order" where ({NOT_DRAFT} and "order"."discount_code" is not null) order by 1 limit 500"#
            ),
            &[],
        )
        .await
        .map_err(db_err)?;
    let couriers = courier_list(ctx).await?;
    let cols = ctx
        .tx
        .query(r#"select "id", "title" from "collection" order by "collection"."title" asc"#, &[])
        .await
        .map_err(db_err)?;
    Ok(V::obj()
        .set("tags", V::A(tags.iter().map(|r| cell(r, 0)).collect()))
        .set("discountCodes", V::A(codes.iter().map(|r| cell(r, 0)).collect()))
        .set("couriers", V::A(couriers))
        .set(
            "collections",
            V::A(cols.iter().map(|r| V::obj().set("id", cell(r, 0)).set("title", cell(r, 1)).build()).collect()),
        )
        .build())
}

pub async fn line_peek(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id: uuid::Uuid = i.uuid("id")?.parse().map_err(|_| super::bad_input("id"))?;
    let rows = ctx
        .tx
        .query(
            r#"select ol.id, ol.title, ol.variant_title, ol.quantity, coalesce(m.url, (
                select pm_m.url from product_media pm join media pm_m on pm_m.id = pm.media_id
                where pm.product_id = v.product_id order by pm.position limit 1))
               from order_line ol left join variant v on v.id = ol.variant_id
               left join media m on m.id = v.media_id
               where ol.order_id = $1 order by ol.id asc limit 20"#,
            &[&id],
        )
        .await
        .map_err(db_err)?;
    Ok(V::A(
        rows.iter()
            .map(|r| {
                V::obj()
                    .set("id", cell(r, 0))
                    .set("title", cell(r, 1))
                    .set("variantTitle", cell(r, 2))
                    .set("quantity", cell(r, 3))
                    .set("image", cell(r, 4))
                    .build()
            })
            .collect(),
    ))
}

/// The list's page input: `listFilters` + page, perPage (default 1 / 25, max 100), status.
fn page_input(i: &In) -> R<(Filters, i64, i64)> {
    i.object(false)?;
    let f = Filters::read(i, true)?;
    let page = i.opt_int("page", 1, i64::MAX)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    Ok((f, page, per))
}

const ORDER_ROW_COLUMNS: &str = r#"
  "order"."id", "order"."number", "order"."status", "order"."payment_status", "order"."fulfillment_status",
  "order"."payment_method", "order"."imported_from", "order"."total_paise", "order"."presentment_currency",
  "order"."presentment_total_minor", "order"."email", "order"."phone", "customer"."name", "order"."is_test",
  "order"."placed_at",
  "order"."attribution"->>'channel',
  coalesce("order"."attribution"->>'channel' = 'paid_search'
        and lower("order"."attribution"->>'source') = any($1::text[]), false),
  "order"."tags", "order"."archived_at",
  exists (select 1 from "fulfillment_order" where "fulfillment_order"."order_id" = "order"."id" and "fulfillment_order"."held_at" is not null and "fulfillment_order"."status" in ('open', 'on_hold')),
  (select ol.title from "order_line" ol where ol.order_id = "order"."id" order by ol.id limit 1),
  (select count(*)::int from "order_line" ol where ol.order_id = "order"."id"),
  (select coalesce(sum(ol.quantity), 0)::int from "order_line" ol where ol.order_id = "order"."id"),
  (select s.status from shipment s where (s.order_id = "order"."id" or exists (select 1 from shipment_shared_order sso where sso.shipment_id = s.id and sso.order_id = "order"."id")) order by s.created_at desc limit 1),
  (select s.label_url is not null from shipment s where (s.order_id = "order"."id") order by s.created_at desc limit 1),
  (select json_build_object('id', s.id, 'labelUrl', s.label_url, 'provider', s.provider, 'status', s.status) from shipment s where (s.order_id = "order"."id") order by s.created_at desc limit 1),
  (select s.tracking_url from shipment s where (s.order_id = "order"."id" or exists (select 1 from shipment_shared_order sso where sso.shipment_id = s.id and sso.order_id = "order"."id")) order by s.created_at desc limit 1),
  (select s.provider from shipment s where (s.order_id = "order"."id" or exists (select 1 from shipment_shared_order sso where sso.shipment_id = s.id and sso.order_id = "order"."id")) order by s.created_at desc limit 1),
  "order"."shipping"->'local'->>'kind',
  "order"."shipping_rate_name",
  (select a.city from "address" a where a.id = "order"."shipping_address_id"),
  (select a.phone from "address" a where a.id = "order"."shipping_address_id"),
  (
        select coalesce(vm.url, (
          select m.url from "product_media" pm join "media" m on m.id = pm.media_id
          where pm.product_id = v.product_id order by pm.position limit 1))
        from "order_line" ol
        join "variant" v on v.id = ol.variant_id
        left join "media" vm on vm.id = v.media_id
        where ol.order_id = "order"."id" order by ol.id limit 1)
"#;

const ROW_KEYS: &[&str] = &[
    "id", "number", "status", "paymentStatus", "fulfillmentStatus", "paymentMethod", "importedFrom",
    "totalPaise", "presentmentCurrency", "presentmentTotalMinor", "email", "phone", "customerName",
    "isTest", "placedAt", "channel", "googleAds", "tags", "archivedAt", "onHold", "firstLineTitle",
    "lineCount", "itemCount", "deliveryStatus", "labelLive", "labelShipment", "trackingUrl",
    "deliveryProvider", "localDelivery", "shippingRateName", "shipCity", "shipPhone", "firstLineImage",
];

const GOOGLE_ADS_SOURCES: &[&str] = &["google", "adwords", "googleads", "google_ads"];
/// Couriers whose `capabilities` include `rto_after_pickup` (packages/shipping-delhivery).
const RTO_AFTER_PICKUP: &[&str] = &["delhivery"];
const LABEL_ON_DEMAND: &[&str] = &["rapidshyp"];

/// `rowLabelHref` + `shipmentLabelUrl` (core shipping/shipment-state.ts).
fn row_label_href(s: &serde_json::Value) -> V {
    if s.is_null() {
        return V::Null;
    }
    let status = s.get("status").and_then(|v| v.as_str()).unwrap_or("");
    if ["cancelled", "delivered", "rto"].contains(&status) {
        return V::Null;
    }
    let id = s.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let provider = s.get("provider").and_then(|v| v.as_str());
    if provider.map(|p| LABEL_ON_DEMAND.contains(&p)).unwrap_or(false) && status != "cancelled" {
        return V::S(format!("/api/shipments/{id}/label"));
    }
    match s.get("labelUrl").and_then(|v| v.as_str()) {
        None | Some("") => V::Null,
        Some(u) => {
            let keyed = regex::Regex::new(r"(?i)^https://[^/]*delhivery\.com/api/p/packing_slip")
                .expect("re")
                .is_match(u);
            if keyed { V::S(format!("/api/shipments/{id}/label")) } else { V::S(u.to_string()) }
        }
    }
}

fn row_courier_returns(s: &serde_json::Value) -> bool {
    s.get("provider")
        .and_then(|v| v.as_str())
        .map(|p| RTO_AFTER_PICKUP.contains(&p))
        .unwrap_or(false)
}

async fn order_rows(ctx: &Ctx<'_>, f: &Filters, page: i64, per: i64) -> R<Vec<V>> {
    let mut s = Sql::default();
    let gads: Vec<String> = GOOGLE_ADS_SOURCES.iter().map(|x| x.to_string()).collect();
    s.p(gads);
    let w = order_list_where(&mut s, f);
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let q = format!(
        r#"select {ORDER_ROW_COLUMNS} from "order" left join "customer" on "customer"."id" = "order"."customer_id"
           where {w} order by "order"."placed_at" desc limit {lim} offset {off}"#
    );
    let rows = ctx.tx.query(&q, &s.refs()).await.map_err(db_err)?;
    Ok(rows
        .iter()
        .map(|r| {
            let mut fields: Vec<(String, V)> = Vec::with_capacity(ROW_KEYS.len() + 1);
            let mut label = serde_json::Value::Null;
            for (i, k) in ROW_KEYS.iter().enumerate() {
                if *k == "labelShipment" {
                    label = r.get::<_, Option<serde_json::Value>>(i).unwrap_or(serde_json::Value::Null);
                    continue;
                }
                fields.push((k.to_string(), cell(r, i)));
            }
            fields.push(("labelHref".into(), row_label_href(&label)));
            fields.push(("courierReturns".into(), V::Bool(row_courier_returns(&label))));
            V::O(fields)
        })
        .collect())
}

/// `orders.list` (`listOrders`): the page's rows, how many match, how many test orders.
pub async fn list(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (f, page, per) = page_input(&i)?;
    let mut s = Sql::default();
    let w = order_list_where(&mut s, &f);
    let q = format!(
        r#"select count(*) from "order" left join "customer" on "customer"."id" = "order"."customer_id" where {w}"#
    );
    let total: i64 = ctx.tx.query_one(&q, &s.refs()).await.map_err(db_err)?.get(0);
    let items = order_rows(ctx, &f, page, per).await?;
    let tests: i64 = ctx
        .tx
        .query_one(r#"select count(*) from "order" where "order"."is_test" = true"#, &[])
        .await
        .map_err(db_err)?
        .get(0);
    Ok(V::obj().set("items", V::A(items)).set("total", total).set("testOrders", tests).build())
}

/// `orders.ids` (`listOrderIds`): every matching id, newest first, at most 5,000.
pub async fn ids(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let f = Filters::read(&i, false)?;
    let mut s = Sql::default();
    let w = order_list_where(&mut s, &f);
    let q = format!(
        r#"select "order"."id" from "order" left join "customer" on "customer"."id" = "order"."customer_id"
           where {w} order by "order"."placed_at" desc limit 5000"#
    );
    let rows = ctx.tx.query(&q, &s.refs()).await.map_err(db_err)?;
    Ok(V::A(rows.iter().map(|r| cell(r, 0)).collect()))
}

#[allow(dead_code)]
fn _unused() -> Option<String> {
    view_filter("all")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ist_midnight() {
        let now = DateTime::parse_from_rfc3339("2026-12-24T20:00:00Z").unwrap().with_timezone(&Utc);
        // 01:30 IST on the 25th → the IST day began 2026-12-24T18:30Z.
        assert_eq!(ist_start_of_day(now, 0).to_rfc3339(), "2026-12-24T18:30:00+00:00");
        assert_eq!(ist_start_of_day(now, -1).to_rfc3339(), "2026-12-23T18:30:00+00:00");
    }

    #[test]
    fn label_href_like_ts() {
        let j = serde_json::json!({"id": "s1", "labelUrl": "https://track.delhivery.com/api/p/packing_slip?x", "provider": "delhivery", "status": "booked"});
        assert!(matches!(row_label_href(&j), V::S(ref s) if s == "/api/shipments/s1/label"));
        let j = serde_json::json!({"id": "s1", "labelUrl": null, "provider": "rapidshyp", "status": "booked"});
        assert!(matches!(row_label_href(&j), V::S(_)));
        let j = serde_json::json!({"id": "s1", "labelUrl": "https://x/l.pdf", "provider": "x", "status": "delivered"});
        assert!(matches!(row_label_href(&j), V::Null));
    }
}

/// The deployment's apps with order actions (tools/order_actions.ts), in `summaries()` order.
const ORDER_ACTION_APPS: &str = include_str!("order_actions.json");

/// `storeOrderActions` (`storeAppStates` + `orderActionGroups`): installed, set-up apps' order
/// actions the member may use; a courier's Create shipment needs its courier switched on.
/// Every app with actions is a courier connection or a built-in-kind app with no setupState,
/// so `connected` is "has credentials" (courier in shipping `enabled`) or "installed".
pub(super) async fn store_order_actions(ctx: &Ctx<'_>) -> R<V> {
    let row = ctx
        .tx
        .query_opt(
            r#"select "apps", "payments", "shipping", "notifications", "storage" from "store" where "store"."id" = $1"#,
            &[&ctx.scope.member.store_id],
        )
        .await
        .map_err(db_err)?;
    let (installed, enabled) = match &row {
        None => (vec![], vec![]),
        Some(r) => {
            let apps: Option<serde_json::Value> = r.get(0);
            let ship: Option<serde_json::Value> = r.get(2);
            (super::dashboard::apps_installed(apps.as_ref()), super::shipping_settings::enabled(ship.as_ref()))
        }
    };
    let defs: Vec<serde_json::Value> = serde_json::from_str(ORDER_ACTION_APPS).expect("order_actions.json");
    let mut groups = Vec::new();
    for app in &defs {
        let s = |k: &str| app.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let id = s("id");
        let builtin_flag = app.get("builtIn").and_then(|v| v.as_bool()).unwrap_or(false);
        let providers: Vec<String> = app
            .get("providerIds")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
            .unwrap_or_default();
        if app.get("setupState").and_then(|v| v.as_bool()).unwrap_or(false) {
            return Err(super::Out::Fallback(format!("app {id} decides set-up itself")));
        }
        let kind = s("kind");
        let has_credentials = kind == "connection" && providers.iter().any(|p| enabled.contains(p));
        let is_installed = builtin_flag || installed.contains(&id) || has_credentials;
        let connected = if kind == "builtin" {
            is_installed
        } else if !providers.is_empty() {
            has_credentials
        } else {
            is_installed
        };
        if builtin_flag || !is_installed || !connected {
            continue;
        }
        let actions: Vec<V> = app
            .get("actions")
            .and_then(|v| v.as_array())
            .map(|a| a.as_slice())
            .unwrap_or(&[])
            .iter()
            .filter(|a| {
                let needs = a.get("permission").and_then(|v| v.as_str()).unwrap_or("orders.write");
                if !crate::scope::ALL_PERMISSIONS.contains(&needs) || !ctx.scope.can(needs) {
                    return false;
                }
                let h = a.get("handler");
                h.and_then(|h| h.get("type")).and_then(|v| v.as_str()) != Some("shipment")
                    || h.and_then(|h| h.get("providerId")).and_then(|v| v.as_str()).map(|p| enabled.iter().any(|e| e == p)).unwrap_or(false)
            })
            .map(|a| V::J(a.clone()))
            .collect();
        if !actions.is_empty() {
            let icon = match app.get("icon") {
                Some(serde_json::Value::String(x)) => V::S(x.clone()),
                _ => V::Null,
            };
            groups.push(
                V::obj().set("appId", id.clone()).set("appName", s("name")).set("icon", icon).set("actions", V::A(actions)).build(),
            );
        }
    }
    Ok(V::A(groups))
}

/// `orders.listPage` (`orderListPage` + `storeOrderActions`): the first page of rows, one
/// aggregate for the match count, test orders, tab badges and orders ready to ship, and the
/// apps' order actions.
pub async fn list_page(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (f, page, per) = page_input(&i)?;
    let mut s = Sql::default();
    let w = order_list_where(&mut s, &f);
    let tab = |s: &mut Sql, view: Option<&str>| {
        let f = Filters { view: view.map(String::from), ..Default::default() };
        count_where(Some(order_list_where(s, &f)))
    };
    let all = tab(&mut s, None);
    let unpaid = tab(&mut s, Some("unpaid"));
    let unfulfilled = tab(&mut s, Some("unfulfilled"));
    let upi = tab(&mut s, Some("pending_upi"));
    let join = if f.search.as_deref().map(|x| !x.is_empty()).unwrap_or(false) {
        r#" left join "customer" on "customer"."id" = "order"."customer_id""#
    } else {
        ""
    };
    let q = format!(
        r#"select {}, (count(*) filter (where "order"."is_test"))::int, {all}, {unpaid}, {unfulfilled}, {upi}, {} from "order"{join}"#,
        count_where(Some(w)),
        count_where(Some(ready_to_ship_where())),
    );
    let r = ctx.tx.query_one(&q, &s.refs()).await.map_err(db_err)?;
    let n = |k: usize| V::I(r.get::<_, i32>(k) as i64);
    let items = order_rows(ctx, &f, page, per).await?;
    let app_actions = store_order_actions(ctx).await?;
    Ok(V::obj()
        .set("result", V::obj().set("items", V::A(items)).set("total", n(0)).set("testOrders", n(1)).build())
        .set(
            "counts",
            V::obj().set("all", n(2)).set("unpaid", n(3)).set("unfulfilled", n(4)).set("pendingUpi", n(5)).build(),
        )
        .set("readyToShip", n(6))
        .set("appActions", app_actions)
        .build())
}
