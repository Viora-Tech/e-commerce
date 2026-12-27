//! `analytics.overview` (`analyticsOverview`, services/analytics.service.ts): KPI tiles, sales over
//! time, top products, states, payment methods, the funnel and the sales breakdown for one range.
//! SQL as Drizzle renders it (`tools/sqlcall.ts analytics.overview`), constants inline.
use super::dashboard::{first_images, iso_day};
use super::home::ist;
use super::home_analytics::{day_start, iso_date};
use super::{bad_input, query_c, query_one_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Datelike, Duration, NaiveDate, TimeZone, Utc};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

const DAY_MS: i64 = 86_400_000;
const MAX_CUSTOM_DAYS: i64 = 365;

const GROUPS: &str = r#"with "firsts" as (select "customer_id", date_trunc('milliseconds', min("placed_at")) as "first_at" from "order" where ((("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "order"."status" <> 'cancelled') and "order"."customer_id" in (select "customer_id" from "order" where (((("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "order"."status" <> 'cancelled') and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")) and "order"."placed_at" >= $1 and "order"."placed_at" < $2))) group by "order"."customer_id") select to_char("order"."placed_at" at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), "order"."payment_method", "order"."import_meta"->>'paymentMethod', ("order"."attribution"->>'channel') is not null, coalesce(date_trunc('milliseconds', "order"."placed_at") > "first_at", false), count(*)::int, coalesce(sum((case when "order"."carried_over_paise" is null then "order"."total_paise" else coalesce("order"."total_paise" - round("order"."total_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)), 0)::bigint from "order" left join "firsts" on "firsts"."customer_id" = "order"."customer_id" where (((("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "order"."status" <> 'cancelled') and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")) and "order"."placed_at" >= $1 and "order"."placed_at" < $2) group by to_char("order"."placed_at" at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), "order"."payment_method", "order"."import_meta"->>'paymentMethod', ("order"."attribution"->>'channel') is not null, coalesce(date_trunc('milliseconds', "order"."placed_at") > "first_at", false)"#;
const SESSIONS_BY_DAY: &str = r#"select to_char("started_at" at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), count(*) from "marketing_session" where ("marketing_session"."started_at" >= $1 and "marketing_session"."started_at" < $2) group by to_char("marketing_session"."started_at" at time zone 'Asia/Kolkata', 'YYYY-MM-DD')"#;
const SESSIONS_TOTAL: &str = r#"select count(*) from "marketing_session" where ("marketing_session"."started_at" >= $1 and "marketing_session"."started_at" < $2)"#;
const IMPORTED_BY_DAY: &str = r#"select "day", "sessions" from "imported_traffic_day" where ("imported_traffic_day"."day" >= $1 and "imported_traffic_day"."day" <= $2)"#;
const IMPORTED_TOTAL: &str = r#"select sum("sessions") from "imported_traffic_day" where ("imported_traffic_day"."day" >= $1 and "imported_traffic_day"."day" < $2)"#;
const IMPORTED_DAYS: &str = r#"select "day" from "imported_traffic_day" where ("imported_traffic_day"."day" >= $1 and "imported_traffic_day"."day" < $2)"#;
const BREAKDOWN: &str = r#"select coalesce(sum((case when "order"."carried_over_paise" is null then "order"."subtotal_paise" else coalesce("order"."subtotal_paise" - round("order"."subtotal_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)), 0)::bigint, coalesce(sum((case when "order"."carried_over_paise" is null then "order"."discount_paise" else coalesce("order"."discount_paise" - round("order"."discount_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)), 0)::bigint, coalesce(sum((case when "order"."carried_over_paise" is null then "order"."shipping_paise" else coalesce("order"."shipping_paise" - round("order"."shipping_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)), 0)::bigint, coalesce(sum("tax_paise"), 0)::bigint from "order" where (("order"."status" <> 'draft' and "order"."status" <> 'cancelled' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "order"."placed_at" >= $1 and "order"."placed_at" < $2)"#;
const TOP_PRODUCTS: &str = r#"select "variant"."product_id", "product"."title", sum(("order_line"."quantity" - least((select coalesce(sum("return_request_line"."quantity"), 0)   from "return_request_line" join "return_request" on "return_request"."id" = "return_request_line"."return_request_id"   where "return_request_line"."order_line_id" = "order_line"."id"     and "return_request"."status" not in ('rejected', 'cancelled')     and ("return_request"."kind" <> 'warranty' or "return_request"."resolution" in ('refund', 'store_credit', 'exchange'))), "order_line"."quantity")))::text, sum((case when "order"."carried_over_paise" is null then ("order_line"."quantity" * "order_line"."unit_price_paise") else coalesce(("order_line"."quantity" * "order_line"."unit_price_paise") - round(("order_line"."quantity" * "order_line"."unit_price_paise")::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)) from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" inner join "variant" on "variant"."id" = "order_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where (((("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "order"."status" <> 'cancelled') and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")) and "order"."placed_at" >= $1 and "order"."placed_at" < $2) group by "variant"."product_id", "product"."title" order by sum((case when "order"."carried_over_paise" is null then ("order_line"."quantity" * "order_line"."unit_price_paise") else coalesce(("order_line"."quantity" * "order_line"."unit_price_paise") - round(("order_line"."quantity" * "order_line"."unit_price_paise")::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)) desc limit 8"#;
const STATES: &str = r#"select "address"."state_code", count(*), sum((case when "order"."carried_over_paise" is null then "order"."total_paise" else coalesce("order"."total_paise" - round("order"."total_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)) from "order" inner join "address" on "address"."id" = "order"."shipping_address_id" where (((("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "order"."status" <> 'cancelled') and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")) and "order"."placed_at" >= $1 and "order"."placed_at" < $2) group by "address"."state_code" order by sum((case when "order"."carried_over_paise" is null then "order"."total_paise" else coalesce("order"."total_paise" - round("order"."total_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)) desc limit 8"#;
const CARTS: &str = r#"select count(*) from "cart" where ("cart"."created_at" >= $1 and "cart"."created_at" < $2)"#;
const CHECKOUTS: &str = r#"select count(*) from "cart" where ("cart"."created_at" >= $1 and "cart"."created_at" < $2 and "cart"."email" is not null)"#;
const REFUNDS: &str = r#"select coalesce(sum("refund"."amount_paise"), 0)::bigint from "refund" inner join "order" on "order"."id" = "refund"."order_id" where (("order"."status" <> 'draft' and "order"."status" <> 'cancelled' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "refund"."status" in ('processed', 'manual') and "refund"."created_at" >= $1 and "refund"."created_at" < $2)"#;

