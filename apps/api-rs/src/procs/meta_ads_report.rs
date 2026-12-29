//! Ads results figures (`metaAds.report`, `metaAds.campaign`; packages/core/src/meta-ads/
//! {report,report-build,attribution,orders,math,days}.ts). Read-only: Meta's copied rows and our
//! own ad-click orders, never a Meta call. Rows are read with the same SQL (no order) as TS, so
//! ties keep the same order on both sides.
use super::{query_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

const DAY_MS: i64 = 86_400_000;
const HINT_DAYS: i64 = 7;
const CLICK_WINDOW_MS: i64 = 7 * DAY_MS;
const CLOCK_SKEW_MS: i64 = 60_000;
const IST_MS: i64 = 19_800_000;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// JS `Math.round` (half up).
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

fn day_date(d: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(d, "%Y-%m-%d").ok()
}

fn shift_day(day: &str, n: i64) -> String {
    let d = day_date(day).expect("checked day");
    (d + Duration::days(n)).format("%Y-%m-%d").to_string()
}

fn days_in(from: &str, to: &str) -> i64 {
    let span = (day_date(to).expect("day") - day_date(from).expect("day")).num_days();
    (span + 1).max(1)
}

fn each_day(from: &str, to: &str) -> Vec<String> {
    (0..days_in(from, to)).map(|i| shift_day(from, i)).collect()
}

fn previous(from: &str, to: &str) -> (String, String) {
    let n = days_in(from, to);
    (shift_day(from, -n), shift_day(from, -1))
}

/// `dayKey(at, 'Asia/Kolkata')`.
fn day_of(ms: i64) -> String {
    super::kit_batch8::day_key_ist(ms)
}

/// `Range`: two `YYYY-MM-DD` days, from <= to, at most 400 days apart. Anything zod would
/// refuse (or a day JS reads differently) goes back to TS, which answers its own 400.
fn range_of(v: Option<&Value>) -> R<(String, String)> {
    let o = v.and_then(Value::as_object).ok_or_else(|| hand_back("range: not an object"))?;
    let re = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}$").expect("day re");
    let day = |k: &str| -> R<String> {
        let s = o.get(k).and_then(Value::as_str).ok_or_else(|| hand_back(format!("range.{k}")))?;
        if !re.is_match(s) || day_date(s).is_none() {
            return Err(hand_back(format!("range.{k}: not a day (zod 400 on TS)")));
        }
        Ok(s.to_string())
    };
    let (from, to) = (day("from")?, day("to")?);
    // The refines, as TS runs them.
    if from > to {
        return Err(hand_back("The range ends before it starts. (zod refine)"));
    }
    if (day_date(&to).expect("day") - day_date(&from).expect("day")).num_days() > 400 {
        return Err(hand_back("Pick at most a year. (zod refine)"));
    }
    Ok((from, to))
}

#[derive(Clone)]
struct AdRow {
    day: String,
    campaign_id: String,
    campaign_name: String,
    adset_id: String,
    adset_name: String,
    ad_id: String,
    ad_name: String,
    spend: i64,
    clicks: i64,
    link_clicks: i64,
    meta_purchases: i64,
}

struct Setting {
    id: String,
    name: String,
    status: String,
    budget: Option<i64>,
    objective: Option<String>,
    started: Option<DateTime<Utc>>,
}

#[derive(Clone)]
struct Order {
    id: V,
    number: i64,
    placed: DateTime<Utc>,
    total: i64,
    clicked: DateTime<Utc>,
    customer_name: Option<String>,
    payment_method: Option<String>,
    campaign: Option<String>,
    ad_set: Option<String>,
    ad: Option<String>,
    state: &'static str,
    reason: Option<&'static str>,
    net: i64,
    pending: i64,
    campaign_id: Option<String>,
    adset_id: Option<String>,
    ad_id: Option<String>,
}

