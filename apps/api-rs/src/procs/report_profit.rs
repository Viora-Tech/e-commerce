//! The Profit reports of `analytics.report` (services/reports/profit.ts, payback.ts,
//! payback-calc.ts): every order's profit from profit.rs `profits_of` (the maths of
//! `orders.profit`, fed by batch queries), monthly expenses (core finance/monthly-expenses.ts),
//! averages and the verdict (finance/profit-summary.ts), `allocateProfit` for products.
use super::profit::{profits_of, store_profit, Profited};
use super::report_builders::{jsn, Data, ReportRow, Span, Vals};
use super::{query_c, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Datelike, NaiveDate, Utc};
use std::collections::HashMap;

fn vals(items: &[(&str, V)]) -> Vals {
    items.iter().map(|(k, v)| (k.to_string(), v.clone())).collect()
}

fn round(x: f64) -> f64 {
    (x + 0.5).floor()
}

fn opt(x: Option<f64>) -> V {
    x.map(jsn).unwrap_or(V::Null)
}

fn day(at: DateTime<Utc>) -> String {
    super::dashboard::iso_day(at)
}

const PLACED_IN: &str = r#"select "id" from "order" where (("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and ("order"."placed_at" >= $1 and "order"."placed_at" < $2))"#;

// rust-api-ok: unbounded on purpose, payback reads every order's sales (as in TS)
const ALL_ORDERS: &str = r#"select "id", "status" from "order" where ("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled'))))"#;

/// `profitsIn`: every placed order in the span with its profit.
async fn profits_in(ctx: &Ctx<'_>, span: &Span) -> R<Vec<Profited>> {
    let ids: Vec<uuid::Uuid> = query_c(ctx, PLACED_IN, &[&span.from, &span.to]).await?.iter().map(|r| r.get(0)).collect();
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let sp = store_profit(ctx).await?;
    profits_of(ctx, &sp, &ids).await
}

fn units_of(p: &Profited) -> f64 {
    if !p.own_sale {
        return 0.0;
    }
    p.lines.iter().filter(|l| !l.gift).map(|l| (l.quantity - l.restocked).max(0.0)).sum()
}

fn money_columns(group: &[&Profited]) -> Vals {
    let sum = |f: &dyn Fn(&Profited) -> f64| group.iter().map(|p| f(p)).sum::<f64>();
    let net = sum(&|p| p.p.net);
    let profit = sum(&|p| p.p.profit);
    vals(&[
        ("netSales", jsn(net)),
        ("costOfGoods", jsn(sum(&|p| p.p.goods - p.p.supplier))),
        ("packingCost", jsn(sum(&|p| p.p.packing))),
        ("courierCost", jsn(sum(&|p| p.p.courier + p.p.messages + p.p.insurance))),
        ("gatewayFees", jsn(sum(&|p| p.p.fees + p.p.conversion))),
        ("rtoCost", jsn(sum(&|p| p.p.rto))),
        ("profit", jsn(profit)),
        ("margin", if net > 0.0 { jsn(profit / net) } else { V::Null }),
    ])
}

fn get(v: &Vals, k: &str) -> f64 {
    match v.iter().find(|(x, _)| x == k).map(|(_, v)| v) {
        Some(V::I(x)) => *x as f64,
        Some(V::F(x)) => *x,
        _ => 0.0,
    }
}

struct Month {
    month: String,
    full: f64,
    counted: f64,
    days_counted: i64,
    days_in_month: i64,
    in_progress: bool,
}

fn days_in_month(month: &str) -> i64 {
    let y: i32 = month[..4].parse().unwrap_or(1970);
    let m: u32 = month[5..7].parse().unwrap_or(1);
    let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    let first = NaiveDate::from_ymd_opt(y, m, 1).unwrap_or_default();
    let next = NaiveDate::from_ymd_opt(ny, nm, 1).unwrap_or_default();
    (next - first).num_days()
}

