//! The home page's big reads: `dashboard.summary` (`dashboardSummary`) and `dashboard.charts`
//! (`dashboardCharts`) from services/dashboard.service.ts, with the visitor counts read from
//! Redis like `liveVisitors` / `dailyVisitors`. The SQL is what Drizzle renders for the TS
//! service (`tools/sqlof2.ts dashboardSummary`), with the constant parameters written inline;
//! instants are inlined (`ts`) or bound exactly where TS inlines or binds them.
use super::home::{ist, start_of_day};
use super::input::In;
use super::order_where::{not_test_order, view_filter, COUNTS_AS_ORDER, NEW_MONEY};
use super::{bad_input, cell, db_err, R};
use crate::rpc::{iso, Out, V};
use crate::Ctx;
use chrono::{DateTime, Datelike, Duration, NaiveDate, TimeZone, Timelike, Utc};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use tokio_postgres::types::Type;
use tokio_postgres::Row;

const DAY_MS: i64 = 86_400_000;
const WINDOW_DAYS: i64 = 7;
const SERIES_DAYS: i64 = WINDOW_DAYS * 2;
const HOURS: usize = 24;
const STATE_ROWS: usize = 5;
const MIX_WINDOW_DAYS: i64 = 30;
pub const GST_INVOICES_ID: &str = "gst-invoices";

/// core `NET_UNITS`: units ordered minus those coming back.
pub const NET_UNITS: &str = r#"("order_line"."quantity" - least((select coalesce(sum("return_request_line"."quantity"), 0)
  from "return_request_line" join "return_request" on "return_request"."id" = "return_request_line"."return_request_id"
  where "return_request_line"."order_line_id" = "order_line"."id"
    and "return_request"."status" not in ('rejected', 'cancelled')
    and ("return_request"."kind" <> 'warranty' or "return_request"."resolution" in ('refund', 'store_credit', 'exchange'))), "order_line"."quantity"))"#;
/// `newMoney(quantity * unitPrice)`.
pub const LINE_NEW_MONEY: &str = r#"(case when "order"."carried_over_paise" is null then ("order_line"."quantity" * "order_line"."unit_price_paise") else coalesce(("order_line"."quantity" * "order_line"."unit_price_paise") - round(("order_line"."quantity" * "order_line"."unit_price_paise")::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)"#;
pub const SELLABLE_STOCK: &str = r#"(select "variant_id", sum("on_hand")::int as "on_hand", sum("reserved")::int as "reserved" from "inventory_level" where "inventory_level"."fulfils_online" = true group by "inventory_level"."variant_id") "sellable_stock""#;
const LIVE_VARIANT: &str = r#"("variant"."track_inventory" = true and "variant"."archived_at" is null and "product"."status" <> 'archived')"#;

/// `notDraft`: not a draft, not a test order.
pub fn not_draft() -> String {
    format!(r#"("order"."status" <> 'draft' and {})"#, not_test_order())
}

/// `ts(at)`: an instant inlined as a `timestamptz` literal (milliseconds, like toISOString).
pub fn ts(at: DateTime<Utc>) -> String {
    format!("'{}'::timestamptz", iso(&at))
}

/// `stepIndex(col, from, unit)`.
pub fn step_index(col: &str, from: DateTime<Utc>, unit_ms: i64) -> String {
    format!("floor(extract(epoch from ({col} - {})) * 1000 / {unit_ms})::int", ts(from))
}

/// Milliseconds only, like a JS `Date`.
pub fn ms(at: DateTime<Utc>) -> DateTime<Utc> {
    Utc.timestamp_millis_opt(at.timestamp_millis()).single().expect("ms")
}

/// `dayKey` / `isoDate`: the IST calendar day of an instant.
pub fn iso_day(at: DateTime<Utc>) -> String {
    at.with_timezone(&ist()).format("%Y-%m-%d").to_string()
}

/// `startOfMonth(now, undefined, months)`.
fn start_of_month(now: DateTime<Utc>, months: i32) -> DateTime<Utc> {
    let wall = now.with_timezone(&ist()).date_naive();
    let total = wall.year() * 12 + wall.month0() as i32 + months;
    let first = NaiveDate::from_ymd_opt(total.div_euclid(12), total.rem_euclid(12) as u32 + 1, 1).expect("month");
    ist().from_local_datetime(&first.and_hms_opt(0, 0, 0).expect("m")).single().expect("m").with_timezone(&Utc)
}

/// A whole-number cell of any integer or float type (sums cast to float8 where Postgres would
/// give numeric), like `Number(v)`; null as None.
pub fn num(row: &Row, i: usize) -> Option<i64> {
    match *row.columns()[i].type_() {
        Type::INT2 => row.get::<_, Option<i16>>(i).map(|x| x as i64),
        Type::INT4 => row.get::<_, Option<i32>>(i).map(|x| x as i64),
        Type::INT8 => row.get::<_, Option<i64>>(i),
        Type::FLOAT8 => row.get::<_, Option<f64>>(i).map(|x| x as i64),
        ref t => panic!("num: unexpected type {t}"),
    }
}
fn n0(row: &Row, i: usize) -> i64 {
    num(row, i).unwrap_or(0)
}

/// `parseAppsSettings(apps).installed`.
pub fn apps_installed(apps: Option<&Value>) -> Vec<String> {
    let Some(Value::Object(a)) = apps else { return vec![] };
    match a.get("settings") {
        None | Some(Value::Object(_)) => {}
        Some(_) => return vec![],
    }
    match a.get("installed") {
        None => vec![],
        Some(Value::Array(xs)) => {
            let mut out = Vec::new();
            for x in xs {
                match x.as_str() {
                    Some(s) if !s.is_empty() => out.push(s.to_string()),
                    _ => return vec![],
                }
            }
            out
        }
        Some(_) => vec![],
    }
}

fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}
/// JS `String.prototype.trim` whitespace (Unicode White_Space + line terminators + BOM).
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `StoreAddressSchema.safeParse(address ?? {})` → `{ city, state }` when it passes and the
/// city is not blank.
pub fn dispatch_of(address: Option<&Value>) -> Option<(String, String)> {
    let empty = serde_json::Map::new();
    let a = match address {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(o)) => o,
        Some(_) => return None,
    };
    let field = |k: &str, max: usize| -> Result<String, ()> {
        match a.get(k) {
            None => Ok(String::new()),
            Some(Value::String(s)) => {
                let t = js_trim(s);
                if js_len(t) > max { Err(()) } else { Ok(t.to_string()) }
            }
            Some(_) => Err(()),
        }
    };
    let ok = (|| -> Result<(String, String), ()> {
        field("line1", 200)?;
        field("line2", 200)?;
        let city = field("city", 100)?;
        let state = field("state", 100)?;
        let pin = field("pincode", usize::MAX)?;
        if !(pin.is_empty() || (pin.len() == 6 && pin.chars().all(|c| c.is_ascii_digit()) && !pin.starts_with('0'))) {
            return Err(());
        }
        field("country", 2)?;
        match a.get("showInEmails") {
            None | Some(Value::Bool(_)) => {}
            Some(_) => return Err(()),
        }
        Ok((city, state))
    })();
    match ok {
        Ok((c, s)) if !c.is_empty() => Some((c, s)),
        _ => None,
    }
}