async fn load_rows(ctx: &Ctx<'_>, from: &str, to: &str) -> R<Vec<AdRow>> {
    let store = ctx.scope.member.store_id;
    let rows = query_c(
        ctx,
        r#"select "day"::text, "campaign_id", "campaign_name", "adset_id", "adset_name", "ad_id", "ad_name", "spend_minor"::int8, "clicks"::int8, "link_clicks"::int8, "meta_purchases"::int8 from "meta_ads_insight" where ("meta_ads_insight"."store_id" = $1 and "meta_ads_insight"."day" >= $2::text::date and "meta_ads_insight"."day" <= $3::text::date)"#,
        &[&store, &from, &to],
    )
    .await?;
    Ok(rows
        .iter()
        .map(|r| AdRow {
            day: r.get(0),
            campaign_id: r.get(1),
            campaign_name: r.get(2),
            adset_id: r.get(3),
            adset_name: r.get(4),
            ad_id: r.get(5),
            ad_name: r.get(6),
            spend: r.get(7),
            clicks: r.get(8),
            link_clicks: r.get(9),
            meta_purchases: r.get(10),
        })
        .collect())
}

async fn load_settings(ctx: &Ctx<'_>) -> R<Vec<Setting>> {
    let store = ctx.scope.member.store_id;
    let rows = query_c(
        ctx,
        r#"select "campaign_id", "name", "status", "daily_budget_minor"::int8, "objective", "started_at" from "meta_ads_campaign" where "meta_ads_campaign"."store_id" = $1"#,
        &[&store],
    )
    .await?;
    Ok(rows.iter().map(|r| Setting { id: r.get(0), name: r.get(1), status: r.get(2), budget: r.get(3), objective: r.get(4), started: r.get(5) }).collect())
}

/// `classifyAdOrder`.
#[allow(clippy::too_many_arguments)]
fn classify(placed: i64, clicked: i64, status: &str, rto: bool, net: i64, cod: bool, payment: &str, fulfil: &str, delivered: bool, paid_at: bool) -> (&'static str, Option<&'static str>, i64, i64) {
    let age = placed - clicked;
    if age < -CLOCK_SKEW_MS || age > CLICK_WINDOW_MS {
        return ("excluded", Some("outside_window"), 0, 0);
    }
    if status == "cancelled" {
        return ("excluded", Some("cancelled"), 0, 0);
    }
    if rto {
        return ("excluded", Some("rto"), 0, 0);
    }
    let paid = matches!(payment, "paid" | "partially_refunded" | "refunded");
    let done = if cod { paid || fulfil == "delivered" || delivered } else { paid_at || paid || payment == "partially_paid" };
    if !done {
        return ("pending", None, 0, net);
    }
    if net <= 0 {
        return ("excluded", Some("refunded"), 0, 0);
    }
    ("sale", None, net, 0)
}

