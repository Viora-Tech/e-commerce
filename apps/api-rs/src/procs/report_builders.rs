//! Analytics report builders (services/reports/*.ts) for `analytics.report`. Facts are read with
//! the SQL Drizzle renders for TS (constants inline, row order kept: TS groups in arrival order),
//! then grouped and summed here like the TS builders do.
use super::dashboard::js_trim;
use super::{cell, query_c, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Utc};
use std::collections::HashMap;
use tokio_postgres::Row;

pub(super) struct Span {
    pub(super) from: DateTime<Utc>,
    pub(super) to: DateTime<Utc>,
    pub(super) days: Vec<String>,
    #[allow(dead_code)]
    pub(super) now: DateTime<Utc>,
}

pub(super) type Vals = Vec<(String, V)>;

pub(super) struct ReportRow {
    pub(super) key: String,
    pub(super) values: Vals,
}

pub(super) struct Data {
    pub(super) rows: Vec<ReportRow>,
    pub(super) totals: Vals,
    /// A builder's own chart (`series`), as `{ label, value }` points.
    pub(super) series: Option<Vec<(String, i64)>>,
}

/// A JS number: integral values print as integers.
pub(super) fn jsn(x: f64) -> V {
    if x.is_finite() && x.fract() == 0.0 && x.abs() < 9_007_199_254_740_992.0 {
        V::I(x as i64)
    } else {
        V::F(x)
    }
}

/// `typeof v === 'number' ? v : null`.
pub(super) fn num(v: &V) -> Option<f64> {
    match v {
        V::I(x) => Some(*x as f64),
        V::F(x) => Some(*x),
        _ => None,
    }
}

fn opt(x: Option<f64>) -> V {
    x.map(jsn).unwrap_or(V::Null)
}

fn s(x: &Option<String>) -> V {
    x.clone().map(V::S).unwrap_or(V::Null)
}

/// Object spread / assignment: an existing key keeps its place.
fn set(vals: &mut Vals, k: &str, v: V) {
    match vals.iter_mut().find(|(x, _)| x == k) {
        Some(e) => e.1 = v,
        None => vals.push((k.to_string(), v)),
    }
}

fn get(vals: &Vals, k: &str) -> f64 {
    vals.iter().find(|(x, _)| x == k).and_then(|(_, v)| num(v)).unwrap_or(0.0)
}

fn ratio(part: f64, whole: f64) -> Option<f64> {
    (whole > 0.0).then(|| part / whole)
}

fn round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `rows.sort(byDesc(column))` (stable).
fn by_desc(rows: &mut [ReportRow], column: &str) {
    rows.sort_by(|a, b| get(&b.values, column).partial_cmp(&get(&a.values, column)).unwrap_or(std::cmp::Ordering::Equal));
}

/// `withShare(rows, column, total)`.
fn with_share(rows: &mut [ReportRow], column: &str, total: f64) {
    for r in rows.iter_mut() {
        let v = get(&r.values, column);
        set(&mut r.values, "share", opt(ratio(v, total)));
    }
}

/// `groupBy`: groups in first-seen order.
fn group_by<T>(items: &[T], key_of: impl Fn(&T) -> String) -> Vec<(String, Vec<&T>)> {
    let mut out: Vec<(String, Vec<&T>)> = vec![];
    let mut at: HashMap<String, usize> = HashMap::new();
    for it in items {
        let k = key_of(it);
        match at.get(&k) {
            Some(&i) => out[i].1.push(it),
            None => {
                at.insert(k.clone(), out.len());
                out.push((k, vec![it]));
            }
        }
    }
    out
}

fn int(row: &Row, i: usize) -> i64 {
    match cell(row, i) {
        V::I(x) => x,
        V::S(x) => x.parse().unwrap_or(0),
        _ => 0,
    }
}

fn uuid_s(row: &Row, i: usize) -> String {
    row.get::<_, uuid::Uuid>(i).to_string()
}

fn payment_type(m: &Option<String>) -> &'static str {
    match m.as_deref() {
        None | Some("") => "unknown",
        Some("cod") => "cod",
        Some(_) => "prepaid",
    }
}

/// JS `x?.trim() || null`.
fn trimmed(x: &Option<String>) -> Option<String> {
    x.as_deref().map(js_trim).filter(|t| !t.is_empty()).map(str::to_string)
}