pub(super) struct Range {
    pub(super) key: String,
    pub(super) from: DateTime<Utc>,
    pub(super) to: DateTime<Utc>,
    pub(super) prev_from: DateTime<Utc>,
    pub(super) prev_to: DateTime<Utc>,
    pub(super) days: Vec<String>,
}

/// A JS number: integral values print as integers.
fn n(x: f64) -> V {
    if x.is_finite() && x.fract() == 0.0 && x.abs() < 9_007_199_254_740_992.0 {
        V::I(x as i64)
    } else {
        V::F(x)
    }
}

fn ist_midnight(at: DateTime<Utc>, days_ago: i64) -> DateTime<Utc> {
    let wall = at.with_timezone(&ist()).date_naive() - Duration::days(days_ago);
    ist().from_local_datetime(&wall.and_hms_opt(0, 0, 0).expect("m")).single().expect("m").with_timezone(&Utc)
}

pub(super) fn list_days(from: DateTime<Utc>, count: i64) -> Vec<String> {
    (0..count).map(|i| iso_day(from + Duration::milliseconds(i * DAY_MS))).collect()
}

/// `resolveRange` (`resolveSpan` + `withCompare`).
pub(super) fn resolve(key: &str, from: Option<(i32, u32, u32)>, to: Option<(i32, u32, u32)>, compare: Option<&str>, now: DateTime<Utc>) -> Range {
    let mut r = match (key, from, to) {
        ("custom", Some(f), Some(t)) => {
            let first = day_start(f.0, f.1, f.2);
            let last = day_start(t.0, t.1, t.2);
            let span = (last - first).num_milliseconds().div_euclid(DAY_MS) + 1;
            let count = span.clamp(1, MAX_CUSTOM_DAYS);
            Range {
                key: "custom".into(),
                from: first,
                to: first + Duration::milliseconds(count * DAY_MS),
                prev_from: first - Duration::milliseconds(count * DAY_MS),
                prev_to: first,
                days: list_days(first, count),
            }
        }
        _ => {
            let key = if key == "custom" { "30d" } else { key };
            let count = match key {
                "today" => 1,
                "7d" => 7,
                "90d" => 90,
                _ => 30,
            };
            let from = ist_midnight(now, count - 1);
            Range {
                key: key.into(),
                from,
                to: ist_midnight(now, 0) + Duration::milliseconds(DAY_MS),
                prev_from: from - Duration::milliseconds(count * DAY_MS),
                prev_to: from,
                days: list_days(from, count),
            }
        }
    };
    if compare == Some("year") {
        let iso = iso_day(r.from);
        let (y, m, d) = iso_date(&iso).expect("iso");
        let d = if m == 2 && d == 29 { 28 } else { d };
        let pf = day_start(y - 1, m, d);
        r.prev_to = pf + (r.to - r.from);
        r.prev_from = pf;
    }
    r
}

