//! Ask AI read tools, part A (helper A): `salesSummary`, `topProducts`, `pendingOrders`,
//! `abandonedCheckouts` (services/ai/store-tools.ts), `orderRates` (rate-tools.ts),
//! `stockSummary`, `lowStock`, `slowMovers` (stock-tools.ts) and `analyticsQuery`
//! (query-tool.ts, over `analytics_query::ask_ai_query`), with the helpers they share:
//! `resolvePeriod` / `spanText` (periods.ts), `changeText` / `rateText` (answer-words.ts), the
//! series and query helpers of answer-table.ts, and the SQL of sales-definition.ts, core
//! `newMoney` / `countsAsOrder` / `notTestOrder` / `RETURNED_UNITS` / `NET_UNITS`,
//! `viewFilter('unfulfilled')`, `sellableStock` and `abandonedStats`.
//!
//! Only INR stores on India time reach the tools (askai.rs), so periods are worked out in IST
//! (fixed +05:30) and money is whole rupees. Times are cut to milliseconds, like a JS `Date`.
use super::askai_kit::{
    answer_table, day, day_key, day_with_year, fact, money, money_f, num, num_f, safe_title, Cell, ToolEnv,
};
use super::dashboard::{ms, LINE_NEW_MONEY, NET_UNITS, SELLABLE_STOCK};
use super::order_where::{not_test_order, view_filter, COUNTS_AS_ORDER, PAYMENT_NOT_FINISHED};
use super::{query_c, query_one_c, query_opt_c, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;

const DAY_MS: i64 = 86_400_000;
const IST_MS: i64 = 330 * 60_000;

/// Runs one of this file's tools; None when `name` is not one of them.
pub async fn run(name: &str, ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> Option<R<Value>> {
    Some(match name {
        "salesSummary" => sales_summary(ctx, env, input).await,
        "topProducts" => top_products(ctx, env, input).await,
        "pendingOrders" => pending_orders(ctx, env, input).await,
        "abandonedCheckouts" => abandoned_checkouts(ctx, env, input).await,
        "orderRates" => order_rates(ctx, env, input).await,
        "stockSummary" => stock_summary(ctx, env).await,
        "lowStock" => low_stock(ctx, env, input).await,
        "slowMovers" => slow_movers(ctx, env, input).await,
        "analyticsQuery" => analytics_query(ctx, env, input).await,
        _ => return None,
    })
}

fn fallback(why: &str) -> Out {
    Out::Fallback(format!("askai read: {why}"))
}

/// A whole-number input (zod `.int()` already checked it); `default` when absent.
fn int_in(input: &Value, key: &str, default: i64) -> i64 {
    match &input[key] {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64)).unwrap_or(default),
        _ => default,
    }
}

fn str_in<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input[key].as_str()
}

// ---- numbers -------------------------------------------------------------------------------------

/// JS `Math.round` (halves towards +∞).
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// JS `x.toFixed(d)`: the exact decimal value, halves rounded up (away from zero).
fn to_fixed(x: f64, d: usize) -> String {
    if !x.is_finite() || x.abs() >= 1e21 {
        return format!("{x}");
    }
    let neg = x < 0.0;
    let s = format!("{:.1100}", x.abs());
    let (int, frac) = s.split_once('.').unwrap_or((s.as_str(), ""));
    let mut digits: Vec<u8> = int.bytes().chain(frac.bytes().take(d)).collect();
    if frac.as_bytes().get(d).is_some_and(|c| *c >= b'5') {
        let mut i = digits.len();
        loop {
            if i == 0 {
                digits.insert(0, b'1');
                break;
            }
            i -= 1;
            if digits[i] == b'9' {
                digits[i] = b'0';
            } else {
                digits[i] += 1;
                break;
            }
        }
    }
    let mut out = String::from_utf8(digits).unwrap_or_default();
    if d > 0 {
        out.insert(out.len() - d, '.');
    }
    if neg {
        format!("-{out}")
    } else {
        out
    }
}

/// `x.toFixed(1).replace(/\.0$/, '')`.
fn fixed1_trim(x: f64) -> String {
    let s = to_fixed(x, 1);
    match s.strip_suffix(".0") {
        Some(t) => t.to_string(),
        None => s,
    }
}

/// `changeText(now, before, format)`.
fn change_text(now: i64, before: i64, format: impl Fn(i64) -> String) -> String {
    let diff = now - before;
    if diff == 0 {
        return "no change".into();
    }
    let word = if diff > 0 { "up" } else { "down" };
    let amount = format(diff.abs());
    if before <= 0 {
        return format!("{word} {amount} (nothing the time before)");
    }
    let pct = js_round(diff.abs() as f64 / before as f64 * 100.0);
    if pct == 0.0 {
        format!("{word} {amount} (under 1%)")
    } else {
        format!("{word} {amount} ({pct:.0}%)")
    }
}

/// `rateText(part, whole, of)`.
fn rate_text(part: i64, whole: i64, of: &str) -> String {
    if whole <= 0 {
        return format!("none (no {})", if of.is_empty() { "orders" } else { of });
    }
    let pct = part as f64 / whole as f64 * 100.0;
    let shown = if pct == 0.0 {
        "0".to_string()
    } else if pct < 0.1 {
        "under 0.1".to_string()
    } else {
        fixed1_trim(pct)
    };
    let of_text = if of.is_empty() { String::new() } else { format!(" {of}") };
    format!("{shown}% ({} of {}{of_text})", num(part), num(whole))
}

// ---- periods (periods.ts, India time) ------------------------------------------------------------

fn at(ms_: i64) -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp_millis(ms_).unwrap_or_default()
}

/// The IST calendar date of an instant.
fn wall(ms_: i64) -> NaiveDate {
    at(ms_ + IST_MS).date_naive()
}

fn date_ms(d: NaiveDate) -> i64 {
    d.and_hms_opt(0, 0, 0).map(|t| t.and_utc().timestamp_millis()).unwrap_or(0)
}

/// `startOfDay(now, tz, days)`.
fn start_of_day(now: i64, days: i64) -> i64 {
    date_ms(wall(now)) + days * DAY_MS - IST_MS
}

/// `startOfMonth(now, tz, months)`.
fn start_of_month(now: i64, months: i64) -> i64 {
    let w = wall(now);
    let total = w.year() as i64 * 12 + w.month0() as i64 + months;
    let d = NaiveDate::from_ymd_opt(total.div_euclid(12) as i32, total.rem_euclid(12) as u32 + 1, 1).unwrap_or(w);
    date_ms(d) - IST_MS
}

/// `dayStart('YYYY-MM-DD', tz)`.
fn day_start(key: &str) -> Option<i64> {
    let d = NaiveDate::parse_from_str(key, "%Y-%m-%d").ok()?;
    if d.format("%Y-%m-%d").to_string() != key {
        return None;
    }
    Some(date_ms(d) - IST_MS)
}