const LINE_FACTS: &str = r#"select "order"."id", "product"."id", "product"."title", "product"."vendor", "product"."product_type", "variant"."id", "variant"."title", "variant"."sku", "order_line"."quantity", ("order_line"."quantity" - least((select coalesce(sum("return_request_line"."quantity"), 0)   from "return_request_line" join "return_request" on "return_request"."id" = "return_request_line"."return_request_id"   where "return_request_line"."order_line_id" = "order_line"."id"     and "return_request"."status" not in ('rejected', 'cancelled')     and ("return_request"."kind" <> 'warranty' or "return_request"."resolution" in ('refund', 'store_credit', 'exchange'))), "order_line"."quantity")), (case when "order"."carried_over_paise" is null then ("order_line"."quantity" * "order_line"."unit_price_paise") else coalesce(("order_line"."quantity" * "order_line"."unit_price_paise") - round(("order_line"."quantity" * "order_line"."unit_price_paise")::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end) from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" inner join "variant" on "variant"."id" = "order_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where ((("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "order"."status" <> 'cancelled' and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")) and ("order"."placed_at" >= $1 and "order"."placed_at" < $2) and "product"."is_system_test" = false)"#;
const ORDER_FACTS: &str = r#"select "order"."id", "order"."placed_at", "order"."status", "order"."payment_status", "order"."fulfillment_status", "order"."customer_id", "order"."email", "order"."payment_method", ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise"), (case when "order"."carried_over_paise" is null then "order"."subtotal_paise" else coalesce("order"."subtotal_paise" - round("order"."subtotal_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end), (case when "order"."carried_over_paise" is null then "order"."discount_paise" else coalesce("order"."discount_paise" - round("order"."discount_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end), (case when "order"."carried_over_paise" is null then "order"."shipping_paise" else coalesce("order"."shipping_paise" - round("order"."shipping_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end), (case when "order"."carried_over_paise" is null then "order"."payment_adjustment_paise" else coalesce("order"."payment_adjustment_paise" - round("order"."payment_adjustment_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end), (case when "order"."carried_over_paise" is null then "order"."total_paise" else coalesce("order"."total_paise" - round("order"."total_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end), "order"."tax_paise", coalesce(("order"."tax_breakdown" ->> 'cgstPaise')::int, 0), coalesce(("order"."tax_breakdown" ->> 'sgstPaise')::int, 0), coalesce(("order"."tax_breakdown" ->> 'igstPaise')::int, 0), "address"."state_code", "address"."pincode", "address"."city", "order"."attribution" ->> 'channel', "order"."attribution" ->> 'source', "order"."attribution" ->> 'medium', "order"."attribution" ->> 'campaign' from "order" left join "address" on "address"."id" = "order"."shipping_address_id" where (("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and ("order"."placed_at" >= $1 and "order"."placed_at" < $2))"#;
const SHIPMENT_FACTS: &str = r#"select "order"."id", "order"."placed_at", "order"."payment_method", "shipment"."provider", "shipment"."status", "shipment"."created_at", case when "shipment"."status" = 'delivered' then coalesce(   (select min((e ->> 'at')::timestamptz) from jsonb_array_elements(coalesce("shipment"."tracking" -> 'events', '[]'::jsonb)) e     where e ->> 'status' = 'delivered'),   "shipment"."updated_at") end, "address"."state_code", "address"."pincode", "address"."city" from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" left join "address" on "address"."id" = "order"."shipping_address_id" where (("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and ("order"."placed_at" >= $1 and "order"."placed_at" < $2) and "shipment"."status" <> 'cancelled')"#;
const DISCOUNT_USES: &str = r#"select "discount_usage"."discount_id", "discount"."title", "discount"."code", "discount_usage"."amount_paise", (case when "order"."carried_over_paise" is null then "order"."total_paise" else coalesce("order"."total_paise" - round("order"."total_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end) from "discount_usage" inner join "discount" on "discount"."id" = "discount_usage"."discount_id" inner join "order" on "order"."id" = "discount_usage"."order_id" where ((("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "order"."status" <> 'cancelled' and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")) and ("order"."placed_at" >= $1 and "order"."placed_at" < $2))"#;

struct OrderFact {
    id: String,
    status: String,
    payment_status: String,
    fulfillment_status: String,
    cgst: i64,
    sgst: i64,
    igst: i64,
    placed_at: Option<DateTime<Utc>>,
    cancelled: bool,
    own_sale: bool,
    payment_method: Option<String>,
    subtotal: i64,
    discount: i64,
    shipping: i64,
    adjustment: i64,
    total: i64,
    tax: i64,
    state: Option<String>,
    pincode: Option<String>,
    city: Option<String>,
    channel: Option<String>,
    source: Option<String>,
    medium: Option<String>,
    campaign: Option<String>,
}

