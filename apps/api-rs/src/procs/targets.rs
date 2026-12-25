//! `analytics.targets.list` (`listTargets`, services/analytics-targets.service.ts): the store's
//! targets with progress, newest period first. Each period's figures are `dashboard.analytics`
//! (`homeAnalytics`, compare 'none') from the period's start to today or its end.
use super::home::ist;
use super::{query_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{NaiveDate, Utc};
use std::collections::HashMap;

const RATE_METRICS: &[&str] = &["aov", "conversion", "codShare"];

fn day_number(iso: &str) -> i64 {
    NaiveDate::parse_from_str(iso, "%Y-%m-%d").map(|d| d.signed_duration_since(NaiveDate::from_ymd_opt(1970, 1, 1).expect("epoch")).num_days()).unwrap_or(0)
}

fn field<'a>(v: &'a V, k: &str) -> Option<&'a V> {
    match v {
        V::O(f) => f.iter().find(|(x, _)| x == k).map(|(_, v)| v),
        _ => None,
    }
}

fn as_f64(v: &V) -> Option<f64> {
    match v {
        V::I(n) => Some(*n as f64),
        V::F(f) => Some(*f),
        _ => None,
    }
}

/// `targetStatus`.
fn status(metric: &str, value: f64, target: f64, start: &str, end: &str, today: &str) -> &'static str {
    if today < start {
        return "scheduled";
    }
    let over = today > end;
    let reached = value >= target;
    let rate = RATE_METRICS.contains(&metric);
    if reached && (over || !rate) {
        return "achieved";
    }
    if over {
        return "ended";
    }
    if rate {
        return if reached { "on_track" } else { "behind" };
    }
    let s = day_number(start);
    let total = day_number(end) - s + 1;
    let gone = total.min((day_number(today) - s + 1).max(0));
    let share = if total > 0 { gone as f64 / total as f64 } else { 1.0 };
    if value >= target * share {
        "on_track"
    } else {
        "behind"
    }
}

pub async fn list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let today = Utc::now().with_timezone(&ist()).format("%Y-%m-%d").to_string();
    let rows = query_c(
        ctx,
        // rust-api-ok: every target the store saved, like TS (a handful: one per metric and period).
        r#"select "id", "name", "metric", "target_value"::text, "period_start"::text, "period_end"::text, "on_dashboard", "created_at" from "analytics_target" order by "analytics_target"."period_start" desc, "analytics_target"."created_at" asc"#,
        &[],
    )
    .await?;
    let span = |end: &str| if end < today.as_str() { end.to_string() } else { today.clone() };
    let mut reads: HashMap<(String, String), Option<V>> = HashMap::new();
    for r in &rows {
        let (start, end): (String, String) = (r.get(4), r.get(5));
        let to = span(&end);
        if reads.contains_key(&(start.clone(), to.clone())) {
            continue;
        }
        let read = if start > to {
            None
        } else {
            let input = serde_json::json!({ "from": start, "to": to, "compare": "none" });
            Some(super::home_analytics::analytics(ctx, In::new(input)).await?)
        };
        reads.insert((start, to), read);
    }
    let out = rows
        .iter()
        .map(|r| {
            let (metric, tv, start, end): (String, String, String, String) = (r.get(2), r.get(3), r.get(4), r.get(5));
            let to = span(&end);
            let current = reads
                .get(&(start.clone(), to))
                .and_then(|x| x.as_ref())
                .and_then(|read| field(read, "metrics"))
                .and_then(|m| field(m, &metric))
                .and_then(|f| field(f, "value"))
                .cloned()
                .filter(|v| !matches!(v, V::Null))
                .unwrap_or(V::I(0));
            let target: f64 = tv.parse().unwrap_or(f64::NAN);
            let value = as_f64(&current).unwrap_or(0.0);
            let progress = if target > 0.0 { V::F((value / target * 100.0).floor()) } else { V::Null };
            let days_left = (day_number(&end) - day_number(&today).max(day_number(&start)) + 1).max(0);
            V::obj()
                .set("id", super::cell(r, 0))
                .set("name", super::cell(r, 1))
                .set("metric", metric.clone())
                .set("targetValue", V::F(target))
                .set("period", V::obj().set("start", start.clone()).set("end", end.clone()).build())
                .set("onDashboard", super::cell(r, 6))
                .set("current", current)
                .set("progress", progress)
                .set("status", status(&metric, value, target, &start, &end, &today))
                .set("daysLeft", days_left)
                .set("createdAt", super::cell(r, 7))
                .build()
        })
        .collect();
    Ok(V::A(out))
}
