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

/// `analytics.report` (`analyticsReport`, services/analytics-report.service.ts): the builders in
/// `report_builders.rs`; a report without one there hands back to TS. An unknown or unavailable
/// slug runs Sales over time, as in TS.
pub async fn report(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::analytics_overview::{list_days, parse_range, resolve};
    use super::report_builders::{build, num, Data, Span};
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
    let find = |s: &str| REPORTS.as_array().and_then(|a| a.iter().find(|r| r.get("slug").and_then(Value::as_str) == Some(s)));
    let def = match find(&slug) {
        Some(r) if r.get("available").and_then(Value::as_bool) == Some(true) => r,
        _ => find("sales-over-time").expect("sales-over-time"),
    };
    let slug = def.get("slug").and_then(Value::as_str).unwrap_or("").to_string();
    let ranged = def.get("ranged").and_then(Value::as_bool) == Some(true);
    let metric = def.get("metric").and_then(Value::as_str).unwrap_or("").to_string();
    let chart_kind = def.get("chart").and_then(Value::as_str).unwrap_or("");
    let first_col = def.get("columns").and_then(|c| c.get(0));
    let first_id = first_col.and_then(|c| c.get("id")).and_then(Value::as_str).unwrap_or("").to_string();
    let daily = first_col.and_then(|c| c.get("kind")).and_then(Value::as_str) == Some("date");

    let now = chrono::Utc::now();
    let r = resolve(&key, from, to, compare.as_deref(), now);
    let span = Span { from: r.from, to: r.to, days: r.days.clone(), now };
    let comparing = ranged && compare.as_deref() != Some("none");
    let before = comparing.then(|| Span { from: r.prev_from, to: r.prev_to, days: list_days(r.prev_from, r.days.len() as i64), now });
    let Some(current) = build(ctx, &slug, &span).await? else {
        return Err(Out::Fallback(format!("report builder {slug} not ported")));
    };
    let previous: Option<Data> = match &before {
        Some(b) => build(ctx, &slug, b).await?,
        None => None,
    };
    let metric_of = |vals: &[(String, V)]| vals.iter().find(|(k, _)| *k == metric).and_then(|(_, v)| num(v));
    let fnum = |x: Option<f64>| x.map(super::report_builders::jsn).unwrap_or(V::Null);
    let rows: Vec<V> = current
        .rows
        .iter()
        .enumerate()
        .map(|(n, row)| {
            let prev = match &previous {
                None => V::Null,
                Some(p) if daily => fnum(p.rows.get(n).and_then(|x| metric_of(&x.values))),
                Some(p) => fnum(p.rows.iter().find(|x| x.key == row.key).and_then(|x| metric_of(&x.values))),
            };
            V::obj().set("key", V::S(row.key.clone())).set("values", V::O(row.values.clone())).set("previous", prev).build()
        })
        .collect();
    let label = |vals: &[(String, V)]| match vals.iter().find(|(k, _)| *k == first_id).map(|(_, v)| v) {
        Some(V::S(s)) => Ok(s.clone()),
        Some(V::I(x)) => Ok(x.to_string()),
        None | Some(V::Null) => Ok(String::new()),
        Some(_) => Err(Out::Fallback("report label not text".into())),
    };
    let mut chart = vec![];
    if let Some(series) = &current.series {
        for (n, (label, value)) in series.iter().enumerate() {
            let prev = previous.as_ref().and_then(|p| p.series.as_ref()).and_then(|ps| ps.get(n)).map(|x| V::I(x.1)).unwrap_or(V::Null);
            chart.push(V::obj().set("label", V::S(label.clone())).set("value", V::I(*value)).set("previous", prev).build());
        }
    } else if chart_kind == "series" {
        for (n, row) in current.rows.iter().enumerate() {
            let prev = match &previous {
                Some(p) if daily => fnum(p.rows.get(n).and_then(|x| metric_of(&x.values))),
                _ => V::Null,
            };
            chart.push(V::obj().set("label", V::S(label(&row.values)?)).set("value", fnum(Some(metric_of(&row.values).unwrap_or(0.0)))).set("previous", prev).build());
        }
    } else {
        for row in current.rows.iter().filter(|x| metric_of(&x.values).unwrap_or(0.0) > 0.0).take(10) {
            chart.push(V::obj().set("label", V::S(label(&row.values)?)).set("value", fnum(Some(metric_of(&row.values).unwrap_or(0.0)))).set("previous", V::Null).build());
        }
    }
    Ok(V::obj()
        .set("slug", V::S(slug))
        .set(
            "range",
            V::obj()
                .set("key", V::S(if ranged { r.key.clone() } else { "today".into() }))
                .set("from", V::S(r.days[0].clone()))
                .set("to", V::S(r.days.last().expect("days").clone()))
                .set("days", V::A(r.days.iter().map(|d| V::S(d.clone())).collect()))
                .build(),
        )
        .set(
            "previousRange",
            before.as_ref().map(|b| V::obj().set("from", V::S(b.days[0].clone())).set("to", V::S(b.days.last().expect("days").clone())).build()).unwrap_or(V::Null),
        )
        .set("rows", V::A(rows))
        .set("totals", V::O(current.totals.clone()))
        .set("previousTotals", previous.as_ref().map(|p| V::O(p.totals.clone())).unwrap_or(V::Null))
        .set("chart", V::A(chart))
        .set("profit", current.extra.iter().find(|(k, _)| k == "profit").map(|(_, v)| v.clone()).unwrap_or(V::Null))
        .set("payback", current.extra.iter().find(|(k, _)| k == "payback").map(|(_, v)| v.clone()).unwrap_or(V::Null))
        .build())
}