async fn order_facts(ctx: &Ctx<'_>, span: &Span) -> R<Vec<OrderFact>> {
    Ok(query_c(ctx, ORDER_FACTS, &[&span.from, &span.to])
        .await?
        .iter()
        .map(|r| OrderFact {
            id: uuid_s(r, 0),
            status: r.get(2),
            payment_status: r.get(3),
            fulfillment_status: r.get(4),
            cgst: int(r, 15),
            sgst: int(r, 16),
            igst: int(r, 17),
            placed_at: r.get(1),
            cancelled: r.get::<_, String>(2) == "cancelled",
            own_sale: r.get(8),
            payment_method: r.get(7),
            subtotal: int(r, 9),
            discount: int(r, 10),
            shipping: int(r, 11),
            adjustment: int(r, 12),
            total: int(r, 13),
            tax: int(r, 14),
            state: r.get(18),
            pincode: r.get(19),
            city: r.get(20),
            channel: r.get(21),
            source: r.get(22),
            medium: r.get(23),
            campaign: r.get(24),
        })
        .collect())
}

struct LineFact {
    order_id: String,
    product_id: String,
    title: String,
    vendor: Option<String>,
    product_type: Option<String>,
    variant_id: String,
    variant_title: String,
    sku: Option<String>,
    net_units: i64,
    gross: i64,
}

async fn line_facts(ctx: &Ctx<'_>, span: &Span) -> R<Vec<LineFact>> {
    Ok(query_c(ctx, LINE_FACTS, &[&span.from, &span.to])
        .await?
        .iter()
        .map(|r| LineFact {
            order_id: uuid_s(r, 0),
            product_id: uuid_s(r, 1),
            title: r.get(2),
            vendor: r.get(3),
            product_type: r.get(4),
            variant_id: uuid_s(r, 5),
            variant_title: r.get(6),
            sku: r.get(7),
            net_units: int(r, 9),
            gross: int(r, 10),
        })
        .collect())
}

struct ShipmentFact {
    payment_method: Option<String>,
    status: String,
}

async fn shipment_facts(ctx: &Ctx<'_>, span: &Span) -> R<Vec<ShipmentFact>> {
    Ok(query_c(ctx, SHIPMENT_FACTS, &[&span.from, &span.to]).await?.iter().map(|r| ShipmentFact { payment_method: r.get(2), status: r.get(4) }).collect())
}

/// Refunds in the span (`refundFacts`).
const REFUND_FACTS: &str = r#"select "refund"."order_id", "refund"."created_at", "refund"."amount_paise", "refund"."reason" from "refund" inner join "order" on "order"."id" = "refund"."order_id" where (("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled'))) and "refund"."status" in ('processed', 'manual') and "refund"."created_at" >= $1 and "refund"."created_at" < $2)"#;

fn distinct(items: impl Iterator<Item = String>) -> i64 {
    items.collect::<std::collections::HashSet<_>>().len() as i64
}

fn sales_over_time(orders: &[OrderFact], refunds: &[(DateTime<Utc>, i64)], days: &[String]) -> Data {
    let index: HashMap<&str, usize> = days.iter().enumerate().map(|(i, d)| (d.as_str(), i)).collect();
    let mut sums = vec![[0i64; 6]; days.len()];
    for o in orders.iter().filter(|o| !o.cancelled) {
        let Some(at) = o.placed_at else { continue };
        if let Some(&i) = index.get(super::dashboard::iso_day(at).as_str()) {
            let s = &mut sums[i];
            s[0] += o.own_sale as i64;
            s[1] += o.subtotal;
            s[2] += o.discount;
            s[3] += o.shipping;
            s[4] += o.adjustment;
            s[5] += o.tax;
        }
    }
    let mut returns = vec![0i64; days.len()];
    for (at, amount) in refunds {
        if let Some(&i) = index.get(super::dashboard::iso_day(*at).as_str()) {
            returns[i] += amount;
        }
    }
    const KEYS: [&str; 9] = ["orders", "grossSales", "discounts", "returns", "netSales", "shipping", "paymentFees", "taxes", "totalSales"];
    let mut totals = [0i64; 9];
    let rows = days
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let [orders, gross, disc, ship, fees, tax] = sums[i];
            let net = gross - disc - returns[i];
            let v = [orders, gross, disc, returns[i], net, ship, fees, tax, net + ship + fees];
            for (t, x) in totals.iter_mut().zip(v) {
                *t += x;
            }
            let mut values = vec![("day".to_string(), V::S(d.clone()))];
            values.extend(KEYS.iter().zip(v).map(|(k, x)| (k.to_string(), V::I(x))));
            ReportRow { key: d.clone(), values }
        })
        .collect();
    Data { rows, totals: KEYS.iter().zip(totals).map(|(k, x)| (k.to_string(), V::I(x))).collect(), series: None }
}

