//! `member-daily-summary` and `member-reports` (apps/worker/src/member-daily-summary.ts,
//! member-reports.ts): the team's daily summary at the hour each member picked, and the weekly
//! (Monday) and monthly (the 1st) reports from 9:00 IST. The figures are read here exactly as
//! packages/core/src/member-account/report-figures.ts reads them (the SQL is drizzle's, printed by
//! tools/sql-log.ts); the periods are report-periods.ts. The report's words (`composeReport`) and
//! the email itself come from the TS render step, as for every message.

use crate::db::Cached;
use super::member_alerts::{alert_members, at, day_key, day_start, deliver_to_member, ist_hour, now_ms, plain_data, start_of_day, start_of_month, wall, Member, Switches, DAY_MS, HOUR_MS};
use super::Ctx;
use crate::deliver::Deps;
use crate::order_notify::format_inr;
use chrono::{Datelike, Timelike};
use serde_json::{json, Value as Json};
use tokio_postgres::types::ToSql;
use deadpool_postgres::Transaction;
use uuid::Uuid;

const ORDERS_READ: &str = "orders.read";

// ---- periods (report-periods.ts) ---------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Daily,
    Weekly,
    Monthly,
}

#[derive(Clone, Copy, Debug)]
pub struct Span {
    pub from: i64,
    pub to: i64,
}

pub struct Bucket {
    pub span: Span,
    pub label: String,
    pub name: String,
    pub words: Option<(&'static str, &'static str)>,
}

pub struct Period {
    pub kind: Kind,
    pub span: Span,
    pub previous: Span,
    pub key: String,
    pub today: bool,
    pub buckets: Vec<Bucket>,
    pub history: Vec<(Span, String)>,
    /// period, kicker, name, previousName, previousShort
    pub labels: [String; 5],
}

fn weekday(ms: i64) -> String {
    wall(ms).format("%A").to_string()
}
fn weekday_short(ms: i64) -> String {
    wall(ms).format("%a").to_string()
}
fn month_name(ms: i64) -> String {
    wall(ms).format("%B").to_string()
}
fn month_short(ms: i64) -> String {
    wall(ms).format("%b").to_string()
}
fn day_num(ms: i64) -> String {
    wall(ms).day().to_string()
}
fn shift(s: Span, ms: i64) -> Span {
    Span { from: s.from + ms, to: s.to + ms }
}

fn span_label(from: i64, last_day: i64) -> String {
    let same = month_name(from) == month_name(last_day);
    let start = format!("{} {}{}", weekday(from), day_num(from), if same { String::new() } else { format!(" {}", month_name(from)) });
    format!("{start} – {} {} {}", weekday(last_day), day_num(last_day), month_name(last_day))
}

/// `isoWeek(at)` on the IST calendar.
pub fn iso_week(ms: i64) -> u32 {
    wall(ms).date_naive().iso_week().week()
}

fn monday_index(ms: i64) -> i64 {
    wall(ms).weekday().num_days_from_monday() as i64
}

const DAILY_SLOTS: [(i64, i64, &str, &str, &str); 6] = [
    (0, 6, "12–6am", "midnight", "6 am"),
    (6, 10, "6–10am", "6", "10 am"),
    (10, 14, "10am–2pm", "10 am", "2 pm"),
    (14, 18, "2–6pm", "2", "6 pm"),
    (18, 22, "6–10pm", "6", "10 pm"),
    (22, 24, "10pm–12", "10 pm", "midnight"),
];

pub fn daily_period(now: i64) -> Period {
    let today = ist_hour(now) >= 12;
    let from = start_of_day(now, if today { 0 } else { -1 });
    let to = if today { now } else { start_of_day(now, 0) };
    let buckets = DAILY_SLOTS
        .iter()
        .map(|&(a, b, label, w1, w2)| Bucket { span: Span { from: from + a * HOUR_MS, to: from + b * HOUR_MS }, label: label.into(), name: label.into(), words: Some((w1, w2)) })
        .collect();
    let history = (0..7)
        .map(|i| {
            let day = Span { from: from - (6 - i) * DAY_MS, to: from - (5 - i) * DAY_MS };
            let span = if i == 6 { Span { to, ..day } } else { day };
            (span, weekday_short(day.from))
        })
        .collect();
    Period {
        kind: Kind::Daily,
        span: Span { from, to },
        previous: shift(Span { from, to }, -7 * DAY_MS),
        key: day_key(now),
        today,
        buckets,
        history,
        labels: [format!("{} {} {}", weekday(from), day_num(from), month_name(from)), weekday(from), weekday(from), weekday(from), weekday_short(from)],
    }
}

