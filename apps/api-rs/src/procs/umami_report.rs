//! `umami.report` (`umamiReportFor`, packages/api/src/services/umami.service.ts; the client's
//! `report` and the pure readers in packages/plugin-umami/src/report.ts): the Analytics page's
//! visitor section for one range, always a drawable state. The eight Umami calls go out at once
//! like TS's `Promise.all` (stats, pageviews, then one metrics list per breakdown, each trying the
//! next type name on a 400). Promise.all rejects with whichever failure lands first; when the
//! failures differ the winner is a race, so that case hands back.
use super::analytics_overview::resolve;
use super::home_analytics::iso_date;
use super::outside::{self, Code};
use super::umami as um;
use super::{exec_c, In, R};
use crate::rpc::{Out, V};
use crate::{zprog, Ctx};
use chrono::{Datelike, Utc};
use serde_json::Value;

const TIMEZONE: &str = "Asia/Kolkata";
const ID: &str = "umami";
const BREAKDOWNS: [(&str, &[&str]); 6] = [
    ("pages", &["path", "url"]),
    ("referrers", &["referrer"]),
    ("campaigns", &["utmCampaign"]),
    ("devices", &["device"]),
    ("browsers", &["browser"]),
    ("countries", &["country"]),
];
const LIMIT: usize = 10;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// A JS number: integral values print as integers.
fn n(x: f64) -> V {
    if x.is_finite() && x.fract() == 0.0 && x.abs() < 9_007_199_254_740_992.0 {
        V::I(x as i64)
    } else {
        V::F(x)
    }
}

fn is_record(v: &Value) -> bool {
    v.is_object()
}

/// `num`: `Number(v)` for numbers and strings, finite and above zero, else 0.
fn num(v: Option<&Value>) -> R<f64> {
    let x = match v {
        Some(Value::Number(k)) => k.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => {
            let t = super::mo_values::js_trim(s);
            if t.is_empty() {
                0.0
            } else if t.len() > 1 && t.starts_with('0') && matches!(t.as_bytes()[1], b'x' | b'X' | b'o' | b'O' | b'b' | b'B') {
                return Err(hand_back("umami number written in hex/octal/binary"));
            } else if t.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'+' | b'-')) {
                t.parse::<f64>().unwrap_or(f64::NAN)
            } else {
                // `Infinity` and words are NaN or infinite in JS; either way 0 below.
                f64::NAN
            }
        }
        _ => f64::NAN,
    };
    Ok(if x.is_finite() && x > 0.0 { x } else { 0.0 })
}

/// `current`: Umami 3 (`12`) or Umami 2 (`{ value: 12 }`).
fn current(v: Option<&Value>) -> R<f64> {
    match v {
        Some(o) if is_record(o) => num(o.get("value")),
        other => num(other),
    }
}

const TOTALS: [&str; 5] = ["pageviews", "visitors", "visits", "bounces", "totaltime"];

type Totals = [f64; 5];

/// `toUmamiStats`.
fn to_stats(raw: &Value) -> R<(Totals, Option<Totals>)> {
    let empty = Value::Object(Default::default());
    let body = if is_record(raw) { raw } else { &empty };
    let mut now = [0.0; 5];
    for (i, k) in TOTALS.iter().enumerate() {
        now[i] = current(body.get(*k))?;
    }
    if let Some(before) = body.get("comparison").filter(|c| is_record(c)) {
        let mut prev = [0.0; 5];
        for (i, k) in TOTALS.iter().enumerate() {
            prev[i] = current(before.get(*k))?;
        }
        return Ok((now, Some(prev)));
    }
    let has_prev = TOTALS.iter().any(|k| body.get(*k).is_some_and(|v| is_record(v) && v.get("prev").is_some()));
    if !has_prev {
        return Ok((now, None));
    }
    let mut prev = [0.0; 5];
    for (i, k) in TOTALS.iter().enumerate() {
        prev[i] = match body.get(*k) {
            Some(v) if is_record(v) => num(v.get("prev"))?,
            _ => 0.0,
        };
    }
    Ok((now, Some(prev)))
}

