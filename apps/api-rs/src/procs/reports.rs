//! Analytics → Reports reads: `analytics.reports` (the catalogue), `analytics.savedReports`,
//! `analytics.getSavedReport` (services/analytics-reports.ts, saved-reports.service.ts).
use super::{bad_input, cell, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::Ctx;
use serde_json::Value;
use std::sync::LazyLock;

/// `REPORTS`, written by tools/reports.ts.
static REPORTS: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!("analytics_reports.json")).expect("analytics_reports.json"));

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
