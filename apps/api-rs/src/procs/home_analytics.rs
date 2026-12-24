//! `dashboard.analytics` (`homeAnalytics`, services/home-analytics.service.ts): every Home tile
//! metric for a date range, by hour (one day) or by day, with the comparison span. Sessions are
//! `countSessions` (core analytics-figures/sessions.ts); visitors are the Redis daily uniques.
//! SQL as Drizzle renders it (`tools/sqlof2.ts homeAnalytics`), constants inline.
use super::dashboard::{iso_day, ms, num, step_index, LINE_NEW_MONEY, NET_UNITS};
use super::home::ist;
use super::input::In;
use super::order_where::{not_test_order, COUNTS_AS_ORDER, NEW_MONEY};
use super::{bad_input, cell, db_err, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use chrono::{DateTime, Duration, NaiveDate, TimeZone, Utc};
use serde_json::Value;
use std::collections::HashMap;

const DAY_MS: i64 = 86_400_000;
const HOURS: usize = 24;
const MAX_DAYS: i64 = 366;
const ABANDONED_AFTER_MS: i64 = 60 * 60_000;
const METRICS: [&str; 15] = [
    "sales", "orders", "aov", "sessions", "visitors", "conversion", "returning", "gross", "refunds",
    "discounts", "gst", "codShare", "abandoned", "shipping", "topProducts",
];

#[derive(Clone)]
struct Window {
    from: DateTime<Utc>,
    to: DateTime<Utc>,
    days: Vec<String>,
}

/// `z.iso.date()`: `YYYY-MM-DD`, a real calendar day.
pub(super) fn iso_date(s: &str) -> Option<(i32, u32, u32)> {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    if !s.chars().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return None;
    }
    let (y, m, d) = (s[0..4].parse().ok()?, s[5..7].parse().ok()?, s[8..10].parse().ok()?);
    NaiveDate::from_ymd_opt(y, m, d)?;
    Some((y, m, d))
}

/// `dayStart(iso)`: IST midnight of `YYYY-MM-DD`; a day past the month's end rolls over like
/// `new Date('2027-02-29T00:00:00.000Z')` (1 March).
pub(super) fn day_start(y: i32, m: u32, d: u32) -> DateTime<Utc> {
    let first = NaiveDate::from_ymd_opt(y, m, 1).expect("month");
    let day = first + Duration::days(d as i64 - 1);
    ist().from_local_datetime(&day.and_hms_opt(0, 0, 0).expect("m")).single().expect("m").with_timezone(&Utc)
}

fn list_days(from: DateTime<Utc>, n: usize) -> Vec<String> {
    (0..n as i64).map(|i| iso_day(from + Duration::milliseconds(i * DAY_MS))).collect()
}

fn comparison(w: &Window, compare: &str) -> Window {
    if compare == "previous" {
        let span = w.to - w.from;
        let from = w.from - span;
        return Window { from, to: w.from, days: list_days(from, w.days.len()) };
    }
    let iso = iso_day(w.from);
    let (y, m, d) = (iso[0..4].parse::<i32>().expect("y") - 1, iso[5..7].parse().expect("m"), iso[8..10].parse().expect("d"));
    let from = day_start(y, m, d);
    Window { from, to: from + (w.to - w.from), days: list_days(from, w.days.len()) }
}

/// `pct`: a share as a percentage with one decimal, capped at 100.
fn pct(part: i64, whole: i64) -> f64 {
    if whole > 0 {
        ((part as f64 / whole as f64).min(1.0) * 1000.0 + 0.5).floor() / 10.0
    } else {
        0.0
    }
}

/// A metric's series: whole numbers, or one-decimal percentages.
#[derive(Clone)]
enum S {
    I(Vec<i64>),
    F(Vec<f64>),
}
impl S {
    fn v(&self) -> V {
        match self {
            S::I(x) => V::A(x.iter().map(|n| V::I(*n)).collect()),
            S::F(x) => V::A(x.iter().map(|n| V::F(*n)).collect()),
        }
    }
}

struct Fig {
    value: HashMap<&'static str, V>,
    series: HashMap<&'static str, S>,
}