fn line_report(lines: &[LineFact], key_of: impl Fn(&LineFact) -> String, label: impl Fn(&LineFact) -> Vals) -> Data {
    let total: i64 = lines.iter().map(|l| l.gross).sum();
    let mut rows: Vec<ReportRow> = group_by(lines, key_of)
        .into_iter()
        .map(|(key, g)| {
            let mut values = label(g[0]);
            set(&mut values, "orders", V::I(distinct(g.iter().map(|l| l.order_id.clone()))));
            set(&mut values, "unitsSold", V::I(g.iter().map(|l| l.net_units).sum()));
            set(&mut values, "grossSales", V::I(g.iter().map(|l| l.gross).sum()));
            set(&mut values, "products", V::I(distinct(g.iter().map(|l| l.product_id.clone()))));
            ReportRow { key, values }
        })
        .collect();
    with_share(&mut rows, "grossSales", total as f64);
    by_desc(&mut rows, "grossSales");
    let totals = vec![
        ("orders".to_string(), V::I(distinct(lines.iter().map(|l| l.order_id.clone())))),
        ("unitsSold".to_string(), V::I(lines.iter().map(|l| l.net_units).sum())),
        ("grossSales".to_string(), V::I(total)),
        ("products".to_string(), V::I(distinct(lines.iter().map(|l| l.product_id.clone())))),
        ("share".to_string(), if lines.is_empty() { V::Null } else { V::I(1) }),
    ];
    Data { rows, totals, series: None }
}

fn variant_label(product: &str, variant: &str) -> String {
    if variant.is_empty() || variant == "Default Title" || variant == product {
        product.to_string()
    } else {
        format!("{product} / {variant}")
    }
}

fn order_totals(orders: &[&OrderFact]) -> Vals {
    let total: i64 = orders.iter().map(|o| o.total).sum();
    let n = orders.len();
    vec![
        ("orders".to_string(), V::I(n as i64)),
        ("totalSales".to_string(), V::I(total)),
        ("aov".to_string(), if n > 0 { jsn(round(total as f64 / n as f64)) } else { V::Null }),
        ("share".to_string(), if n > 0 { V::I(1) } else { V::Null }),
    ]
}

fn cod_share(orders: &[&OrderFact]) -> V {
    opt(ratio(orders.iter().filter(|o| o.payment_method.as_deref() == Some("cod")).count() as f64, orders.len() as f64))
}

fn order_groups(orders: &[&OrderFact], key_of: impl Fn(&OrderFact) -> String, label: impl Fn(&OrderFact) -> Vals) -> Vec<ReportRow> {
    let total: i64 = orders.iter().map(|o| o.total).sum();
    let mut rows: Vec<ReportRow> = group_by(orders, |o| key_of(o))
        .into_iter()
        .map(|(key, g)| {
            let g: Vec<&OrderFact> = g.into_iter().copied().collect();
            let mut values = label(g[0]);
            for (k, v) in order_totals(&g) {
                set(&mut values, &k, v);
            }
            set(&mut values, "codShare", cod_share(&g));
            ReportRow { key, values }
        })
        .collect();
    with_share(&mut rows, "totalSales", total as f64);
    by_desc(&mut rows, "totalSales");
    rows
}

fn live(orders: &[OrderFact]) -> Vec<&OrderFact> {
    orders.iter().filter(|o| !o.cancelled && o.own_sale).collect()
}

fn channel_label(id: &Option<String>) -> String {
    let Some(id) = id.as_deref().filter(|x| !x.is_empty()) else { return "Not tracked".into() };
    match id {
        "direct" => "Direct",
        "organic_search" => "Organic search",
        "paid_search" => "Paid search",
        "social" => "Social",
        "paid_social" => "Paid social",
        "email" => "Email",
        "whatsapp" => "WhatsApp",
        "sms" => "SMS",
        "ai_assistant" => "AI assistants",
        "referral" => "Referral",
        "affiliate" => "Affiliates",
        "other_paid" => "Other paid",
        other => other,
    }
    .to_string()
}