/// `loadAdOrders` (orders placed in the range, India days, with a Meta ad click), classified.
/// The order's Meta ad click: the kept `adClick`, else the order's own last visit when it was a
/// Meta ad (`paid_social` + a Meta source; `term` = ad set, `content` = ad), as orders.ts `touch`.
async fn load_orders(ctx: &Ctx<'_>, from: &str, to: &str) -> R<Vec<Order>> {
    let store = ctx.scope.member.store_id;
    let start = DateTime::<Utc>::from_timestamp_millis(day_date(from).expect("day").and_hms_opt(0, 0, 0).expect("t").and_utc().timestamp_millis() - IST_MS).expect("t");
    let end_day = shift_day(to, 1);
    let end = DateTime::<Utc>::from_timestamp_millis(day_date(&end_day).expect("day").and_hms_opt(0, 0, 0).expect("t").and_utc().timestamp_millis() - IST_MS).expect("t");
    let rows = query_c(
        ctx,
        r#"select "order"."id", "order"."number"::int8, "order"."placed_at", "order"."total_paise"::int8, "order"."carried_over_paise"::int8, coalesce((select sum("refund"."amount_paise") from "refund" where "refund"."order_id" = "order"."id" and "refund"."status" in ('processed', 'manual')), 0)::int8, "order"."payment_method", "order"."status", "order"."payment_status", "order"."fulfillment_status", "order"."checkout_paid_at", "order"."delivered_at", exists (select 1 from "shipment" where "shipment"."order_id" = "order"."id" and "shipment"."status" = 'rto'), (case when jsonb_typeof("order"."attribution"->'adClick') = 'object' then "order"."attribution"->'adClick' when "order"."attribution"->>'channel' = 'paid_social' and lower("order"."attribution"->>'source') in ('fb', 'ig', 'an', 'msg', 'th', 'facebook', 'instagram', 'messenger', 'threads', 'meta') then jsonb_build_object('channel', 'paid_social', 'at', "order"."attribution"->>'at', 'campaign', "order"."attribution"->>'campaign', 'adSet', "order"."attribution"->>'term', 'ad', "order"."attribution"->>'content') end)->>'at', (case when jsonb_typeof("order"."attribution"->'adClick') = 'object' then "order"."attribution"->'adClick' when "order"."attribution"->>'channel' = 'paid_social' and lower("order"."attribution"->>'source') in ('fb', 'ig', 'an', 'msg', 'th', 'facebook', 'instagram', 'messenger', 'threads', 'meta') then jsonb_build_object('channel', 'paid_social', 'at', "order"."attribution"->>'at', 'campaign', "order"."attribution"->>'campaign', 'adSet', "order"."attribution"->>'term', 'ad', "order"."attribution"->>'content') end)->>'campaign', (case when jsonb_typeof("order"."attribution"->'adClick') = 'object' then "order"."attribution"->'adClick' when "order"."attribution"->>'channel' = 'paid_social' and lower("order"."attribution"->>'source') in ('fb', 'ig', 'an', 'msg', 'th', 'facebook', 'instagram', 'messenger', 'threads', 'meta') then jsonb_build_object('channel', 'paid_social', 'at', "order"."attribution"->>'at', 'campaign', "order"."attribution"->>'campaign', 'adSet', "order"."attribution"->>'term', 'ad', "order"."attribution"->>'content') end)->>'adSet', (case when jsonb_typeof("order"."attribution"->'adClick') = 'object' then "order"."attribution"->'adClick' when "order"."attribution"->>'channel' = 'paid_social' and lower("order"."attribution"->>'source') in ('fb', 'ig', 'an', 'msg', 'th', 'facebook', 'instagram', 'messenger', 'threads', 'meta') then jsonb_build_object('channel', 'paid_social', 'at', "order"."attribution"->>'at', 'campaign', "order"."attribution"->>'campaign', 'adSet', "order"."attribution"->>'term', 'ad', "order"."attribution"->>'content') end)->>'ad', "customer"."name" from "order" left join "customer" on "customer"."id" = "order"."customer_id" where ("order"."store_id" = $1 and "order"."placed_at" >= $2 and "order"."placed_at" < $3 and "order"."status" <> 'draft' and "order"."is_test" = false and (case when jsonb_typeof("order"."attribution"->'adClick') = 'object' then "order"."attribution"->'adClick' when "order"."attribution"->>'channel' = 'paid_social' and lower("order"."attribution"->>'source') in ('fb', 'ig', 'an', 'msg', 'th', 'facebook', 'instagram', 'messenger', 'threads', 'meta') then jsonb_build_object('channel', 'paid_social', 'at', "order"."attribution"->>'at', 'campaign', "order"."attribution"->>'campaign', 'adSet', "order"."attribution"->>'term', 'ad', "order"."attribution"->>'content') end)->>'channel' = 'paid_social')"#,
        &[&store, &start, &end],
    )
    .await?;
    let mut out = vec![];
    for r in &rows {
        let Some(at) = r.get::<_, Option<String>>(13).filter(|s| !s.is_empty()) else { continue };
        let clicked = match DateTime::parse_from_rfc3339(&at) {
            Ok(d) => d.with_timezone(&Utc),
            Err(_) => return Err(hand_back("an ad click time that is not ISO (JS Date parsing)")),
        };
        let placed: DateTime<Utc> = r.get(2);
        let total: i64 = r.get(3);
        let carried: Option<i64> = r.get(4);
        let refunded: i64 = r.get(5);
        let net = (total - carried.unwrap_or(0) - refunded).max(0);
        let method: Option<String> = r.get(6);
        let status: String = r.get(7);
        let payment: String = r.get(8);
        let fulfil: String = r.get(9);
        let paid_at = r.get::<_, Option<DateTime<Utc>>>(10).is_some();
        let delivered = r.get::<_, Option<DateTime<Utc>>>(11).is_some();
        let rto: bool = r.get(12);
        let (state, reason, n, p) = classify(placed.timestamp_millis(), clicked.timestamp_millis(), &status, rto, net, method.as_deref() == Some("cod"), &payment, &fulfil, delivered, paid_at);
        out.push(Order {
            id: super::cell(r, 0),
            number: r.get(1),
            placed,
            total,
            clicked,
            customer_name: r.get(17),
            payment_method: method,
            campaign: r.get(14),
            ad_set: r.get(15),
            ad: r.get(16),
            state,
            reason,
            net: n,
            pending: p,
            campaign_id: None,
            adset_id: None,
            ad_id: None,
        });
    }
    Ok(out)
}