/// `umamiKpis`.
fn kpis(now: &Totals, prev: &Option<Totals>) -> Vec<V> {
    let value = |id: &str, t: &Totals| -> f64 {
        let [pageviews, visitors, visits, bounces, totaltime] = *t;
        match id {
            "visitors" => visitors,
            "visits" => visits,
            "pageviews" => pageviews,
            "bounceRate" => {
                if visits > 0.0 {
                    (bounces / visits).min(1.0)
                } else {
                    0.0
                }
            }
            _ => {
                if visits > 0.0 {
                    totaltime / visits
                } else {
                    0.0
                }
            }
        }
    };
    ["visitors", "visits", "pageviews", "bounceRate", "visitDuration"]
        .iter()
        .map(|id| {
            let v = value(id, now);
            let p = prev.as_ref().map(|t| value(id, t));
            let delta = match p {
                Some(p) if p != 0.0 => n((v - p) / p),
                _ => V::Null,
            };
            V::O(vec![("id".into(), V::S((*id).into())), ("value".into(), n(v)), ("previous".into(), p.map(n).unwrap_or(V::Null)), ("delta".into(), delta)])
        })
        .collect()
}

/// `points`: array items that are records with a `y`.
fn points(raw: Option<&Value>) -> Vec<&serde_json::Map<String, Value>> {
    match raw {
        Some(Value::Array(a)) => a.iter().filter_map(|p| p.as_object()).filter(|o| o.contains_key("y")).collect(),
        _ => vec![],
    }
}

/// `String(p.x ?? '')`.
fn js_string(v: Option<&Value>) -> R<String> {
    Ok(match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(k)) if k.is_i64() || k.is_u64() => k.to_string(),
        Some(_) => return Err(hand_back("umami series label that is not text")),
    })
}

/// `toDailySeries`.
fn daily(raw: Option<&Value>, days: &[String]) -> R<Vec<V>> {
    let mut by_day: Vec<(String, f64)> = vec![];
    for p in points(raw) {
        let label = js_string(p.get("x"))?;
        let units: Vec<u16> = label.encode_utf16().take(10).collect();
        let day = String::from_utf16_lossy(&units);
        let y = num(p.get("y"))?;
        match by_day.iter_mut().find(|(d, _)| *d == day) {
            Some(e) => e.1 += y,
            None => by_day.push((day, y)),
        }
    }
    Ok(days.iter().map(|d| n(by_day.iter().find(|(x, _)| x == d).map(|(_, y)| *y).unwrap_or(0.0))).collect())
}

/// `toRows`.
fn to_rows(raw: &Value) -> R<Vec<V>> {
    let mut rows: Vec<(Option<String>, f64)> = vec![];
    for p in points(Some(raw)) {
        let label = match p.get("x") {
            Some(Value::String(s)) if !super::mo_values::js_trim(s).is_empty() => Some(super::mo_values::js_trim(s).to_string()),
            _ => None,
        };
        rows.push((label, num(p.get("y"))?));
    }
    rows.retain(|r| r.1 > 0.0);
    rows.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    rows.truncate(LIMIT);
    let total: f64 = rows.iter().map(|r| r.1).sum();
    Ok(rows
        .into_iter()
        .map(|(label, count)| {
            V::O(vec![
                ("label".into(), label.map(V::S).unwrap_or(V::Null)),
                ("count".into(), n(count)),
                ("share".into(), n(if total > 0.0 { count / total } else { 0.0 })),
            ])
        })
        .collect())
}

/// The client's `send` (GET with a query), statuses mapped like `fetch_json`.
async fn send(base: &str, key: &str, path: &str, query: &[(&str, String)]) -> Result<Value, Code> {
    let mut url = url::Url::parse(&format!("{base}{path}")).map_err(|_| Code::Unreachable)?;
    {
        let mut q = url.query_pairs_mut();
        for (k, v) in query {
            q.append_pair(k, v);
        }
    }
    let headers = [("accept", "application/json".to_string()), ("authorization", format!("Bearer {key}"))];
    outside::fetch_json(url.as_str(), &headers, "UMAMI_TRUSTED_ORIGINS", 15_000, um::MAX_BYTES).await
}