/// `paymentMethodLabel`.
fn payment_method_label(m: Option<&str>) -> String {
    match m {
        None | Some("") => "Other".into(),
        Some("cod") => "Cash on delivery".into(),
        Some("manual") => "UPI or bank transfer".into(),
        Some("razorpay") => "Card, UPI or netbanking".into(),
        Some("razorpay_upi") => "UPI".into(),
        Some("gift_card") => "Gift card".into(),
        Some("store_credit") => "Store credit".into(),
        Some(o) => o.into(),
    }
}

/// `statusBucket`.
fn status_bucket(status: &str, fs: &str) -> Option<&'static str> {
    if status == "cancelled" {
        return Some("cancelled");
    }
    match fs {
        "delivered" | "returned" => Some("delivered"),
        "shipped" | "partially_delivered" => Some("shipped"),
        "unfulfilled" | "partially_fulfilled" => Some("to_ship"),
        _ => None,
    }
}

fn ints(v: &[i64]) -> V {
    V::A(v.iter().map(|n| V::I(*n)).collect())
}

/// `firstImages`: each product's first image.
pub async fn first_images(ctx: &Ctx<'_>, ids: &[String]) -> R<HashMap<String, String>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let uuids: Vec<uuid::Uuid> = ids.iter().filter_map(|s| s.parse().ok()).collect();
    let rows = ctx
        .tx
        .query(
            r#"select distinct on ("product_media"."product_id") "product_media"."product_id", "media"."url" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where "product_media"."product_id" = any($1) order by "product_media"."product_id", "product_media"."position" asc"#,
            &[&uuids],
        )
        .await
        .map_err(db_err)?;
    Ok(rows.iter().map(|r| (r.get::<_, uuid::Uuid>(0).to_string(), r.get::<_, String>(1))).collect())
}

fn redis<'a>(ctx: &'a Ctx<'_>) -> R<&'a crate::redis::Redis> {
    ctx.redis.ok_or_else(|| Out::Fallback("no REDIS_URL (visitor counts)".into()))
}