struct Names {
    campaigns: Vec<(String, String)>,
    adsets: Vec<(String, String, String)>,
    ads: Vec<(String, String, String, String)>,
}

/// An insertion-ordered map, like JS `Map` (set on an existing key keeps its place).
fn upsert<T>(list: &mut Vec<(String, T)>, k: &str, v: T) {
    match list.iter_mut().find(|(x, _)| x == k) {
        Some(e) => e.1 = v,
        None => list.push((k.to_string(), v)),
    }
}

fn names_of(rows: &[AdRow], campaigns: &[Setting]) -> Names {
    let mut c: Vec<(String, String)> = vec![];
    let mut s: Vec<(String, (String, String))> = vec![];
    let mut a: Vec<(String, (String, String, String))> = vec![];
    for k in campaigns {
        upsert(&mut c, &k.id, k.name.clone());
    }
    for r in rows {
        if !c.iter().any(|(id, _)| *id == r.campaign_id) {
            c.push((r.campaign_id.clone(), r.campaign_name.clone()));
        }
        upsert(&mut s, &r.adset_id, (r.adset_name.clone(), r.campaign_id.clone()));
        upsert(&mut a, &r.ad_id, (r.ad_name.clone(), r.adset_id.clone(), r.campaign_id.clone()));
    }
    Names {
        campaigns: c,
        adsets: s.into_iter().map(|(id, (n, c))| (id, n, c)).collect(),
        ads: a.into_iter().map(|(id, (n, s, c))| (id, n, s, c)).collect(),
    }
}

fn js_trim(s: &str) -> &str {
    super::mo_values::js_trim(s)
}

/// `matchCampaign`.
fn match_order(o: &mut Order, n: &Names) {
    let norm = |s: &str| js_trim(s).to_lowercase();
    let find = |ids: Vec<(&str, &str)>, tag: &Option<String>| -> Option<usize> {
        let raw = js_trim(tag.as_deref().unwrap_or(""));
        if raw.is_empty() {
            return None;
        }
        let t = norm(raw);
        ids.iter().position(|(id, _)| *id == raw).or_else(|| ids.iter().position(|(_, name)| norm(name) == t))
    };
    if let Some(i) = find(n.ads.iter().map(|x| (x.0.as_str(), x.1.as_str())).collect(), &o.ad) {
        let x = &n.ads[i];
        (o.campaign_id, o.adset_id, o.ad_id) = (Some(x.3.clone()), Some(x.2.clone()), Some(x.0.clone()));
        return;
    }
    if let Some(i) = find(n.adsets.iter().map(|x| (x.0.as_str(), x.1.as_str())).collect(), &o.ad_set) {
        let x = &n.adsets[i];
        (o.campaign_id, o.adset_id, o.ad_id) = (Some(x.2.clone()), Some(x.0.clone()), None);
        return;
    }
    let c = find(n.campaigns.iter().map(|x| (x.0.as_str(), x.1.as_str())).collect(), &o.campaign);
    o.campaign_id = c.map(|i| n.campaigns[i].0.clone());
}