/// `monthsIn`: each month of the span with its expenses (`expensesForMonth`).
async fn months_in(ctx: &Ctx<'_>, span: &Span) -> R<Vec<Month>> {
    let expenses: Vec<(f64, String, Option<String>)> = query_c(
        ctx,
        // rust-api-ok: a store's own expense list, small
        r#"select "amount_paise", "starts_on", "ends_on" from "monthly_expense" where "monthly_expense"."archived_at" is null order by "monthly_expense"."name" asc, "monthly_expense"."starts_on" asc"#,
        &[],
    )
    .await?
    .iter()
    .map(|r| {
        let start: NaiveDate = r.get(1);
        let end: Option<NaiveDate> = r.get(2);
        (r.get::<_, i32>(0) as f64, format!("{:04}-{:02}", start.year(), start.month()), end.map(|e| format!("{:04}-{:02}", e.year(), e.month())))
    })
    .collect();
    let today = day(span.now);
    let mut months: Vec<String> = vec![];
    for d in &span.days {
        let m = d[..7].to_string();
        if !months.contains(&m) {
            months.push(m);
        }
    }
    Ok(months
        .into_iter()
        .map(|month| {
            let total = days_in_month(&month);
            let counted = span.days.iter().filter(|d| d[..7] == month && **d <= today).count() as i64;
            let full: f64 = expenses.iter().filter(|(_, s, e)| *s <= month && e.as_ref().is_none_or(|e| month <= *e)).map(|(a, _, _)| a.max(0.0)).sum();
            Month {
                counted: if counted >= total { full } else { round(full * counted as f64 / total as f64) },
                in_progress: today[..7] == month,
                month,
                full,
                days_counted: counted,
                days_in_month: total,
            }
        })
        .collect())
}

/// `insightsOf`: averages, net profit after expenses, the verdict, the month in progress.
fn insights_of(profits: &[Profited], months: &[Month]) -> V {
    struct S {
        profit: f64,
        units: f64,
        estimated: bool,
        counts: bool,
    }
    let samples: Vec<S> = profits.iter().map(|p| S { profit: p.p.profit, units: units_of(p), estimated: p.p.estimated, counts: p.own_sale }).collect();
    let avg = |sum: f64, n: f64| if n > 0.0 { jsn(round(sum / n)) } else { V::Null };
    let orders = samples.iter().filter(|s| s.counts).count() as f64;
    let profit: f64 = samples.iter().map(|s| s.profit).sum();
    let units: f64 = samples.iter().map(|s| s.units.max(0.0)).sum();
    let per_order = if orders > 0.0 { Some(round(profit / orders)) } else { None };
    let by_basket: Vec<V> = ["1", "2", "3+"]
        .iter()
        .map(|size| {
            let group: Vec<&S> = samples
                .iter()
                .filter(|s| s.units > 0.0 && (if s.units <= 1.0 { "1" } else if s.units == 2.0 { "2" } else { "3+" }) == *size)
                .collect();
            V::obj()
                .set("size", V::S(size.to_string()))
                .set("orders", V::I(group.len() as i64))
                .set("perOrderPaise", avg(group.iter().map(|s| s.profit).sum(), group.len() as f64))
                .build()
        })
        .collect();
    let expenses: f64 = months.iter().map(|m| m.counted).sum();
    let net_profit = profit - expenses;
    let verdict = if net_profit >= 0.0 {
        V::obj().set("kind", V::S("profitable".into())).build()
    } else {
        let short = -net_profit;
        V::obj()
            .set("kind", V::S("short".into()))
            .set("shortPaise", jsn(short))
            .set("ordersNeeded", match per_order {
                Some(p) if p > 0.0 => jsn((short / p).ceil()),
                _ => V::Null,
            })
            .build()
    };
    let so_far = match months.iter().find(|m| m.in_progress && m.days_counted < m.days_in_month) {
        None => V::Null,
        Some(m) => V::obj()
            .set("month", V::S(m.month.clone()))
            .set("daysCounted", V::I(m.days_counted))
            .set("daysInMonth", V::I(m.days_in_month))
            .set("fullPaise", jsn(m.full))
            .set("countedPaise", jsn(m.counted))
            .build(),
    };
    V::obj()
        .set("orders", jsn(orders))
        .set("estimatedOrders", V::I(samples.iter().filter(|s| s.estimated).count() as i64))
        .set("units", jsn(units))
        .set("profitPaise", jsn(profit))
        .set("perOrderPaise", opt(per_order))
        .set("perUnitPaise", avg(profit, units))
        .set("byBasket", V::A(by_basket))
        .set("expensesPaise", jsn(expenses))
        .set("netProfitPaise", jsn(net_profit))
        .set("verdict", verdict)
        .set("soFar", so_far)
        .build()
}