fn key_of(ms_: i64) -> String {
    day_key(at(ms_))
}

/// `spanText(from, to, tz, now)`: "5 Dec", "1–30 Nov", "28 Nov – 5 Dec"; the year only when not this one.
fn span_text(from: i64, to: i64, now: i64) -> String {
    let last = (to - 1).max(from);
    let a = key_of(from);
    let b = key_of(last);
    let this_year = key_of(now)[..4].to_string();
    let with_year = a[..4] != this_year || b[..4] != this_year;
    let fmt = |m: i64| if with_year { day_with_year(at(m)) } else { day(at(m)) };
    if a == b {
        return fmt(from);
    }
    if a[..7] == b[..7] {
        let first: u32 = a[8..10].parse().unwrap_or(0);
        return format!("{first}–{}", fmt(last));
    }
    format!("{} – {}", fmt(from), fmt(last))
}

struct Period {
    from: i64,
    to: i64,
    prev_from: i64,
    prev_to: i64,
    label: String,
    prev_label: String,
    running: bool,
}

/// `resolvePeriod(input, now, tz)`; `default_days` / `default_period` are the tool's `periodInput` defaults.
fn resolve_period(input: &Value, now: i64, default_days: i64, default_period: &str) -> R<Period> {
    let period = str_in(input, "period").unwrap_or(default_period);
    let days_in = int_in(input, "days", default_days);
    let today = start_of_day(now, 0);
    let weekday = wall(now).weekday().num_days_from_monday() as i64;
    let elapsed = |from: i64| (now - from).max(0);
    let same = |start: i64, el: i64, cap: i64| (start + el).min(cap);
    let mut to = now;
    let mut running = false;
    let from: i64;
    let prev_from: i64;
    let prev_to: i64;
    let name: String;
    let prev_name: String;
    match period {
        "today" => {
            from = today;
            prev_from = start_of_day(now, -1);
            prev_to = same(prev_from, elapsed(from), from);
            name = "today".into();
            prev_name = "yesterday up to the same time".into();
            running = true;
        }
        "yesterday" => {
            from = start_of_day(now, -1);
            to = today;
            prev_from = start_of_day(now, -2);
            prev_to = from;
            name = "yesterday".into();
            prev_name = "the day before".into();
        }
        "this_week" => {
            from = start_of_day(now, -weekday);
            prev_from = start_of_day(now, -weekday - 7);
            prev_to = same(prev_from, elapsed(from), from);
            name = "this week so far".into();
            prev_name = "the same days last week".into();
            running = true;
        }
        "last_week" => {
            from = start_of_day(now, -weekday - 7);
            to = start_of_day(now, -weekday);
            prev_from = start_of_day(now, -weekday - 14);
            prev_to = from;
            name = "last week".into();
            prev_name = "the week before".into();
        }
        "this_month" => {
            from = start_of_month(now, 0);
            prev_from = start_of_month(now, -1);
            prev_to = same(prev_from, elapsed(from), from);
            name = "this month so far".into();
            prev_name = "the same days last month".into();
            running = true;
        }
        "last_month" => {
            from = start_of_month(now, -1);
            to = start_of_month(now, 0);
            prev_from = start_of_month(now, -2);
            prev_to = from;
            name = "last month".into();
            prev_name = "the month before".into();
        }
        "this_year" => {
            let month = wall(now).month() as i64;
            from = start_of_month(now, -(month - 1));
            prev_from = start_of_month(now, -(month - 1) - 12);
            prev_to = same(prev_from, elapsed(from), from);
            name = "this year so far".into();
            prev_name = "the same days last year".into();
            running = true;
        }
        _ => {
            let custom = match (period, str_in(input, "from"), str_in(input, "to")) {
                ("custom", Some(a), Some(b)) if !a.is_empty() && !b.is_empty() && a <= b => Some((a, b)),
                _ => None,
            };
            if let Some((a, b)) = custom {
                let fa = day_start(a).ok_or_else(|| fallback("custom from date"))?;
                let fb = day_start(b).ok_or_else(|| fallback("custom to date"))?;
                from = fa;
                to = (fb + DAY_MS).min(now);
                name = "the chosen dates".into();
            } else {
                from = start_of_day(now, -(days_in - 1));
                name = if days_in == 1 { "today".into() } else { format!("the last {days_in} days") };
                running = true;
            }
            let length = (to - from).max(0);
            prev_from = from - length;
            prev_to = from;
            let days = (js_round(length as f64 / DAY_MS as f64) as i64).max(1);
            prev_name = if days == 1 { "the day before".into() } else { format!("the {days} days before") };
        }
    }
    Ok(Period {
        from,
        to,
        prev_from,
        prev_to,
        label: format!("{name} ({})", span_text(from, to, now)),
        prev_label: format!("{prev_name} ({})", span_text(prev_from, prev_to, now)),
        running,
    })
}

// ---- answer-table.ts helpers -----------------------------------------------------------------------

const DAILY_MAX_DAYS: usize = 62;

/// `windowDays(from, to)`: the IST days a window covers (`to` exclusive).
fn window_days(from: i64, to: i64) -> (String, String) {
    (key_of(from), key_of((to - 1).max(from)))
}

/// `daysFrom(from, to)`: every day, both included, at most 400.
fn days_from(from: &str, to: &str) -> Vec<String> {
    let mut out = Vec::new();
    let (Ok(mut d), Ok(end)) = (NaiveDate::parse_from_str(from, "%Y-%m-%d"), NaiveDate::parse_from_str(to, "%Y-%m-%d")) else {
        return out;
    };
    while d <= end && out.len() < 400 {
        out.push(d.format("%Y-%m-%d").to_string());
        match d.succ_opt() {
            Some(n) => d = n,
            None => break,
        }
    }
    out
}

/// `monthsFrom(from, to)`: every month the days touch, at most 400.
fn months_from(from: &str, to: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut y: i64 = from[..4].parse().unwrap_or(0);
    let mut m: i64 = from[5..7].parse().unwrap_or(1);
    let last = &to[..7];
    while out.len() < 400 {
        let key = format!("{y}-{m:02}");
        let done = key.as_str() >= last;
        out.push(key);
        if done {
            break;
        }
        m += 1;
        if m > 12 {
            m = 1;
            y += 1;
        }
    }
    out
}

fn sales_series_query(range: &(String, String), by: &str) -> String {
    [
        "FROM sales".to_string(),
        "  SHOW total_sales, orders".to_string(),
        format!("  GROUP BY {by}"),
        format!("  SINCE {} UNTIL {}", range.0, range.1),
        "  COMPARE TO previous_period".to_string(),
        "  LIMIT 400".to_string(),
    ]
    .join("\n")
}

fn top_products_query(range: &(String, String), limit: i64) -> String {
    [
        "FROM products".to_string(),
        "  SHOW net_quantity, gross_sales".to_string(),
        "  GROUP BY product_title".to_string(),
        format!("  SINCE {} UNTIL {}", range.0, range.1),
        "  ORDER BY net_quantity DESC".to_string(),
        format!("  LIMIT {}", limit.clamp(1, 100)),
    ]
    .join("\n")
}