#[derive(Default, Clone, Copy)]
struct Figures {
    spend: i64,
    sales: i64,
    orders: i64,
    pending_orders: i64,
    pending: i64,
    clicks: i64,
    link_clicks: i64,
    meta_purchases: i64,
}

fn with_gst(spend: i64) -> i64 {
    js_round(spend as f64 * (1.0 + 0.18)) as i64
}

fn return_per_rupee(sales: i64, spend_gst: i64) -> Option<f64> {
    if spend_gst <= 0 {
        return None;
    }
    Some(js_round((sales as f64 / spend_gst as f64) * 100.0) / 100.0)
}

fn figures_of<'a>(rows: impl Iterator<Item = &'a AdRow>, orders: impl Iterator<Item = &'a Order>) -> Figures {
    let mut f = Figures::default();
    for r in rows {
        f.spend += r.spend;
        f.clicks += r.clicks;
        f.link_clicks += r.link_clicks;
        f.meta_purchases += r.meta_purchases;
    }
    for o in orders {
        if o.state == "sale" {
            f.orders += 1;
            f.sales += o.net;
        } else if o.state == "pending" {
            f.pending_orders += 1;
            f.pending += o.pending;
        }
    }
    f
}

fn opt_f(v: Option<f64>) -> V {
    v.map(V::F).unwrap_or(V::Null)
}

fn figures_v(f: &Figures) -> V {
    let gst = with_gst(f.spend);
    let cpo = if f.orders <= 0 { None } else { Some(js_round(gst as f64 / f.orders as f64)) };
    V::obj()
        .set("spendPaise", f.spend)
        .set("salesPaise", f.sales)
        .set("orders", f.orders)
        .set("pendingOrders", f.pending_orders)
        .set("pendingPaise", f.pending)
        .set("clicks", f.clicks)
        .set("linkClicks", f.link_clicks)
        .set("metaPurchases", f.meta_purchases)
        .set("spendWithGstPaise", gst)
        .set("returnPerRupee", opt_f(return_per_rupee(f.sales, gst)))
        .set("costPerOrderPaise", opt_f(cpo))
        .build()
}

fn left_out<'a>(orders: impl Iterator<Item = &'a Order>) -> V {
    let mut n: HashMap<&str, i64> = HashMap::new();
    for o in orders {
        if let Some(r) = o.reason {
            *n.entry(r).or_default() += 1;
        }
    }
    let g = |k: &str| *n.get(k).unwrap_or(&0);
    V::obj().set("cancelled", g("cancelled")).set("rto", g("rto")).set("outside_window", g("outside_window")).set("refunded", g("refunded")).build()
}

/// `budgetHint` and `suggestedBudget`.
fn hint_of(recent: &Figures, budget: Option<i64>) -> (&'static str, Option<f64>) {
    let gst = with_gst(recent.spend);
    let hint = if recent.orders < 3 || gst <= 0 {
        "not_enough"
    } else {
        let back = recent.sales as f64 / gst as f64;
        if back >= 3.0 {
            "raise"
        } else if back < 1.5 {
            "lower"
        } else {
            "keep"
        }
    };
    let suggested = match budget {
        Some(b) if b != 0 && (hint == "raise" || hint == "lower") => {
            let factor = if hint == "raise" { 1.0 + 0.2 } else { 1.0 - 0.2 };
            Some(js_round((b as f64 * factor) / 1000.0) * 1000.0)
        }
        _ => None,
    };
    (hint, suggested)
}