pub(super) async fn profit_by_month(ctx: &Ctx<'_>, span: &Span) -> R<Data> {
    let profits = profits_in(ctx, span).await?;
    let months = months_in(ctx, span).await?;
    let mut by_month: HashMap<String, Vec<&Profited>> = HashMap::new();
    for p in &profits {
        let Some(at) = p.placed_at else { return Err(super::Out::Fallback("order without placed_at".into())) };
        by_month.entry(day(at)[..7].to_string()).or_default().push(p);
    }
    let rows = months
        .iter()
        .map(|m| {
            let group: &[&Profited] = by_month.get(&m.month).map(|v| v.as_slice()).unwrap_or(&[]);
            let money = money_columns(group);
            let profit = get(&money, "profit");
            let mut values = vals(&[("month", V::S(m.month.clone())), ("orders", V::I(group.iter().filter(|p| p.own_sale).count() as i64))]);
            values.extend(money);
            values.extend(vals(&[
                ("expenses", jsn(m.counted)),
                ("netProfit", jsn(profit - m.counted)),
                ("estimatedOrders", V::I(group.iter().filter(|p| p.p.estimated).count() as i64)),
            ]));
            ReportRow { key: m.month.clone(), values }
        })
        .collect();
    let all: Vec<&Profited> = profits.iter().collect();
    let money = money_columns(&all);
    let expenses: f64 = months.iter().map(|m| m.counted).sum();
    let profit = get(&money, "profit");
    let mut totals = vals(&[("orders", V::I(profits.iter().filter(|p| p.own_sale).count() as i64))]);
    totals.extend(money);
    totals.extend(vals(&[
        ("expenses", jsn(expenses)),
        ("netProfit", jsn(profit - expenses)),
        ("estimatedOrders", V::I(profits.iter().filter(|p| p.p.estimated).count() as i64)),
    ]));
    let insights = insights_of(&profits, &months);
    Ok(Data { rows, totals, series: None, extra: vec![("profit".into(), insights)] })
}

/// `largestRemainder`: split a signed amount by weights, whole paise, adding back exactly.
fn largest_remainder(total: f64, weights: &[f64]) -> Vec<f64> {
    let sum: f64 = weights.iter().sum();
    if weights.is_empty() {
        return vec![];
    }
    if sum == 0.0 {
        return weights.iter().enumerate().map(|(i, _)| if i == 0 { total } else { 0.0 }).collect();
    }
    let sign = if total < 0.0 { -1.0 } else { 1.0 };
    let abs = total.abs();
    let exact: Vec<f64> = weights.iter().map(|w| w * abs / sum).collect();
    let mut parts: Vec<f64> = exact.iter().map(|x| x.floor()).collect();
    let mut left = abs - parts.iter().sum::<f64>();
    let mut order: Vec<(usize, f64)> = exact.iter().enumerate().map(|(i, x)| (i, x - x.floor())).collect();
    order.sort_by(|a, b| {
        let d = b.1 - a.1;
        if d != 0.0 { d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal) } else { a.0.cmp(&b.0) }
    });
    for (i, _) in order {
        if left <= 0.0 {
            break;
        }
        parts[i] += 1.0;
        left -= 1.0;
    }
    parts.into_iter().map(|p| p * sign).collect()
}

