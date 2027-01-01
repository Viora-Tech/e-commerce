//! Marketing reads, the notifications overview and three Automations procedures (unswept):
//! `marketing.overview` (api marketing-overview.service.ts with growth-outcomes.service.ts,
//! marketing-sources.service.ts and analytics-buckets.ts), `marketing.campaignPerformance`
//! (campaign-performance.service.ts), `marketing.campaigns.audience` (core marketing/audience.ts
//! `campaignAudience`, the segment rules through segments.rs), `marketing.emailBrand`
//! (marketing-campaigns.service.ts `emailBrand`), `notifications.overview`
//! (notifications.service.ts `notificationsOverview`, `MESSAGE_CATALOGUE` from
//! consts/message_catalogue.json), `automations.listManual`, `automations.testRun` and
//! `automations.publish` (core automations/engine/runs.ts and workflows.ts, the piece checks of
//! kit_writes_content9.rs). `marketing.searchSummary` lives in search_console.rs.
//!
//! Hand-backs: a campaign or automation id in an order's attribution that is not a canonical
//! uuid (TS's `in (...)` would fail on it), an automation id named twice with two names, a
//! workflow TS would report piece issues for (their messages are TS's), a Zod definition issue,
//! a schedule trigger (`nextFireAt`), a test run that would walk steps or load a record, and a
//! missing store plan (TS creates it).
use super::analytics_overview::{list_days, parse_range, resolve};
use super::dashboard::{iso_day, js_trim};
use super::kit_writes_a::{back, now, parse_in, s_at, uuid_at};
use super::kit_writes_content9::{catalogue, pieces_allowed, Pieces};
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;
use uuid::Uuid;

type At = DateTime<Utc>;

const DAY_MS: i64 = 86_400_000;
const TOP_CAMPAIGNS: usize = 10;

fn iso(t: At) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// Milliseconds only, like a JS `Date`.
fn ms(t: At) -> At {
    At::from_timestamp_millis(t.timestamp_millis()).unwrap_or_default()
}

/// A JS number: integral values print as integers.
fn n(x: f64) -> V {
    if x.is_finite() && x.fract() == 0.0 && x.abs() < 9_007_199_254_740_992.0 {
        V::I(x as i64)
    } else {
        V::F(x)
    }
}

/// `delta(current, previous)`.
fn delta(c: f64, p: f64) -> V {
    if p == 0.0 {
        return if c == 0.0 { V::I(0) } else { V::Null };
    }
    n((c - p) / p)
}

/// `conversionRate(orders, sessions)`.
fn conversion(o: i64, s: i64) -> f64 {
    if s > 0 { (o as f64 / s as f64).min(1.0) } else { 0.0 }
}

/// `averageOrderValue(revenue, orders)` (`Math.round`).
fn aov(r: i64, o: i64) -> f64 {
    if o > 0 { (r as f64 / o as f64 + 0.5).floor() } else { 0.0 }
}

/// A canonical (lowercase, hyphenated) uuid: what `Map` lookups by the stored id would match.
fn canonical(s: &str) -> bool {
    Uuid::parse_str(s).is_ok_and(|u| u.to_string() == s)
}

fn opt_s(v: &Option<String>) -> V {
    v.clone().map(V::S).unwrap_or(V::Null)
}

// ---- marketing.overview ---------------------------------------------------------------------------

const SESSIONS: &str = r#"select "channel", "source", "medium", "referrer", "campaign", "campaign_id", "automation_id", "started_at" from "marketing_session" where ("marketing_session"."started_at" >= $1 and "marketing_session"."started_at" < $2)"#;
const ORDERS: &str = r#"select "placed_at", (case when "carried_over_paise" is null then "total_paise" else coalesce("total_paise" - round("total_paise"::numeric * "carried_over_paise" / nullif("total_paise", 0))::int, 0) end), "attribution"->>'channel', "attribution"->>'source', "attribution"->>'medium', "attribution"->>'referrer', "attribution"->>'campaign', "attribution"->>'campaignId', "attribution"->>'automationId', exists (select 1 from "order" prior where prior.customer_id = "order".customer_id and prior.placed_at < "order".placed_at and prior.status not in ('draft', 'cancelled') and prior.is_test = false) from "order" where (("order"."status" <> $1 and "order"."status" <> $2 and ("order"."is_test" = $3 and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled'))) and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")) and "order"."placed_at" >= $4 and "order"."placed_at" < $5)"#;
const OUTCOME_ORDERS: &str = r#"select (case when "carried_over_paise" is null then "total_paise" else coalesce("total_paise" - round("total_paise"::numeric * "carried_over_paise" / nullif("total_paise", 0))::int, 0) end), "attribution"->>'campaignId', "attribution"->>'automationId', "attribution"->>'linkId', "discount_id", "discount_code", "discount_label" from "order" where (("order"."status" <> $1 and "order"."status" <> $2 and ("order"."is_test" = $3 and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled'))) and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")) and "order"."placed_at" >= $4 and "order"."placed_at" < $5)"#;
const MESSAGES: &str = r#"select "channel", count(*) from "marketing_message" where ("marketing_message"."status" = $1 and "marketing_message"."sent_at" >= $2 and "marketing_message"."sent_at" < $3) group by "marketing_message"."channel""#;
const SUBSCRIBERS: &str = r#"select count(*) from "customer" where "customer"."accepts_marketing" = $1"#;
const NEW_SUBSCRIBERS: &str = r#"select count(*) from "customer" where ("customer"."accepts_marketing" = $1 and "customer"."marketing_consent_at" >= $2)"#;
const FUNNEL: &str = r#"select count(*)::int, count(*) filter (where "email" is not null or "phone" is not null or "status" = 'converted')::int, count(*) filter (where "status" = 'converted')::int from "cart" where ("cart"."created_at" >= $1 and "cart"."created_at" < $2)"#;

const PAID: [&str; 3] = ["paid_search", "paid_social", "other_paid"];
const CHANNELS: [&str; 12] = ["direct", "organic_search", "paid_search", "social", "paid_social", "email", "whatsapp", "sms", "ai_assistant", "referral", "affiliate", "other_paid"];

/// `trafficType(channel)`.
fn traffic_type(channel: Option<&str>) -> &'static str {
    match channel {
        None | Some("untracked") => "unknown",
        Some("direct") => "direct",
        Some(c) if PAID.contains(&c) => "paid",
        Some(c) if CHANNELS.contains(&c) => "organic",
        Some(_) => "unknown",
    }
}

/// `trafficMatches(channel, filter)`.
fn traffic_matches(channel: Option<&str>, filter: &str) -> bool {
    if filter == "all" {
        return true;
    }
    if channel.is_none_or(|c| c.is_empty() || c == "untracked") {
        return false;
    }
    let t = traffic_type(channel);
    if filter == "marketing" { t != "direct" } else { t == filter }
}

/// `normalizeSource` (marketing-sources.service.ts).
fn normalize_source(source: Option<&str>, medium: Option<&str>, referrer: Option<&str>, channel: Option<&str>) -> &'static str {
    let source = source.map(str::to_lowercase).unwrap_or_default();
    let medium = medium.map(str::to_lowercase).unwrap_or_default();
    let referrer = referrer.map(str::to_lowercase).unwrap_or_default();
    let has = |needle: &str| source.contains(needle) || referrer.contains(needle);
    if has("instagram") || source == "ig" {
        return "instagram";
    }
    if has("facebook") || source == "fb" || source == "meta" {
        return "facebook";
    }
    if has("youtube") || source == "yt" {
        return "youtube";
    }
    if has("google") || source == "adwords" || source == "googleads" {
        return "google";
    }
    if has("whatsapp") || source == "wa" || medium == "whatsapp" || channel == Some("whatsapp") {
        return "whatsapp";
    }
    if has("chatgpt") || has("openai") || has("perplexity") || has("gemini") || has("claude.ai") || has("copilot.microsoft") || channel == Some("ai_assistant") {
        return "ai_assistant";
    }
    if has("mail.") || medium == "email" || medium == "newsletter" || channel == Some("email") {
        return "email";
    }
    if channel.is_none_or(|c| c.is_empty() || c == "direct") {
        return "direct";
    }
    "other"
}