struct Window {
    prev: (String, String),
    settings: Vec<Setting>,
    now_rows: Vec<AdRow>,
    now_orders: Vec<Order>,
    before_rows: Vec<AdRow>,
    before_orders: Vec<Order>,
    hint_rows: Vec<AdRow>,
    hint_orders: Vec<Order>,
}

async fn load_window(ctx: &Ctx<'_>, from: &str, to: &str) -> R<Window> {
    let prev = previous(from, to);
    let today = day_of(Utc::now().timestamp_millis());
    let hint = (shift_day(&today, -(HINT_DAYS - 1)), today.clone());
    let span_from = if prev.0 < hint.0 { prev.0.clone() } else { hint.0.clone() };
    let span_to = if to.to_string() > today { to.to_string() } else { today.clone() };
    let rows = load_rows(ctx, &span_from, &span_to).await?;
    let mut orders = load_orders(ctx, &span_from, &span_to).await?;
    let settings = load_settings(ctx).await?;
    let names = names_of(&rows, &settings);
    for o in &mut orders {
        match_order(o, &names);
    }
    let pick = |a: &str, b: &str| -> (Vec<AdRow>, Vec<Order>) {
        (
            rows.iter().filter(|x| x.day.as_str() >= a && x.day.as_str() <= b).cloned().collect(),
            orders
                .iter()
                .filter(|o| {
                    let d = day_of(o.placed.timestamp_millis());
                    d.as_str() >= a && d.as_str() <= b
                })
                .cloned()
                .collect(),
        )
    };
    let (now_rows, now_orders) = pick(from, to);
    let (before_rows, before_orders) = pick(&prev.0, &prev.1);
    let (hint_rows, hint_orders) = pick(&hint.0, &hint.1);
    Ok(Window { prev, settings, now_rows, now_orders, before_rows, before_orders, hint_rows, hint_orders })
}

/// `campaignSummaries`: one per campaign that spent, sold or still runs; biggest spender first.
fn summaries(rows: &[AdRow], orders: &[Order], hint_rows: &[AdRow], hint_orders: &[Order], settings: &[&Setting]) -> Vec<(Figures, V)> {
    let mut ids: Vec<String> = vec![];
    let mut add = |id: &str| {
        if !ids.iter().any(|x| x == id) {
            ids.push(id.to_string());
        }
    };
    rows.iter().for_each(|r| add(&r.campaign_id));
    orders.iter().filter_map(|o| o.campaign_id.as_deref()).for_each(&mut add);
    settings.iter().filter(|c| c.status == "ACTIVE").for_each(|c| add(&c.id));
    let mut out: Vec<(Figures, V)> = vec![];
    for id in &ids {
        let mine: Vec<&AdRow> = rows.iter().filter(|r| r.campaign_id == *id).collect();
        let figures = figures_of(mine.iter().copied(), orders.iter().filter(|o| o.campaign_id.as_deref() == Some(id)));
        let recent_rows: Vec<&AdRow> = hint_rows.iter().filter(|r| r.campaign_id == *id).collect();
        let recent = figures_of(recent_rows.iter().copied(), hint_orders.iter().filter(|o| o.campaign_id.as_deref() == Some(id)));
        // Last setting wins, as `new Map(...)` keeps the last of a repeated key.
        let s = settings.iter().rev().find(|c| c.id == *id);
        let budget = s.and_then(|s| s.budget);
        let (hint, suggested) = hint_of(&recent, budget);
        let name = match s.map(|s| s.name.as_str()).filter(|n| !n.is_empty()) {
            Some(n) => n.to_string(),
            None => mine.first().map(|r| r.campaign_name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| id.clone()),
        };
        let ads: HashSet<&str> = mine.iter().chain(recent_rows.iter()).map(|r| r.ad_id.as_str()).collect();
        let recent_gst = with_gst(recent.spend);
        let v = V::obj()
            .set("id", id.clone())
            .set("name", name)
            .set("status", s.map(|s| s.status.clone()).unwrap_or_default())
            .set("dailyBudgetPaise", budget.map(V::I).unwrap_or(V::Null))
            .set("objective", s.and_then(|s| s.objective.clone()).map(V::S).unwrap_or(V::Null))
            .set("startedAt", s.and_then(|s| s.started).map(V::Date).unwrap_or(V::Null))
            .set("ads", ads.len() as i64)
            .set("figures", figures_v(&figures))
            .set("hint", hint)
            .set("hintFigures", V::obj().set("orders", recent.orders).set("returnPerRupee", opt_f(return_per_rupee(recent.sales, recent_gst))).build())
            .set("suggestedBudgetPaise", opt_f(suggested))
            .build();
        out.push((figures, v));
    }
    out.sort_by(|a, b| b.0.spend.cmp(&a.0.spend).then(b.0.sales.cmp(&a.0.sales)));
    out
}