/// `breakdown`: each type name in turn while Umami answers 400; empty when none is known.
async fn breakdown(base: &str, key: &str, site: &str, types: &[&str], span: &[(&str, String)]) -> Result<Value, Code> {
    for t in types {
        let mut q = span.to_vec();
        q.push(("type", t.to_string()));
        q.push(("limit", LIMIT.to_string()));
        match send(base, key, &format!("{site}/metrics"), &q).await {
            Ok(v) => return Ok(v),
            Err(Code::BadRequest) => continue,
            Err(c) => return Err(c),
        }
    }
    Ok(Value::Array(vec![]))
}

fn state_error(message: String) -> V {
    V::O(vec![("state".into(), V::S("error".into())), ("message".into(), V::S(message))])
}

/// `umami.report`.
pub async fn report(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = super::kit_writes_a::parse_in(zprog!("in_umami_report"), &i)?;
    let range = input.get("range").cloned().unwrap_or(Value::Null);
    let key = range.get("key").and_then(Value::as_str).unwrap_or("30d").to_string();
    let day = |k: &str| -> R<Option<(i32, u32, u32)>> {
        match range.get(k).and_then(Value::as_str) {
            None => Ok(None),
            Some(s) => iso_date(s).map(Some).ok_or_else(|| hand_back("range date zod passed but iso_date refuses")),
        }
    };
    let (from, to) = (day("from")?, day("to")?);
    let (installed, raw) = super::kit_batch4::app_entry(ctx, ID).await?;
    if !installed {
        return Ok(V::O(vec![("state".into(), V::S("not-installed".into()))]));
    }
    let settings = um::parse_settings(&raw)?;
    let view = um::view(&settings)?;
    if view.get("reporting") != Some(&Value::Bool(true)) {
        let tracking = view.get("tracking").and_then(Value::as_bool).unwrap_or(false);
        return Ok(V::O(vec![("state".into(), V::S("not-connected".into())), ("tracking".into(), V::Bool(tracking))]));
    }
    let now = Utc::now();
    let now = chrono::DateTime::from_timestamp_millis(now.timestamp_millis()).unwrap_or(now);
    let r = resolve(&key, from, to, None, now);
    if r.from.year() < 1000 || r.to.year() > 9999 {
        return Err(hand_back("range outside the years JS dates print alike"));
    }
    let (base, api_key) = match um::client_for(ctx, &settings) {
        Ok(x) => x,
        Err(Out::Err(e)) if e.code == "BAD_REQUEST" => return Ok(state_error(e.message)),
        Err(o) => return Err(o),
    };
    let website = um::s(&settings, "websiteId").to_string();
    // A checked UUID: `encodeURIComponent` leaves it as it is.
    let site = format!("/websites/{website}");
    let span = vec![("startAt", r.from.timestamp_millis().to_string()), ("endAt", (r.to.timestamp_millis() - 1).to_string())];
    let mut trend_q = span.clone();
    trend_q.push(("unit", "day".into()));
    trend_q.push(("timezone", TIMEZONE.into()));
    let (stats_path, trend_path) = (format!("{site}/stats"), format!("{site}/pageviews"));
    let (stats, trend, b0, b1, b2, b3, b4, b5) = tokio::join!(
        send(&base, &api_key, &stats_path, &span),
        send(&base, &api_key, &trend_path, &trend_q),
        breakdown(&base, &api_key, &site, BREAKDOWNS[0].1, &span),
        breakdown(&base, &api_key, &site, BREAKDOWNS[1].1, &span),
        breakdown(&base, &api_key, &site, BREAKDOWNS[2].1, &span),
        breakdown(&base, &api_key, &site, BREAKDOWNS[3].1, &span),
        breakdown(&base, &api_key, &site, BREAKDOWNS[4].1, &span),
        breakdown(&base, &api_key, &site, BREAKDOWNS[5].1, &span),
    );
    let all = [stats, trend, b0, b1, b2, b3, b4, b5];
    let errors: Vec<Code> = all.iter().filter_map(|x| x.as_ref().err().copied()).collect();
    if let Some(first) = errors.first() {
        if errors.iter().any(|c| c != first) {
            return Err(hand_back("umami calls failed differently: Promise.all keeps whichever lands first"));
        }
        return Ok(state_error(um::failure(*first)));
    }
    let [stats, trend, lists @ ..] = all.map(|x| x.unwrap_or(Value::Null));
    let empty = Value::Object(Default::default());
    let tbody = if is_record(&trend) { &trend } else { &empty };
    let visitors = daily(tbody.get("sessions"), &r.days)?;
    let pageviews = daily(tbody.get("pageviews"), &r.days)?;
    let mut breakdowns = vec![];
    for (k, raw) in BREAKDOWNS.iter().zip(lists.iter()) {
        breakdowns.push((k.0.to_string(), V::A(to_rows(raw)?)));
    }
    let (now_t, prev_t) = to_stats(&stats)?;
    // Reading visits is this app's use: the Installed apps list shows it as last activity.
    exec_c(
        ctx,
        &format!( // rust-api-ok: fixed SQL fragment (NEW_ID_SQL); values are $n
            r#"insert into "app_installation" ("id", "store_id", "plugin_id", "last_activity", "last_activity_at")
               values ({}, $1, $2, $3, $4)
               on conflict ("store_id", "plugin_id") do update set "last_activity" = excluded."last_activity",
                 "last_activity_at" = excluded."last_activity_at", "last_error" = null, "last_error_at" = null"#,
            super::writes::NEW_ID_SQL
        ),
        &[&ctx.scope.member.store_id, &ID, &"Read visits for Analytics", &now],
    )
    .await?;
    let url = um::normalise(um::s(&settings, "url"))?.unwrap_or_else(|| um::s(&settings, "url").to_string());
    let root = if um::is_cloud(&url) { "https://cloud.umami.is".to_string() } else { url };
    Ok(V::O(vec![
        ("state".into(), V::S("ready".into())),
        (
            "range".into(),
            V::O(vec![
                ("key".into(), V::S(r.key.clone())),
                ("from".into(), V::S(r.days.first().cloned().unwrap_or_default())),
                ("to".into(), V::S(r.days.last().cloned().unwrap_or_default())),
                ("days".into(), V::A(r.days.iter().cloned().map(V::S).collect())),
            ]),
        ),
        (
            "report".into(),
            V::O(vec![
                ("kpis".into(), V::A(kpis(&now_t, &prev_t))),
                ("visitors".into(), V::A(visitors)),
                ("pageviews".into(), V::A(pageviews)),
                ("breakdowns".into(), V::O(breakdowns)),
            ]),
        ),
        ("dashboardUrl".into(), V::S(format!("{root}/websites/{website}"))),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_like_ts() {
        let rows = to_rows(&json!([{ "x": "/a", "y": 5 }, { "x": "  ", "y": 2 }, { "x": "/b", "y": "7" }, { "x": null, "y": 0 }, "junk"])).ok().unwrap();
        assert_eq!(rows.len(), 3);
        let (now, prev) = to_stats(&json!({ "visits": { "value": 4, "prev": 2 }, "bounces": { "value": 1 } })).ok().unwrap();
        assert_eq!(now[2], 4.0);
        assert_eq!(prev.map(|p| p[2]), Some(2.0));
        assert_eq!(num(Some(&json!("Infinity"))).ok().unwrap(), 0.0);
        let d = daily(Some(&json!([{ "x": "2026-12-01 00:00:00", "y": 3 }, { "x": "2026-12-01T05:00:00", "y": 1 }])), &["2026-12-01".to_string(), "2026-12-02".to_string()]).ok().unwrap();
        assert_eq!(d.len(), 2);
    }
}