struct Sess {
    channel: String,
    source: Option<String>,
    medium: Option<String>,
    referrer: Option<String>,
    campaign: Option<String>,
    campaign_id: Option<String>,
    automation_id: Option<String>,
    at: At,
}

struct Ord {
    at: At,
    total: i64,
    channel: Option<String>,
    source: Option<String>,
    medium: Option<String>,
    referrer: Option<String>,
    campaign: Option<String>,
    campaign_id: Option<String>,
    automation_id: Option<String>,
    returning: bool,
}

impl Ord {
    /// `isAttributed`: direct and untracked orders are not credited to marketing.
    fn attributed(&self) -> bool {
        self.channel.as_deref().is_some_and(|c| !c.is_empty() && c != "direct")
    }
}

async fn sessions_in(ctx: &Ctx<'_>, from: At, to: At) -> R<Vec<Sess>> {
    Ok(query_c(ctx, SESSIONS, &[&from, &to])
        .await?
        .iter()
        .map(|r| Sess {
            channel: r.get(0),
            source: r.get(1),
            medium: r.get(2),
            referrer: r.get(3),
            campaign: r.get(4),
            campaign_id: r.get::<_, Option<Uuid>>(5).map(|u| u.to_string()),
            automation_id: r.get::<_, Option<Uuid>>(6).map(|u| u.to_string()),
            at: r.get(7),
        })
        .collect())
}

async fn orders_in(ctx: &Ctx<'_>, from: At, to: At) -> R<Vec<Ord>> {
    Ok(query_c(ctx, ORDERS, &[&"draft", &"cancelled", &false, &from, &to])
        .await?
        .iter()
        .map(|r| Ord {
            at: r.get(0),
            total: r.get::<_, i32>(1) as i64,
            channel: r.get(2),
            source: r.get(3),
            medium: r.get(4),
            referrer: r.get(5),
            campaign: r.get(6),
            campaign_id: r.get(7),
            automation_id: r.get(8),
            returning: r.get(9),
        })
        .collect())
}

#[derive(Clone, Copy, Default)]
struct Split {
    new_orders: i64,
    new_sales: i64,
    ret_orders: i64,
    ret_sales: i64,
}

impl Split {
    fn add(&mut self, total: i64, returning: bool) {
        if returning {
            self.ret_orders += 1;
            self.ret_sales += total;
        } else {
            self.new_orders += 1;
            self.new_sales += total;
        }
    }
    fn v(&self) -> V {
        V::obj().set("newOrders", self.new_orders).set("newSalesPaise", self.new_sales).set("returningOrders", self.ret_orders).set("returningSalesPaise", self.ret_sales).build()
    }
}

/// An insertion-ordered map, like the TS `Map`s these rows are gathered in.
struct OMap<T> {
    keys: Vec<String>,
    at: HashMap<String, usize>,
    vals: Vec<T>,
}

impl<T> OMap<T> {
    fn new() -> Self {
        OMap { keys: vec![], at: HashMap::new(), vals: vec![] }
    }
    fn get_or(&mut self, k: &str, make: impl FnOnce() -> T) -> &mut T {
        let i = match self.at.get(k) {
            Some(&i) => i,
            None => {
                self.keys.push(k.to_string());
                self.vals.push(make());
                self.at.insert(k.to_string(), self.vals.len() - 1);
                self.vals.len() - 1
            }
        };
        &mut self.vals[i]
    }
}

struct ChanRow {
    channel: String,
    sessions: i64,
    orders: i64,
    sales: i64,
    split: Split,
}

fn channel_rows(sessions: &[&Sess], orders: &[&Ord]) -> Vec<V> {
    let mut by: OMap<ChanRow> = OMap::new();
    let mk = |c: &str| ChanRow { channel: c.to_string(), sessions: 0, orders: 0, sales: 0, split: Split::default() };
    for s in sessions {
        by.get_or(&s.channel, || mk(&s.channel)).sessions += 1;
    }
    for o in orders {
        let c = o.channel.clone().unwrap_or_else(|| "untracked".into());
        let row = by.get_or(&c, || mk(&c));
        row.orders += 1;
        row.sales += o.total;
        row.split.add(o.total, o.returning);
    }
    let mut rows = by.vals;
    rows.sort_by(|a, b| (b.sales.cmp(&a.sales)).then(b.sessions.cmp(&a.sessions)));
    rows.iter()
        .map(|r| {
            V::obj()
                .set("channel", r.channel.as_str())
                .set("sessions", r.sessions)
                .set("orders", r.orders)
                .set("salesPaise", r.sales)
                .set("conversion", n(conversion(r.orders, r.sessions)))
                .set("split", r.split.v())
                .build()
        })
        .collect()
}

struct SrcRow {
    source: &'static str,
    sessions: i64,
    orders: i64,
    sales: i64,
    split: Split,
}

/// `sourceRows` plus `bestSource`.
fn source_rows(sessions: &[&Sess], orders: &[&Ord]) -> (Vec<V>, Option<&'static str>) {
    let mut by: OMap<SrcRow> = OMap::new();
    let mk = |s: &'static str| SrcRow { source: s, sessions: 0, orders: 0, sales: 0, split: Split::default() };
    for s in sessions {
        let k = normalize_source(s.source.as_deref(), s.medium.as_deref(), s.referrer.as_deref(), Some(&s.channel));
        by.get_or(k, || mk(k)).sessions += 1;
    }
    let mut total = 0i64;
    let mut tracked: HashMap<&'static str, i64> = HashMap::new();
    for o in orders {
        let k = normalize_source(o.source.as_deref(), o.medium.as_deref(), o.referrer.as_deref(), o.channel.as_deref());
        let row = by.get_or(k, || mk(k));
        row.orders += 1;
        row.sales += o.total;
        row.split.add(o.total, o.returning);
        total += o.total;
        if o.channel.is_some() {
            *tracked.entry(k).or_default() += 1;
        }
    }
    let mut rows = by.vals;
    rows.sort_by(|a, b| (b.sales.cmp(&a.sales)).then(b.sessions.cmp(&a.sessions)));
    let mut best: Vec<&SrcRow> = rows.iter().filter(|r| r.source != "direct" && r.source != "other" && r.sales > 0).collect();
    best.sort_by(|a, b| b.sales.cmp(&a.sales));
    let best = best.first().map(|r| r.source);
    let out = rows
        .iter()
        .map(|r| {
            V::obj()
                .set("source", r.source)
                .set("sessions", r.sessions)
                .set("orders", r.orders)
                .set("salesPaise", r.sales)
                .set("conversion", n(conversion(tracked.get(r.source).copied().unwrap_or(0), r.sessions)))
                .set("shareOfSales", n(if total > 0 { r.sales as f64 / total as f64 } else { 0.0 }))
                .set("split", r.split.v())
                .build()
        })
        .collect();
    (out, best)
}

/// `campaignSourceKey`.
fn campaign_source_key(kind: &str, source: Option<&str>, medium: Option<&str>) -> &'static str {
    match kind {
        "whatsapp" => "whatsapp",
        "email" => "email",
        "automation" => {
            if medium.is_some_and(|m| m.to_lowercase() == "whatsapp") {
                "whatsapp"
            } else {
                "email"
            }
        }
        _ => normalize_source(source, medium, None, None),
    }
}