fn vals(items: &[(&str, V)]) -> Vals {
    items.iter().map(|(k, v)| (k.to_string(), v.clone())).collect()
}

/// `bucketByDay`: weights summed per IST day of the span.
fn per_day<T>(items: &[T], days: &[String], at: impl Fn(&T) -> Option<DateTime<Utc>>, weight: impl Fn(&T) -> i64) -> Vec<i64> {
    let index: HashMap<&str, usize> = days.iter().enumerate().map(|(i, d)| (d.as_str(), i)).collect();
    let mut out = vec![0i64; days.len()];
    for it in items {
        if let Some(t) = at(it) {
            if let Some(&i) = index.get(super::dashboard::iso_day(t).as_str()) {
                out[i] += weight(it);
            }
        }
    }
    out
}

const STATUS_ORDER: &[&str] = &["unfulfilled", "partially_fulfilled", "fulfilled", "shipped", "partially_delivered", "delivered", "returned", "completed", "cancelled"];
const PAYMENT_ORDER: &[&str] = &["unpaid", "authorized", "partially_paid", "paid", "partially_refunded", "refunded", "refund_needed"];

/// `groupedByKey`: rows in the given order (unknown first), then by orders.
fn grouped_by_key(orders: &[&OrderFact], key_of: impl Fn(&OrderFact) -> String, column: &str, order: &[&str]) -> Data {
    let mut rows: Vec<ReportRow> = group_by(orders, |o| key_of(o))
        .into_iter()
        .map(|(key, g)| ReportRow {
            values: vals(&[(column, V::S(key.clone())), ("orders", V::I(g.len() as i64)), ("totalSales", V::I(g.iter().map(|o| o.total).sum()))]),
            key,
        })
        .collect();
    with_share(&mut rows, "orders", orders.len() as f64);
    let idx = |k: &str| order.iter().position(|x| *x == k).map(|i| i as i64).unwrap_or(-1);
    rows.sort_by(|a, b| {
        let d = idx(&a.key) - idx(&b.key);
        if d != 0 {
            d.cmp(&0)
        } else {
            get(&b.values, "orders").partial_cmp(&get(&a.values, "orders")).unwrap_or(std::cmp::Ordering::Equal)
        }
    });
    let totals = vals(&[
        ("orders", V::I(orders.len() as i64)),
        ("totalSales", V::I(orders.iter().map(|o| o.total).sum())),
        ("share", if orders.is_empty() { V::Null } else { V::I(1) }),
    ]);
    Data { rows, totals, series: None }
}

const ORDER_UNITS: &str = r#"select "order_line"."order_id", sum("order_line"."quantity") from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" where ((("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "order"."status" <> 'cancelled' and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")) and ("order"."placed_at" >= $1 and "order"."placed_at" < $2)) group by "order_line"."order_id""#;

const PAYMENT_FACTS: &str = r#"select "payment"."provider", "payment"."checkout_session", "payment"."amount_paise", coalesce(   (("payment"."checkout_session" -> 'collected' ->> 'receivedOn') || 'T00:00:00+05:30')::timestamptz,   "payment"."created_at") from "payment" inner join "order" on "order"."id" = "payment"."order_id" where (("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "payment"."status" = 'captured' and not "payment"."refund_needed" and coalesce(   (("payment"."checkout_session" -> 'collected' ->> 'receivedOn') || 'T00:00:00+05:30')::timestamptz,   "payment"."created_at") >= $1::timestamptz and coalesce(   (("payment"."checkout_session" -> 'collected' ->> 'receivedOn') || 'T00:00:00+05:30')::timestamptz,   "payment"."created_at") < $2::timestamptz)"#;

const MANUAL_METHODS: &[&str] = &["upi", "bank_transfer", "cash", "cheque", "store_credit", "other"];

/// `readManualCollection(session)?.method`.
fn manual_method(session: &Option<serde_json::Value>) -> Option<String> {
    let m = session.as_ref()?.as_object()?.get("collected")?.as_object()?.get("method")?.as_str()?;
    MANUAL_METHODS.contains(&m).then(|| m.to_string())
}

fn refunds_of(rows: &[Row]) -> Vec<(DateTime<Utc>, i64)> {
    rows.iter().map(|r| (r.get(1), int(r, 2))).collect()
}