pub fn weekly_period(now: i64) -> Period {
    let to = start_of_day(now, -monday_index(now));
    let from = to - 7 * DAY_MS;
    let buckets = (0..7)
        .map(|i| {
            let day = shift(Span { from, to: from + DAY_MS }, i * DAY_MS);
            Bucket { span: day, label: weekday_short(day.from), name: weekday(day.from), words: None }
        })
        .collect();
    let history = (0..5)
        .map(|i| {
            let week = shift(Span { from, to }, -(4 - i) * 7 * DAY_MS);
            (week, format!("{} {}", day_num(week.from), month_short(week.from)))
        })
        .collect();
    Period {
        kind: Kind::Weekly,
        span: Span { from, to },
        previous: shift(Span { from, to }, -7 * DAY_MS),
        key: day_key(from),
        today: false,
        buckets,
        history,
        labels: [span_label(from, to - DAY_MS), iso_week(from).to_string(), String::new(), String::new(), String::new()],
    }
}

pub fn monthly_period(now: i64) -> Period {
    let from = start_of_month(now, -1);
    let to = start_of_month(now, 0);
    let prev_from = start_of_month(now, -2);
    let mut buckets: Vec<Bucket> = Vec::new();
    let mut start = from;
    while start < to {
        let next_monday = start_of_day(start, 7 - monday_index(start));
        let end = if next_monday < to { next_monday } else { to };
        let last = end - DAY_MS;
        let days = if start == last { day_num(start) } else { format!("{}–{}", day_num(start), day_num(last)) };
        let label = if buckets.is_empty() { format!("{days} {}", month_short(from)) } else { days.clone() };
        buckets.push(Bucket { span: Span { from: start, to: end }, label, name: format!("{days} {}", month_name(from)), words: None });
        start = end;
    }
    let history = (0..6)
        .map(|i| {
            let m = Span { from: start_of_month(now, i - 6), to: start_of_month(now, i - 5) };
            (m, if i == 5 { month_name(m.from) } else { month_short(m.from) })
        })
        .collect();
    Period {
        kind: Kind::Monthly,
        span: Span { from, to },
        previous: Span { from: prev_from, to: from },
        key: day_key(from)[..7].to_string(),
        today: false,
        buckets,
        history,
        labels: [span_label(from, to - DAY_MS), wall(from).format("%B %Y").to_string(), month_name(from), month_name(prev_from), month_name(prev_from)],
    }
}

/// `reportDue(kind, now)`.
pub fn report_due(kind: Kind, now: i64) -> bool {
    let w = wall(now);
    if w.hour() < 9 {
        return false;
    }
    match kind {
        Kind::Weekly => w.weekday().num_days_from_sunday() == 1,
        _ => w.day() == 1,
    }
}