/// `campaignKey`.
fn campaign_key(campaign_id: &Option<String>, automation_id: &Option<String>, campaign: &Option<String>) -> Option<String> {
    if let Some(c) = campaign_id.as_deref().filter(|c| !c.is_empty()) {
        return Some(format!("our:c:{c}"));
    }
    if let Some(a) = automation_id.as_deref().filter(|a| !a.is_empty()) {
        return Some(format!("our:a:{a}"));
    }
    campaign.as_deref().filter(|c| !c.is_empty()).map(|c| format!("utm:{}", c.to_lowercase()))
}

struct CampRow {
    key: String,
    kind: String,
    name: String,
    href: Option<String>,
    source: Option<String>,
    medium: Option<String>,
    sessions: i64,
    orders: i64,
    sales: i64,
    source_key: &'static str,
}

async fn campaign_rows(ctx: &Ctx<'_>, sessions: &[&Sess], orders: &[&Ord]) -> R<Vec<V>> {
    let mut by: OMap<CampRow> = OMap::new();
    let mk = |key: &str, campaign: &Option<String>, source: &Option<String>, medium: &Option<String>| CampRow {
        key: key.to_string(),
        kind: "utm".into(),
        name: campaign.clone().unwrap_or_default(),
        href: None,
        source: source.clone(),
        medium: medium.clone(),
        sessions: 0,
        orders: 0,
        sales: 0,
        source_key: campaign_source_key("utm", source.as_deref(), medium.as_deref()),
    };
    for s in sessions {
        let Some(key) = campaign_key(&s.campaign_id, &s.automation_id, &s.campaign) else { continue };
        by.get_or(&key, || mk(&key, &s.campaign, &s.source, &s.medium)).sessions += 1;
    }
    for o in orders {
        if !o.attributed() {
            continue;
        }
        let Some(key) = campaign_key(&o.campaign_id, &o.automation_id, &o.campaign) else { continue };
        let row = by.get_or(&key, || mk(&key, &o.campaign, &o.source, &o.medium));
        row.orders += 1;
        row.sales += o.total;
    }
    let campaign_ids: Vec<String> = by.keys.iter().filter_map(|k| k.strip_prefix("our:c:").map(str::to_string)).collect();
    let automation_ids: Vec<String> = by.keys.iter().filter_map(|k| k.strip_prefix("our:a:").map(str::to_string)).collect();
    if campaign_ids.iter().chain(&automation_ids).any(|id| !canonical(id)) {
        return Err(back("attribution id that is not a canonical uuid (TS's in (...) may fail)"));
    }
    let as_uuids = |v: &[String]| v.iter().filter_map(|s| Uuid::parse_str(s).ok()).collect::<Vec<Uuid>>();
    if !campaign_ids.is_empty() {
        let rows = query_c(ctx, r#"select "id", "name", "kind" from "marketing_campaign" where "marketing_campaign"."id" = any($1)"#, &[&as_uuids(&campaign_ids)]).await?;
        for r in rows {
            let id: Uuid = r.get(0);
            if let Some(&i) = by.at.get(&format!("our:c:{id}")) {
                let row = &mut by.vals[i];
                let kind: String = r.get(2);
                row.source_key = campaign_source_key(&kind, row.source.as_deref(), row.medium.as_deref());
                row.kind = kind;
                row.name = r.get(1);
                row.href = Some(format!("/growth/campaigns/{id}"));
            }
        }
    }
    if !automation_ids.is_empty() {
        let ids = as_uuids(&automation_ids);
        let rows = query_c(
            ctx,
            r#"(select "id", "name" from "marketing_automation" where "marketing_automation"."id" = any($1)) union (select "id", "name" from "automation_workflow" where "automation_workflow"."id" = any($1))"#,
            &[&ids],
        )
        .await?;
        let mut names: HashMap<Uuid, String> = HashMap::new();
        for r in rows {
            let (id, name): (Uuid, String) = (r.get(0), r.get(1));
            if names.insert(id, name).is_some() {
                return Err(back("an automation id in both tables with two names (TS's pick depends on row order)"));
            }
        }
        for (id, name) in names {
            if let Some(&i) = by.at.get(&format!("our:a:{id}")) {
                let row = &mut by.vals[i];
                row.kind = "automation".into();
                row.name = name;
                row.href = Some(format!("/growth/automations/{id}"));
                row.source_key = campaign_source_key("automation", row.source.as_deref(), row.medium.as_deref());
            }
        }
    }
    let mut rows: Vec<CampRow> = by.vals.into_iter().filter(|r| !r.name.is_empty()).collect();
    rows.sort_by(|a, b| (b.sales.cmp(&a.sales)).then(b.sessions.cmp(&a.sessions)));
    Ok(rows
        .iter()
        .take(TOP_CAMPAIGNS)
        .map(|r| {
            V::obj()
                .set("key", r.key.as_str())
                .set("kind", r.kind.as_str())
                .set("name", r.name.as_str())
                .set("href", opt_s(&r.href))
                .set("source", opt_s(&r.source))
                .set("medium", opt_s(&r.medium))
                .set("sessions", r.sessions)
                .set("orders", r.orders)
                .set("salesPaise", r.sales)
                .set("sourceKey", r.source_key)
                .build()
        })
        .collect())
}

const OUTCOME_KINDS: [&str; 4] = ["campaigns", "automations", "discounts", "links"];

struct OutOrd {
    total: i64,
    keys: [Option<String>; 4],
}

async fn outcome_orders(ctx: &Ctx<'_>, from: At, to: At) -> R<Vec<OutOrd>> {
    Ok(query_c(ctx, OUTCOME_ORDERS, &[&"draft", &"cancelled", &false, &from, &to])
        .await?
        .iter()
        .map(|r| {
            let discount_id: Option<Uuid> = r.get(4);
            let code: Option<String> = r.get(5);
            let label: Option<String> = r.get(6);
            let discount = discount_id.map(|d| code.or(label).unwrap_or_else(|| d.to_string()));
            OutOrd { total: r.get::<_, i32>(0) as i64, keys: [r.get(1), r.get(2), discount, r.get(3)] }
        })
        .collect())
}

struct Bucket {
    orders: i64,
    revenue: i64,
    items: OMap<i64>,
}

/// `outcomeTotals`: per kind, and the earned revenue and orders counted once.
fn outcome_totals(orders: &[OutOrd]) -> (Vec<Bucket>, i64, i64) {
    let mut per: Vec<Bucket> = (0..4).map(|_| Bucket { orders: 0, revenue: 0, items: OMap::new() }).collect();
    let (mut earned, mut earned_orders) = (0i64, 0i64);
    for o in orders {
        if o.keys.iter().any(Option::is_some) {
            earned += o.total;
            earned_orders += 1;
        }
        for (k, key) in o.keys.iter().enumerate() {
            let Some(key) = key else { continue };
            let b = &mut per[k];
            b.orders += 1;
            b.revenue += o.total;
            *b.items.get_or(key, || 0) += o.total;
        }
    }
    (per, earned, earned_orders)
}

/// `topKey`: the most revenue, the first seen on a tie.
fn top_key(items: &OMap<i64>) -> Option<(String, i64)> {
    let mut best: Option<(String, i64)> = None;
    for (k, v) in items.keys.iter().zip(&items.vals) {
        if best.as_ref().is_none_or(|b| *v > b.1) {
            best = Some((k.clone(), *v));
        }
    }
    best
}

/// `namesFor`'s uuid test (`/^[0-9a-f-]{36}$/i`); a match Postgres would refuse hands back.
fn uuidish(v: &str) -> R<Option<Uuid>> {
    if v.len() == 36 && v.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Uuid::parse_str(v).map(Some).map_err(|_| back("uuid-looking id Postgres refuses"));
    }
    Ok(None)
}