/// The builder for `slug`; None when it is not in Rust yet.
pub(super) async fn build(ctx: &Ctx<'_>, slug: &str, span: &Span) -> R<Option<Data>> {
    Ok(Some(match slug {
        "sales-over-time" => {
            let orders = order_facts(ctx, span).await?;
            let refunds: Vec<(DateTime<Utc>, i64)> = query_c(ctx, REFUND_FACTS, &[&span.from, &span.to]).await?.iter().map(|r| (r.get(1), int(r, 2))).collect();
            sales_over_time(&orders, &refunds, &span.days)
        }
        "sales-by-product" => line_report(&line_facts(ctx, span).await?, |l| l.product_id.clone(), |l| vals(&[("product", V::S(l.title.clone())), ("vendor", s(&l.vendor))])),
        "sales-by-variant" => line_report(&line_facts(ctx, span).await?, |l| l.variant_id.clone(), |l| vals(&[("variant", V::S(variant_label(&l.title, &l.variant_title))), ("sku", s(&l.sku))])),
        "sales-by-vendor" => line_report(&line_facts(ctx, span).await?, |l| trimmed(&l.vendor).unwrap_or_default(), |l| vals(&[("vendor", s(&trimmed(&l.vendor)))])),
        "sales-by-product-type" => line_report(&line_facts(ctx, span).await?, |l| trimmed(&l.product_type).unwrap_or_default(), |l| vals(&[("productType", s(&trimmed(&l.product_type)))])),
        "sales-by-state" => {
            let all = order_facts(ctx, span).await?;
            let orders = live(&all);
            let rows = order_groups(&orders, |o| o.state.clone().unwrap_or_default(), |o| vals(&[("state", s(&o.state))]));
            let mut totals = order_totals(&orders);
            set(&mut totals, "codShare", cod_share(&orders));
            Data { rows, totals, series: None }
        }
        "sales-by-pincode" => {
            let all = order_facts(ctx, span).await?;
            let orders: Vec<&OrderFact> = live(&all).into_iter().filter(|o| o.pincode.as_deref().is_some_and(|p| !p.is_empty())).collect();
            let mut rows = order_groups(&orders, |o| o.pincode.clone().unwrap_or_default(), |o| vals(&[("pincode", s(&o.pincode)), ("city", s(&o.city)), ("state", s(&o.state))]));
            rows.truncate(200);
            Data { rows, totals: order_totals(&orders), series: None }
        }
        "sales-by-payment-method" => {
            let all = order_facts(ctx, span).await?;
            let orders = live(&all);
            let rows = order_groups(&orders, |o| o.payment_method.clone().unwrap_or_default(), |o| vals(&[("method", s(&o.payment_method)), ("paymentType", V::S(payment_type(&o.payment_method).into()))]));
            Data { rows, totals: order_totals(&orders), series: None }
        }
        "sales-by-channel" => {
            let all = order_facts(ctx, span).await?;
            let orders = live(&all);
            let rows = order_groups(
                &orders,
                |o| [&o.channel, &o.source, &o.medium, &o.campaign].iter().map(|x| (*x).clone().unwrap_or_default()).collect::<Vec<_>>().join("|"),
                |o| {
                    let source = [&o.source, &o.medium].iter().filter_map(|x| x.as_deref().filter(|t| !t.is_empty())).collect::<Vec<_>>().join(" / ");
                    vals(&[("channel", V::S(channel_label(&o.channel))), ("source", if source.is_empty() { V::Null } else { V::S(source) }), ("campaign", s(&o.campaign))])
                },
            );
            Data { rows, totals: order_totals(&orders), series: None }
        }
        "cod-vs-prepaid" => {
            let all = order_facts(ctx, span).await?;
            let orders = live(&all);
            let ships = shipment_facts(ctx, span).await?;
            let mut rows = order_groups(&orders, |o| payment_type(&o.payment_method).to_string(), |o| vals(&[("paymentType", V::S(payment_type(&o.payment_method).into()))]));
            for r in rows.iter_mut() {
                let mine: Vec<&ShipmentFact> = ships.iter().filter(|x| payment_type(&x.payment_method) == r.key).collect();
                let rto = mine.iter().filter(|x| x.status == "rto").count();
                let closed = rto + mine.iter().filter(|x| x.status == "delivered").count();
                let cancelled = all.iter().filter(|o| o.cancelled && payment_type(&o.payment_method) == r.key).count();
                set(&mut r.values, "cancelled", V::I(cancelled as i64));
                set(&mut r.values, "rtoRate", opt(ratio(rto as f64, closed as f64)));
            }
            by_desc(&mut rows, "orders");
            let rto = ships.iter().filter(|x| x.status == "rto").count();
            let delivered = ships.iter().filter(|x| x.status == "delivered").count();
            let mut totals = order_totals(&orders);
            set(&mut totals, "cancelled", V::I(all.iter().filter(|o| o.cancelled).count() as i64));
            set(&mut totals, "rtoRate", opt(ratio(rto as f64, (rto + delivered) as f64)));
            Data { rows, totals, series: None }
        }
        "discount-performance" => {
            struct U {
                id: String,
                title: String,
                code: Option<String>,
                amount: i64,
                total: i64,
            }
            let uses: Vec<U> = query_c(ctx, DISCOUNT_USES, &[&span.from, &span.to])
                .await?
                .iter()
                .map(|r| U { id: uuid_s(r, 0), title: r.get(1), code: r.get(2), amount: int(r, 3), total: int(r, 4) })
                .collect();
            let mut rows: Vec<ReportRow> = group_by(&uses, |u| u.id.clone())
                .into_iter()
                .map(|(key, g)| {
                    let total: i64 = g.iter().map(|u| u.total).sum();
                    ReportRow {
                        key,
                        values: vals(&[
                            ("discount", V::S(g[0].title.clone())),
                            ("code", s(&g[0].code)),
                            ("orders", V::I(g.len() as i64)),
                            ("discounts", V::I(g.iter().map(|u| u.amount).sum())),
                            ("totalSales", V::I(total)),
                            ("aov", jsn(round(total as f64 / g.len() as f64))),
                        ]),
                    }
                })
                .collect();
            by_desc(&mut rows, "totalSales");
            let total: i64 = uses.iter().map(|u| u.total).sum();
            let n = uses.len();
            let totals = vals(&[
                ("orders", V::I(n as i64)),
                ("discounts", V::I(uses.iter().map(|u| u.amount).sum())),
                ("totalSales", V::I(total)),
                ("aov", if n > 0 { jsn(round(total as f64 / n as f64)) } else { V::Null }),
            ]);
            Data { rows, totals, series: None }
        }
        "gross-to-net" => {
            let all = order_facts(ctx, span).await?;
            let orders: Vec<&OrderFact> = all.iter().filter(|o| !o.cancelled).collect();
            let refunds = refunds_of(&query_c(ctx, REFUND_FACTS, &[&span.from, &span.to]).await?);
            let sum = |f: &dyn Fn(&OrderFact) -> i64| orders.iter().map(|o| f(o)).sum::<i64>();
            let gross = sum(&|o| o.subtotal);
            let discounts = sum(&|o| o.discount);
            let returns: i64 = refunds.iter().map(|r| r.1).sum();
            let net = gross - discounts - returns;
            let shipping = sum(&|o| o.shipping);
            let fees = sum(&|o| o.adjustment);
            let lines: [(&str, i64); 11] = [
                ("grossSales", gross),
                ("discounts", -discounts),
                ("returns", -returns),
                ("netSales", net),
                ("shipping", shipping),
                ("paymentFees", fees),
                ("totalSales", net + shipping + fees),
                ("taxes", sum(&|o| o.tax)),
                ("cgst", sum(&|o| o.cgst)),
                ("sgst", sum(&|o| o.sgst)),
                ("igst", sum(&|o| o.igst)),
            ];
            let daily = per_day(&orders, &span.days, |o| o.placed_at, |o| o.total);
            let refunds_daily = per_day(&refunds, &span.days, |r| Some(r.0), |r| r.1);
            Data {
                rows: lines.iter().map(|(l, a)| ReportRow { key: l.to_string(), values: vals(&[("line", V::S(l.to_string())), ("amount", V::I(*a))]) }).collect(),
                totals: vec![],
                series: Some(span.days.iter().enumerate().map(|(i, d)| (d.clone(), daily[i] - refunds_daily[i])).collect()),
            }
        }
        "orders-over-time" => {
            let all = order_facts(ctx, span).await?;
            let orders: Vec<&OrderFact> = all.iter().filter(|o| !o.cancelled && o.own_sale).collect();
            let units: HashMap<String, i64> = query_c(ctx, ORDER_UNITS, &[&span.from, &span.to]).await?.iter().map(|r| (uuid_s(r, 0), int(r, 1))).collect();
            let count = per_day(&orders, &span.days, |o| o.placed_at, |_| 1);
            let unit_count = per_day(&orders, &span.days, |o| o.placed_at, |o| units.get(&o.id).copied().unwrap_or(0));
            let cancelled_all: Vec<&OrderFact> = all.iter().filter(|o| o.cancelled).collect();
            let cancelled = per_day(&cancelled_all, &span.days, |o| o.placed_at, |_| 1);
            let rows = span
                .days
                .iter()
                .enumerate()
                .map(|(i, d)| ReportRow {
                    key: d.clone(),
                    values: vals(&[
                        ("day", V::S(d.clone())),
                        ("orders", V::I(count[i])),
                        ("units", V::I(unit_count[i])),
                        ("unitsPerOrder", opt(ratio(unit_count[i] as f64, count[i] as f64))),
                        ("cancelled", V::I(cancelled[i])),
                    ]),
                })
                .collect();
            let total_units: i64 = unit_count.iter().sum();
            let totals = vals(&[
                ("orders", V::I(orders.len() as i64)),
                ("units", V::I(total_units)),
                ("unitsPerOrder", opt(ratio(total_units as f64, orders.len() as f64))),
                ("cancelled", V::I(cancelled_all.len() as i64)),
            ]);
            Data { rows, totals, series: None }
        }
        "aov-over-time" => {
            let all = order_facts(ctx, span).await?;
            let orders: Vec<&OrderFact> = all.iter().filter(|o| !o.cancelled && o.own_sale).collect();
            let count = per_day(&orders, &span.days, |o| o.placed_at, |_| 1);
            let sales = per_day(&orders, &span.days, |o| o.placed_at, |o| o.total);
            let aov = |s: i64, n: i64| if n > 0 { jsn(round(s as f64 / n as f64)) } else { V::Null };
            let total: i64 = orders.iter().map(|o| o.total).sum();
            let rows = span
                .days
                .iter()
                .enumerate()
                .map(|(i, d)| ReportRow { key: d.clone(), values: vals(&[("day", V::S(d.clone())), ("orders", V::I(count[i])), ("totalSales", V::I(sales[i])), ("aov", aov(sales[i], count[i]))]) })
                .collect();
            Data { rows, totals: vals(&[("orders", V::I(orders.len() as i64)), ("totalSales", V::I(total)), ("aov", aov(total, orders.len() as i64))]), series: None }
        }
        "orders-by-status" => {
            let all = order_facts(ctx, span).await?;
            let orders: Vec<&OrderFact> = all.iter().filter(|o| o.own_sale).collect();
            grouped_by_key(&orders, |o| if o.status == "cancelled" || o.status == "completed" { o.status.clone() } else { o.fulfillment_status.clone() }, "status", STATUS_ORDER)
        }
        "orders-by-payment-status" => {
            let all = order_facts(ctx, span).await?;
            let orders: Vec<&OrderFact> = all.iter().filter(|o| !o.cancelled && o.own_sale).collect();
            grouped_by_key(&orders, |o| o.payment_status.clone(), "paymentStatus", PAYMENT_ORDER)
        }
        "payments-by-method" => {
            struct P {
                method: String,
                by_hand: bool,
                amount: i64,
                at: DateTime<Utc>,
            }
            let facts: Vec<P> = query_c(ctx, PAYMENT_FACTS, &[&span.from, &span.to])
                .await?
                .iter()
                .map(|r| {
                    let provider: String = r.get(0);
                    let session: Option<serde_json::Value> = r.get(1);
                    let manual = manual_method(&session);
                    P { by_hand: manual.is_some() || provider == "cod" || provider == "manual", method: manual.unwrap_or(provider), amount: int(r, 2), at: r.get(3) }
                })
                .collect();
            let total: i64 = facts.iter().map(|f| f.amount).sum();
            let mut rows: Vec<ReportRow> = group_by(&facts, |f| f.method.clone())
                .into_iter()
                .map(|(key, g)| ReportRow {
                    values: vals(&[
                        ("method", V::S(key.clone())),
                        ("recorded", V::S(if g.iter().all(|f| f.by_hand) { "by_hand" } else { "automatic" }.into())),
                        ("payments", V::I(g.len() as i64)),
                        ("amount", V::I(g.iter().map(|f| f.amount).sum())),
                    ]),
                    key,
                })
                .collect();
            with_share(&mut rows, "amount", total as f64);
            by_desc(&mut rows, "amount");
            let daily = per_day(&facts, &span.days, |f| Some(f.at), |f| f.amount);
            Data {
                rows,
                totals: vals(&[("payments", V::I(facts.len() as i64)), ("amount", V::I(total))]),
                series: Some(span.days.iter().zip(daily).map(|(d, v)| (d.clone(), v)).collect()),
            }
        }
        _ => return Ok(None),
    }))
}