fn range_v(a: &str, b: &str) -> V {
    V::obj().set("from", a.to_string()).set("to", b.to_string()).build()
}

/// `metaAds.report` (`loadAdsReport`).
pub async fn report(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (from, to) = range_of(Some(i.raw()))?;
    let w = load_window(ctx, &from, &to).await?;
    let mut spend: HashMap<&str, i64> = HashMap::new();
    let mut sales: HashMap<String, i64> = HashMap::new();
    for r in &w.now_rows {
        *spend.entry(r.day.as_str()).or_default() += r.spend;
    }
    for o in w.now_orders.iter().filter(|o| o.state == "sale") {
        *sales.entry(day_of(o.placed.timestamp_millis())).or_default() += o.net;
    }
    let series: Vec<V> = each_day(&from, &to)
        .into_iter()
        .map(|d| {
            let s = *sales.get(&d).unwrap_or(&0);
            let sp = with_gst(*spend.get(d.as_str()).unwrap_or(&0));
            V::obj().set("day", d).set("salesPaise", s).set("spendWithGstPaise", sp).build()
        })
        .collect();
    let settings: Vec<&Setting> = w.settings.iter().collect();
    let campaigns = summaries(&w.now_rows, &w.now_orders, &w.hint_rows, &w.hint_orders, &settings);
    let out = V::obj()
        .set("range", range_v(&from, &to))
        .set("previous", range_v(&w.prev.0, &w.prev.1))
        .set("totals", figures_v(&figures_of(w.now_rows.iter(), w.now_orders.iter())))
        .set("before", figures_v(&figures_of(w.before_rows.iter(), w.before_orders.iter())))
        .set("series", V::A(series))
        .set("campaigns", V::A(campaigns.into_iter().map(|(_, v)| v).collect()))
        .set("unmatched", figures_v(&figures_of(std::iter::empty(), w.now_orders.iter().filter(|o| o.campaign_id.is_none()))))
        .set("leftOut", left_out(w.now_orders.iter()))
        .build();
    Ok(out)
}