async fn growth_outcomes(ctx: &Ctx<'_>, from: At, to: At, pfrom: At, pto: At, now: At) -> R<V> {
    let week_ago = now - Duration::milliseconds(7 * DAY_MS);
    let orders = outcome_orders(ctx, from, to).await?;
    let prev = outcome_orders(ctx, pfrom, pto).await?;
    let messages = query_c(ctx, MESSAGES, &[&"sent", &from, &to]).await?;
    let subscribers: i64 = query_one_c(ctx, SUBSCRIBERS, &[&true]).await?.get(0);
    let fresh: i64 = query_one_c(ctx, NEW_SUBSCRIBERS, &[&true, &week_ago]).await?.get(0);
    let (per, earned, earned_orders) = outcome_totals(&orders);
    let (_, earned_prev, _) = outcome_totals(&prev);
    let tops: Vec<Option<(String, i64)>> = per.iter().map(|b| top_key(&b.items)).collect();
    // namesFor
    let mut named: [Option<(String, Option<String>)>; 4] = [None, None, None, None];
    if let Some((id, _)) = &tops[0] {
        if let Some(u) = uuidish(id)? {
            if let Some(r) = query_opt_c(ctx, r#"select "name" from "marketing_campaign" where "marketing_campaign"."id" = $1"#, &[&u]).await? {
                named[0] = Some((r.get(0), Some(format!("/growth/campaigns/{id}"))));
            }
        }
    }
    if let Some((id, _)) = &tops[1] {
        if let Some(u) = uuidish(id)? {
            let rows = query_c(ctx, r#"(select "name" from "marketing_automation" where "marketing_automation"."id" = $1) union all (select "name" from "automation_workflow" where "automation_workflow"."id" = $1)"#, &[&u]).await?;
            if rows.len() > 1 && rows[0].get::<_, String>(0) != rows[1].get::<_, String>(0) {
                return Err(back("an automation id in both tables with two names"));
            }
            if let Some(r) = rows.first() {
                named[1] = Some((r.get(0), Some(format!("/growth/automations/{id}"))));
            }
        }
    }
    if let Some((id, _)) = &tops[2] {
        named[2] = Some((id.clone(), Some("/discounts".into())));
    }
    if let Some((id, _)) = &tops[3] {
        if let Some(u) = uuidish(id)? {
            if let Some(r) = query_opt_c(ctx, r#"select "name" from "short_link" where "short_link"."id" = $1"#, &[&u]).await? {
                named[3] = Some((r.get(0), Some("/growth/links".into())));
            }
        }
    }
    let rows: Vec<V> = OUTCOME_KINDS
        .iter()
        .enumerate()
        .map(|(k, kind)| {
            let top = match (&tops[k], &named[k]) {
                (Some((_, rev)), Some((name, href))) => V::obj().set("name", name.as_str()).set("revenuePaise", *rev).set("href", opt_s(href)).build(),
                _ => V::Null,
            };
            V::obj().set("kind", *kind).set("orders", per[k].orders).set("revenuePaise", per[k].revenue).set("top", top).build()
        })
        .collect();
    let mut by_channel: HashMap<String, i64> = HashMap::new();
    for m in messages {
        by_channel.insert(m.get(0), m.get(1));
    }
    Ok(V::obj()
        .set("earnedPaise", earned)
        .set("earnedPrevPaise", earned_prev)
        .set("earnedOrders", earned_orders)
        .set("rows", V::A(rows))
        .set("messages", V::obj().set("email", by_channel.get("email").copied().unwrap_or(0)).set("whatsapp", by_channel.get("whatsapp").copied().unwrap_or(0)).build())
        .set("automationOrders", per[1].orders)
        .set("subscribers", V::obj().set("total", subscribers).set("newThisWeek", fresh).build())
        .build())
}

/// `bucketByDay`: weights summed per IST day of `days`; instants outside are dropped.
fn bucket(rows: impl Iterator<Item = (At, i64)>, days: &[String]) -> Vec<i64> {
    let index: HashMap<&str, usize> = days.iter().enumerate().map(|(i, d)| (d.as_str(), i)).collect();
    let mut out = vec![0i64; days.len()];
    for (at, w) in rows {
        if let Some(&i) = index.get(iso_day(at).as_str()) {
            out[i] += w;
        }
    }
    out
}

fn ints(v: &[i64]) -> V {
    V::A(v.iter().map(|x| V::I(*x)).collect())
}

fn kpi(id: &str, value: f64, previous: f64, series: Vec<V>, previous_series: Option<Vec<V>>) -> V {
    let mut o = V::obj().set("id", id).set("value", n(value)).set("previous", n(previous)).set("delta", delta(value, previous)).set("series", V::A(series));
    if let Some(p) = previous_series {
        o = o.set("previousSeries", V::A(p));
    }
    o.build()
}

/// `marketing.overview` (`marketingOverview`).
pub async fn overview(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_mk_overview"), &i)?;
    let o = p.as_object().ok_or_else(|| back("input"))?;
    let (key, from, to, compare) = parse_range(o)?;
    let traffic = s_at(&p, "traffic").unwrap_or("all").to_string();
    let range = resolve(&key, from, to, compare.as_deref(), Utc::now());
    let all_sessions = sessions_in(ctx, range.from, range.to).await?;
    let all_sessions_prev = sessions_in(ctx, range.prev_from, range.prev_to).await?;
    let all_orders = orders_in(ctx, range.from, range.to).await?;
    let all_orders_prev = orders_in(ctx, range.prev_from, range.prev_to).await?;
    let sessions: Vec<&Sess> = all_sessions.iter().filter(|s| traffic_matches(Some(&s.channel), &traffic)).collect();
    let sessions_prev: Vec<&Sess> = all_sessions_prev.iter().filter(|s| traffic_matches(Some(&s.channel), &traffic)).collect();
    let orders: Vec<&Ord> = all_orders.iter().filter(|o| traffic_matches(o.channel.as_deref(), &traffic)).collect();
    let orders_prev: Vec<&Ord> = all_orders_prev.iter().filter(|o| traffic_matches(o.channel.as_deref(), &traffic)).collect();
    let (sources, best) = source_rows(&sessions, &orders);
    let attributed: Vec<&&Ord> = orders.iter().filter(|o| o.attributed()).collect();
    let attributed_prev: Vec<&&Ord> = orders_prev.iter().filter(|o| o.attributed()).collect();
    let sales: i64 = attributed.iter().map(|o| o.total).sum();
    let sales_prev: i64 = attributed_prev.iter().map(|o| o.total).sum();
    let days = &range.days;
    let sessions_by_day = bucket(sessions.iter().map(|s| (s.at, 1)), days);
    let sales_by_day = bucket(attributed.iter().map(|o| (o.at, o.total)), days);
    let previous_days = list_days(range.prev_from, days.len() as i64);
    let sessions_prev_by_day = bucket(sessions_prev.iter().map(|s| (s.at, 1)), &previous_days);
    let sales_prev_by_day = bucket(attributed_prev.iter().map(|o| (o.at, o.total)), &previous_days);
    let orders_by_day = bucket(attributed.iter().map(|o| (o.at, 1)), days);
    let tracked = orders.iter().filter(|o| o.channel.is_some()).count() as i64;
    let tracked_prev = orders_prev.iter().filter(|o| o.channel.is_some()).count() as i64;
    let all_orders_by_day = bucket(orders.iter().filter(|o| o.channel.is_some()).map(|o| (o.at, 1)), days);
    let conv = conversion(tracked, sessions.len() as i64);
    let conv_prev = conversion(tracked_prev, sessions_prev.len() as i64);
    let total_sales: i64 = orders.iter().map(|o| o.total).sum();
    let total_sales_prev: i64 = orders_prev.iter().map(|o| o.total).sum();
    let total_by_day = bucket(orders.iter().map(|o| (o.at, o.total)), days);
    let every_order_by_day = bucket(orders.iter().map(|o| (o.at, 1)), days);
    let a = aov(total_sales, orders.len() as i64);
    let a_prev = aov(total_sales_prev, orders_prev.len() as i64);
    let (ns, nsp) = (sessions.len() as f64, sessions_prev.len() as f64);
    let kpis = vec![
        kpi("sessions", ns, nsp, ints(&sessions_by_day).into_arr(), Some(ints(&sessions_prev_by_day).into_arr())),
        kpi("attributed_sales", sales as f64, sales_prev as f64, ints(&sales_by_day).into_arr(), Some(ints(&sales_prev_by_day).into_arr())),
        kpi("attributed_orders", attributed.len() as f64, attributed_prev.len() as f64, ints(&orders_by_day).into_arr(), None),
        kpi("conversion", conv, conv_prev, (0..days.len()).map(|d| n(conversion(all_orders_by_day[d], sessions_by_day[d]))).collect(), None),
        kpi("total_sales", total_sales as f64, total_sales_prev as f64, ints(&total_by_day).into_arr(), None),
        kpi("orders", orders.len() as f64, orders_prev.len() as f64, ints(&every_order_by_day).into_arr(), None),
        kpi("aov", a, a_prev, (0..days.len()).map(|d| n(aov(total_by_day[d], every_order_by_day[d]))).collect(), None),
    ];
    let daily: Vec<V> = days.iter().zip(&sales_by_day).map(|(d, v)| V::obj().set("label", d.as_str()).set("value", *v).build()).collect();
    let weekly: Vec<V> = (0..days.len())
        .step_by(7)
        .map(|s| V::obj().set("label", days[s].as_str()).set("value", sales_by_day[s..(s + 7).min(days.len())].iter().sum::<i64>()).build())
        .collect();
    let mut types: [(&str, i64); 4] = [("direct", 0), ("paid", 0), ("organic", 0), ("unknown", 0)];
    for s in &sessions {
        let t = traffic_type(Some(&s.channel));
        if let Some(x) = types.iter_mut().find(|x| x.0 == t) {
            x.1 += 1;
        }
    }
    let mut tt = V::obj();
    for (k, v) in types {
        tt = tt.set(k, v);
    }
    let channels = channel_rows(&sessions, &orders);
    let campaigns = campaign_rows(ctx, &sessions, &orders).await?;
    let outcomes = growth_outcomes(ctx, range.from, range.to, range.prev_from, range.prev_to, Utc::now()).await?;
    let f = query_one_c(ctx, FUNNEL, &[&range.from, &range.to]).await?;
    let funnel = V::obj()
        .set("visits", all_sessions.len() as i64)
        .set("addedToCart", f.get::<_, i32>(0))
        .set("reachedCheckout", f.get::<_, i32>(1))
        .set("ordered", f.get::<_, i32>(2))
        .build();
    Ok(V::obj()
        .set("range", V::obj().set("key", range.key.as_str()).set("from", iso(range.from)).set("to", iso(range.to)).set("days", V::A(days.iter().map(|d| V::S(d.clone())).collect())).build())
        .set("kpis", V::A(kpis))
        .set("salesOverTime", V::obj().set("day", V::A(daily)).set("week", V::A(weekly)).build())
        .set("channels", V::A(channels))
        .set("sources", V::A(sources))
        .set("bestSource", best.map(V::from).unwrap_or(V::Null))
        .set("trafficTypes", tt.build())
        .set("campaigns", V::A(campaigns))
        .set("outcomes", outcomes)
        .set("funnel", funnel)
        .build())
}

trait IntoArr {
    fn into_arr(self) -> Vec<V>;
}
impl IntoArr for V {
    fn into_arr(self) -> Vec<V> {
        match self {
            V::A(a) => a,
            other => vec![other],
        }
    }
}

// ---- marketing.campaignPerformance -------------------------------------------------------------------

// rust-api-ok: every campaign (RLS), as campaignPerformance lists them all
const CP_CAMPAIGNS: &str = r#"select "marketing_campaign"."id", "marketing_campaign"."name", "marketing_campaign"."kind", "marketing_campaign"."status", "customer_segment"."name", "marketing_campaign"."created_at", "marketing_campaign"."updated_at" from "marketing_campaign" left join "customer_segment" on "customer_segment"."id" = "marketing_campaign"."segment_id""#;
const CP_SESSIONS: &str = r#"select "campaign_id", lower("campaign"), count(*)::int, min("started_at"), max("started_at") from "marketing_session" where ("marketing_session"."started_at" >= $1 and ("marketing_session"."campaign_id" is not null or "marketing_session"."campaign" is not null)) group by "marketing_session"."campaign_id", lower("marketing_session"."campaign")"#;
const CP_ORDERS: &str = r#"select "attribution" ->> $1, lower("order"."attribution" ->> $2), count(*)::int, coalesce(sum((case when "order"."carried_over_paise" is null then "order"."total_paise" else coalesce("order"."total_paise" - round("order"."total_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)), 0)::bigint, min("placed_at"), max("placed_at") from "order" where ("order"."placed_at" >= $3 and "order"."status" not in ('draft', 'cancelled') and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise") and "order"."is_test" = $4 and ("order"."attribution" ->> $5 is not null or "order"."attribution" ->> $6 is not null)) group by 1, 2"#;
const CP_LINKS: &str = r#"select lower("utm_campaign"), count(*)::int, min("created_at"), max("updated_at") from "short_link" where "short_link"."utm_campaign" is not null group by lower("short_link"."utm_campaign")"#;

/// `utmName(name)`.
fn utm_name(name: &str) -> String {
    let lower = name.to_lowercase();
    let mut out = String::new();
    let mut dash = false;
    for c in lower.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            out.push(c);
            dash = false;
        } else if !dash {
            out.push('-');
            dash = true;
        }
    }
    let t: String = out.trim_matches('-').chars().take(60).collect();
    if t.is_empty() { "campaign".into() } else { t }
}