pub async fn summary(ctx: &Ctx<'_>, i: In) -> R<V> {
    let map_range = match i.raw() {
        Value::Null => "24h".to_string(),
        Value::Object(o) => match o.get("mapRange") {
            None => "24h".into(),
            Some(Value::String(s)) if ["1h", "24h", "7d"].contains(&s.as_str()) => s.clone(),
            Some(_) => return Err(bad_input("mapRange")),
        },
        _ => return Err(bad_input("not an object")),
    };
    let rd = redis(ctx)?;
    let store_id = ctx.scope.member.store_id;
    let sid = store_id.to_string();
    let tx = ctx.tx;
    let now = ms(Utc::now());
    let threshold: i64 = tx
        .query_opt(r#"select "low_stock_threshold" from "store" where "store"."id" = $1 limit 1"#, &[&store_id])
        .await
        .map_err(db_err)?
        .and_then(|r| num(&r, 0))
        .unwrap_or(5);
    let last_start = start_of_day(now, WINDOW_DAYS * 2 - 1);
    let today_start = start_of_day(now, 0);
    let yesterday_start = start_of_day(now, 1);
    let day_ago = now - Duration::hours(HOURS as i64);
    let thirty = start_of_day(now, 29);
    let month_start = start_of_month(now, 0);
    let last_month_start = start_of_month(now, -1);
    let ninety = start_of_day(now, 89);
    let mix_from = start_of_day(now, MIX_WINDOW_DAYS - 1);
    let map_ms = match map_range.as_str() {
        "1h" => 3_600_000,
        "7d" => 7 * DAY_MS,
        _ => DAY_MS,
    };
    let map_from = now - Duration::milliseconds(map_ms);
    let nd = not_draft();
    let nt = not_test_order();
    let low_level = format!(r#""on_hand" - "reserved" < {}"#, threshold + 1);
    let to_ship = view_filter("unfulfilled").expect("view");

    let day_of = step_index(r#""order"."placed_at""#, last_start, DAY_MS);
    let hour_of = r#"extract(hour from "order"."placed_at" at time zone 'Asia/Kolkata')::int"#;
    let activity = format!(
        r#"case when "order"."placed_at" >= {} then least(23, {}) end"#,
        ts(day_ago),
        step_index(r#""order"."placed_at""#, day_ago, 3_600_000)
    );
    let live = r#""order"."status" <> 'cancelled'"#;
    let recent_sql = format!(
        r#"select {day_of}, {hour_of}, {activity},
           count(*) filter (where ({live} and {COUNTS_AS_ORDER}))::int,
           coalesce(sum({NEW_MONEY}) filter (where {live}), 0)::bigint,
           count(*) filter (where ({live} and {COUNTS_AS_ORDER} and "order"."placed_at" < $1))::int,
           count(*) filter (where ("order"."status" = 'open' and "order"."payment_status" in ('unpaid', 'authorized', 'partially_paid')))::int,
           count(*) filter (where "order"."status" = 'cancelled')::int
           from "order" where ({nd} and "order"."placed_at" >= $2) group by {day_of}, {hour_of}, {activity}"#
    );
    let adj_day = step_index(r#""inventory_adjustment"."created_at""#, last_start, DAY_MS);
    let stock_sql = format!(
        r#"with s as (select "sellable_stock"."variant_id", "on_hand" - "reserved" as "available" from {SELLABLE_STOCK} inner join "variant" on "variant"."id" = "sellable_stock"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where {LIVE_VARIANT}),
           a as (select "variant_id", {adj_day} as "day", sum("delta") as "delta" from "inventory_adjustment" where "inventory_adjustment"."created_at" >= $1 group by "inventory_adjustment"."variant_id", {adj_day}),
           per_day as (
             select d.day, s.available - coalesce(sum(a.delta), 0) as available
             from s cross join generate_series(0, {}) as d(day)
             left join a on a.variant_id = s.variant_id and a.day > d.day and a.day < {SERIES_DAYS}
             group by d.day, s.variant_id, s.available
           )
           select day, count(*) filter (where available > 0)::int as in_stock,
             count(*) filter (where available <= 0)::int as out_of_stock
           from per_day group by day"#,
        SERIES_DAYS - 1
    );
    let cust_day = step_index(r#""customer"."created_at""#, last_start, DAY_MS);
    let prod_day = step_index(r#""product"."created_at""#, last_start, DAY_MS);
    let sales_order = format!(r#"("order"."status" <> 'draft' and "order"."status" <> 'cancelled' and {nt})"#);

    let recent = tx.query(&recent_sql, &[&now, &last_start]).await.map_err(db_err)?;
    let stock = tx.query(&stock_sql, &[&last_start]).await.map_err(db_err)?;
    let customers: i64 = tx.query_one(r#"select count(*) from "customer""#, &[]).await.map_err(db_err)?.get(0);
    let products: i64 = tx
        .query_one(r#"select count(*) from "product" where "product"."is_system_test" = false"#, &[])
        .await
        .map_err(db_err)?
        .get(0);
    let new_cust = tx
        .query(&format!(r#"select {cust_day}, count(*) from "customer" where "customer"."created_at" >= $1 group by {cust_day}"#), &[&last_start])
        .await
        .map_err(db_err)?;
    let new_prod = tx
        .query(
            &format!(r#"select {prod_day}, count(*) from "product" where ("product"."created_at" >= $1 and "product"."is_system_test" = false) group by {prod_day}"#),
            &[&last_start],
        )
        .await
        .map_err(db_err)?;
    let all_time = tx
        .query_one(&format!(r#"select sum({NEW_MONEY}) from "order" where ({nd} and {live})"#), &[])
        .await
        .map_err(db_err)?;
    let all_time = num(&all_time, 0).unwrap_or(0);
    let recent_orders = tx
        .query(
            &format!(
                r#"select "order"."id", "order"."number", "order"."status", "order"."payment_status", "order"."fulfillment_status", "order"."total_paise", "customer"."name", "order"."email", "order"."placed_at" from "order" left join "customer" on "customer"."id" = "order"."customer_id" where {nd} order by "order"."placed_at" desc limit 7"#
            ),
            &[],
        )
        .await
        .map_err(db_err)?;
    let top = tx
        .query(
            &format!(
                r#"select q.*, q.u::float8, q.r::float8 from (select "variant"."product_id", "product"."title", "product"."handle", sum({NET_UNITS}) as u, sum({LINE_NEW_MONEY}) as r from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" inner join "variant" on "variant"."id" = "order_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where ({nd} and {live} and {COUNTS_AS_ORDER} and "order"."placed_at" >= $1) group by "variant"."product_id", "product"."title", "product"."handle" order by sum({NET_UNITS}) desc limit 5) q"#
            ),
            &[&thirty],
        )
        .await
        .map_err(db_err)?;
    let low = tx
        .query(
            &format!(
                r#"select "variant"."id", "variant"."product_id", "product"."title", "variant"."title", "on_hand" - "reserved" from {SELLABLE_STOCK} inner join "variant" on "variant"."id" = "sellable_stock"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where ({LIVE_VARIANT} and {low_level}) order by "on_hand" - "reserved" asc limit 6"#
            ),
            &[],
        )
        .await
        .map_err(db_err)?;
    let states = tx
        .query(
            &format!(
                r#"select "address"."state_code", sum({NEW_MONEY})::float8, count(*) from "order" inner join "address" on "address"."id" = "order"."shipping_address_id" where ({nd} and {live} and {COUNTS_AS_ORDER} and "order"."placed_at" >= $1) group by "address"."state_code" order by sum({NEW_MONEY}) desc"#
            ),
            &[&thirty],
        )
        .await
        .map_err(db_err)?;
    let types = tx
        .query(
            r#"select "product_type", count(*) from "product" where ("product"."status" <> 'archived' and "product"."is_system_test" = false and "product"."product_type" is not null and "product"."product_type" <> '') group by "product"."product_type" order by count(*) desc limit 3"#,
            &[],
        )
        .await
        .map_err(db_err)?;
    let latest = tx
        .query(
            r#"select "id", "title" from "product" where ("product"."status" <> 'archived' and "product"."is_system_test" = false) order by "product"."created_at" desc limit 3"#,
            &[],
        )
        .await
        .map_err(db_err)?;
    let count1 = |sql: String, p: Vec<DateTime<Utc>>| async move {
        let refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = p.iter().map(|x| x as _).collect();
        tx.query_one(&sql, &refs).await.map(|r| r.get::<_, i64>(0)).map_err(db_err)
    };
    let to_ship_today = count1(format!(r#"select count(*) from "order" where ({to_ship} and "order"."placed_at" >= $1)"#), vec![today_start]).await?;
    let ots = tx
        .query_one(
            &format!(
                r#"select count(*), min("order"."placed_at") filter (where not exists (
                  select 1 from order_line ol where ol.order_id = "order".id and ol.preorder
                  and (ol.preorder_ship_date is null or ol.preorder_ship_date > now()))) from "order" where {to_ship}"#
            ),
            &[],
        )
        .await
        .map_err(db_err)?;
    let upi = count1(
        r#"select count(*) from "order" where ("order"."status" = 'open' and "order"."checkout_paid_at" is null and "order"."payment_method" = 'manual' and "order"."imported_from" is null)"#.into(),
        vec![],
    )
    .await?;
    let low_count = count1(
        format!(r#"select count(distinct "product"."id") from {SELLABLE_STOCK} inner join "variant" on "variant"."id" = "sellable_stock"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where ({LIVE_VARIANT} and {low_level})"#),
        vec![],
    )
    .await?;
    let balance = count1(
        format!(r#"select count(*) from "order" where ({} and "order"."status" <> 'draft')"#, view_filter("balance_due").expect("v")),
        vec![],
    )
    .await?;
    let unpaid = count1(format!(r#"select count(*) from "order" where {}"#, view_filter("unpaid").expect("v")), vec![]).await?;
    let ship_soon = count1(
        r#"select count(*) from "preorder_campaign" where ("preorder_campaign"."status" = 'active' and "preorder_campaign"."ship_date" >= $1 and "preorder_campaign"."ship_date" < $2)"#.into(),
        vec![now, now + Duration::milliseconds(7 * DAY_MS)],
    )
    .await?;
    let returns = count1(r#"select count(*) from "return_request" where "return_request"."status" = 'requested'"#.into(), vec![]).await?;
    let store_row = tx
        .query_opt(r#"select "apps", "address" from "store" where "store"."id" = $1"#, &[&store_id])
        .await
        .map_err(db_err)?;
    let revenue_day = r#"to_char("order"."placed_at" at time zone 'Asia/Kolkata', 'YYYY-MM-DD')"#;
    let revenue = tx
        .query(
            &format!(
                r#"select {revenue_day}, coalesce(sum({NEW_MONEY}), 0)::bigint from "order" where ({sales_order} and "order"."placed_at" >= $1) group by {revenue_day} order by {revenue_day}"#
            ),
            &[&ninety],
        )
        .await
        .map_err(db_err)?;
    let map_rows = tx
        .query(
            &format!(
                r#"select "order"."id", "order"."number", "address"."city", "address"."state_code", "order"."total_paise", "order"."placed_at" from "order" inner join "address" on "address"."id" = "order"."shipping_address_id" where ({nd} and {live} and "order"."placed_at" >= $1) order by "order"."placed_at" desc limit 200"#
            ),
            &[&map_from],
        )
        .await
        .map_err(db_err)?;
    let wd = r#"extract(dow from "order"."placed_at" at time zone 'Asia/Kolkata')::int"#;
    let mix = tx
        .query(
            &format!(
                r#"select "order"."status", "order"."fulfillment_status", "order"."payment_method", {wd}, {hour_of}, count(*) from "order" where ({nd} and "order"."placed_at" >= $1) group by "order"."status", "order"."fulfillment_status", "order"."payment_method", {wd}, {hour_of}"#
            ),
            &[&mix_from],
        )
        .await
        .map_err(db_err)?;

    // Windows, revenue series, today and yesterday.
    let (mut cur, mut prev) = ([0i64; 4], [0i64; 4]); // sales, orders, pending, cancelled
    let n = SERIES_DAYS as usize;
    let mut revenue_by_day = vec![0i64; n];
    let mut per_hour = vec![0i64; HOURS];
    let mut today_hourly = vec![0i64; HOURS];
    let mut yesterday_hourly = vec![0i64; HOURS];
    let (mut today_orders, mut today_sales) = (0i64, 0i64);
    for g in &recent {
        let day = n0(g, 0);
        let hour = n0(g, 1) as usize;
        let act = num(g, 2);
        let (lv, paise, before, pending, cancelled) = (n0(g, 3), n0(g, 4), n0(g, 5), n0(g, 6), n0(g, 7));
        let w = if day >= WINDOW_DAYS { &mut cur } else { &mut prev };
        w[0] += paise;
        w[1] += lv;
        w[2] += pending;
        w[3] += cancelled;
        if day < SERIES_DAYS && day >= 0 {
            revenue_by_day[day as usize] += paise;
        }
        if let Some(h) = act {
            if (0..HOURS as i64).contains(&h) {
                per_hour[h as usize] += lv;
            }
        }
        if day >= SERIES_DAYS - 1 {
            today_orders += lv;
            today_sales += paise;
        }
        if day == SERIES_DAYS - 1 && hour < HOURS {
            today_hourly[hour] += before;
        }
        if day == SERIES_DAYS - 2 && hour < HOURS {
            yesterday_hourly[hour] += lv;
        }
    }
    let mut in_stock = vec![0i64; n];
    let mut out_stock = vec![0i64; n];
    for r in &stock {
        let d = n0(r, 0);
        if (0..SERIES_DAYS).contains(&d) {
            in_stock[d as usize] = n0(r, 1);
            out_stock[d as usize] = n0(r, 2);
        }
    }
    let by_day = |rows: &[Row]| {
        let mut out = vec![0i64; n];
        for r in rows {
            let d = n0(r, 0);
            if (0..SERIES_DAYS).contains(&d) {
                out[d as usize] = n0(r, 1);
            }
        }
        out
    };
    let cust_by_day = by_day(&new_cust);
    let prod_by_day = by_day(&new_prod);
    let series_days: Vec<String> =
        (0..SERIES_DAYS).map(|i| iso_day(last_start + Duration::milliseconds(i * DAY_MS))).collect();
    let slice = |from: usize| {
        let w = WINDOW_DAYS as usize;
        V::obj()
            .set("days", V::A(series_days[from..from + w].iter().map(|d| V::S(d.clone())).collect()))
            .set("customers", ints(&cust_by_day[from..from + w]))
            .set("products", ints(&prod_by_day[from..from + w]))
            .set("inStock", ints(&in_stock[from..from + w]))
            .set("outOfStock", ints(&out_stock[from..from + w]))
            .set("revenuePaise", ints(&revenue_by_day[from..from + w]))
            .build()
    };

    // Images, prices, stock for the shown products.
    let uid = |r: &Row, i: usize| r.get::<_, uuid::Uuid>(i).to_string();
    let top_ids: Vec<String> = top.iter().map(|r| uid(r, 0)).collect();
    let cover_types: Vec<String> = types.iter().map(|r| r.get::<_, Option<String>>(0).unwrap_or_default()).collect();
    let latest_ids: Vec<String> = latest.iter().map(|r| uid(r, 0)).collect();
    let stock_info: HashMap<String, (i64, bool)> = if top_ids.is_empty() {
        HashMap::new()
    } else {
        let ids: Vec<uuid::Uuid> = top_ids.iter().filter_map(|s| s.parse().ok()).collect();
        tx.query(
            &format!(
                r#"select "variant"."product_id", min("variant"."price_paise"), bool_or("variant"."track_inventory" = false or coalesce("on_hand" - "reserved", 0) > 0) from "variant" left join {SELLABLE_STOCK} on "sellable_stock"."variant_id" = "variant"."id" where "variant"."product_id" = any($1) group by "variant"."product_id""#
            ),
            &[&ids],
        )
        .await
        .map_err(db_err)?
        .iter()
        .map(|r| (uid(r, 0), (n0(r, 1), r.get::<_, Option<bool>>(2).unwrap_or(false))))
        .collect()
    };
    let mut cover_by_type: HashMap<String, String> = HashMap::new();
    if !cover_types.is_empty() {
        let rows = tx
            .query(
                r#"select distinct on ("product"."product_type") "product_type", "id" from "product" where ("product"."status" <> 'archived' and "product"."is_system_test" = false and "product"."product_type" = any($1)) order by "product"."product_type", "product"."created_at" desc"#,
                &[&cover_types],
            )
            .await
            .map_err(db_err)?;
        for r in &rows {
            if let Some(t) = r.get::<_, Option<String>>(0).filter(|t| !t.is_empty()) {
                cover_by_type.insert(t, uid(r, 1));
            }
        }
    }
    let price_by_product: HashMap<String, i64> = if latest_ids.is_empty() {
        HashMap::new()
    } else {
        let ids: Vec<uuid::Uuid> = latest_ids.iter().filter_map(|s| s.parse().ok()).collect();
        tx.query(r#"select "product_id", min("price_paise") from "variant" where "variant"."product_id" = any($1) group by "variant"."product_id""#, &[&ids])
            .await
            .map_err(db_err)?
            .iter()
            .map(|r| (uid(r, 0), n0(r, 1)))
            .collect()
    };
    let mut shown: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    for id in top_ids.iter().chain(low.iter().map(|r| uid(r, 1)).collect::<Vec<_>>().iter()).chain(latest_ids.iter()).chain(cover_by_type.values()) {
        if seen.insert(id.clone()) {
            shown.push(id.clone());
        }
    }
    let images = first_images(ctx, &shown).await?;
    let img = |id: &str| V::from(images.get(id).cloned());

    let state_total: i64 = states.iter().map(|r| n0(r, 1)).sum();
    let sales_by_state: Vec<V> = states
        .iter()
        .take(STATE_ROWS)
        .map(|r| {
            let rev = n0(r, 1);
            V::obj()
                .set("stateCode", cell(r, 0))
                .set("revenuePaise", rev)
                .set("orders", n0(r, 2))
                .set("share", if state_total > 0 { V::F(rev as f64 / state_total as f64) } else { V::I(0) })
                .build()
        })
        .collect();

    let live_v = rd.live(&sid, now).await;
    let (daily, _) = rd.daily(&sid, &[iso_day(yesterday_start), iso_day(today_start)]).await;
    let (v_yesterday, v_today) = (daily.first().copied().unwrap_or(0), daily.get(1).copied().unwrap_or(0));

    let mut gst_queued = V::Null;
    let mut dispatch = V::Null;
    let apps: Option<Value> = store_row.as_ref().and_then(|r| r.get(0));
    let address: Option<Value> = store_row.as_ref().and_then(|r| r.get(1));
    if apps_installed(apps.as_ref()).iter().any(|x| x == GST_INVOICES_ID) {
        let q: i64 = tx
            .query_one(
                r#"select count(*) from "invoice" where ("invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'draft' and not exists (select 1 from "order" where "order"."id" = "invoice"."order_id" and "order"."status" = 'cancelled') and not exists (select 1 from "invoice" as done
    where done.order_id = "invoice"."order_id" and done.kind = 'tax_invoice' and done.status = 'issued'
      and (done.fulfillment_order_id is null or "invoice"."fulfillment_order_id" is null
        or done.fulfillment_order_id = "invoice"."fulfillment_order_id")))"#,
                &[],
            )
            .await
            .map_err(db_err)?
            .get(0);
        gst_queued = V::obj().set("count", q).set("href", "/apps/gst-invoices").build();
    }
    if let Some((city, state)) = dispatch_of(address.as_ref()) {
        dispatch = V::obj().set("city", city).set("state", state).build();
    }

    let sales_change = if prev[0] > 0 { V::F((cur[0] - prev[0]) as f64 / prev[0] as f64) } else { V::Null };
    let best_seller = top
        .first()
        .map(|r| V::obj().set("title", cell(r, 1)).set("units", n0(r, 5)).build())
        .unwrap_or(V::Null);

    let wall = now.with_timezone(&ist());
    let day_of_month = wall.day() as i64;
    let next_month = if wall.month() == 12 {
        NaiveDate::from_ymd_opt(wall.year() + 1, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(wall.year(), wall.month() + 1, 1)
    };
    let days_in_month = (next_month.expect("m") - Duration::days(1)).day() as i64;
    let month_key = iso_day(month_start);
    let last_month_key = iso_day(last_month_start);
    let (mut to_date, mut last_month, mut best_paise) = (0i64, 0i64, 0i64);
    let mut best_day: Option<String> = None;
    let mut by_day_rev: HashMap<String, i64> = HashMap::new();
    for r in &revenue {
        let d: String = r.get(0);
        let p = n0(r, 1);
        by_day_rev.insert(d.clone(), p);
        if d >= month_key {
            to_date += p;
        } else if d >= last_month_key {
            last_month += p;
        }
        if p > best_paise {
            best_paise = p;
            best_day = Some(d);
        }
    }
    let projected = if day_of_month > 0 {
        ((to_date as f64 / day_of_month as f64) * days_in_month as f64 + 0.5).floor() as i64
    } else {
        0
    };
    let mut streak = 0;
    for i in 0..SERIES_DAYS {
        let d = iso_day(today_start - Duration::milliseconds(i * DAY_MS));
        if by_day_rev.get(&d).copied().unwrap_or(0) > 0 {
            streak += 1;
        } else {
            break;
        }
    }

    let mut pay_counts: Vec<(String, i64)> = Vec::new();
    let mut status_counts: HashMap<&str, i64> = HashMap::new();
    let mut heat = vec![vec![0i64; HOURS]; 7];
    for r in &mix {
        let status: String = r.get(0);
        let fs: String = r.get(1);
        let pm: Option<String> = r.get(2);
        let (wday, hour, c) = (n0(r, 3), n0(r, 4), n0(r, 5));
        if let Some(b) = status_bucket(&status, &fs) {
            *status_counts.entry(b).or_insert(0) += c;
        }
        if status == "cancelled" {
            continue;
        }
        let label = payment_method_label(pm.as_deref());
        match pay_counts.iter_mut().find(|(l, _)| *l == label) {
            Some(e) => e.1 += c,
            None => pay_counts.push((label, c)),
        }
        if (0..7).contains(&wday) && (0..HOURS as i64).contains(&hour) {
            heat[wday as usize][hour as usize] += c;
        }
    }
    pay_counts.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| crate::collate::locale_cmp(&a.0, &b.0)));

    let oldest: Option<DateTime<Utc>> = ots.get(1);
    let out = V::obj()
        .set("sales", V::obj().set("value", cur[0]).set("previous", prev[0]).build())
        .set("orders", V::obj().set("value", cur[1]).set("previous", prev[1]).build())
        .set("pending", V::obj().set("value", cur[2]).set("previous", prev[2]).build())
        .set("cancelled", V::obj().set("value", cur[3]).set("previous", prev[3]).build())
        .set(
            "report",
            V::obj()
                .set("customers", customers)
                .set("products", products)
                .set("inStock", in_stock[n - 1])
                .set("outOfStock", out_stock[n - 1])
                .set("revenuePaise", all_time)
                .set("thisWeek", slice(WINDOW_DAYS as usize))
                .set("lastWeek", slice(0))
                .build(),
        )
        .set(
            "recentOrders",
            V::A(
                recent_orders
                    .iter()
                    .map(|r| {
                        V::obj()
                            .set("id", cell(r, 0))
                            .set("number", cell(r, 1))
                            .set("status", cell(r, 2))
                            .set("paymentStatus", cell(r, 3))
                            .set("fulfillmentStatus", cell(r, 4))
                            .set("totalPaise", cell(r, 5))
                            .set("customerName", cell(r, 6))
                            .set("email", cell(r, 7))
                            .set("placedAt", cell(r, 8))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set(
            "topProducts",
            V::A(
                top.iter()
                    .map(|r| {
                        let id = uid(r, 0);
                        let si = stock_info.get(&id);
                        V::obj()
                            .set("productId", id.clone())
                            .set("title", cell(r, 1))
                            .set("handle", cell(r, 2))
                            .set("units", n0(r, 5))
                            .set("revenuePaise", n0(r, 6))
                            .set("imageUrl", img(&id))
                            .set("pricePaise", si.map(|s| s.0).unwrap_or(0))
                            .set("inStock", si.map(|s| s.1).unwrap_or(true))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set(
            "lowStock",
            V::A(
                low.iter()
                    .map(|r| {
                        let pid = uid(r, 1);
                        V::obj()
                            .set("variantId", uid(r, 0))
                            .set("productId", pid.clone())
                            .set("title", cell(r, 2))
                            .set("variantTitle", cell(r, 3))
                            .set("available", n0(r, 4))
                            .set("imageUrl", img(&pid))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set(
            "activity",
            V::obj().set("ordersLast24h", per_hour.iter().sum::<i64>()).set("perHour", ints(&per_hour)).build(),
        )
        .set(
            "liveVisitors",
            V::obj().set("last30", live_v.last30).set("now", live_v.now).set("perMinute", ints(&live_v.per_minute)).build(),
        )
        .set(
            "categories",
            V::A(
                types
                    .iter()
                    .map(|r| {
                        let t: Option<String> = r.get(0);
                        let url = t
                            .as_ref()
                            .filter(|t| !t.is_empty())
                            .and_then(|t| images.get(cover_by_type.get(t).map(|s| s.as_str()).unwrap_or("")))
                            .filter(|u| !u.is_empty())
                            .cloned();
                        V::obj().set("type", t.unwrap_or_default()).set("count", n0(r, 1)).set("imageUrl", url).build()
                    })
                    .collect(),
            ),
        )
        .set(
            "latestProducts",
            V::A(
                latest
                    .iter()
                    .map(|r| {
                        let id = uid(r, 0);
                        V::obj()
                            .set("productId", id.clone())
                            .set("title", cell(r, 1))
                            .set("pricePaise", price_by_product.get(&id).copied().unwrap_or(0))
                            .set("imageUrl", img(&id))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set("salesByState", V::A(sales_by_state))
        .set(
            "today",
            V::obj()
                .set("ordersCount", today_orders)
                .set("salesPaise", today_sales)
                .set("toShipCount", to_ship_today)
                .set("hourly", ints(&today_hourly))
                .set("visitors", v_today)
                .build(),
        )
        .set("yesterday", V::obj().set("hourly", ints(&yesterday_hourly)).set("visitors", v_yesterday).build())
        .set(
            "needsYou",
            V::obj()
                .set(
                    "ordersToShip",
                    V::obj()
                        .set("count", ots.get::<_, i64>(0))
                        .set("href", "/orders?status=unfulfilled")
                        .set("oldestAt", oldest.map(ms))
                        .build(),
                )
                .set("upiToVerify", V::obj().set("count", upi).set("href", "/orders?status=pending_upi").build())
                .set("gstQueued", gst_queued)
                .set("lowStock", V::obj().set("count", low_count).set("href", "/stock/inventory").build())
                .set("preorderBalanceDue", V::obj().set("count", balance).set("href", "/orders?status=balance_due").build())
                .set("unpaid", V::obj().set("count", unpaid).set("href", "/orders?status=unpaid").build())
                .set("preorderShipSoon", V::obj().set("count", ship_soon).set("href", "/products/preorders").build())
                .set("returnsToReview", V::obj().set("count", returns).set("href", "/orders/returns?status=requested").build())
                .set("failedDeliveries", V::Null)
                .build(),
        )
        .set("insight", V::obj().set("salesChange", sales_change).set("bestSeller", best_seller).build())
        .set(
            "month",
            V::obj()
                .set("toDatePaise", to_date)
                .set("dayOfMonth", day_of_month)
                .set("daysInMonth", days_in_month)
                .set("projectedPaise", projected)
                .set("bestDayPaise", best_paise)
                .set("bestDay", best_day)
                .set("streakDays", streak as i64)
                .set("lastMonthSalesPaise", last_month)
                .build(),
        )
        .set(
            "mapOrders",
            V::A(
                map_rows
                    .iter()
                    .map(|r| {
                        V::obj()
                            .set("id", cell(r, 0))
                            .set("number", cell(r, 1))
                            .set("city", cell(r, 2))
                            .set("stateCode", cell(r, 3))
                            .set("totalPaise", cell(r, 4))
                            .set("placedAt", cell(r, 5))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set("dispatch", dispatch)
        .set(
            "paymentMix",
            V::A(pay_counts.into_iter().map(|(l, c)| V::obj().set("label", l).set("count", c).build()).collect()),
        )
        .set(
            "statusMix",
            V::A(
                ["to_ship", "shipped", "delivered", "cancelled"]
                    .iter()
                    .map(|s| V::obj().set("status", *s).set("count", status_counts.get(s).copied().unwrap_or(0)).build())
                    .collect(),
            ),
        )
        .set("hoursHeatmap", V::A(heat.iter().map(|r| ints(r)).collect()))
        .build();
    let _ = hour_of.len() + today_start.hour() as usize;
    Ok(out)
}

pub async fn charts(ctx: &Ctx<'_>, i: In) -> R<V> {
    let range: i64 = match i.raw() {
        Value::Object(o) => match o.get("range") {
            None => 30,
            Some(Value::Number(n)) if [7.0, 30.0, 90.0].contains(&n.as_f64().unwrap_or(-1.0)) => n.as_f64().unwrap_or(30.0) as i64,
            Some(_) => return Err(bad_input("range")),
        },
        _ => return Err(bad_input("not an object")),
    };
    let rd = redis(ctx)?;
    let sid = ctx.scope.member.store_id.to_string();
    let tx = ctx.tx;
    let now = ms(Utc::now());
    let from = start_of_day(now, range - 1);
    let prev_from = start_of_day(now, range * 2 - 1);
    let nd = not_draft();
    let day = step_index(r#""order"."placed_at""#, prev_from, DAY_MS);
    let rows = tx
        .query(
            &format!(
                r#"select {day}, coalesce(sum({NEW_MONEY}), 0)::bigint, count(*) filter (where {COUNTS_AS_ORDER})::int from "order" where ({nd} and "order"."status" <> 'cancelled' and "order"."placed_at" >= $1) group by {day}"#
            ),
            &[&prev_from],
        )
        .await
        .map_err(db_err)?;
    let top = tx
        .query(
            &format!(
                r#"select q.*, q.u::float8, q.r::float8 from (select "variant"."product_id", "product"."title", sum({NET_UNITS}) as u, sum({LINE_NEW_MONEY}) as r from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" inner join "variant" on "variant"."id" = "order_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where ({nd} and "order"."status" <> 'cancelled' and {COUNTS_AS_ORDER} and "order"."placed_at" >= $1) group by "variant"."product_id", "product"."title" order by sum({LINE_NEW_MONEY}) desc limit 5) q"#
            ),
            &[&from],
        )
        .await
        .map_err(db_err)?;
    let r = range as usize;
    let days: Vec<String> = (0..range).map(|i| iso_day(from + Duration::milliseconds(i * DAY_MS))).collect();
    let prev_days: Vec<String> = (0..range).map(|i| iso_day(prev_from + Duration::milliseconds(i * DAY_MS))).collect();
    let mut sales = vec![0i64; r];
    let mut orders = vec![0i64; r];
    let mut prev_sales = vec![0i64; r];
    let mut has_prev = false;
    for row in &rows {
        let d = n0(row, 0);
        if d >= range && d < range * 2 {
            sales[(d - range) as usize] = n0(row, 1);
            orders[(d - range) as usize] = n0(row, 2);
        } else if d >= 0 && d < range {
            has_prev = true;
            prev_sales[d as usize] = n0(row, 1);
        }
    }
    let all_days: Vec<String> = prev_days.iter().chain(days.iter()).cloned().collect();
    let (per_day, _) = rd.daily(&sid, &all_days).await;
    let ids: Vec<String> = top.iter().map(|r| r.get::<_, uuid::Uuid>(0).to_string()).collect();
    let images = first_images(ctx, &ids).await?;
    Ok(V::obj()
        .set("range", range)
        .set("days", V::A(days.into_iter().map(V::S).collect()))
        .set("salesPaise", ints(&sales))
        .set("orders", ints(&orders))
        .set("previousSalesPaise", if has_prev { ints(&prev_sales) } else { V::Null })
        .set("visitors", ints(&per_day[r..]))
        .set("previousVisitors", ints(&per_day[..r]))
        .set(
            "topProducts",
            V::A(
                top.iter()
                    .zip(ids.iter())
                    .map(|(row, id)| {
                        V::obj()
                            .set("productId", id.clone())
                            .set("title", cell(row, 1))
                            .set("units", n0(row, 4))
                            .set("revenuePaise", n0(row, 5))
                            .set("imageUrl", V::from(images.get(id).cloned()))
                            .build()
                    })
                    .collect(),
            ),
        )
        .build())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn months_and_days() {
        let now = Utc.with_ymd_and_hms(2026, 12, 31, 20, 0, 0).unwrap(); // 1 Jan 01:30 IST
        assert_eq!(iso_day(start_of_month(now, 0)), "2027-01-01");
        assert_eq!(iso_day(start_of_month(now, -1)), "2026-12-01");
        assert_eq!(iso(&start_of_month(now, 0)), "2026-12-31T18:30:00.000Z");
    }

    #[test]
    fn apps_and_address() {
        assert_eq!(apps_installed(Some(&json!({ "installed": ["gst-invoices"] }))), vec!["gst-invoices"]);
        assert!(apps_installed(Some(&json!({ "installed": ["gst-invoices"], "settings": null }))).is_empty());
        assert!(apps_installed(Some(&json!({ "installed": [""] }))).is_empty());
        assert_eq!(dispatch_of(Some(&json!({ "city": " Delhi ", "state": "DL" }))), Some(("Delhi".into(), "DL".into())));
        assert_eq!(dispatch_of(Some(&json!({ "city": "Delhi", "pincode": "012345" }))), None);
        assert_eq!(dispatch_of(Some(&json!({ "city": "Delhi", "showInEmails": null }))), None);
        assert_eq!(dispatch_of(None), None);
    }
}
