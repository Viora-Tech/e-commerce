//! Analytics → Reports reads: `analytics.reports` (the catalogue), `analytics.savedReports`,
//! `analytics.getSavedReport` (services/analytics-reports.ts, saved-reports.service.ts).
use super::{bad_input, cell, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::Ctx;
use serde_json::Value;
use std::sync::LazyLock;

/// `REPORTS`, written by tools/reports.ts.
pub(super) static REPORTS: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!("analytics_reports.json")).expect("analytics_reports.json"));

// rust-api-ok: column list only; every use adds `where id = $1` or `limit 5001`
const COLS: &str = r#"select "id", "store_id", "name", "report_slug", "range", "query", "created_by", "created_at", "updated_at" from "saved_report""#;
const KEYS: [&str; 9] = ["id", "storeId", "name", "reportSlug", "range", "query", "createdBy", "createdAt", "updatedAt"];

/// `titleOf(reportSlug)`: the catalogue report a saved one runs; None when it no longer can.
fn title_of(slug: &str) -> Option<String> {
    match slug {
        "query" => return Some("Custom query".into()),
        "answer" => return Some("AI answer".into()),
        _ => {}
    }
    let r = REPORTS.as_array()?.iter().find(|r| r.get("slug").and_then(Value::as_str) == Some(slug))?;
    if r.get("available").and_then(Value::as_bool) != Some(true) {
        return None;
    }
    r.get("title").and_then(Value::as_str).map(str::to_string)
}

fn row_v(r: &tokio_postgres::Row) -> Vec<(String, V)> {
    KEYS.iter().enumerate().map(|(n, k)| (k.to_string(), cell(r, n))).collect()
}

/// `analytics.reports`.
pub fn reports() -> R<V> {
    Ok(V::J(REPORTS.clone()))
}