struct Tally {
    sessions: i64,
    orders: i64,
    sales: i64,
    first: At,
    last: At,
}

/// `marketing.campaignPerformance` (`campaignPerformance`): every campaign with its sessions and
/// sales since 1 January (IST), most recently updated first.
pub async fn campaign_performance(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let year = &iso_day(Utc::now())[..4];
    let (y, _, _) = super::home_analytics::iso_date(&format!("{year}-01-01")).ok_or_else(|| back("year"))?;
    let since = super::home_analytics::day_start(y, 1, 1);
    let campaigns = query_c(ctx, CP_CAMPAIGNS, &[]).await?;
    let sessions = query_c(ctx, CP_SESSIONS, &[&since]).await?;
    let orders = query_c(ctx, CP_ORDERS, &[&"campaignId", &"campaign", &since, &false, &"campaignId", &"campaign"]).await?;
    let links = query_c(ctx, CP_LINKS, &[]).await?;
    let ours: HashMap<String, usize> = campaigns.iter().enumerate().map(|(n, c)| (c.get::<_, Uuid>(0).to_string(), n)).collect();
    let mut by_tag: HashMap<String, String> = HashMap::new();
    for c in &campaigns {
        by_tag.insert(utm_name(&c.get::<_, String>(1)), c.get::<_, Uuid>(0).to_string());
    }
    let key_of = |campaign_id: Option<&str>, tag: Option<&str>| -> Option<String> {
        if let Some(id) = campaign_id.filter(|c| !c.is_empty() && ours.contains_key(*c)) {
            return Some(format!("c:{id}"));
        }
        let t = js_trim(tag?);
        if t.is_empty() {
            return None;
        }
        Some(match by_tag.get(t) {
            Some(owner) => format!("c:{owner}"),
            None => format!("utm:{t}"),
        })
    };
    let mut tallies: OMap<Tally> = OMap::new();
    let mut link_count: HashMap<String, i64> = HashMap::new();
    fn tally<'a>(t: &'a mut OMap<Tally>, key: &str, first: At, last: At) -> &'a mut Tally {
        let row = t.get_or(key, || Tally { sessions: 0, orders: 0, sales: 0, first, last });
        if first < row.first {
            row.first = first;
        }
        if last > row.last {
            row.last = last;
        }
        row
    }
    for s in &sessions {
        let id: Option<Uuid> = s.get(0);
        let id = id.map(|u| u.to_string());
        let tag: Option<String> = s.get(1);
        if let Some(key) = key_of(id.as_deref(), tag.as_deref()) {
            tally(&mut tallies, &key, ms(s.get(3)), ms(s.get(4))).sessions += s.get::<_, i32>(2) as i64;
        }
    }
    for o in &orders {
        let id: Option<String> = o.get(0);
        let tag: Option<String> = o.get(1);
        let Some(key) = key_of(id.as_deref(), tag.as_deref()) else { continue };
        let row = tally(&mut tallies, &key, ms(o.get(4)), ms(o.get(5)));
        row.orders += o.get::<_, i32>(2) as i64;
        row.sales += o.get::<_, i64>(3);
    }
    for l in &links {
        let tag: Option<String> = l.get(0);
        let Some(key) = key_of(None, tag.as_deref()) else { continue };
        *link_count.entry(key.clone()).or_default() += l.get::<_, i32>(1) as i64;
        tally(&mut tallies, &key, ms(l.get(2)), ms(l.get(3)));
    }
    let mut out: Vec<(String, V)> = Vec::new();
    for c in &campaigns {
        let id = c.get::<_, Uuid>(0).to_string();
        let key = format!("c:{id}");
        let t = tallies.at.get(&key).map(|&i| &tallies.vals[i]);
        let updated = iso(ms(c.get(6)));
        let v = V::obj()
            .set("key", key.as_str())
            .set("kind", c.get::<_, String>(2))
            .set("id", id.as_str())
            .set("name", c.get::<_, String>(1))
            .set("status", c.get::<_, String>(3))
            .set("segmentName", opt_s(&c.get(4)))
            .set("links", link_count.get(&key).copied().unwrap_or(0))
            .set("createdAt", iso(ms(c.get(5))))
            .set("updatedAt", updated.as_str())
            .set("sessions", t.map_or(0, |t| t.sessions))
            .set("orders", t.map_or(0, |t| t.orders))
            .set("salesPaise", t.map_or(0, |t| t.sales))
            .build();
        out.push((updated, v));
    }
    for (key, t) in tallies.keys.iter().zip(&tallies.vals) {
        let Some(name) = key.strip_prefix("utm:") else { continue };
        let updated = iso(t.last);
        let v = V::obj()
            .set("key", key.as_str())
            .set("kind", "utm")
            .set("id", V::Null)
            .set("name", name)
            .set("status", V::Null)
            .set("segmentName", V::Null)
            .set("links", link_count.get(key).copied().unwrap_or(0))
            .set("createdAt", iso(t.first))
            .set("updatedAt", updated.as_str())
            .set("sessions", t.sessions)
            .set("orders", t.orders)
            .set("salesPaise", t.sales)
            .build();
        out.push((updated, v));
    }
    if out.iter().any(|(u, _)| !u.starts_with(|c: char| c.is_ascii_digit()) || u.len() != 24) {
        return Err(back("a date outside 0000-9999 (localeCompare order)"));
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(V::A(out.into_iter().map(|(_, v)| v).collect()))
}