/// `groupBy(rows, orders, key)`: each ad set (or ad) with its figures, biggest spender first.
fn group_by(rows: &[&AdRow], orders: &[&Order], ads: bool) -> Vec<V> {
    let key_r = |r: &AdRow| if ads { r.ad_id.clone() } else { r.adset_id.clone() };
    let key_o = |o: &Order| if ads { o.ad_id.clone() } else { o.adset_id.clone() };
    let mut ids: Vec<String> = vec![];
    for id in rows.iter().map(|r| key_r(r)).chain(orders.iter().filter_map(|o| key_o(o).filter(|s| !s.is_empty()))) {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let mut out: Vec<(i64, V)> = ids
        .into_iter()
        .map(|id| {
            let mine: Vec<&AdRow> = rows.iter().copied().filter(|r| key_r(r) == id).collect();
            let first = mine.first();
            let name = first.map(|f| if ads { f.ad_name.clone() } else { f.adset_name.clone() }).filter(|n| !n.is_empty()).unwrap_or_else(|| id.clone());
            let parent = if ads { first.map(|f| f.adset_name.clone()).unwrap_or_default() } else { String::new() };
            let f = figures_of(mine.iter().copied(), orders.iter().copied().filter(|o| key_o(o).as_deref() == Some(id.as_str())));
            (f.spend, V::obj().set("id", id).set("name", name).set("parent", parent).set("figures", figures_v(&f)).build())
        })
        .collect();
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out.into_iter().map(|(_, v)| v).collect()
}

/// `metaAds.campaign` (`loadCampaignDetail`): one campaign, its ad sets, ads and orders.
pub async fn campaign(ctx: &Ctx<'_>, i: In) -> R<V> {
    let raw = i.raw();
    let id = match raw.get("campaignId").and_then(Value::as_str) {
        Some(s) if !s.is_empty() && s.encode_utf16().count() <= 40 => s.to_string(),
        _ => return Err(hand_back("campaignId (zod 400 on TS)")),
    };
    let (from, to) = range_of(raw.get("range"))?;
    let w = load_window(ctx, &from, &to).await?;
    let rows: Vec<&AdRow> = w.now_rows.iter().filter(|r| r.campaign_id == id).collect();
    let mut orders: Vec<&Order> = w.now_orders.iter().filter(|o| o.campaign_id.as_deref() == Some(id.as_str())).collect();
    let hint_rows: Vec<AdRow> = w.hint_rows.iter().filter(|r| r.campaign_id == id).cloned().collect();
    let hint_orders: Vec<Order> = w.hint_orders.iter().filter(|o| o.campaign_id.as_deref() == Some(id.as_str())).cloned().collect();
    let settings: Vec<&Setting> = w.settings.iter().filter(|c| c.id == id).collect();
    let own_rows: Vec<AdRow> = rows.iter().map(|r| (*r).clone()).collect();
    let own_orders: Vec<Order> = orders.iter().map(|o| (*o).clone()).collect();
    let Some((_, summary)) = summaries(&own_rows, &own_orders, &hint_rows, &hint_orders, &settings).into_iter().next() else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "No such campaign.")));
    };
    // `new Map(rows.map(r => [r.adId, r.adName]))`: the last name of an ad wins.
    let mut ad_names: HashMap<&str, &str> = HashMap::new();
    for r in &w.now_rows {
        ad_names.insert(r.ad_id.as_str(), r.ad_name.as_str());
    }
    let before = figures_of(
        w.before_rows.iter().filter(|r| r.campaign_id == id),
        w.before_orders.iter().filter(|o| o.campaign_id.as_deref() == Some(id.as_str())),
    );
    let adsets = group_by(&rows, &orders, false);
    let ads = group_by(&rows, &orders, true);
    orders.sort_by(|a, b| b.placed.cmp(&a.placed));
    let list: Vec<V> = orders
        .iter()
        .map(|o| {
            let ad_name = o.ad_id.as_deref().filter(|s| !s.is_empty()).and_then(|a| ad_names.get(a).map(|s| s.to_string())).or_else(|| o.ad.clone());
            let s = |x: &Option<String>| x.clone().map(V::S).unwrap_or(V::Null);
            V::obj()
                .set("id", o.id.clone())
                .set("number", o.number)
                .set("placedAt", V::Date(o.placed))
                .set("clickedAt", V::Date(o.clicked))
                .set("customerName", s(&o.customer_name))
                .set("paymentMethod", s(&o.payment_method))
                .set("state", o.state)
                .set("reason", o.reason.map(|r| V::S(r.into())).unwrap_or(V::Null))
                .set("netPaise", o.net)
                .set("pendingPaise", o.pending)
                .set("totalPaise", o.total)
                .set("adName", ad_name.map(V::S).unwrap_or(V::Null))
                .build()
        })
        .collect();
    let out = V::obj()
        .set("campaign", summary)
        .set("before", figures_v(&before))
        .set("adsets", V::A(adsets))
        .set("ads", V::A(ads))
        .set("orders", V::A(list))
        .set("leftOut", left_out(orders.iter().copied()))
        .build();
    super::writes::record_change(ctx, "metaAds.campaign", &i, &out).await;
    Ok(out)
}