/// `analytics.savedReports`: newest first, those whose report still runs.
pub async fn saved(ctx: &Ctx<'_>) -> R<V> {
    let q = format!(r#"{COLS} order by "saved_report"."created_at" desc limit 5001"#);
    let rows = query_c(ctx, &q, &[]).await?;
    if rows.len() > 5000 {
        return Err(Out::Fallback("more than 5000 saved reports".into()));
    }
    let mut out = vec![];
    for r in &rows {
        let slug: String = r.get(3);
        if let Some(t) = title_of(&slug) {
            let mut f = row_v(r);
            f.push(("reportTitle".into(), V::S(t)));
            out.push(V::O(f));
        }
    }
    Ok(V::A(out))
}

/// `analytics.getSavedReport`.
pub async fn get_saved(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid::Uuid::parse_str(&i.uuid("id")?).map_err(|_| bad_input("id"))?;
    let q = format!(r#"{COLS} where "saved_report"."id" = $1"#);
    match query_opt_c(ctx, &q, &[&id]).await? {
        Some(r) => Ok(V::O(row_v(&r))),
        None => Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Not Found"))),
    }
}

/// `salesOverTime` builder (services/reports/sales.ts) as SQL sums per IST day: the same
/// `orderFacts`/`refundFacts` rows `bucketByDay` adds up.
const SALES_BY_DAY: &str = r#"select to_char("order"."placed_at" at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), count(*) filter (where ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise"))::bigint, coalesce(sum((case when "order"."carried_over_paise" is null then "order"."subtotal_paise" else coalesce("order"."subtotal_paise" - round("order"."subtotal_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)), 0)::bigint, coalesce(sum((case when "order"."carried_over_paise" is null then "order"."discount_paise" else coalesce("order"."discount_paise" - round("order"."discount_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)), 0)::bigint, coalesce(sum((case when "order"."carried_over_paise" is null then "order"."shipping_paise" else coalesce("order"."shipping_paise" - round("order"."shipping_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)), 0)::bigint, coalesce(sum((case when "order"."carried_over_paise" is null then "order"."payment_adjustment_paise" else coalesce("order"."payment_adjustment_paise" - round("order"."payment_adjustment_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)), 0)::bigint, coalesce(sum("order"."tax_paise"), 0)::bigint from "order" where ("order"."status" <> 'draft' and ("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled'))) and "order"."status" <> 'cancelled' and "order"."placed_at" >= $1 and "order"."placed_at" < $2) group by 1"#;
const REFUNDS_BY_DAY: &str = r#"select to_char("refund"."created_at" at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), coalesce(sum("refund"."amount_paise"), 0)::bigint from "refund" inner join "order" on "order"."id" = "refund"."order_id" where (("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled'))) and "refund"."status" in ('processed', 'manual') and "refund"."created_at" >= $1 and "refund"."created_at" < $2) group by 1"#;

const SALES_KEYS: [&str; 9] = ["orders", "grossSales", "discounts", "returns", "netSales", "shipping", "paymentFees", "taxes", "totalSales"];

/// One span's rows (day + the nine numbers) and totals.
async fn sales_over_time(ctx: &Ctx<'_>, from: chrono::DateTime<chrono::Utc>, to: chrono::DateTime<chrono::Utc>, days: &[String]) -> R<(Vec<(String, [i64; 9])>, [i64; 9])> {
    use std::collections::HashMap;
    let sums: HashMap<String, [i64; 6]> = query_c(ctx, SALES_BY_DAY, &[&from, &to])
        .await?
        .iter()
        .filter_map(|r| r.get::<_, Option<String>>(0).map(|d| (d, [r.get(1), r.get(2), r.get(3), r.get(4), r.get(5), r.get(6)])))
        .collect();
    let refunds: HashMap<String, i64> = query_c(ctx, REFUNDS_BY_DAY, &[&from, &to]).await?.iter().map(|r| (r.get(0), r.get(1))).collect();
    let mut totals = [0i64; 9];
    let rows = days
        .iter()
        .map(|d| {
            let [orders, gross, disc, ship, fees, tax] = sums.get(d).copied().unwrap_or([0; 6]);
            let returns = refunds.get(d).copied().unwrap_or(0);
            let net = gross - disc - returns;
            let v = [orders, gross, disc, returns, net, ship, fees, tax, net + ship + fees];
            for (t, x) in totals.iter_mut().zip(v) {
                *t += x;
            }
            (d.clone(), v)
        })
        .collect();
    Ok((rows, totals))
}

/// `analytics.report`: Rust builds the default report (Sales over time; an unknown or
/// unavailable slug falls back to it, as in TS); every other report hands back to TS.
pub async fn report(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::analytics_overview::{list_days, parse_range, resolve};
    let Value::Object(o) = i.raw() else { return Err(bad_input("not an object")) };
    let slug = match o.get("slug") {
        Some(Value::String(s)) => super::dashboard::js_trim(s).to_string(),
        _ => return Err(bad_input("slug")),
    };
    let len = slug.encode_utf16().count();
    if !(1..=60).contains(&len) {
        return Err(bad_input("slug"));
    }
    let (key, from, to, compare) = parse_range(o)?;
    let found = REPORTS.as_array().and_then(|a| a.iter().find(|r| r.get("slug").and_then(Value::as_str) == Some(slug.as_str())));
    let available = found.is_some_and(|r| r.get("available").and_then(Value::as_bool) == Some(true));
    let slug = if available { slug } else { "sales-over-time".to_string() };
    if slug != "sales-over-time" {
        return Err(Out::Fallback(format!("report builder {slug} not ported")));
    }
    let def = REPORTS.as_array().and_then(|a| a.iter().find(|r| r.get("slug").and_then(Value::as_str) == Some("sales-over-time"))).expect("sales-over-time");
    if def.get("ranged").and_then(Value::as_bool) != Some(true) || def.get("metric").and_then(Value::as_str) != Some("totalSales") {
        return Err(Out::Fallback("sales-over-time definition changed".into()));
    }
    let r = resolve(&key, from, to, compare.as_deref(), chrono::Utc::now());
    let comparing = compare.as_deref() != Some("none");
    let (rows, totals) = sales_over_time(ctx, r.from, r.to, &r.days).await?;
    let before = if comparing {
        let days = list_days(r.prev_from, r.days.len() as i64);
        let (pr, pt) = sales_over_time(ctx, r.prev_from, r.prev_to, &days).await?;
        Some((days, pr, pt))
    } else {
        None
    };
    let total_ix = 8;
    let totals_v = |t: &[i64; 9]| V::O(SALES_KEYS.iter().zip(t).map(|(k, x)| (k.to_string(), V::I(*x))).collect());
    let rows_v: Vec<V> = rows
        .iter()
        .enumerate()
        .map(|(n, (d, v))| {
            let mut values = vec![("day".to_string(), V::S(d.clone()))];
            values.extend(SALES_KEYS.iter().zip(v).map(|(k, x)| (k.to_string(), V::I(*x))));
            let prev = before.as_ref().map(|(_, pr, _)| pr.get(n).map(|p| V::I(p.1[total_ix])).unwrap_or(V::Null)).unwrap_or(V::Null);
            V::obj().set("key", V::S(d.clone())).set("values", V::O(values)).set("previous", prev).build()
        })
        .collect();
    let chart: Vec<V> = rows
        .iter()
        .enumerate()
        .map(|(n, (d, v))| {
            let prev = before.as_ref().map(|(_, pr, _)| pr.get(n).map(|p| V::I(p.1[total_ix])).unwrap_or(V::Null)).unwrap_or(V::Null);
            V::obj().set("label", V::S(d.clone())).set("value", V::I(v[total_ix])).set("previous", prev).build()
        })
        .collect();
    Ok(V::obj()
        .set("slug", V::S(slug))
        .set(
            "range",
            V::obj()
                .set("key", V::S(r.key.clone()))
                .set("from", V::S(r.days[0].clone()))
                .set("to", V::S(r.days.last().expect("days").clone()))
                .set("days", V::A(r.days.iter().map(|d| V::S(d.clone())).collect()))
                .build(),
        )
        .set(
            "previousRange",
            before.as_ref().map(|(d, _, _)| V::obj().set("from", V::S(d[0].clone())).set("to", V::S(d.last().expect("days").clone())).build()).unwrap_or(V::Null),
        )
        .set("rows", V::A(rows_v))
        .set("totals", totals_v(&totals))
        .set("previousTotals", before.as_ref().map(|(_, _, t)| totals_v(t)).unwrap_or(V::Null))
        .set("chart", V::A(chart))
        .set("profit", V::Null)
        .set("payback", V::Null)
        .build())
}