struct Group {
    day: String,
    method: Option<String>,
    imported: Option<String>,
    tracked: bool,
    returning: bool,
    orders: i64,
    paise: i64,
}

async fn groups(ctx: &Ctx<'_>, from: DateTime<Utc>, to: DateTime<Utc>) -> R<Vec<Group>> {
    Ok(query_c(ctx, GROUPS, &[&from, &to])
        .await?
        .iter()
        .map(|r| Group {
            day: r.get(0),
            method: r.get(1),
            imported: r.get(2),
            tracked: r.get(3),
            returning: r.get(4),
            orders: r.get::<_, i32>(5) as i64,
            paise: r.get(6),
        })
        .collect())
}

fn by_day(gs: &[Group], days: &[String], pick: impl Fn(&Group) -> i64, keep: impl Fn(&Group) -> bool) -> Vec<i64> {
    let index: HashMap<&str, usize> = days.iter().enumerate().map(|(i, d)| (d.as_str(), i)).collect();
    let mut out = vec![0; days.len()];
    for g in gs {
        if let Some(&i) = index.get(g.day.as_str()) {
            if keep(g) {
                out[i] += pick(g);
            }
        }
    }
    out
}

/// `importedMethod(gateways)`: an imported order's payment method from its gateway names.
pub(super) fn imported_method(gateways: Option<&str>) -> Option<String> {
    let g0 = gateways?;
    let first = super::dashboard::js_trim(g0.split(',').next().unwrap_or(""));
    if first.is_empty() {
        return None;
    }
    let g = g0.to_lowercase();
    let re_cod = regex::Regex::new(r"cash on delivery|\bcod\b").expect("re");
    let re_manual = regex::Regex::new(r"\bupi\b|bank deposit|manual").expect("re");
    Some(
        if g.contains("razorpay") {
            "razorpay"
        } else if g.contains("cashfree") {
            "cashfree"
        } else if g.contains("decentro") {
            "decentro"
        } else if re_cod.is_match(&g) {
            "cod"
        } else if g.contains("gift_card") || g.contains("gift card") {
            "gift_card"
        } else if re_manual.is_match(&g) {
            "manual"
        } else {
            first
        }
        .to_string(),
    )
}

fn delta(c: f64, p: f64) -> V {
    if p == 0.0 {
        return if c == 0.0 { V::I(0) } else { V::Null };
    }
    n((c - p) / p)
}
fn conversion(o: i64, s: i64) -> f64 {
    if s > 0 { (o as f64 / s as f64).min(1.0) } else { 0.0 }
}
fn aov(r: i64, o: i64) -> f64 {
    if o > 0 { (r as f64 / o as f64 + 0.5).floor() } else { 0.0 }
}
fn rate(a: i64, b: i64) -> f64 {
    if b > 0 { a as f64 / b as f64 } else { 0.0 }
}

fn kpi(id: &str, value: f64, previous: f64, series: Vec<f64>) -> V {
    V::obj()
        .set("id", V::S(id.into()))
        .set("value", n(value))
        .set("previous", n(previous))
        .set("delta", delta(value, previous))
        .set("series", V::A(series.into_iter().map(n).collect()))
        .build()
}