fn iso(ms: i64) -> String {
    at(ms).format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

impl Period {
    /// The period as composeReport reads it (labels; the dates only for the record).
    fn to_json(&self) -> Json {
        let kind = match self.kind {
            Kind::Daily => "daily",
            Kind::Weekly => "weekly",
            Kind::Monthly => "monthly",
        };
        let buckets: Vec<Json> = self
            .buckets
            .iter()
            .map(|b| {
                let mut o = json!({ "from": iso(b.span.from), "to": iso(b.span.to), "label": b.label, "name": b.name });
                if let Some((a, c)) = b.words {
                    o["words"] = json!([a, c]);
                }
                o
            })
            .collect();
        let history: Vec<Json> = self.history.iter().map(|(s, l)| json!({ "from": iso(s.from), "to": iso(s.to), "label": l })).collect();
        let [period, kicker, name, previous_name, previous_short] = &self.labels;
        json!({
            "kind": kind, "from": iso(self.span.from), "to": iso(self.span.to),
            "previous": { "from": iso(self.previous.from), "to": iso(self.previous.to) },
            "key": self.key, "today": self.today, "buckets": buckets, "history": history,
            "labels": { "period": period, "kicker": kicker, "name": name, "previousName": previous_name, "previousShort": previous_short },
        })
    }
}

// ---- figures (report-figures.ts) -------------------------------------------------------------

const NOT_TEST: &str = r#"("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))"#;
const COUNTS_AS_ORDER: &str = r#"("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")"#;

/// `newMoney(expr)`.
fn new_money(e: &str) -> String {
    format!(r#"(case when "order"."carried_over_paise" is null then {e} else coalesce({e} - round({e}::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)"#)
}

/// `counted`: not a draft, not cancelled, not a test order.
fn counted() -> String {
    format!(r#"("order"."status" <> 'draft' and "order"."status" <> 'cancelled' and {NOT_TEST})"#)
}

/// `inSpan(span)` with the span as parameters $a, $b.
fn in_span(a: usize, b: usize) -> String {
    format!(r#"({} and {COUNTS_AS_ORDER} and "order"."placed_at" >= ${a} and "order"."placed_at" < ${b})"#, counted())
}

const NET_UNITS: &str = r#"("order_line"."quantity" - least((select coalesce(sum("return_request_line"."quantity"), 0)
  from "return_request_line" join "return_request" on "return_request"."id" = "return_request_line"."return_request_id"
  where "return_request_line"."order_line_id" = "order_line"."id"
    and "return_request"."status" not in ('rejected', 'cancelled')
    and ("return_request"."kind" <> 'warranty' or "return_request"."resolution" in ('refund', 'store_credit', 'exchange'))), "order_line"."quantity"))"#;

struct Group {
    day: String,
    hour: i64,
    tracked: bool,
    returning: bool,
    has_customer: bool,
    orders: i64,
    sales: i64,
    revenue: i64,
}

async fn order_groups(tx: &Transaction<'_>, s: Span) -> anyhow::Result<Vec<Group>> {
    let w = in_span(1, 2);
    let sql = format!(
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        r#"with "firsts" as (select "customer_id", date_trunc('milliseconds', min("placed_at")) as "first_at" from "order" where ({c} and "order"."customer_id" in (select "order"."customer_id" from "order" where {w})) group by "order"."customer_id")
        select to_char("order"."placed_at" at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day, extract(hour from "order"."placed_at" at time zone 'Asia/Kolkata')::int as hour,
          ("order"."attribution"->>'channel') is not null as tracked, coalesce(date_trunc('milliseconds', "order"."placed_at") > "first_at", false) as returning,
          "order"."customer_id" is not null as has_customer, count(*)::int, coalesce(sum({sales}), 0)::bigint, coalesce(sum({rev}), 0)::bigint
        from "order" left join "firsts" on "firsts"."customer_id" = "order"."customer_id" where {w} group by 1, 2, 3, 4, 5"#,
        c = counted(),
        sales = new_money(r#"("order"."subtotal_paise" - "order"."discount_paise")"#),
        rev = new_money(r#""order"."total_paise""#),
    );
    let (f, t) = (at(s.from), at(s.to));
    Ok(tx
        .q(&sql, &[&f, &t])
        .await?
        .iter()
        .map(|r| Group {
            day: r.get(0),
            hour: r.get::<_, i32>(1) as i64,
            tracked: r.get(2),
            returning: r.get(3),
            has_customer: r.get(4),
            orders: r.get::<_, i32>(5) as i64,
            sales: r.get(6),
            revenue: r.get(7),
        })
        .collect())
}

#[derive(Default, Clone, Copy)]
struct Breakdown {
    gross: i64,
    discounts: i64,
    returns: i64,
    shipping: i64,
    tax: i64,
}

impl Breakdown {
    fn net(&self) -> i64 {
        self.gross - self.discounts - self.returns
    }
    fn to_json(self) -> Json {
        json!({ "grossPaise": self.gross, "discountsPaise": self.discounts, "returnsPaise": self.returns, "shippingPaise": self.shipping, "taxPaise": self.tax })
    }
}

/// `salesBreakdownSums(tx, from, to)`.
async fn breakdown(tx: &Transaction<'_>, s: Span) -> anyhow::Result<Breakdown> {
    let (f, t) = (at(s.from), at(s.to));
    let placed = format!(
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        r#"select coalesce(sum({}), 0)::bigint, coalesce(sum({}), 0)::bigint, coalesce(sum({}), 0)::bigint, coalesce(sum("tax_paise"), 0)::bigint from "order" where ({} and "order"."placed_at" >= $1 and "order"."placed_at" < $2)"#,
        new_money(r#""order"."subtotal_paise""#),
        new_money(r#""order"."discount_paise""#),
        new_money(r#""order"."shipping_paise""#),
        counted()
    );
    let r = tx.q_one(&placed, &[&f, &t]).await?;
    let refunds = format!(
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        r#"select coalesce(sum("refund"."amount_paise"), 0)::bigint from "refund" inner join "order" on "order"."id" = "refund"."order_id" where ({} and "refund"."status" in ('processed', 'manual') and "refund"."created_at" >= $1 and "refund"."created_at" < $2)"#,
        counted()
    );
    let returns: i64 = tx.q_one(&refunds, &[&f, &t]).await?.get(0);
    Ok(Breakdown { gross: r.get(0), discounts: r.get(1), shipping: r.get(2), tax: r.get(3), returns })
}

struct Totals {
    orders: i64,
    tracked: i64,
    revenue: i64,
    returning: i64,
    new_customers: i64,
    sessions: i64,
    breakdown: Breakdown,
}

impl Totals {
    fn to_json(&self) -> Json {
        json!({ "orders": self.orders, "trackedOrders": self.tracked, "revenuePaise": self.revenue, "returningOrders": self.returning, "newCustomers": self.new_customers, "sessions": self.sessions, "breakdown": self.breakdown.to_json() })
    }
}

/// `periodTotals`: sessions (`totalSessions`), imported days, the breakdown, sums of the groups.
async fn period_totals(tx: &Transaction<'_>, s: Span, groups: &[Group]) -> anyhow::Result<Totals> {
    let (f, t) = (at(s.from), at(s.to));
    let (df, dt) = (day_key(s.from), day_key(s.to));
    let live: i64 = tx.q_one(r#"select count(*) from "marketing_session" where ("marketing_session"."started_at" >= $1 and "marketing_session"."started_at" < $2)"#, &[&f, &t]).await?.get(0);
    let imported: Option<i64> = tx
        .q_one(r#"select sum("sessions")::bigint from "imported_traffic_day" where ("imported_traffic_day"."day" >= $1::text::date and "imported_traffic_day"."day" < $2::text::date)"#, &[&df, &dt])
        .await?
        .get(0);
    let days: Vec<String> = tx
        .q(r#"select "day"::text from "imported_traffic_day" where ("imported_traffic_day"."day" >= $1::text::date and "imported_traffic_day"."day" < $2::text::date)"#, &[&df, &dt])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    let breakdown = breakdown(tx, s).await?;
    let add = |keep: &dyn Fn(&Group) -> bool, pick: &dyn Fn(&Group) -> i64| groups.iter().filter(|g| keep(g)).map(pick).sum::<i64>();
    Ok(Totals {
        orders: add(&|_| true, &|g| g.orders),
        tracked: add(&|g| g.tracked || days.contains(&g.day), &|g| g.orders),
        revenue: add(&|_| true, &|g| g.revenue),
        returning: add(&|g| g.returning, &|g| g.orders),
        new_customers: add(&|g| !g.returning && g.has_customer, &|g| g.orders),
        sessions: live + imported.unwrap_or(0),
        breakdown,
    })
}

fn bucket_groups(p: &Period, groups: &[Group]) -> Vec<(i64, i64)> {
    let mut out = vec![(0i64, 0i64); p.buckets.len()];
    for g in groups {
        let when = day_start(&g.day) + g.hour * HOUR_MS;
        if let Some(i) = p.buckets.iter().position(|b| b.span.from <= when && when < b.span.to) {
            out[i].0 += g.sales;
            out[i].1 += g.orders;
        }
    }
    out
}

async fn top_sellers(tx: &Transaction<'_>, s: Span) -> anyhow::Result<Vec<Json>> {
    let revenue = new_money(r#"("order_line"."quantity" * "order_line"."unit_price_paise")"#);
    let sql = format!(
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        r#"select "order_line"."title", "order_line"."variant_title", "variant"."product_id", "media"."url", sum({NET_UNITS})::bigint, sum({revenue})::bigint
        from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" left join "variant" on "variant"."id" = "order_line"."variant_id"
        left join "media" on ("media"."id" = "variant"."media_id" and ("media"."content_type" is null or "media"."content_type" like 'image/%'))
        where {w} group by "order_line"."variant_id", "order_line"."title", "order_line"."variant_title", "variant"."product_id", "media"."url"
        order by sum({revenue}) desc limit 3"#,
        w = in_span(1, 2)
    );
    let (f, t) = (at(s.from), at(s.to));
    let rows = tx.q(&sql, &[&f, &t]).await?;
    let ids: Vec<Uuid> = rows.iter().filter_map(|r| r.get::<_, Option<Uuid>>(2)).collect();
    // `productCoverImages`: each product's first picture.
    let mut covers: Vec<(Uuid, String)> = Vec::new();
    if !ids.is_empty() {
        for r in tx
            .q(
                r#"select "product_media"."product_id", "media"."url" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where ("product_media"."product_id" = any($1) and ("media"."content_type" is null or "media"."content_type" like 'image/%')) order by "product_media"."position" asc"#,
                &[&ids],
            )
            .await?
        {
            let p: Uuid = r.get(0);
            if !covers.iter().any(|(id, _)| *id == p) {
                covers.push((p, r.get(1)));
            }
        }
    }
    Ok(rows
        .iter()
        .map(|r| {
            let variant_title: Option<String> = r.get(1);
            let product: Option<Uuid> = r.get(2);
            let image: Option<String> = r.get(3);
            let image = image.or_else(|| product.and_then(|p| covers.iter().find(|(id, _)| *id == p).map(|(_, u)| u.clone())));
            json!({
                "title": r.get::<_, Option<String>>(0).unwrap_or_default(),
                "detail": variant_title.filter(|v| !v.is_empty() && v != "Default").unwrap_or_default(),
                "units": r.get::<_, Option<i64>>(4).unwrap_or(0),
                "revenuePaise": r.get::<_, Option<i64>>(5).unwrap_or(0),
                "imageUrl": image,
            })
        })
        .collect())
}

async fn sources(tx: &Transaction<'_>, s: Span) -> anyhow::Result<Vec<Json>> {
    let sql = format!(
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        r#"select "attribution"->>'channel', count(*)::int from "order" where ({} and "order"."attribution"->>'channel' is not null) group by "order"."attribution"->>'channel'"#,
        in_span(1, 2)
    );
    let (f, t) = (at(s.from), at(s.to));
    Ok(tx.q(&sql, &[&f, &t]).await?.iter().map(|r| json!({ "channel": r.get::<_, String>(0), "orders": r.get::<_, i32>(1) })).collect())
}

const ABANDONED_AFTER_MS: i64 = 3_600_000;

/// `abandonedStats(ctx, { days, now })`: (not recovered, their value).
async fn abandoned(tx: &Transaction<'_>, days: i64, now: i64) -> anyhow::Result<(i64, i64)> {
    let test_order = r#"("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled'))"#;
    let converted = format!(r#"("cart"."status" = 'converted' and not exists (select 1 from "order" where "order"."cart_id" = "cart"."id" and {test_order}))"#);
    let elsewhere = |recovered: bool| {
        format!(
            r#"exists (select 1 from "order" where "order"."store_id" = "cart"."store_id"
    and "order"."status" not in ('draft', 'cancelled') and "order"."is_test" = false
    and "order"."imported_from" is null and not {test_order}
    and ("order"."cart_id" is null or "order"."cart_id" <> "cart"."id")
    and "order"."placed_at" >= "cart"."updated_at"
    and "order"."placed_at" < "cart"."updated_at" + interval '7 days'
    and (("cart"."customer_id" is not null and "order"."customer_id" = "cart"."customer_id")
      or ("cart"."email" is not null and lower("order"."email") = lower("cart"."email"))
      or ("cart"."phone" is not null and "order"."phone" = "cart"."phone"))
    and {})"#,
            if recovered { r#""cart"."recovery_sent_at" is not null and "order"."placed_at" >= "cart"."recovery_sent_at""# } else { r#"("cart"."recovery_sent_at" is null or "order"."placed_at" < "cart"."recovery_sent_at")"# }
        )
    };
    let sql = format!(
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        r#"select ({converted} or {rec}), (select coalesce(sum(cl.quantity * cl.unit_price_paise), 0)::int from cart_line cl where cl.cart_id = cart.id) from "cart"
        where (("cart"."email" is not null or "cart"."phone" is not null) and coalesce("cart"."email", '') not ilike $1 and "cart"."updated_at" >= $2 and "cart"."updated_at" < $3
          and (select coalesce(sum(cl.quantity), 0)::int from cart_line cl where cl.cart_id = cart.id) > 0
          and (not {converted} or "cart"."recovery_sent_at" is not null) and not {bought})"#,
        rec = elsewhere(true),
        bought = elsewhere(false),
    );
    let since = at(now - days * DAY_MS);
    let until = at(now - ABANDONED_AFTER_MS);
    let pattern = "%@simulator.amazonses.com";
    let params: [&(dyn ToSql + Sync); 3] = [&pattern, &since, &until];
    let rows = tx.q(&sql, &params).await?;
    let (mut carts, mut value) = (0i64, 0i64);
    for r in rows {
        if !r.get::<_, bool>(0) {
            carts += 1;
            value += r.get::<_, i32>(1) as i64;
        }
    }
    Ok((carts, value))
}

/// `performanceReport(ctx, period, opts)`: the figures, then the words from the render step.
async fn performance_report(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, p: &Period, admin_url: &str, to_ship: Option<i64>) -> anyhow::Result<Json> {
    let now_groups = order_groups(tx, p.span).await?;
    let prev_groups = order_groups(tx, p.previous).await?;
    let sellers = top_sellers(tx, p.span).await?;
    let by_source = sources(tx, p.span).await?;
    let store_name: String = tx.q_opt(r#"select "name" from "store" where "store"."id" = $1"#, &[&store]).await?.map(|r| r.get(0)).unwrap_or_default();
    let now = period_totals(tx, p.span, &now_groups).await?;
    let previous = period_totals(tx, p.previous, &prev_groups).await?;
    let mut history = Vec::new();
    for (s, _) in &p.history {
        history.push(breakdown(tx, *s).await?.net());
    }
    let abandoned = if p.kind == Kind::Daily {
        Json::Null
    } else {
        let days = ((p.span.to - p.span.from) as f64 / DAY_MS as f64).round() as i64;
        let (carts, value) = abandoned(tx, days, p.span.to).await?;
        json!({ "carts": carts, "valuePaise": value })
    };
    let buckets: Vec<Json> = bucket_groups(p, &now_groups).into_iter().map(|(s, o)| json!({ "salesPaise": s, "orders": o })).collect();
    let figures = json!({
        "storeName": store_name, "now": now.to_json(), "previous": previous.to_json(), "buckets": buckets,
        "historyNetPaise": history, "sellers": sellers, "sources": by_source, "toShip": to_ship, "abandoned": abandoned,
    });
    deps.render.compose_report(&p.to_json(), &figures, admin_url).await
}

fn trim_slash(s: &str) -> &str {
    s.trim_end_matches('/')
}

async fn store_name(tx: &Transaction<'_>, store: Uuid) -> anyhow::Result<String> {
    Ok(tx.q_opt("select name from store where id = $1", &[&store]).await?.map(|r| r.get(0)).unwrap_or_default())
}

// ---- daily summary (alerts.ts sendDueDailySummaries) -----------------------------------------

async fn send_daily(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, admin_url: &str, now: i64) -> anyhow::Result<u64> {
    let hour = ist_hour(now) as i64;
    let today = day_key(now);
    let due: Vec<Member> = alert_members(tx, store, "dailySummary", ORDERS_READ)
        .await?
        .into_iter()
        .filter(|m| m.prefs.daily_hour == hour && m.prefs.daily_last.as_deref() != Some(today.as_str()))
        .collect();
    if due.is_empty() {
        return Ok(0);
    }
    // `summaryPeriod`: after noon, today so far; before, yesterday.
    let is_today = ist_hour(now) >= 12;
    let (from, to) = if is_today { (start_of_day(now, 0), now) } else { (start_of_day(now, -1), start_of_day(now, 0)) };
    let placed = tx
        .q_one(
            // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
            &format!(r#"select count(*), sum({})::bigint from "order" where ({COUNTS_AS_ORDER} and "order"."placed_at" >= $1 and "order"."placed_at" < $2 and "order"."status" not in ('draft', 'cancelled'))"#, new_money(r#""order"."total_paise""#)),
            &[&at(from), &at(to)],
        )
        .await?;
    let orders: i64 = placed.get(0);
    let sales: Option<i64> = placed.get(1);
    let to_ship: i64 = tx
        .q_one(
            r#"select count(*) from "order" where ("order"."status" = 'open' and "order"."payment_status" not in ('unpaid', 'authorized', 'partially_paid') and "order"."fulfillment_status" in ('unfulfilled', 'partially_fulfilled'))"#,
            &[],
        )
        .await?
        .get(0);
    let mut data = plain_data(&store_name(tx, store).await?);
    data.insert("actionUrl".into(), json!(format!("{}/", trim_slash(admin_url))));
    data.insert("dailySummary".into(), json!({ "periodLabel": if is_today { "Today so far" } else { "Yesterday" }, "orders": orders, "salesLabel": format_inr(sales.unwrap_or(0)), "toShip": to_ship }));
    data.insert("report".into(), performance_report(tx, deps, store, &daily_period(now), admin_url, Some(to_ship)).await?);
    let data = Json::Object(data);
    let mut sent = 0;
    for m in &due {
        let claimed = tx
            // rust-api-ok: each member is claimed right before their message, so a failed send never blocks the others' claim, as TS
            .q(
                r#"update "store_member" set "notification_prefs" = jsonb_set("store_member"."notification_prefs", '{dailySummary,lastSentOn}', to_jsonb($1::text)) where ("store_member"."store_id" = $2 and "store_member"."user_id" = $3 and coalesce("store_member"."notification_prefs" -> 'dailySummary' ->> 'lastSentOn', '') <> $1) returning "id""#,
                &[&today, &store, &m.user_id],
            )
            .await?;
        if claimed.is_empty() {
            continue;
        }
        deliver_to_member(tx, deps, store, "staff_daily_summary", &m.email, m.phone.as_deref(), m.prefs.daily, &data).await?;
        sent += 1;
    }
    Ok(sent)
}

// ---- weekly / monthly reports (reports.ts sendDueReports) ------------------------------------

async fn send_report(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, report: &str, admin_url: &str, now: i64) -> anyhow::Result<u64> {
    let (kind, template) = if report == "weeklyReport" { (Kind::Weekly, "staff_weekly_report") } else { (Kind::Monthly, "staff_monthly_report") };
    if !report_due(kind, now) {
        return Ok(0);
    }
    let period = if kind == Kind::Weekly { weekly_period(now) } else { monthly_period(now) };
    let due: Vec<Member> = alert_members(tx, store, report, ORDERS_READ)
        .await?
        .into_iter()
        .filter(|m| {
            let (s, last) = if kind == Kind::Weekly { (m.prefs.weekly, &m.prefs.weekly_last) } else { (m.prefs.monthly, &m.prefs.monthly_last) };
            s.email && last.as_deref() != Some(period.key.as_str())
        })
        .collect();
    if due.is_empty() {
        return Ok(0);
    }
    let built = performance_report(tx, deps, store, &period, admin_url, None).await?;
    let mut data = plain_data(&store_name(tx, store).await?);
    data.insert("actionUrl".into(), built.pointer("/button/url").cloned().unwrap_or(Json::Null));
    data.insert("report".into(), built);
    let data = Json::Object(data);
    let path = format!("{{{report}}}");
    let mut sent = 0;
    for m in &due {
        let claimed = tx
            // rust-api-ok: each member is claimed right before their message, as TS
            .q(
                r#"update "store_member" set "notification_prefs" = jsonb_set("store_member"."notification_prefs", $1::text::text[], coalesce("store_member"."notification_prefs" -> $2, '{}'::jsonb) || jsonb_build_object('lastSentOn', $3::text)) where ("store_member"."store_id" = $4 and "store_member"."user_id" = $5 and coalesce("store_member"."notification_prefs" -> $2 ->> 'lastSentOn', '') <> $3) returning "id""#,
                &[&path, &report, &period.key, &store, &m.user_id],
            )
            .await?;
        if claimed.is_empty() {
            continue;
        }
        let s = if kind == Kind::Weekly { m.prefs.weekly } else { m.prefs.monthly };
        deliver_to_member(tx, deps, store, template, &m.email, m.phone.as_deref(), Switches { whatsapp: false, ..s }, &data).await?;
        sent += 1;
    }
    Ok(sent)
}

/// One store's transaction (`withStore`): app.store_id set, committed when the step succeeds.
macro_rules! in_store {
    ($ctx:expr, $store:expr, $what:expr, |$tx:ident, $sid:ident| $body:expr) => {{
        let out: anyhow::Result<u64> = async {
            let $sid: Uuid = $store.parse()?;
            let mut client = $ctx.pool.get().await?;
            let $tx = client.transaction().await?;
            $tx.exec("select set_config('app.store_id', $1, true)", &[&$store]).await?;
            let n = $body.await?;
            $tx.commit().await?;
            Ok(n)
        }
        .await;
        match out {
            Ok(n) => n,
            Err(e) => {
                eprintln!("{} failed {}: {e:#}", $what, $store);
                0
            }
        }
    }};
}

pub async fn daily_summary(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = crate::db::store_ids(&ctx.pool, "select stores_with_member_daily_summaries() as id", &[]).await?;
    let admin_url = std::env::var("ADMIN_URL").unwrap_or_default();
    let render = crate::render::Renderer::default();
    let deps = Deps { http: &ctx.http, render: &render };
    let now = now_ms();
    let mut sent = 0;
    for store in &stores {
        sent += in_store!(ctx, store, "member daily summary", |tx, sid| send_daily(&tx, &deps, sid, &admin_url, now));
    }
    if sent > 0 {
        eprintln!("member daily summaries sent {sent}");
    }
    Ok(json!({ "stores": stores.len(), "sent": sent }))
}

pub async fn reports(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = crate::db::store_ids(&ctx.pool, "select stores_with_member_reports() as id", &[]).await?;
    let admin_url = std::env::var("ADMIN_URL").unwrap_or_default();
    let render = crate::render::Renderer::default();
    let deps = Deps { http: &ctx.http, render: &render };
    let now = now_ms();
    let mut sent = 0;
    for store in &stores {
        for report in ["weeklyReport", "monthlyReport"] {
            sent += in_store!(ctx, store, "member report", |tx, sid| send_report(&tx, &deps, sid, report, &admin_url, now));
        }
    }
    if sent > 0 {
        eprintln!("member reports sent {sent}");
    }
    Ok(json!({ "stores": stores.len(), "sent": sent }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(s: &str) -> i64 {
        chrono::DateTime::parse_from_rfc3339(s).unwrap().timestamp_millis()
    }

    #[test]
    fn periods_like_ts() {
        let now = ms("2026-12-07T05:00:00Z"); // Monday 7 Dec, 10:30 IST
        let w = weekly_period(now);
        assert_eq!(w.key, "2026-11-30");
        assert_eq!(w.labels[0], "Monday 30 November – Sunday 6 December");
        assert_eq!(w.labels[1], "49");
        assert_eq!(w.history[0].1, "2 Nov");
        assert!(report_due(Kind::Weekly, now) && !report_due(Kind::Monthly, now));
        let m = monthly_period(now);
        assert_eq!(m.key, "2026-11");
        assert_eq!(m.labels[1], "November 2026");
        assert_eq!(m.buckets[0].label, "1 Nov");
        assert_eq!(m.buckets[1].label, "2–8");
        assert_eq!(m.buckets.last().unwrap().label, "30");
        let d = daily_period(now);
        assert!(!d.today && d.labels[0] == "Sunday 6 December" && d.history[6].1 == "Sun");
    }
}