// ---- marketing.campaigns.audience -------------------------------------------------------------------

const AUDIENCE_COLS: &str = r#"select "id", "name", "email", "phone", "tags", "accepts_marketing", "default_address" ->> 'stateCode', coalesce(btrim("gstin"), '') <> '', (select count(*)::int from "order" o where o.customer_id = customer.id and o.status not in ('draft', 'cancelled') and not o.is_test), (select coalesce(sum(greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))), 0)::int from "order" o
    where o.customer_id = "customer"."id" and o.status <> 'draft' and not o.is_test), (select max(o.placed_at) from "order" o where o.customer_id = customer.id and o.status not in ('draft', 'cancelled') and not o.is_test) from "customer" where "#;
const AUDIENCE_EMAIL: &str = r#"(("customer"."accepts_marketing" = $1 and "customer"."email" is not null) and "customer"."unsubscribed_at" is null)"#;
const AUDIENCE_WHATSAPP: &str = r#"(("customer"."accepts_whatsapp" = $1 and "customer"."phone" is not null) and "customer"."unsubscribed_at" is null)"#;

/// `normalisePhone`: Indian mobiles gain 91; 11 to 15 digits stay; anything else is null.
fn normalise_phone(raw: Option<&str>) -> Option<String> {
    let d: String = raw.unwrap_or_default().chars().filter(|c| c.is_ascii_digit()).collect();
    if d.len() == 10 {
        return Some(format!("91{d}"));
    }
    if d.len() == 11 && d.starts_with('0') {
        return Some(format!("91{}", &d[1..]));
    }
    (11..=15).contains(&d.len()).then_some(d)
}

/// `marketing.campaigns.audience` (`audienceSize`): consented, never-unsubscribed customers in
/// the segment, one per address.
pub async fn audience(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_mk_audience"), &i)?;
    let kind = s_at(&p, "kind").unwrap_or("email").to_string();
    let mut rules: Option<Value> = None;
    if let Some(seg) = s_at(&p, "segmentId") {
        let seg = Uuid::parse_str(seg).map_err(|_| back("segmentId"))?;
        let Some(r) = query_opt_c(ctx, r#"select "rules" from "customer_segment" where "customer_segment"."id" = $1"#, &[&seg]).await? else {
            return Ok(V::obj().set("count", 0i64).build());
        };
        rules = Some(r.get::<_, Option<Value>>(0).unwrap_or(Value::Null));
    }
    let ring = crate::crypto::Keyring { current: ctx.keys.current.clone(), previous: vec![] };
    if ring.current.is_none() {
        return Err(back("no SETTINGS_SECRET"));
    }
    let sql = format!("{AUDIENCE_COLS}{}", if kind == "email" { AUDIENCE_EMAIL } else { AUDIENCE_WHATSAPP });
    // rust-api-ok: the consented customers (RLS), as campaignAudience reads them
    let rows = query_c(ctx, &sql, &[&true]).await?;
    let keep: Vec<bool> = match &rules {
        None => vec![true; rows.len()],
        Some(r) => {
            let facts = rows
                .iter()
                .map(|r| super::segments::Fact {
                    id: r.get(0),
                    state: r.get(6),
                    tags: r.get(4),
                    marketing: r.get(5),
                    gstin: r.get(7),
                    orders: r.get::<_, i32>(8) as i64,
                    spent: r.get::<_, i32>(9) as i64,
                    last: r.get(10),
                })
                .collect();
            super::segments::passing(ctx, r, facts, Utc::now()).await?
        }
    };
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for (r, k) in rows.iter().zip(keep) {
        if !k {
            continue;
        }
        let to = if kind == "email" {
            r.get::<_, Option<String>>(2).map(|e| js_trim(&e).to_lowercase())
        } else {
            let phone = crate::crypto::decrypt_phone(r.get(3), &ring).map_err(back)?;
            normalise_phone(phone.as_deref())
        };
        if let Some(to) = to.filter(|t| !t.is_empty()) {
            seen.insert(to);
        }
    }
    Ok(V::obj().set("count", seen.len() as i64).build())
}