fn date_of(iso: &str) -> NaiveDate {
    let (y, m, d) = iso_date(iso).expect("iso");
    NaiveDate::from_ymd_opt(y, m, d).expect("date")
}

async fn imported_days(ctx: &Ctx<'_>, from: DateTime<Utc>, to: DateTime<Utc>) -> R<HashSet<String>> {
    let (a, b) = (date_of(&iso_day(from)), date_of(&iso_day(to)));
    Ok(query_c(ctx, IMPORTED_DAYS, &[&a, &b]).await?.iter().map(|r| r.get::<_, NaiveDate>(0).to_string()).collect())
}

async fn breakdown(ctx: &Ctx<'_>, from: DateTime<Utc>, to: DateTime<Utc>) -> R<V> {
    let p = query_one_c(ctx, BREAKDOWN, &[&from, &to]).await?;
    let returns: i64 = query_one_c(ctx, REFUNDS, &[&from, &to]).await?.get(0);
    let (gross, disc, ship, tax): (i64, i64, i64, i64) = (p.get(0), p.get(1), p.get(2), p.get(3));
    let net = gross - disc - returns;
    let line = |k: &str, paise: i64, sub: bool| V::obj().set("key", V::S(k.into())).set("paise", V::I(paise)).set("subtotal", V::Bool(sub)).build();
    Ok(V::A(vec![
        line("gross", gross, false),
        line("discounts", -disc, false),
        line("returns", -returns, false),
        line("net", net, true),
        line("shipping", ship, false),
        line("tax", tax, false),
        line("total", net + ship, true),
    ]))
}

type RangeIn = (String, Option<(i32, u32, u32)>, Option<(i32, u32, u32)>, Option<String>);

/// The routers' `range` input (`rangeInput.default({ key: '30d' })`).
pub(super) fn parse_range(o: &serde_json::Map<String, Value>) -> R<RangeIn> {
    Ok(match o.get("range") {
        None => ("30d".to_string(), None, None, None),
        Some(Value::Object(r)) => {
            let key = match r.get("key") {
                None => "30d".to_string(),
                Some(Value::String(k)) if ["today", "7d", "30d", "90d", "custom"].contains(&k.as_str()) => k.clone(),
                Some(_) => return Err(bad_input("range.key")),
            };
            let day = |k: &str| match r.get(k) {
                None => Ok(None),
                Some(Value::String(s)) => iso_date(s).map(Some).ok_or_else(|| bad_input(k)),
                Some(_) => Err(bad_input(k)),
            };
            let compare = match r.get("compare") {
                None => None,
                Some(Value::String(c)) if ["previous", "year", "none"].contains(&c.as_str()) => Some(c.clone()),
                Some(_) => return Err(bad_input("range.compare")),
            };
            (key, day("from")?, day("to")?, compare)
        }
        Some(_) => return Err(bad_input("range")),
    })
}