async fn figures(ctx: &Ctx<'_>, w: &Window, hourly: bool, visitors_daily: &[i64]) -> R<Fig> {
    let tx = ctx.tx;
    let n = if hourly { HOURS } else { w.days.len() };
    // countSessions
    let fmt = if hourly { "'HH24'" } else { "'YYYY-MM-DD'" };
    let key = format!(r#"to_char("marketing_session"."started_at" at time zone 'Asia/Kolkata', {fmt})"#);
    let rows = tx
        .query(
            &format!(r#"select {key}, count(*) from "marketing_session" where ("marketing_session"."started_at" >= $1 and "marketing_session"."started_at" < $2) group by {key}"#),
            &[&w.from, &w.to],
        )
        .await
        .map_err(db_err)?;
    let by_key: HashMap<String, i64> = rows.iter().map(|r| (r.get::<_, String>(0), r.get::<_, i64>(1))).collect();
    let sessions: Vec<i64> = if hourly {
        (0..24).map(|h| by_key.get(&format!("{h:02}")).copied().unwrap_or(0)).collect()
    } else {
        let mut imported: HashMap<String, i64> = HashMap::new();
        if let (Some(first), Some(last)) = (w.days.first(), w.days.last()) {
            for r in tx
                .query(
                    r#"select "day"::text, "sessions" from "imported_traffic_day" where ("imported_traffic_day"."day" >= $1::text::date and "imported_traffic_day"."day" <= $2::text::date)"#,
                    &[first, last],
                )
                .await
                .map_err(db_err)?
            {
                imported.insert(r.get(0), num(&r, 1).unwrap_or(0));
            }
        }
        w.days.iter().map(|d| by_key.get(d).copied().unwrap_or(0) + imported.get(d).copied().unwrap_or(0)).collect()
    };

    // load
    let bucket = |col: &str| {
        if hourly {
            format!("extract(hour from {col} at time zone 'Asia/Kolkata')::int")
        } else {
            step_index(col, w.from, DAY_MS)
        }
    };
    let nt = not_test_order();
    let counted = format!(r#"("order"."status" <> 'draft' and "order"."status" <> 'cancelled' and {nt})"#);
    let in_window = format!(r#"({counted} and "order"."placed_at" >= $1 and "order"."placed_at" < $2)"#);
    let money = |c: &str| NEW_MONEY.replace(r#"then "order"."total_paise" else coalesce("order"."total_paise" - round("order"."total_paise"::numeric"#, &format!(r#"then "order"."{c}" else coalesce("order"."{c}" - round("order"."{c}"::numeric"#));
    let ob = bucket(r#""order"."placed_at""#);
    let orders = tx
        .query(
            &format!(
                r#"with "firsts" as (select "customer_id", date_trunc('milliseconds', min("placed_at")) as "first_at" from "order" where ({counted} and "order"."customer_id" in (select "customer_id" from "order" where {in_window})) group by "order"."customer_id")
                select {ob}, grouping({ob}), coalesce(sum({NEW_MONEY}), 0)::bigint, count(*) filter (where {COUNTS_AS_ORDER})::int,
                coalesce(sum({}), 0)::bigint, coalesce(sum({}), 0)::bigint, coalesce(sum({}), 0)::bigint, coalesce(sum("order"."tax_paise"), 0)::bigint,
                count(*) filter (where ("order"."payment_method" = 'cod' and {COUNTS_AS_ORDER}))::int,
                count(distinct "order"."customer_id") filter (where date_trunc('milliseconds', "order"."placed_at") > "first_at" and {COUNTS_AS_ORDER})::int
                from "order" left join "firsts" on "firsts"."customer_id" = "order"."customer_id" where {in_window} group by grouping sets (({ob}), ())"#,
                money("subtotal_paise"),
                money("discount_paise"),
                money("shipping_paise")
            ),
            &[&w.from, &w.to],
        )
        .await
        .map_err(db_err)?;
    let rb = bucket(r#""refund"."created_at""#);
    let refunds = tx
        .query(
            &format!(r#"select {rb}, coalesce(sum("refund"."amount_paise"), 0)::bigint from "refund" inner join "order" on "order"."id" = "refund"."order_id" where ({nt} and "refund"."status" in ('processed', 'manual') and "refund"."created_at" >= $1 and "refund"."created_at" < $2) group by {rb}"#),
            &[&w.from, &w.to],
        )
        .await
        .map_err(db_err)?;
    let cb = bucket(r#""cart"."updated_at""#);
    let quiet = ms(Utc::now()) - Duration::milliseconds(ABANDONED_AFTER_MS);
    let carts = tx
        .query(
            &format!(r#"select {cb}, count(*)::int from "cart" where ("cart"."status" <> 'converted' and ("cart"."email" is not null or "cart"."phone" is not null) and coalesce("cart"."email", '') not ilike '%@simulator.amazonses.com' and exists (select 1 from cart_line cl where cl.cart_id = cart.id) and "cart"."updated_at" >= $1 and "cart"."updated_at" < $2 and "cart"."updated_at" < $3) group by {cb}"#),
            &[&w.from, &w.to, &quiet],
        )
        .await
        .map_err(db_err)?;
    let lines = tx
        .query(
            &format!(r#"select {ob}, coalesce(sum({NET_UNITS}), 0)::bigint from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" inner join "variant" on "variant"."id" = "order_line"."variant_id" where ({in_window} and {COUNTS_AS_ORDER}) group by {ob}"#),
            &[&w.from, &w.to],
        )
        .await
        .map_err(db_err)?;
    let _ = LINE_NEW_MONEY;

    let mut s: HashMap<&'static str, Vec<i64>> = METRICS.iter().map(|m| (*m, vec![0i64; n])).collect();
    let mut cod = vec![0i64; n];
    let in_range = |b: Option<i64>| b.filter(|i| *i >= 0 && (*i as usize) < n).map(|i| i as usize);
    let mut returning_all = 0;
    for o in &orders {
        if num(o, 1) == Some(1) {
            returning_all = num(o, 9).unwrap_or(0);
            continue;
        }
        let Some(i) = in_range(num(o, 0)) else { continue };
        let g = |k: usize| num(o, k).unwrap_or(0);
        s.get_mut("sales").expect("m")[i] = g(2);
        s.get_mut("orders").expect("m")[i] = g(3);
        s.get_mut("gross").expect("m")[i] = g(4);
        s.get_mut("discounts").expect("m")[i] = g(5);
        s.get_mut("shipping").expect("m")[i] = g(6);
        s.get_mut("gst").expect("m")[i] = g(7);
        s.get_mut("returning").expect("m")[i] = g(9);
        cod[i] = g(8);
    }
    for r in &refunds {
        if let Some(i) = in_range(num(r, 0)) {
            s.get_mut("refunds").expect("m")[i] = num(r, 1).unwrap_or(0);
        }
    }
    for r in &carts {
        if let Some(i) = in_range(num(r, 0)) {
            s.get_mut("abandoned").expect("m")[i] = num(r, 1).unwrap_or(0);
        }
    }
    let mut units_all = 0;
    for r in &lines {
        units_all += num(r, 1).unwrap_or(0);
        if let Some(i) = in_range(num(r, 0)) {
            s.get_mut("topProducts").expect("m")[i] = num(r, 1).unwrap_or(0);
        }
    }
    let visitors_series: Vec<i64> =
        if hourly { vec![0; n] } else { (0..n).map(|i| visitors_daily.get(i).copied().unwrap_or(0)).collect() };
    s.insert("visitors", visitors_series);
    let total = |s: &HashMap<&str, Vec<i64>>, m: &str| s[m].iter().sum::<i64>();
    let visitors = if hourly { visitors_daily.first().copied().unwrap_or(0) } else { total(&s, "visitors") };
    s.insert("sessions", sessions);
    let sessions_total = total(&s, "sessions");
    let aov: Vec<i64> = s["sales"]
        .iter()
        .zip(s["orders"].iter())
        .map(|(sale, c)| if *c > 0 { (*sale as f64 / *c as f64 + 0.5).floor() as i64 } else { 0 })
        .collect();
    let cod_share: Vec<f64> = cod.iter().zip(s["orders"].iter()).map(|(c, o)| pct(*c, *o)).collect();
    let (mut o_so_far, mut s_so_far) = (0, 0);
    let conversion: Vec<f64> = s["orders"]
        .iter()
        .zip(s["sessions"].iter())
        .map(|(o, ses)| {
            if !hourly {
                return pct(*o, *ses);
            }
            o_so_far += o;
            s_so_far += ses;
            pct(o_so_far, s_so_far)
        })
        .collect();
    let order_count = total(&s, "orders");
    let sales = total(&s, "sales");
    let mut value: HashMap<&'static str, V> = HashMap::new();
    value.insert("sales", V::I(sales));
    value.insert("orders", V::I(order_count));
    value.insert("aov", V::I(if order_count > 0 { (sales as f64 / order_count as f64 + 0.5).floor() as i64 } else { 0 }));
    value.insert("sessions", V::I(sessions_total));
    value.insert("visitors", V::I(visitors));
    value.insert("conversion", V::F(pct(order_count, sessions_total)));
    value.insert("returning", V::I(returning_all));
    for m in ["gross", "refunds", "discounts", "gst", "abandoned", "shipping"] {
        value.insert(m, V::I(total(&s, m)));
    }
    value.insert("codShare", V::F(pct(cod.iter().sum(), order_count)));
    value.insert("topProducts", V::I(units_all));
    let mut series: HashMap<&'static str, S> = s.into_iter().map(|(k, v)| (k, S::I(v))).collect();
    series.insert("aov", S::I(aov));
    series.insert("codShare", S::F(cod_share));
    series.insert("conversion", S::F(conversion));
    Ok(Fig { value, series })
}

pub async fn analytics(ctx: &Ctx<'_>, i: In) -> R<V> {
    let Value::Object(o) = i.raw() else { return Err(bad_input("not an object")) };
    let date = |k: &str| match o.get(k) {
        Some(Value::String(s)) => iso_date(s).ok_or_else(|| bad_input(k)),
        _ => Err(bad_input(k)),
    };
    let (fy, fm, fd) = date("from")?;
    let (ty, tm, td) = date("to")?;
    let compare = match o.get("compare") {
        None => "previous".to_string(),
        Some(Value::String(c)) if ["previous", "year", "none"].contains(&c.as_str()) => c.clone(),
        Some(_) => return Err(bad_input("compare")),
    };
    let rd = ctx.redis.ok_or_else(|| Out::Fallback("no REDIS_URL (visitor counts)".into()))?;
    let sid = ctx.scope.member.store_id.to_string();
    let first = day_start(fy, fm, fd);
    let last = day_start(ty, tm, td);
    let span = (last - first).num_milliseconds().div_euclid(DAY_MS) + 1;
    let count = span.clamp(1, MAX_DAYS);
    let current = Window { from: first, to: first + Duration::milliseconds(count * DAY_MS), days: list_days(first, count as usize) };
    let hourly = count == 1;
    let before = if compare == "none" { None } else { Some(comparison(&current, &compare)) };
    let (v_now, _) = rd.daily(&sid, &current.days).await;
    let v_before = match &before {
        Some(b) => Some(rd.daily(&sid, &b.days).await.0),
        None => None,
    };
    let at = ms(Utc::now());
    let so_far = before.as_ref().filter(|_| current.to > at).map(|b| Window { to: b.from + (at - current.from), ..b.clone() });
    let now_f = figures(ctx, &current, hourly, &v_now).await?;
    let then_f = match (&before, &v_before) {
        (Some(b), Some(v)) => Some(figures(ctx, b, hourly, v).await?),
        _ => None,
    };
    let so_far_f = match (&so_far, &v_before) {
        (Some(b), Some(v)) => Some(figures(ctx, b, hourly, v).await?),
        _ => None,
    };
    let nt = not_test_order();
    let best = ctx
        .tx
        .query_opt(
            &format!(
                r#"select q.title, q.u::float8 from (select "product"."title", sum({NET_UNITS}) as u from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" inner join "variant" on "variant"."id" = "order_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where (("order"."status" <> 'draft' and "order"."status" <> 'cancelled' and {nt}) and {COUNTS_AS_ORDER} and "order"."placed_at" >= $1 and "order"."placed_at" < $2) group by "product"."title" order by sum({NET_UNITS}) desc limit 1) q"#
            ),
            &[&current.from, &current.to],
        )
        .await
        .map_err(db_err)?;
    let mut metrics = V::obj();
    for m in METRICS {
        let prev = so_far_f.as_ref().or(then_f.as_ref()).map(|f| f.value[m].clone()).unwrap_or(V::Null);
        metrics = metrics.set(
            m,
            V::obj()
                .set("value", now_f.value[m].clone())
                .set("previous", prev)
                .set("series", now_f.series[m].v())
                .set("previousSeries", then_f.as_ref().map(|f| f.series[m].v()).unwrap_or(V::Null))
                .build(),
        );
    }
    Ok(V::obj()
        .set(
            "labels",
            if hourly { V::A((0..HOURS).map(|h| V::S(h.to_string())).collect()) } else { V::A(current.days.iter().map(|d| V::S(d.clone())).collect()) },
        )
        .set("hourly", hourly)
        .set("metrics", metrics.build())
        .set(
            "topProduct",
            best.map(|r| V::obj().set("title", cell(&r, 0)).set("units", num(&r, 1).unwrap_or(0)).build()).unwrap_or(V::Null),
        )
        .build())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rpc::iso;

    #[test]
    fn dates_like_js() {
        assert!(iso_date("2026-02-29").is_none());
        assert!(iso_date("2028-02-29").is_some());
        assert!(iso_date("2026-1-01").is_none());
        assert_eq!(iso(&day_start(2027, 2, 29)), "2027-02-28T18:30:00.000Z");
        assert_eq!(pct(1, 3), 33.3);
        assert_eq!(pct(5, 3), 100.0);
    }
}