// ---- marketing.emailBrand -------------------------------------------------------------------------------

/// `absolute(url, origin)`: a root-relative media URL made absolute.
fn absolute(url: Option<&Value>, origin: &str) -> R<V> {
    let s = match url {
        None | Some(Value::Null) => return Ok(V::Null),
        Some(Value::String(s)) => s,
        Some(_) => return Err(back("logo url that is not text")),
    };
    if s.is_empty() {
        return Ok(V::Null);
    }
    let lower = s.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Ok(V::S(s.clone()));
    }
    Ok(if s.starts_with('/') { V::S(format!("{}{s}", origin.strip_suffix('/').unwrap_or(origin))) } else { V::Null })
}

/// `marketing.emailBrand` (`emailBrand`): the live theme's logo, first colour scheme and social
/// profiles, for the visual email builder.
pub async fn email_brand(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let origin = super::drafts::storefront_origin(ctx).await?;
    let store = query_opt_c(ctx, r#"select "name", "theme" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let name: String = store.as_ref().map(|r| r.get(0)).unwrap_or_default();
    let legacy: Value = store.as_ref().and_then(|r| r.get::<_, Option<Value>>(1)).unwrap_or(Value::Null);
    let theme = super::kit_batch6::live_theme_settings(ctx, &legacy).await?;
    let brand = &theme["brand"];
    let logo_width = brand.get("logoWidth").cloned().ok_or_else(|| back("theme without logoWidth"))?;
    let logo = brand.get("logo").filter(|l| !l.is_null());
    let logo_url = absolute(logo.and_then(|l| l.get("url")), &origin)?;
    let scheme = theme["schemes"].as_array().and_then(|a| a.first());
    let colour = |k: &str, d: &str| -> V {
        match scheme.and_then(|s| s.get(k)) {
            None | Some(Value::Null) => V::S(d.into()),
            Some(v) => V::J(v.clone()),
        }
    };
    let links = theme["social"]["links"].as_array().ok_or_else(|| back("theme without social links"))?;
    let mut social = vec![];
    for l in links {
        let pick = |k: &str| l.get(k).cloned().ok_or_else(|| back("social link field missing"));
        social.push(V::obj().set("platform", V::J(pick("platform")?)).set("url", V::J(pick("url")?)).build());
    }
    Ok(V::obj()
        .set("storeName", name)
        .set("logoUrl", logo_url)
        .set("logoWidth", V::J(logo_width))
        .set(
            "colours",
            V::obj()
                .set("background", colour("background", "#ffffff"))
                .set("text", colour("text", "#1a1a1a"))
                .set("muted", colour("textMuted", "#6b6b6b"))
                .set("button", colour("button", "#1a1a1a"))
                .set("buttonText", colour("buttonText", "#ffffff"))
                .build(),
        )
        .set("social", V::A(social))
        .build())
}

// ---- notifications.overview ---------------------------------------------------------------------------

/// `notifications.overview` (`notificationsOverview`): each message with whether it is on, and how
/// messages go out.
pub async fn notifications_overview(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "notifications", "apps", "contact_email" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let raw: Value = row.as_ref().and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let apps: Option<Value> = row.as_ref().and_then(|r| r.get(1));
    let contact: Option<String> = row.as_ref().and_then(|r| r.get(2));
    let settings = super::zparse::parse_or(zprog!("notification_settings"), &raw, &json!({})).map_err(back)?;
    let strs = |k: &str| -> Vec<String> { settings.get(k).and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(String::from).collect() };
    let enabled = strs("enabled");
    let off = strs("off");
    let installed = super::dashboard::apps_installed(apps.as_ref());
    let status = |kind: &str, app: &str| -> (V, bool) {
        let state = if !installed.iter().any(|a| a == app) {
            "missing"
        } else if enabled.iter().any(|e| e == app) {
            "connected"
        } else {
            "installed"
        };
        let test = settings["providers"][app]["testMode"].as_str() == Some("true");
        (V::obj().set("kind", kind).set("appId", app).set("state", state).set("testMode", test).build(), state == "connected")
    };
    let (email, email_on) = status("email", "ses");
    let (whatsapp, _) = status("whatsapp", "whatsapp");
    let platform = super::sender_email::platform_sending()?;
    let designed: Vec<String> = query_c(ctx, r#"select "template" from "email_template_design" where "email_template_design"."store_id" = $1"#, &[&sid])
        .await?
        .iter()
        .map(|r| r.get::<_, String>(0))
        .filter(|t| !t.starts_with('_'))
        .collect();
    let log = enabled.iter().any(|e| e == "log");
    let mut messages = vec![];
    for m in konst!("message_catalogue").as_array().into_iter().flatten() {
        let id = m["id"].as_str().unwrap_or_default();
        let switchable = m["trigger"] == "auto";
        messages.push(
            V::obj()
                .set("id", id)
                .set("group", V::J(m["group"].clone()))
                .set("trigger", V::J(m["trigger"].clone()))
                .set("channels", V::J(m["channels"].clone()))
                .set("appId", V::J(m["appId"].clone()))
                .set("switchable", switchable)
                .set("on", !(switchable && off.iter().any(|o| o == id)))
                .set("designable", m["designable"] == true)
                .set("designed", designed.iter().any(|d| d == id))
                .build(),
        );
    }
    Ok(V::obj()
        .set("messages", V::A(messages))
        .set("channels", V::obj().set("email", email).set("whatsapp", whatsapp).build())
        .set("platformEmail", platform)
        .set("devLog", log)
        .set("canSendTest", email_on || platform || log)
        .set("storeEmail", opt_s(&contact))
        .build())
}

// ---- automations ------------------------------------------------------------------------------------------

fn wf_err(code: &'static str, status: u16, msg: &str) -> Out {
    Out::Err(RpcError::new(code, status, msg))
}

/// `storePlanId` (`ensureStorePlan`).
async fn plan_of(ctx: &Ctx<'_>) -> R<String> {
    super::store_plan_row::ensure(ctx).await?;
    query_opt_c(ctx, r#"select "plan" from "store_plan" where "store_plan"."store_id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .map(|r| r.get(0))
        .ok_or_else(|| back("store_plan missing after ensureStorePlan (TS throws)"))
}

/// `automations.listManual` (`listManualWorkflows`): On workflows with this record type's manual
/// trigger, and whether this member may run each.
pub async fn list_manual(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_mk_list_manual"), &i)?;
    let subject = s_at(&p, "subjectType").unwrap_or_default().to_string();
    let sid = ctx.scope.member.store_id;
    let rows = query_c(
        ctx,
        r#"select "id", "name" from "automation_workflow" where ("automation_workflow"."store_id" = $1 and "automation_workflow"."status" = $2 and "automation_workflow"."trigger_type" = $3) order by "automation_workflow"."name" asc"#,
        &[&sid, &"on", &format!("manual.{subject}")],
    )
    .await?;
    let pieces = Pieces::of(ctx).await?;
    let plan = plan_of(ctx).await?;
    let mut out = vec![];
    for w in &rows {
        let id: Uuid = w.get(0);
        let live = query_opt_c(
            ctx,
            r#"select "automation_version"."definition" from "automation_workflow" inner join "automation_version" on "automation_version"."id" = "automation_workflow"."published_version_id" where "automation_workflow"."id" = $1"#,
            &[&id],
        )
        .await?;
        let Some(raw) = live.map(|r| r.get::<_, Option<Value>>(0).unwrap_or(Value::Null)) else { continue };
        let Some(def) = super::zparse::safe_parse(zprog!("workflow_def"), &raw).map_err(back)? else { continue };
        if def["nodes"].as_object().is_some_and(|ns| ns.keys().any(|k| super::kit_batch5::js_index_key(k))) {
            return Err(back("step ids JS would reorder"));
        }
        let mut actions = vec![];
        for node in def["nodes"].as_object().into_iter().flat_map(|m| m.values()) {
            if node["kind"] != "action" {
                continue;
            }
            let action = node["action"].as_str().unwrap_or_default();
            let needs = match pieces.action(action) {
                None => false,
                Some(d) => match node.get("needsApproval") {
                    Some(Value::Bool(b)) => *b,
                    _ => d["defaultNeedsApproval"].as_bool().ok_or_else(|| back("action without defaultNeedsApproval"))?,
                },
            };
            actions.push(V::obj().set("actionId", action).set("needsApproval", needs).build());
        }
        let allowed = pieces_allowed(ctx, &def, &pieces, &plan)?;
        let last = query_one_c(
            ctx,
            r#"select to_char(max("started_at") at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from "automation_run" where "automation_run"."workflow_id" = $1"#,
            &[&id],
        )
        .await?;
        out.push(
            V::obj()
                .set("id", id.to_string())
                .set("name", w.get::<_, String>(1))
                .set("actions", V::A(actions))
                .set("allowed", allowed)
                .set("lastRunAt", opt_s(&last.get(0)))
                .build(),
        );
    }
    Ok(V::A(out))
}

/// The `definition` of an `automations.get` answer.
fn detail_definition(v: &V) -> R<Value> {
    let V::O(f) = v else { return Err(back("workflow detail")) };
    match f.iter().find(|(k, _)| k == "definition") {
        Some((_, V::J(d))) => Ok(d.clone()),
        _ => Err(back("workflow detail without a definition")),
    }
}

async fn workflow_detail(ctx: &Ctx<'_>, id: &Uuid) -> R<Option<V>> {
    match super::kit_batch5::automation_get(ctx, In::new(json!({ "id": id.to_string() }))).await? {
        V::Null => Ok(None),
        v => Ok(Some(v)),
    }
}

/// `automations.testRun` (`testWorkflow`): only the cases that walk nothing are answered here (no
/// such workflow, or no record and no first step); any walk hands back.
pub async fn test_run(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_mk_test_run"), &i)?;
    let id = uuid_at(&p, "id")?;
    let Some(detail) = workflow_detail(ctx, &id).await? else { return Err(wf_err("NOT_FOUND", 404, "Workflow not found")) };
    if !p["subject"].is_null() {
        return Err(back("test run on a record (loadSubjectData and the walk stay in TS)"));
    }
    let def = match p.get("definition") {
        Some(d) if !d.is_null() => d.clone(),
        _ => detail_definition(&detail)?,
    };
    let start = def.get("start").and_then(Value::as_str);
    if let Some(s) = start {
        if def["nodes"].get(s).is_some_and(|n| !n.is_null()) {
            return Err(back("test run that walks steps (dryRun stays in TS)"));
        }
    }
    Ok(V::obj().set("subject", V::Null).set("steps", V::A(vec![])).set("path", V::A(vec![])).set("blocked", V::Null).build())
}

/// `automations.publish` (`publishWorkflow`): the draft as the next version. Piece issues, Zod
/// definition issues and schedule triggers hand back.
pub async fn publish(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_mk_publish"), &i)?;
    let id = uuid_at(&p, "id")?;
    let sid = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "name", "status", "origin" from "automation_workflow" where "automation_workflow"."id" = $1"#, &[&id]).await?;
    if let Some(r) = &row {
        if !ctx.scope.is_owner && r.get::<_, String>(2) == "growth" {
            return Err(back("growth workflow: also needs a marketing grant (TS checks)"));
        }
    }
    let Some(w) = row else { return Err(wf_err("NOT_FOUND", 404, "Workflow not found")) };
    let (name, status, origin): (String, String, String) = (w.get(0), w.get(1), w.get(2));
    let def = match workflow_detail(ctx, &id).await? {
        Some(d) => Some(detail_definition(&d)?),
        None => None,
    };
    let ir = &i;
    let done = move |out: V| async move {
        record_change(ctx, "automations.publish", ir, &out).await;
        Ok::<V, Out>(out)
    };
    let issue = |code: &str, msg: &str| V::obj().set("nodeId", V::Null).set("code", code).set("message", msg).build();
    let Some(def) = def.filter(|d| d.get("start").is_some_and(|s| !s.is_null())) else {
        return done(V::obj().set("ok", false).set("needsConfirm", false).set("issues", V::A(vec![issue("empty", "Add a step first")])).build()).await;
    };
    let Some(parsed) = super::zparse::safe_parse(zprog!("workflow_def"), &def).map_err(back)? else {
        return Err(back("definition issues (Zod's messages are TS's)"));
    };
    let pieces = Pieces::of(ctx).await?;
    let plan = plan_of(ctx).await?;
    if !pieces_allowed(ctx, &parsed, &pieces, &plan)? {
        return Err(back("piece issues (their messages are TS's)"));
    }
    let sensitive = parsed["nodes"].as_object().into_iter().flat_map(|m| m.values()).any(|n| n["kind"] == "action" && pieces.action(n["action"].as_str().unwrap_or_default()).is_some_and(|a| a["dangerous"] == true));
    if sensitive && s_at(&p, "confirmName").map(js_trim) != Some(js_trim(&name)) {
        return done(V::obj().set("ok", false).set("needsConfirm", true).set("issues", V::A(vec![])).build()).await;
    }
    let turn_on = p["turnOn"] != false || status == "on";
    if turn_on && status != "on" && origin != "growth" {
        let limit = &catalogue()["limits"][plan.as_str()]["activeWorkflows"];
        if !limit.is_null() {
            let limit = limit.as_i64().ok_or_else(|| back(format!("unknown plan {plan}")))?;
            let active: i32 = query_one_c(
                ctx,
                r#"select count(*)::int from "automation_workflow" where ("automation_workflow"."store_id" = $1 and "automation_workflow"."status" = $2 and "automation_workflow"."origin" <> $3)"#,
                &[&sid, &"on", &"growth"],
            )
            .await?
            .get(0);
            if active as i64 >= limit {
                return done(V::obj().set("ok", false).set("needsConfirm", false).set("issues", V::A(vec![issue("plan_limit", "Your plan has no room for another active workflow")])).build()).await;
            }
        }
    }
    let trigger = parsed["trigger"]["type"].as_str().unwrap_or_default().to_string();
    if trigger == "schedule" {
        return Err(back("schedule trigger (nextFireAt stays in TS)"));
    }
    let n: i32 = query_one_c(ctx, r#"select coalesce(max("number"), 0)::int from "automation_version" where "automation_version"."workflow_id" = $1"#, &[&id]).await?.get(0);
    let v = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"insert into "automation_version" ("id", "store_id", "workflow_id", "number", "definition", "published_by") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5) returning "id""#),
        &[&sid, &id, &(n + 1), &parsed, &ctx.session.user_id],
    )
    .await?;
    let version: Uuid = v.get(0);
    let to = if turn_on { "on" } else { "off" };
    exec_c(
        ctx,
        r#"update "automation_workflow" set "published_version_id" = $1, "draft_definition" = null, "trigger_type" = $2, "status" = $3, "problem" = null, "next_fire_at" = null, "updated_at" = $4 where "automation_workflow"."id" = $5"#,
        &[&version, &trigger, &to, &now(), &id],
    )
    .await?;
    done(V::obj().set("ok", true).set("version", (n + 1) as i64).set("status", to).build()).await
}