/// `analytics.overview`.
pub async fn overview(ctx: &Ctx<'_>, i: In) -> R<V> {
    let Value::Object(o) = i.raw() else { return Err(bad_input("not an object")) };
    let (key, from, to, compare) = parse_range(o)?;
    let now = Utc::now();
    let r = resolve(&key, from, to, compare.as_deref(), now);
    if r.from.year() < 1000 || r.prev_from.year() < 1000 {
        return Err(bad_input("range before year 1000"));
    }
    let current = groups(ctx, r.from, r.to).await?;
    let previous = groups(ctx, r.prev_from, r.prev_to).await?;

    // countSessions(range, false) + totalSessions(previous).
    let by_key: HashMap<String, i64> = query_c(ctx, SESSIONS_BY_DAY, &[&r.from, &r.to]).await?.iter().map(|x| (x.get(0), x.get(1))).collect();
    let (first, last) = (date_of(&r.days[0]), date_of(r.days.last().expect("days")));
    let imported: HashMap<String, i64> = query_c(ctx, IMPORTED_BY_DAY, &[&first, &last])
        .await?
        .iter()
        .map(|x| (x.get::<_, NaiveDate>(0).to_string(), x.get::<_, i32>(1) as i64))
        .collect();
    let sessions_per_day: Vec<i64> = r.days.iter().map(|d| by_key.get(d).copied().unwrap_or(0) + imported.get(d).copied().unwrap_or(0)).collect();
    let prev_count: i64 = query_one_c(ctx, SESSIONS_TOTAL, &[&r.prev_from, &r.prev_to]).await?.get(0);
    let (pa, pb) = (date_of(&iso_day(r.prev_from)), date_of(&iso_day(r.prev_to)));
    let prev_imported: Option<i64> = query_one_c(ctx, IMPORTED_TOTAL, &[&pa, &pb]).await?.get(0);
    let sessions_prev = prev_count + prev_imported.unwrap_or(0);

    let total = |gs: &[Group], f: &dyn Fn(&Group) -> i64| gs.iter().map(f).sum::<i64>();
    let orders_now = total(&current, &|g| g.orders);
    let orders_prev = total(&previous, &|g| g.orders);
    let revenue = total(&current, &|g| g.paise);
    let revenue_prev = total(&previous, &|g| g.paise);
    let returning_now = total(&current, &|g| if g.returning { g.orders } else { 0 });
    let returning_prev = total(&previous, &|g| if g.returning { g.orders } else { 0 });
    let session_total: i64 = sessions_per_day.iter().sum();
    let revenue_by_day = by_day(&current, &r.days, |g| g.paise, |_| true);
    let orders_by_day = by_day(&current, &r.days, |g| g.orders, |_| true);
    let imp_now = imported_days(ctx, r.from, r.to).await?;
    let imp_prev = imported_days(ctx, r.prev_from, r.prev_to).await?;
    let tracked_now = total(&current, &|g| if g.tracked || imp_now.contains(&g.day) { g.orders } else { 0 });
    let tracked_prev = total(&previous, &|g| if g.tracked || imp_prev.contains(&g.day) { g.orders } else { 0 });
    let tracked_by_day = by_day(&current, &r.days, |g| g.orders, |g| g.tracked || imp_now.contains(&g.day));
    let returning_by_day = by_day(&current, &r.days, |g| g.orders, |g| g.returning);
    let f = |v: &[i64]| v.iter().map(|x| *x as f64).collect::<Vec<f64>>();

    let kpis = vec![
        kpi("sessions", session_total as f64, sessions_prev as f64, f(&sessions_per_day)),
        kpi("revenue", revenue as f64, revenue_prev as f64, f(&revenue_by_day)),
        kpi("orders", orders_now as f64, orders_prev as f64, f(&orders_by_day)),
        kpi(
            "conversion",
            conversion(tracked_now, session_total),
            conversion(tracked_prev, sessions_prev),
            tracked_by_day.iter().enumerate().map(|(i, o)| conversion(*o, sessions_per_day[i])).collect(),
        ),
        kpi(
            "aov",
            aov(revenue, orders_now),
            aov(revenue_prev, orders_prev),
            revenue_by_day.iter().enumerate().map(|(i, x)| aov(*x, orders_by_day[i])).collect(),
        ),
        kpi(
            "returning",
            rate(returning_now, orders_now),
            rate(returning_prev, orders_prev),
            returning_by_day.iter().enumerate().map(|(i, x)| rate(*x, orders_by_day[i])).collect(),
        ),
    ];

    let top = query_c(ctx, TOP_PRODUCTS, &[&r.from, &r.to]).await?;
    let states = query_c(ctx, STATES, &[&r.from, &r.to]).await?;
    let carts: i64 = query_one_c(ctx, CARTS, &[&r.from, &r.to]).await?.get(0);
    let checkouts: i64 = query_one_c(ctx, CHECKOUTS, &[&r.from, &r.to]).await?.get(0);
    let bd_now = breakdown(ctx, r.from, r.to).await?;
    let bd_prev = breakdown(ctx, r.prev_from, r.prev_to).await?;
    let ids: Vec<String> = top.iter().map(|x| x.get::<_, uuid::Uuid>(0).to_string()).collect();
    let images = first_images(ctx, &ids).await?;

    let mut by_method: Vec<(String, i64, i64)> = vec![];
    for g in &current {
        let key = g.method.clone().or_else(|| imported_method(g.imported.as_deref())).unwrap_or_else(|| "unknown".into());
        match by_method.iter_mut().find(|e| e.0 == key) {
            Some(e) => {
                e.1 += g.orders;
                e.2 += g.paise;
            }
            None => by_method.push((key, g.orders, g.paise)),
        }
    }
    by_method.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| crate::collate::locale_cmp(&a.0, &b.0)));

    let points_day: Vec<V> = r.days.iter().zip(&revenue_by_day).map(|(d, v)| V::obj().set("label", V::S(d.clone())).set("value", V::I(*v)).build()).collect();
    let mut week = vec![];
    for (c, chunk) in r.days.chunks(7).enumerate() {
        let v: i64 = revenue_by_day[c * 7..c * 7 + chunk.len()].iter().sum();
        week.push(V::obj().set("label", V::S(chunk[0].clone())).set("value", V::I(v)).build());
    }
    let share = |v: i64| n(if revenue > 0 { v as f64 / revenue as f64 } else { 0.0 });
    let funnel_steps = [("sessions", session_total), ("carts", carts), ("checkouts", checkouts), ("orders", tracked_now)];
    let top_v = funnel_steps.iter().map(|s| s.1).max().unwrap_or(0);
    let funnel: Vec<V> = funnel_steps
        .iter()
        .enumerate()
        .map(|(i, (id, v))| {
            let before = if i == 0 { None } else { Some(funnel_steps[i - 1].1) };
            let step = match before {
                None => V::Null,
                Some(b) if b > 0 && *v <= b => n(*v as f64 / b as f64),
                Some(_) => V::Null,
            };
            V::obj()
                .set("id", V::S((*id).into()))
                .set("value", V::I(*v))
                .set("share", n(if top_v > 0 { *v as f64 / top_v as f64 } else { 0.0 }))
                .set("stepRate", step)
                .build()
        })
        .collect();

    Ok(V::obj()
        .set(
            "range",
            V::obj()
                .set("key", V::S(r.key.clone()))
                .set("from", V::S(r.days[0].clone()))
                .set("to", V::S(r.days.last().expect("days").clone()))
                .set("days", V::A(r.days.iter().map(|d| V::S(d.clone())).collect()))
                .build(),
        )
        .set("kpis", V::A(kpis))
        .set("salesOverTime", V::obj().set("day", V::A(points_day)).set("week", V::A(week)).build())
        .set(
            "topProducts",
            V::A(
                top.iter()
                    .map(|x| {
                        let id: uuid::Uuid = x.get(0);
                        let units: String = x.get(2);
                        V::obj()
                            .set("productId", V::S(id.to_string()))
                            .set("title", V::S(x.get(1)))
                            .set("units", n(units.parse::<f64>().unwrap_or(f64::NAN)))
                            .set("revenuePaise", V::I(x.get(3)))
                            .set("imageUrl", images.get(&id.to_string()).map(|u| V::S(u.clone())).unwrap_or(V::Null))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set(
            "salesByState",
            V::A(
                states
                    .iter()
                    .map(|x| {
                        let paise: i64 = x.get(2);
                        V::obj()
                            .set("stateCode", x.get::<_, Option<String>>(0).map(V::S).unwrap_or(V::Null))
                            .set("orders", V::I(x.get(1)))
                            .set("revenuePaise", V::I(paise))
                            .set("share", share(paise))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set(
            "paymentMethods",
            V::A(
                by_method
                    .iter()
                    .map(|(m, o, p)| V::obj().set("method", V::S(m.clone())).set("orders", V::I(*o)).set("revenuePaise", V::I(*p)).set("share", share(*p)).build())
                    .collect(),
            ),
        )
        .set(
            "channels",
            V::A(vec![V::obj()
                .set("channel", V::S("online".into()))
                .set("orders", V::I(orders_now))
                .set("revenuePaise", V::I(revenue))
                .set("share", V::I(if revenue > 0 { 1 } else { 0 }))
                .build()]),
        )
        .set("funnel", V::A(funnel))
        .set("salesBreakdown", V::obj().set("current", bd_now).set("previous", bd_prev).build())
        .build())
}