/// `allocateProfit` → per line (net, goods, credit, profit).
fn allocate(p: &Profited, lines: &[(f64, f64)]) -> Vec<(f64, f64, f64, f64)> {
    let weights: Vec<f64> = lines.iter().map(|l| l.0.max(0.0)).collect();
    let q = &p.p;
    let net = largest_remainder(q.net, &weights);
    let credit = largest_remainder(q.supplier, &weights);
    let overhead = largest_remainder(q.packing + q.courier + q.messages + q.insurance + q.fees + q.conversion + q.rto, &weights);
    lines
        .iter()
        .enumerate()
        .map(|(i, l)| {
            let n = net.get(i).copied().unwrap_or(0.0);
            let c = credit.get(i).copied().unwrap_or(0.0);
            (n, l.1, c, n + c - l.1 - overhead.get(i).copied().unwrap_or(0.0))
        })
        .collect()
}

/// Non-gift lines with their goods value at cost (`kept * costAtSale`, 0 without a cost).
fn priced_lines(p: &Profited) -> Vec<(&super::profit::FactLine, f64, f64)> {
    p.lines
        .iter()
        .filter(|l| !l.gift)
        .map(|l| {
            let kept = (l.quantity - l.restocked).max(0.0);
            (l, kept, l.cost.map(|c| kept * c).unwrap_or(0.0))
        })
        .collect()
}

pub(super) async fn profit_by_product(ctx: &Ctx<'_>, span: &Span) -> R<Data> {
    let profits = profits_in(ctx, span).await?;
    let mut variant_ids: Vec<uuid::Uuid> = vec![];
    for p in &profits {
        for l in &p.lines {
            if let Some(v) = l.variant_id {
                if !variant_ids.contains(&v) {
                    variant_ids.push(v);
                }
            }
        }
    }
    let mut product_of: HashMap<uuid::Uuid, (String, String)> = HashMap::new();
    if !variant_ids.is_empty() {
        for r in query_c(
            ctx,
            r#"select "variant"."id", "product"."id", "product"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = any($1) and "product"."is_system_test" = false)"#,
            &[&variant_ids],
        )
        .await?
        .iter()
        {
            product_of.insert(r.get(0), (r.get::<_, uuid::Uuid>(1).to_string(), r.get(2)));
        }
    }
    struct Part {
        product: String,
        title: String,
        units: f64,
        net: f64,
        goods: f64,
        profit: f64,
    }
    let mut parts: Vec<Part> = vec![];
    for p in &profits {
        let lines = priced_lines(p);
        let shares = allocate(p, &lines.iter().map(|(l, _, g)| (l.gross, *g)).collect::<Vec<_>>());
        for ((l, kept, _), (net, goods, credit, profit)) in lines.iter().zip(shares) {
            let Some((product, title)) = l.variant_id.and_then(|v| product_of.get(&v)) else { continue };
            parts.push(Part { product: product.clone(), title: title.clone(), units: if p.own_sale { *kept } else { 0.0 }, net, goods: goods - credit, profit });
        }
    }
    let per_unit = |profit: f64, units: f64| if units > 0.0 { jsn(round(profit / units)) } else { V::Null };
    let margin = |profit: f64, net: f64| if net > 0.0 { jsn(profit / net) } else { V::Null };
    let mut order: Vec<String> = vec![];
    let mut groups: HashMap<String, Vec<&Part>> = HashMap::new();
    for part in &parts {
        if !groups.contains_key(&part.product) {
            order.push(part.product.clone());
        }
        groups.entry(part.product.clone()).or_default().push(part);
    }
    let mut rows: Vec<ReportRow> = order
        .into_iter()
        .map(|key| {
            let g = &groups[&key];
            let net: f64 = g.iter().map(|x| x.net).sum();
            let profit: f64 = g.iter().map(|x| x.profit).sum();
            let units: f64 = g.iter().map(|x| x.units).sum();
            ReportRow {
                values: vals(&[
                    ("product", V::S(g[0].title.clone())),
                    ("units", jsn(units)),
                    ("netSales", jsn(net)),
                    ("costOfGoods", jsn(g.iter().map(|x| x.goods).sum())),
                    ("profit", jsn(profit)),
                    ("profitPerUnit", per_unit(profit, units)),
                    ("margin", margin(profit, net)),
                ]),
                key,
            }
        })
        .collect();
    rows.sort_by(|a, b| (get(&b.values, "profit") - get(&a.values, "profit")).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal));
    let net: f64 = parts.iter().map(|x| x.net).sum();
    let profit: f64 = parts.iter().map(|x| x.profit).sum();
    let units: f64 = parts.iter().map(|x| x.units).sum();
    let totals = vals(&[
        ("units", jsn(units)),
        ("netSales", jsn(net)),
        ("costOfGoods", jsn(parts.iter().map(|x| x.goods).sum())),
        ("profit", jsn(profit)),
        ("profitPerUnit", per_unit(profit, units)),
        ("margin", margin(profit, net)),
    ]);
    let months = months_in(ctx, span).await?;
    Ok(Data { rows, totals, series: None, extra: vec![("profit".into(), insights_of(&profits, &months))] })
}