// ---- SQL (sales-definition.ts and core) --------------------------------------------------------------

/// core `newMoney(amount)`.
fn new_money(a: &str) -> String {
    format!(r#"(case when "order"."carried_over_paise" is null then {a} else coalesce({a} - round({a}::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)"#)
}
/// `SALES_ORDER`: placed, real, not cancelled.
fn sales_order() -> String {
    format!(r#"("order"."status" <> 'draft' and "order"."status" <> 'cancelled' and {})"#, not_test_order())
}
/// `PLACED_ORDER`: placed, real, cancelled ones too.
fn placed_order() -> String {
    format!(r#"("order"."status" <> 'draft' and {})"#, not_test_order())
}
fn total_sales() -> String {
    format!("coalesce(sum({}), 0)::bigint", new_money(r#""order"."total_paise""#))
}
fn net_sales() -> String {
    format!("coalesce(sum({}), 0)::bigint", new_money(r#"("order"."subtotal_paise" - "order"."discount_paise")"#))
}
fn order_count() -> String {
    format!("(count(*) filter (where {COUNTS_AS_ORDER}))::int")
}
/// core `RETURNED_UNITS`.
const RETURNED_UNITS: &str = r#"(select coalesce(sum("return_request_line"."quantity"), 0)
  from "return_request_line" join "return_request" on "return_request"."id" = "return_request_line"."return_request_id"
  where "return_request_line"."order_line_id" = "order_line"."id"
    and "return_request"."status" not in ('rejected', 'cancelled')
    and ("return_request"."kind" <> 'warranty' or "return_request"."resolution" in ('refund', 'store_credit', 'exchange')))"#;
const IN_WINDOW: &str = r#""order"."placed_at" >= $1 and "order"."placed_at" < $2"#;
const UNPAID: &str = r#""order"."payment_status" in ('unpaid', 'authorized', 'partially_paid')"#;

// ---- salesSummary ---------------------------------------------------------------------------------

struct SalesWindow {
    orders: i64,
    sales: i64,
    net: i64,
    discounts: i64,
    cancelled: i64,
    cancelled_value: i64,
    refunds: i64,
    sessions: i64,
    tracked: i64,
}

async fn sales_window(ctx: &Ctx<'_>, from: DateTime<Utc>, to: DateTime<Utc>) -> R<SalesWindow> {
    // rust-api-ok: fixed SQL fragments (sales-definition.ts); values are bound
    let kept = query_one_c(
        ctx,
        &format!(
            r#"select {}, {}, {}, coalesce(sum({}), 0)::bigint, (count(*) filter (where ("order"."attribution"->>'channel') is not null and {COUNTS_AS_ORDER}))::int from "order" where ({} and {IN_WINDOW})"#,
            order_count(),
            total_sales(),
            net_sales(),
            new_money(r#""order"."discount_paise""#),
            sales_order()
        ),
        &[&from, &to],
    )
    .await?;
    // rust-api-ok: fixed SQL fragments; values are bound
    let cancelled = query_one_c(
        ctx,
        &format!(r#"select count(*)::int, {} from "order" where ({} and "order"."status" = 'cancelled' and {IN_WINDOW})"#, total_sales(), placed_order()),
        &[&from, &to],
    )
    .await?;
    // rust-api-ok: fixed SQL fragments; values are bound
    let refunded = query_one_c(
        ctx,
        &format!(
            r#"select coalesce(sum("refund"."amount_paise"), 0)::bigint from "refund" inner join "order" on "order"."id" = "refund"."order_id" where ("refund"."status" in ('processed', 'manual') and "refund"."created_at" >= $1 and "refund"."created_at" < $2 and {})"#,
            placed_order()
        ),
        &[&from, &to],
    )
    .await?;
    let visits = query_one_c(
        ctx,
        r#"select count(*)::int from "marketing_session" where ("marketing_session"."started_at" >= $1 and "marketing_session"."started_at" < $2)"#,
        &[&from, &to],
    )
    .await?;
    Ok(SalesWindow {
        orders: kept.get::<_, i32>(0) as i64,
        sales: kept.get(1),
        net: kept.get(2),
        discounts: kept.get(3),
        tracked: kept.get::<_, i32>(4) as i64,
        cancelled: cancelled.get::<_, i32>(0) as i64,
        cancelled_value: cancelled.get(1),
        refunds: refunded.get(0),
        sessions: visits.get::<_, i32>(0) as i64,
    })
}

/// `salesSeries`: sales and orders per day (per month past 62 days), empty buckets at zero.
async fn sales_series(ctx: &Ctx<'_>, from: i64, to: i64) -> R<Option<Value>> {
    let range = window_days(from, to);
    let days = days_from(&range.0, &range.1);
    if days.len() < 2 {
        return Ok(None);
    }
    let by = if days.len() > DAILY_MAX_DAYS { "month" } else { "day" };
    let fmt = if by == "day" { "YYYY-MM-DD" } else { "YYYY-MM" };
    // rust-api-ok: fixed SQL fragments; values are bound
    let found = query_c(
        ctx,
        &format!(
            r#"select to_char("order"."placed_at" at time zone 'Asia/Kolkata', '{fmt}'), {}, {} from "order" where ({} and {IN_WINDOW}) group by 1"#,
            total_sales(),
            order_count(),
            sales_order()
        ),
        &[&at(from), &at(to)],
    )
    .await?;
    let mut by_bucket: HashMap<String, (i64, i64)> = HashMap::new();
    for r in &found {
        let b: Option<String> = r.get(0);
        // Later rows win, like `new Map(...)`.
        by_bucket.insert(b.unwrap_or_default(), (r.get::<_, i64>(1), r.get::<_, i32>(2) as i64));
    }
    let buckets = if by == "day" { days } else { months_from(&range.0, &range.1) };
    let rows = buckets
        .into_iter()
        .map(|b| {
            let (s, o) = by_bucket.get(&b).cloned().unwrap_or((0, 0));
            (Some(b.clone()), vec![(by, Cell::S(b)), ("totalSales", Cell::from(s)), ("orders", Cell::from(o))])
        })
        .collect();
    Ok(Some(answer_table(
        &[(by, if by == "day" { "date" } else { "month" }), ("totalSales", "money"), ("orders", "count")],
        rows,
        Some(("line", by, "totalSales")),
        Some(sales_series_query(&range, by)),
        Some(range),
    )))
}

fn conversion_text(w: &SalesWindow) -> String {
    if w.sessions > 0 {
        format!("{}%", to_fixed((w.tracked as f64 / w.sessions as f64).min(1.0) * 100.0, 1))
    } else {
        "no visits tracked".into()
    }
}

async fn sales_summary(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let p = resolve_period(input, ms(env.now()).timestamp_millis(), 7, "days")?;
    let cur = sales_window(ctx, at(p.from), at(p.to)).await?;
    let prev = sales_window(ctx, at(p.prev_from), at(p.prev_to)).await?;
    let table = sales_series(ctx, p.from, p.to).await?;
    let avg = |w: &SalesWindow| if w.orders != 0 { js_round(w.sales as f64 / w.orders as f64) as i64 } else { 0 };
    let aov = if cur.orders != 0 {
        format!("{} (before: {})", money(avg(&cur)), if prev.orders != 0 { money(avg(&prev)) } else { "no orders".into() })
    } else {
        "no orders".into()
    };
    let facts = vec![
        fact("Period", p.label.clone()),
        fact("Compared with", p.prev_label.clone()),
        fact("Sales (what shoppers paid, cancelled orders left out)", format!("{} (before: {})", money(cur.sales), money(prev.sales))),
        fact("Change in sales", change_text(cur.sales, prev.sales, money)),
        fact(
            "Orders (not cancelled)",
            format!("{} (before: {}), {}", num(cur.orders), num(prev.orders), change_text(cur.orders, prev.orders, num)),
        ),
        fact("Average order value (sales ÷ orders)", aov),
        fact("Net sales (after discounts, before shipping and GST)", format!("{} (before: {})", money(cur.net), money(prev.net))),
        fact(
            "Cancelled orders (not in sales)",
            format!(
                "{} worth {} (before: {} worth {})",
                num(cur.cancelled),
                money(cur.cancelled_value),
                num(prev.cancelled),
                money(prev.cancelled_value)
            ),
        ),
        fact("Refunds sent (not taken off sales)", format!("{} (before: {})", money(cur.refunds), money(prev.refunds))),
        fact("Discounts given", format!("{} (before: {})", money(cur.discounts), money(prev.discounts))),
        fact("Store visits", format!("{} (before: {})", num(cur.sessions), num(prev.sessions))),
        fact("Conversion (orders from tracked visits)", format!("{} (before: {})", conversion_text(&cur), conversion_text(&prev))),
    ];
    let mut out = serde_json::Map::new();
    out.insert("facts".into(), Value::Array(facts));
    if let Some(t) = table {
        out.insert("table".into(), t);
    }
    Ok(Value::Object(out))
}

// ---- topProducts ----------------------------------------------------------------------------------

async fn top_products(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let p = resolve_period(input, ms(env.now()).timestamp_millis(), 30, "days")?;
    let limit = int_in(input, "limit", 5);
    let title = r#"coalesce("product"."title", "order_line"."title", '')"#;
    // rust-api-ok: fixed SQL fragments (core NET_UNITS, newMoney); values are bound
    let rows = query_c(
        ctx,
        &format!(
            r#"select {title}, sum({NET_UNITS})::bigint, sum({LINE_NEW_MONEY})::bigint from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" left join "variant" on "variant"."id" = "order_line"."variant_id" left join "product" on "product"."id" = "variant"."product_id" where ({} and {COUNTS_AS_ORDER} and {IN_WINDOW}) group by "product"."id", {title} order by sum({NET_UNITS}) desc, sum({LINE_NEW_MONEY}) desc, {title} asc limit $3"#,
            sales_order()
        ),
        &[&at(p.from), &at(p.to), &limit],
    )
    .await?;
    if rows.is_empty() {
        return Ok(json!({ "facts": [fact(format!("Sold in {}", p.label), "nothing yet")] }));
    }
    let range = window_days(p.from, p.to);
    let read: Vec<(String, i64, i64)> = rows
        .iter()
        .map(|r| {
            let t: String = r.get(0);
            (safe_title(env, &t), r.get::<_, Option<i64>>(1).unwrap_or(0), r.get::<_, Option<i64>>(2).unwrap_or(0))
        })
        .collect();
    let mut facts = vec![fact("Period", p.label.clone())];
    for (i, (t, units, revenue)) in read.iter().enumerate() {
        facts.push(fact(format!("{}. {t}", i + 1), format!("{} sold, {}", num(*units), money(*revenue))));
    }
    let table = answer_table(
        &[("product", "text"), ("units", "count"), ("grossSales", "money")],
        read.iter()
            .map(|(t, u, r)| (None, vec![("product", Cell::S(t.clone())), ("units", Cell::from(*u)), ("grossSales", Cell::from(*r))]))
            .collect(),
        Some(("bar", "product", "units")),
        Some(top_products_query(&range, limit)),
        Some(range),
    );
    Ok(json!({ "facts": facts, "table": table }))
}

// ---- pendingOrders --------------------------------------------------------------------------------

async fn pending_orders(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let now = ms(env.now());
    let older = int_in(input, "olderThanDays", 0);
    let cutoff = at(now.timestamp_millis() - older * DAY_MS);
    let wh = format!(
        r#"({} and {} and "order"."placed_at" < $1)"#,
        view_filter("unfulfilled").unwrap_or_default(),
        not_test_order()
    );
    // rust-api-ok: fixed SQL fragments (viewFilter, notTestOrder); values are bound
    let totals = query_one_c(
        ctx,
        &format!(
            r#"select count(*)::int, {}, (count(*) filter (where not {UNPAID}))::int, (count(*) filter (where {UNPAID} and "order"."payment_method" = 'cod'))::int from "order" where {wh}"#,
            total_sales()
        ),
        &[&cutoff],
    )
    .await?;
    // rust-api-ok: fixed SQL fragments; values are bound
    let rows = query_c(
        ctx,
        &format!(r#"select "order"."number", "order"."placed_at", "order"."total_paise", "order"."payment_status" from "order" where {wh} order by "order"."placed_at" asc limit 200"#),
        &[&cutoff],
    )
    .await?;
    let label = if older == 0 { "Orders waiting to ship".to_string() } else { format!("Waiting to ship for over {older} days") };
    let drafted = query_one_c(
        ctx,
        r#"select count(*) from "order" where ("order"."status" = 'draft' and ("order"."draft_source" = 'checkout' and "order"."draft_expired_at" is null))"#,
        &[],
    )
    .await?;
    let unpaid_checkouts = fact("Unpaid checkouts kept as drafts (not orders yet)", drafted.get::<_, i64>(0).to_string());
    let total = totals.get::<_, i32>(0) as i64;
    if total == 0 || rows.is_empty() {
        return Ok(json!({ "facts": [fact(label, "none"), unpaid_checkouts] }));
    }
    let value: i64 = totals.get(1);
    let paid = totals.get::<_, i32>(2) as i64;
    let cod = totals.get::<_, i32>(3) as i64;
    let read: Vec<(i32, DateTime<Utc>, i32, String)> =
        rows.iter().map(|r| (r.get(0), ms(r.get::<_, DateTime<Utc>>(1)), r.get(2), r.get(3))).collect();
    let table = answer_table(
        &[("order", "text"), ("placed", "date"), ("amount", "money"), ("paymentStatus", "label")],
        read.iter()
            .map(|(n, placed, amount, status)| {
                (
                    Some(n.to_string()),
                    vec![
                        ("order", Cell::S(format!("#{n}"))),
                        ("placed", Cell::S(day_key(*placed))),
                        ("amount", Cell::from(*amount as i64)),
                        ("paymentStatus", Cell::S(status.clone())),
                    ],
                )
            })
            .collect(),
        None,
        None,
        None,
    );
    let oldest = &read[0];
    let ago = ((now.timestamp_millis() - oldest.1.timestamp_millis()) as f64 / DAY_MS as f64).floor() as i64;
    let mut facts = vec![
        fact(format!("{label} (same as the Orders page Unfulfilled tab)"), format!("{} orders, {}", num(total), money(value))),
        fact("Paid (partly refunded counts as paid)", num(paid)),
        fact("Cash on delivery (collected at the door)", num(cod)),
        fact("Other payment still due", num(total - paid - cod)),
        unpaid_checkouts,
        fact("Oldest", format!("#{}, placed {} ({ago} days ago)", oldest.0, day(oldest.1))),
    ];
    for (n, placed, amount, _) in read.iter().skip(1).take(5) {
        facts.push(fact(format!("#{n}"), format!("placed {}, {}", day(*placed), money(*amount as i64))));
    }
    Ok(json!({ "table": table, "facts": facts }))
}

// ---- abandonedCheckouts (core cart/abandoned.ts `abandonedStats`) ----------------------------------

const LINE_COUNT: &str = "(select coalesce(sum(cl.quantity), 0)::int from cart_line cl where cl.cart_id = cart.id)";
const SUBTOTAL: &str = "(select coalesce(sum(cl.quantity * cl.unit_price_paise), 0)::int from cart_line cl where cl.cart_id = cart.id)";

fn converted_to_sale() -> String {
    format!(r#"("cart"."status" = 'converted' and not exists (select 1 from "order" where "order"."cart_id" = "cart"."id" and {PAYMENT_NOT_FINISHED}))"#)
}
fn ordered_elsewhere(extra: &str) -> String {
    format!(
        r#"exists (select 1 from "order" where "order"."store_id" = "cart"."store_id"
    and "order"."status" not in ('draft', 'cancelled') and "order"."is_test" = false
    and "order"."imported_from" is null and not {PAYMENT_NOT_FINISHED}
    and ("order"."cart_id" is null or "order"."cart_id" <> "cart"."id")
    and "order"."placed_at" >= "cart"."updated_at"
    and "order"."placed_at" < "cart"."updated_at" + interval '7 days'
    and (("cart"."customer_id" is not null and "order"."customer_id" = "cart"."customer_id")
      or ("cart"."email" is not null and lower("order"."email") = lower("cart"."email"))
      or ("cart"."phone" is not null and "order"."phone" = "cart"."phone"))
    {extra})"#
    )
}
fn abandoned_recovered() -> String {
    format!(
        "({} or {})",
        converted_to_sale(),
        ordered_elsewhere(r#"and "cart"."recovery_sent_at" is not null and "order"."placed_at" >= "cart"."recovery_sent_at""#)
    )
}

async fn abandoned_checkouts(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let p = resolve_period(input, ms(env.now()).timestamp_millis(), 7, "days")?;
    // abandonedStats(.., { since: p.from, until: p.to, now: env.now() }): a second clock read.
    let now = ms(env.now()).timestamp_millis();
    let settled = now - 60 * 60_000;
    let until = at(settled.min(p.to));
    let since = at(p.from);
    let test = "%@simulator.amazonses.com".to_string();
    // rust-api-ok: fixed SQL fragments (core abandoned.ts); values are bound
    let sql = format!(
        r#"select {}, {SUBTOTAL} from "cart" where (("cart"."email" is not null or "cart"."phone" is not null) and coalesce("cart"."email", '') not ilike $1 and "cart"."updated_at" >= $2 and "cart"."updated_at" < $3 and {LINE_COUNT} > 0 and (not {} or "cart"."recovery_sent_at" is not null) and not {})"#,
        abandoned_recovered(),
        converted_to_sale(),
        ordered_elsewhere(r#"and ("cart"."recovery_sent_at" is null or "order"."placed_at" < "cart"."recovery_sent_at")"#)
    );
    let rows = query_c(ctx, &sql, &[&test, &since, &until]).await?;
    let carts = rows.len() as i64;
    let recovered = rows.iter().filter(|r| r.get::<_, bool>(0)).count() as i64;
    let value: i64 = rows.iter().filter(|r| !r.get::<_, bool>(0)).map(|r| r.get::<_, i32>(1) as i64).sum();
    Ok(json!({
        "facts": [
            fact("Period", p.label),
            fact("Abandoned checkouts", num(carts)),
            fact("Value left in carts (not recovered)", money(value)),
            fact("Recovered", rate_text(recovered, carts, "carts")),
        ]
    }))
}

// ---- orderRates (rate-tools.ts) ---------------------------------------------------------------------

struct Rates {
    placed: i64,
    cancelled: i64,
    refunded: i64,
    refunded_paise: i64,
    ordered: i64,
    returned: i64,
}

async fn rates_window(ctx: &Ctx<'_>, from: DateTime<Utc>, to: DateTime<Utc>) -> R<Rates> {
    let refunded = r#"exists (select 1 from "refund" where "refund"."order_id" = "order"."id"
    and "refund"."status" in ('processed', 'manual'))"#;
    // rust-api-ok: fixed SQL fragments (sales-definition.ts); values are bound
    let o = query_one_c(
        ctx,
        &format!(
            r#"select count(*)::int, (count(*) filter (where "order"."status" = 'cancelled'))::int, (count(*) filter (where {refunded}))::int from "order" where ({} and {IN_WINDOW})"#,
            placed_order()
        ),
        &[&from, &to],
    )
    .await?;
    // rust-api-ok: fixed SQL fragments; values are bound
    let r = query_one_c(
        ctx,
        &format!(
            r#"select coalesce(sum("refund"."amount_paise"), 0)::bigint from "refund" inner join "order" on "order"."id" = "refund"."order_id" where ("refund"."status" in ('processed', 'manual') and {} and {IN_WINDOW})"#,
            placed_order()
        ),
        &[&from, &to],
    )
    .await?;
    // rust-api-ok: fixed SQL fragments (core RETURNED_UNITS); values are bound
    let u = query_one_c(
        ctx,
        &format!(
            r#"select coalesce(sum("order_line"."quantity"), 0)::int, coalesce(sum({RETURNED_UNITS}), 0)::int from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" where ({} and {IN_WINDOW})"#,
            sales_order()
        ),
        &[&from, &to],
    )
    .await?;
    Ok(Rates {
        placed: o.get::<_, i32>(0) as i64,
        cancelled: o.get::<_, i32>(1) as i64,
        refunded: o.get::<_, i32>(2) as i64,
        refunded_paise: r.get(0),
        ordered: u.get::<_, i32>(0) as i64,
        returned: u.get::<_, i32>(1) as i64,
    })
}

async fn order_rates(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let p = resolve_period(input, ms(env.now()).timestamp_millis(), 30, "last_month")?;
    let cur = rates_window(ctx, at(p.from), at(p.to)).await?;
    let prev = rates_window(ctx, at(p.prev_from), at(p.prev_to)).await?;
    let mut facts = vec![
        fact("Period (orders placed)", p.label.clone()),
        fact("Compared with", p.prev_label.clone()),
        fact("Cancelled", format!("{}; before: {}", rate_text(cur.cancelled, cur.placed, ""), rate_text(prev.cancelled, prev.placed, ""))),
        fact(
            "Refunded (some or all money sent back)",
            format!(
                "{}, {} sent back; before: {}",
                rate_text(cur.refunded, cur.placed, ""),
                money(cur.refunded_paise),
                rate_text(prev.refunded, prev.placed, "")
            ),
        ),
        fact(
            "Returned (units sent back, returns and RTO)",
            format!("{}; before: {}", rate_text(cur.returned, cur.ordered, "units"), rate_text(prev.returned, prev.ordered, "units")),
        ),
    ];
    if p.running {
        facts.push(fact(
            "Note",
            "This period is still running: recent orders may still be cancelled or returned, so these rates can rise.",
        ));
    }
    Ok(json!({ "facts": facts }))
}

// ---- stock tools (stock-tools.ts) -------------------------------------------------------------------

const AVAILABLE: &str = r#"("sellable_stock"."on_hand" - "sellable_stock"."reserved")"#;
/// `SELLABLE_VARIANT` (with core `notSystemTest`).
const SELLABLE_VARIANT: &str = r#"("variant"."track_inventory" = true and "variant"."archived_at" is null and "product"."status" = 'active' and "product"."is_system_test" = false)"#;

fn stock_from() -> String {
    format!(r#"{SELLABLE_STOCK} inner join "variant" on "variant"."id" = "sellable_stock"."variant_id" inner join "product" on "product"."id" = "variant"."product_id""#)
}

/// core `storeLowStockThreshold`: the store's level, 5 when there is no row.
async fn low_stock_threshold(ctx: &Ctx<'_>, env: &ToolEnv) -> R<i32> {
    let row = query_opt_c(ctx, r#"select "store"."low_stock_threshold" from "store" where "store"."id" = $1 limit 1"#, &[&env.store_id]).await?;
    Ok(row.and_then(|r| r.get::<_, Option<i32>>(0)).unwrap_or(5))
}

async fn stock_summary(ctx: &Ctx<'_>, env: &ToolEnv) -> R<Value> {
    let t = low_stock_threshold(ctx, env).await?;
    let a = AVAILABLE;
    // rust-api-ok: fixed SQL fragments (sellableStock); the level is bound
    let s = query_one_c(
        ctx,
        &format!(
            r#"select count(*)::int, (count(*) filter (where {a} > $1))::int, (count(*) filter (where {a} > 0 and {a} <= $1))::int, (count(*) filter (where {a} = 0))::int, (count(*) filter (where {a} < 0))::int, (count(distinct "product"."id") filter (where {a} <= $1))::int, count(distinct "product"."id")::int, coalesce(sum(greatest({a}, 0)), 0)::bigint, coalesce(sum(greatest({a}, 0)::bigint * "variant"."cost_paise"), 0)::bigint, (count(*) filter (where {a} > 0 and "variant"."cost_paise" is null))::int from {} where {SELLABLE_VARIANT}"#,
            stock_from()
        ),
        &[&t],
    )
    .await?;
    let g = |i: usize| s.get::<_, i32>(i) as i64;
    let (variants, in_stock, low, out, oversold, restock, products) = (g(0), g(1), g(2), g(3), g(4), g(5), g(6));
    let units: i64 = s.get(7);
    let value: i64 = s.get(8);
    let no_cost = g(9);
    let facts = vec![
        fact("Counted", format!("{} products for sale ({} variants); drafts and archived left out", num(products), num(variants))),
        fact("Units in stock", num(units)),
        fact(
            "Stock value at cost price",
            if no_cost != 0 {
                format!("{} ({} variants in stock have no cost price, so this leaves them out)", money(value), num(no_cost))
            } else {
                money(value)
            },
        ),
        fact(format!("In stock (more than {t} left)"), format!("{} variants", num(in_stock))),
        fact(format!("Low (1 to {t} left)"), format!("{} variants", num(low))),
        fact("Out of stock (0 left)", format!("{} variants", num(out))),
        fact("Oversold (sold more than in stock)", format!("{} variants", num(oversold))),
        fact("Products to restock (low or out of stock)", num(restock)),
    ];
    Ok(json!({ "facts": facts }))
}

/// `stockWords(units)`.
fn stock_words(units: i64) -> String {
    if units < 0 {
        return format!("oversold by {} (owed to buyers)", num(-units));
    }
    if units == 0 {
        return "out of stock".into();
    }
    format!("{} left", num(units))
}

async fn low_stock(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let kind = match str_in(input, "kind").unwrap_or("low") {
        k @ ("low" | "out" | "oversold") => k,
        _ => return Err(fallback("lowStock kind")),
    };
    let limit = int_in(input, "limit", 10);
    let t: i32 = match &input["threshold"] {
        Value::Null => low_stock_threshold(ctx, env).await?,
        _ => int_in(input, "threshold", 0) as i32,
    };
    let a = AVAILABLE;
    let from = stock_from();
    let head = format!(r#"select "product"."title", "variant"."title", {a} from {from}"#);
    let order = format!(r#"order by {a} asc, "product"."title" asc"#);
    // rust-api-ok: fixed SQL fragments (sellableStock); the level and limit are bound
    let rows = match kind {
        "low" => query_c(ctx, &format!(r#"{head} where ({SELLABLE_VARIANT} and ({a} > 0 and {a} <= $1)) {order} limit $2"#), &[&t, &limit]).await?,
        "out" => query_c(ctx, &format!(r#"{head} where ({SELLABLE_VARIANT} and {a} = 0) {order} limit $1"#), &[&limit]).await?,
        _ => query_c(ctx, &format!(r#"{head} where ({SELLABLE_VARIANT} and {a} < 0) {order} limit $1"#), &[&limit]).await?,
    };
    // rust-api-ok: fixed SQL fragments; the level is bound
    let c = query_one_c(
        ctx,
        &format!(
            r#"select (count(*) filter (where {a} > 0 and {a} <= $1))::int, (count(*) filter (where {a} = 0))::int, (count(*) filter (where {a} < 0))::int from {from} where {SELLABLE_VARIANT}"#
        ),
        &[&t],
    )
    .await?;
    let named: Vec<(String, i64)> = rows
        .iter()
        .map(|r| {
            let title: String = r.get(0);
            let vt: Option<String> = r.get(1);
            let t = safe_title(env, &title);
            let name = match vt {
                Some(v) if !v.is_empty() && v != "Default" => format!("{t} ({})", safe_title(env, &v)),
                _ => t,
            };
            (name, r.get::<_, i32>(2) as i64)
        })
        .collect();
    let shown = match kind {
        "low" => "Low",
        "out" => "Out of stock",
        _ => "Oversold",
    };
    let mut facts = vec![
        fact(format!("Low (1 to {t} left)"), format!("{} variants", num(c.get::<_, i32>(0) as i64))),
        fact("Out of stock", format!("{} variants", num(c.get::<_, i32>(1) as i64))),
        fact("Oversold", format!("{} variants", num(c.get::<_, i32>(2) as i64))),
        fact("Listed below", format!("{shown}, lowest first")),
    ];
    for (n, units) in &named {
        facts.push(fact(n.clone(), stock_words(*units)));
    }
    let mut out = serde_json::Map::new();
    if !named.is_empty() {
        out.insert(
            "table".into(),
            answer_table(
                &[("product", "text"), ("available", "count")],
                named.iter().map(|(n, u)| (None, vec![("product", Cell::S(n.clone())), ("available", Cell::from(*u))])).collect(),
                None,
                None,
                None,
            ),
        );
    }
    out.insert("facts".into(), Value::Array(facts));
    Ok(Value::Object(out))
}

async fn slow_movers(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let now = ms(env.now());
    let days = int_in(input, "days", 60);
    let limit = int_in(input, "limit", 10).max(0) as usize;
    let since = at(now.timestamp_millis() - days * DAY_MS);
    let a = AVAILABLE;
    let sales = sales_order();
    let lines = r#"from "order_line"
            join "variant" sv on sv.id = "order_line"."variant_id"
            join "order" on "order"."id" = "order_line"."order_id"
            where sv.product_id = "product"."id""#;
    let units = format!("sum(greatest({a}, 0))::int");
    let value = format!(r#"coalesce(sum(greatest({a}, 0)::bigint * "variant"."cost_paise"), 0)::bigint"#);
    // rust-api-ok: fixed SQL fragments (sellableStock, sales-definition.ts); the date is bound
    let rows = query_c(
        ctx,
        &format!(
            r#"select "product"."title", {units}, {value}, bool_or({a} > 0 and "variant"."cost_paise" is null), (select max("order"."placed_at") {lines} and {sales}) from {} where ({SELLABLE_VARIANT} and "product"."created_at" < $1 and not exists (select 1 {lines} and {sales} and "order"."placed_at" >= $1::timestamptz)) group by "product"."id", "product"."title" having sum(greatest({a}, 0)) > 0 order by {value} desc, {units} desc, "product"."title" asc"#,
            stock_from()
        ),
        &[&since],
    )
    .await?;
    if rows.is_empty() {
        return Ok(json!({ "facts": [fact(format!("Products with stock and no sale in the last {days} days"), "none")] }));
    }
    struct Slow {
        title: String,
        units: i64,
        value: i64,
        no_cost: bool,
        last: Option<DateTime<Utc>>,
    }
    let all: Vec<Slow> = rows
        .iter()
        .map(|r| Slow {
            title: r.get(0),
            units: r.get::<_, Option<i32>>(1).unwrap_or(0) as i64,
            value: r.get(2),
            no_cost: r.get::<_, Option<bool>>(3).unwrap_or(false),
            last: r.get(4),
        })
        .collect();
    let total_units: i64 = all.iter().map(|r| r.units).sum();
    let total_value: i64 = all.iter().map(|r| r.value).sum();
    let no_cost = all.iter().filter(|r| r.no_cost).count() as i64;
    let top: Vec<(String, &Slow, String)> = all
        .iter()
        .take(limit)
        .map(|r| {
            let sold = match r.last {
                Some(d) => format!("last sold {}", day(ms(d))),
                None => "never sold".into(),
            };
            (safe_title(env, &r.title), r, sold)
        })
        .collect();
    let table = answer_table(
        &[("product", "text"), ("units", "count"), ("stockValue", "money"), ("lastSold", "text")],
        top.iter()
            .map(|(t, r, sold)| {
                (
                    None,
                    vec![
                        ("product", Cell::S(t.clone())),
                        ("units", Cell::from(r.units)),
                        ("stockValue", Cell::from(r.value)),
                        ("lastSold", Cell::S(sold.clone())),
                    ],
                )
            })
            .collect(),
        None,
        None,
        None,
    );
    let mut facts = vec![
        fact(
            format!("Products with stock and no sale in the last {days} days"),
            format!("{} products, {} units", num(all.len() as i64), num(total_units)),
        ),
        fact(
            "Stock value at cost price",
            if no_cost != 0 {
                format!("{} ({} of these products have no cost price, so this leaves them out)", money(total_value), num(no_cost))
            } else {
                money(total_value)
            },
        ),
    ];
    for (t, r, sold) in &top {
        let cost = if r.no_cost { String::new() } else { format!(", {} at cost", money(r.value)) };
        facts.push(fact(t.clone(), format!("{} in stock{cost}, {sold}", num(r.units))));
    }
    Ok(json!({ "table": table, "facts": facts }))
}

// ---- analyticsQuery (query-tool.ts) ---------------------------------------------------------------

const FACT_ROWS: usize = 25;

/// `cellText(env, type, v)`.
fn cell_text(env: &ToolEnv, ty: Option<&str>, v: Option<&V>) -> String {
    let n = match v {
        None | Some(V::Null) => return "none".into(),
        Some(V::I(i)) => *i as f64,
        Some(V::F(f)) => *f,
        Some(V::S(s)) => {
            let t = safe_title(env, s);
            return if t.is_empty() { "(none)".into() } else { t };
        }
        Some(V::Bool(b)) => {
            let t = safe_title(env, &b.to_string());
            return if t.is_empty() { "(none)".into() } else { t };
        }
        Some(_) => return "none".into(),
    };
    match ty {
        Some("percent") => format!("{}%", fixed1_trim(n * 100.0)),
        Some("money") => match v {
            Some(V::I(i)) => money(*i),
            _ => money_f(n),
        },
        _ => match v {
            Some(V::I(i)) => num(*i),
            _ => num_f(n),
        },
    }
}

/// JS `/^\s*HAVING /m.test(text)`.
fn has_having_line(text: &str) -> bool {
    let mut at_line_start = true;
    let chars: Vec<char> = text.chars().collect();
    for i in 0..chars.len() {
        if at_line_start {
            let mut j = i;
            while j < chars.len() && super::ai_client::js_trim(&chars[j].to_string()).is_empty() {
                j += 1;
            }
            if chars[j..].iter().take(7).collect::<String>() == "HAVING " {
                return true;
            }
        }
        at_line_start = matches!(chars[i], '\n' | '\r' | '\u{2028}' | '\u{2029}');
    }
    false
}

async fn analytics_query(ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<Value> {
    let source = str_in(input, "query").ok_or_else(|| fallback("analyticsQuery query"))?;
    let out = match super::analytics_query::ask_ai_query(ctx, source, ms(env.now()), env.read_customers).await? {
        Ok(o) => o,
        Err((line, message, suggestion)) => {
            let hint = match suggestion {
                Some(s) if !s.is_empty() => format!(" Did you mean {s}?"),
                _ => String::new(),
            };
            return Ok(json!({
                "facts": [fact("Query problem", format!("Line {line}: {message}{hint} Fix the query and call analyticsQuery again."))]
            }));
        }
    };
    let field_type = |id: &str| -> Option<&'static str> {
        match out.columns.iter().find(|(c, _)| c == id).map(|(_, k)| *k) {
            Some("money") => Some("money"),
            Some("percent") => Some("percent"),
            _ => None,
        }
    };
    let metrics: Vec<&str> = out.totals.iter().map(|(k, _)| k.as_str()).collect();
    let dims: Vec<&str> = out.columns.iter().map(|(c, _)| c.as_str()).filter(|c| !metrics.contains(c)).collect();
    let total_of = |set: &[(String, V)], m: &str| set.iter().find(|(k, _)| k == m).map(|(_, v)| v.clone());
    let all_time = out.query.contains("DURING all_time");
    let before_having = if has_having_line(&out.query) { " (all groups, before HAVING)" } else { "" };
    let compared = match &out.previous_range {
        Some((a, b)) => format!("; compared with {a} to {b}"),
        None => String::new(),
    };
    let mut facts = vec![
        fact("Query", out.query.clone()),
        fact(
            "Dates covered",
            format!("{} to {}{}{compared}", out.days.0, out.days.1, if all_time { " (all time, from the store's first order)" } else { "" }),
        ),
    ];
    for m in &metrics {
        let cur = cell_text(env, field_type(m), total_of(&out.totals, m).as_ref());
        let before = match &out.previous_totals {
            Some(prev) => format!(" (before: {})", cell_text(env, field_type(m), total_of(prev, m).as_ref())),
            None => String::new(),
        };
        facts.push(fact(format!("Total {m}{before_having}"), format!("{cur}{before}")));
    }
    if !dims.is_empty() {
        facts.push(fact("Rows", out.rows.len().to_string()));
        for (_, values) in out.rows.iter().take(FACT_ROWS) {
            let label = dims.iter().map(|d| cell_text(env, None, values.get(*d))).collect::<Vec<_>>().join(" · ");
            let value = metrics
                .iter()
                .map(|m| format!("{m} {}", cell_text(env, field_type(m), values.get(*m))))
                .collect::<Vec<_>>()
                .join(", ");
            facts.push(fact(label, value));
        }
        if out.rows.len() > FACT_ROWS {
            facts.push(fact("More rows", format!("{} more in the table the merchant sees", out.rows.len() - FACT_ROWS)));
        }
    }
    let columns: Vec<(&str, &str)> = out.columns.iter().map(|(c, k)| (c.as_str(), *k)).collect();
    let rows = out
        .rows
        .iter()
        .map(|(key, values)| {
            let cells = columns
                .iter()
                .map(|(id, _)| {
                    let cell = match values.get(*id) {
                        Some(V::S(s)) => Cell::S(safe_title(env, s)),
                        Some(V::I(i)) => Cell::N(*i as f64),
                        Some(V::F(f)) => Cell::N(*f),
                        _ => Cell::Null,
                    };
                    (*id, cell)
                })
                .collect();
            (Some(key.clone()), cells)
        })
        .collect();
    let chart = match dims.first() {
        Some(x) if dims.len() == 1 => Some((if ["day", "week", "month", "year"].contains(x) { "line" } else { "bar" }, *x, out.metric.as_str())),
        _ => None,
    };
    let table = answer_table(&columns, rows, chart, Some(out.query.clone()), Some(out.days.clone()));
    let mut res = serde_json::Map::new();
    res.insert("facts".into(), Value::Array(facts));
    res.insert("table".into(), table);
    if out.query.contains("customer_name") {
        res.insert("shared".into(), json!(["customer first names"]));
    }
    Ok(Value::Object(res))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed() {
        assert_eq!(to_fixed(12.25, 1), "12.3");
        assert_eq!(to_fixed(1.45, 1), "1.4");
        assert_eq!(to_fixed(0.05, 1), "0.1");
        assert_eq!(to_fixed(99.96, 1), "100.0");
        assert_eq!(fixed1_trim(50.0), "50");
        assert_eq!(rate_text(0, 0, "carts"), "none (no carts)");
        assert_eq!(rate_text(52, 320, ""), "16.3% (52 of 320)");
        assert_eq!(change_text(5, 5, num), "no change");
        assert_eq!(change_text(1, 1000, num), "down 999 (100%)");
        assert_eq!(change_text(1001, 1000, num), "up 1 (under 1%)");
    }

    #[test]
    fn periods() {
        // 26 Dec 2026, 10:00 IST (Saturday).
        let now = DateTime::parse_from_rfc3339("2026-12-26T04:30:00Z").unwrap().timestamp_millis();
        let p = resolve_period(&json!({ "period": "this_week", "days": 7 }), now, 7, "days").unwrap();
        assert_eq!(p.label, "this week so far (21–26 Dec)");
        assert_eq!(p.prev_label, "the same days last week (14–19 Dec)");
        let p = resolve_period(&json!({ "period": "last_month", "days": 30 }), now, 30, "last_month").unwrap();
        assert_eq!(p.label, "last month (1–30 Nov)");
        let p = resolve_period(&json!({ "period": "days", "days": 7 }), now, 7, "days").unwrap();
        assert_eq!(p.label, "the last 7 days (20–26 Dec)");
        assert_eq!(p.prev_label, "the 6 days before (13–19 Dec)");
        let p = resolve_period(&json!({ "period": "this_year", "days": 7 }), now, 7, "days").unwrap();
        assert_eq!(p.label, "this year so far (1 Jan – 26 Dec)");
        assert_eq!(p.prev_label, "the same days last year (1 Jan 2025 – 26 Dec 2025)");
        let p = resolve_period(&json!({ "period": "custom", "days": 7, "from": "2025-11-28", "to": "2026-01-03" }), now, 7, "days").unwrap();
        assert_eq!(p.label, "the chosen dates (28 Nov 2025 – 3 Jan 2026)");
        assert_eq!(p.prev_label, "the 37 days before (22 Oct 2025 – 27 Nov 2025)");
        assert_eq!(months_from("2025-11-03", "2026-02-01"), vec!["2025-11", "2025-12", "2026-01", "2026-02"]);
        assert!(has_having_line("FROM sales\n  HAVING orders > 1"));
        assert!(!has_having_line("FROM sales HAVING orders"));
    }
}