pub(super) async fn product_payback(ctx: &Ctx<'_>, span: &Span) -> R<Data> {
    // salesByVariant: every order's profit, split over its lines.
    #[derive(Default, Clone)]
    struct Tally {
        back: f64,
        profit: f64,
        sold: f64,
        last_ms: Option<i64>,
    }
    let orders = query_c(ctx, ALL_ORDERS, &[]).await?;
    let mut sales: HashMap<Option<uuid::Uuid>, Tally> = HashMap::new();
    if !orders.is_empty() {
        let ids: Vec<uuid::Uuid> = orders.iter().map(|r| r.get(0)).collect();
        let cancelled: std::collections::HashSet<uuid::Uuid> = orders.iter().filter(|r| r.get::<_, String>(1) == "cancelled").map(|r| r.get(0)).collect();
        let sp = store_profit(ctx).await?;
        let profits = profits_of(ctx, &sp, &ids).await?;
        for p in &profits {
            let id = &p.id;
            let lines = priced_lines(p);
            let shares = allocate(p, &lines.iter().map(|(l, _, g)| (l.gross, *g)).collect::<Vec<_>>());
            let counted = !cancelled.contains(id);
            for ((l, kept, _), (_, goods, _, profit)) in lines.iter().zip(shares) {
                let t = sales.entry(l.variant_id).or_default();
                t.back += profit + goods;
                t.profit += profit;
                if counted && *kept > 0.0 {
                    t.sold += kept;
                    if let Some(at) = p.placed_at.map(|d| d.timestamp_millis()) {
                        if t.last_ms.is_none_or(|x| at > x) {
                            t.last_ms = Some(at);
                        }
                    }
                }
            }
        }
    }
    // variantFacts.
    // rust-api-ok: every variant of the store is weighed (as in TS)
    let variants = query_c(ctx, r#"select "variant"."id", "product"."id", "product"."title", "variant"."cost_paise" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "product"."is_system_test" = false"#, &[]).await?;
    let mut received: HashMap<uuid::Uuid, (f64, f64, bool)> = HashMap::new();
    // rust-api-ok: one row per variant ever received
    for r in query_c(ctx, r#"select "variant_id", sum("received")::int, sum("received"::bigint * coalesce("landed_unit_cost_paise", "unit_cost_paise"))::float8, bool_or("landed_unit_cost_paise" is null) from "purchase_order_line" where "purchase_order_line"."received" > 0 group by "purchase_order_line"."variant_id""#, &[]).await?.iter() {
        let Some(v) = r.get::<_, Option<uuid::Uuid>>(0) else { continue };
        received.insert(v, (r.get::<_, Option<i32>>(1).unwrap_or(0) as f64, r.get::<_, Option<f64>>(2).unwrap_or(0.0), r.get::<_, Option<bool>>(3).unwrap_or(false)));
    }
    let mut on_hand: HashMap<uuid::Uuid, f64> = HashMap::new();
    // rust-api-ok: one row per stocked variant
    for r in query_c(ctx, r#"select "variant_id", sum(greatest("on_hand", 0))::int from "inventory_level" group by "inventory_level"."variant_id""#, &[]).await?.iter() {
        on_hand.insert(r.get(0), r.get::<_, Option<i32>>(1).unwrap_or(0) as f64);
    }
    struct VF {
        product: String,
        title: String,
        cost: Option<f64>,
        received: f64,
        received_cost: f64,
        received_estimated: bool,
        sold: f64,
        on_hand: f64,
        back: f64,
        profit: f64,
        last_ms: Option<i64>,
    }
    let facts: Vec<VF> = variants
        .iter()
        .map(|r| {
            let v: uuid::Uuid = r.get(0);
            let rc = received.get(&v).copied().unwrap_or((0.0, 0.0, false));
            let t = sales.get(&Some(v)).cloned().unwrap_or_default();
            VF {
                product: r.get::<_, uuid::Uuid>(1).to_string(),
                title: r.get(2),
                cost: r.get::<_, Option<i32>>(3).map(|x| x as f64),
                received: rc.0,
                received_cost: round(rc.1),
                received_estimated: rc.2,
                sold: t.sold,
                on_hand: on_hand.get(&v).copied().unwrap_or(0.0),
                back: t.back,
                profit: t.profit,
                last_ms: t.last_ms,
            }
        })
        .collect();
    // productPayback.
    let has_cost = |v: &VF| v.received > 0.0 || v.cost.unwrap_or(0.0) > 0.0;
    let active = |v: &VF| v.received > 0.0 || v.sold > 0.0 || v.on_hand > 0.0 || v.back != 0.0;
    let costed: std::collections::HashSet<&str> = facts.iter().filter(|v| active(v) && has_cost(v)).map(|v| v.product.as_str()).collect();
    struct Row {
        product: String,
        title: String,
        bought: f64,
        sold: f64,
        left: f64,
        put_in: f64,
        back: f64,
        profit: f64,
        payback: Option<f64>,
        status: Option<&'static str>,
        estimated: bool,
        unsold: f64,
        last_ms: Option<i64>,
        no_cost: bool,
        loss: bool,
    }
    let mut order: Vec<String> = vec![];
    let mut by_product: HashMap<String, Row> = HashMap::new();
    for v in &facts {
        let (put_in, put_est) = if v.received > 0.0 {
            (v.received_cost, v.received_estimated)
        } else {
            let units = v.sold + v.on_hand;
            if units <= 0.0 { (0.0, false) } else { (units * v.cost.unwrap_or(0.0), true) }
        };
        let counts = has_cost(v) || !costed.contains(v.product.as_str());
        if !by_product.contains_key(&v.product) {
            order.push(v.product.clone());
            by_product.insert(
                v.product.clone(),
                Row {
                    product: v.product.clone(),
                    title: v.title.clone(),
                    bought: 0.0,
                    sold: 0.0,
                    left: 0.0,
                    put_in: 0.0,
                    back: 0.0,
                    profit: 0.0,
                    payback: None,
                    status: None,
                    estimated: false,
                    unsold: 0.0,
                    last_ms: None,
                    no_cost: !costed.contains(v.product.as_str()),
                    loss: false,
                },
            );
        }
        let row = by_product.get_mut(&v.product).expect("row");
        row.bought += v.received;
        row.sold += v.sold;
        row.left += v.on_hand.max(0.0);
        row.last_ms = match (row.last_ms, v.last_ms) {
            (None, b) => b,
            (a, None) => a,
            (Some(a), Some(b)) => Some(if a > b { a } else { b }),
        };
        if !counts {
            row.estimated = row.estimated || active(v);
            continue;
        }
        row.put_in += put_in;
        row.back += v.back;
        row.profit += v.profit;
        row.estimated = row.estimated || (put_est && !row.no_cost);
        row.unsold += v.on_hand.max(0.0) * v.cost.unwrap_or(0.0);
    }
    let slow_since = span.now.timestamp_millis() - 30 * 86_400_000;
    let mut rows: Vec<Row> = order
        .into_iter()
        .filter_map(|k| by_product.remove(&k))
        .filter(|r| r.bought > 0.0 || r.sold > 0.0 || r.left > 0.0 || r.back != 0.0)
        .map(|mut r| {
            if r.no_cost {
                r.payback = None;
                r.status = Some("noCost");
                return r;
            }
            r.payback = (r.put_in > 0.0).then(|| r.back / r.put_in);
            r.status = if r.payback.is_some_and(|p| p >= 1.0) && r.profit >= 0.0 {
                Some("paid")
            } else if r.left > 0.0 && r.last_ms.is_none_or(|t| t < slow_since) {
                Some("slow")
            } else {
                None
            };
            r.loss = r.profit < 0.0;
            r
        })
        .collect();
    rows.sort_by(|a, b| {
        let d = b.put_in - a.put_in;
        if d != 0.0 { d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal) } else { crate::collate::locale_cmp(&a.title, &b.title) }
    });
    let counted: Vec<&Row> = rows.iter().filter(|r| !r.no_cost).collect();
    let invested: f64 = counted.iter().map(|r| r.put_in).sum();
    let back: f64 = counted.iter().map(|r| r.back).sum();
    let payback = (invested > 0.0).then(|| back / invested);
    let summary = V::obj()
        .set("investedPaise", jsn(invested))
        .set("backPaise", jsn(back))
        .set("payback", opt(payback))
        .set("paidBack", V::Bool(payback.is_some_and(|p| p >= 1.0)))
        .set("unsoldStockPaise", jsn(counted.iter().map(|r| r.unsold).sum()))
        .set("products", V::I(counted.len() as i64))
        .set("paidProducts", V::I(rows.iter().filter(|r| r.status == Some("paid")).count() as i64))
        .set("slowProducts", V::I(rows.iter().filter(|r| r.status == Some("slow")).count() as i64))
        .set("lossProducts", V::I(rows.iter().filter(|r| r.loss).count() as i64))
        .set("estimatedProducts", V::I(rows.iter().filter(|r| r.estimated).count() as i64))
        .set("noCostProducts", V::I((rows.len() - counted.len()) as i64))
        .build();
    let out: Vec<ReportRow> = rows
        .iter()
        .map(|r| ReportRow {
            key: r.product.clone(),
            values: vals(&[
                ("product", V::S(r.title.clone())),
                ("bought", jsn(r.bought)),
                ("sold", jsn(r.sold)),
                ("left", jsn(r.left)),
                ("putIn", jsn(r.put_in)),
                ("back", jsn(r.back)),
                ("profitSoFar", jsn(r.profit)),
                ("payback", opt(r.payback)),
                ("paybackStatus", V::S(match r.status {
                    Some("paid") => "paidBack".into(),
                    Some(s) => s.to_string(),
                    None => if r.loss { "loss".into() } else { String::new() },
                })),
                ("loss", V::I(r.loss as i64)),
                ("estimated", V::I(r.estimated as i64)),
                ("lastSold", match r.last_ms.and_then(DateTime::<Utc>::from_timestamp_millis) {
                    Some(t) => V::S(t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()),
                    None => V::Null,
                }),
            ]),
        })
        .collect();
    let totals = vals(&[
        ("bought", jsn(rows.iter().map(|r| r.bought).sum())),
        ("sold", jsn(rows.iter().map(|r| r.sold).sum())),
        ("left", jsn(rows.iter().map(|r| r.left).sum())),
        ("putIn", jsn(invested)),
        ("back", jsn(back)),
        ("profitSoFar", jsn(counted.iter().map(|r| r.profit).sum())),
        ("payback", opt(payback)),
    ]);
    Ok(Data { rows: out, totals, series: None, extra: vec![("payback".into(), summary)] })
}

