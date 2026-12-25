//! `seo-weekly-email` (apps/worker/src/seo-weekly.ts): on Monday from 9:00 IST, every store with
//! Google Search Console connected gets the weekly SEO email (pages that moved on Google, the top
//! three suggestions). The week is claimed by a `seo_weekly_snapshot` row first, so overlapping
//! ticks send once. Ported from packages/core/src/seo/assistant/{weekly-service,weekly,service,
//! opportunity}.ts and the item checks of seo/checks.ts (`seoReport` without links: the email reads
//! only each item's gap kinds). The email itself comes from the TS render step, as every message.

use super::apps::{app_entry, parse_installed, SEARCH_CONSOLE_APP_ID};
use super::member_alerts::{at, deliver_to_member, now_ms, plain_data, wall, Switches};
use super::member_reports::{report_due, weekly_period, Kind};
use super::Ctx;
use crate::db::Cached;
use crate::deliver::Deps;
use deadpool_postgres::Transaction;
use serde_json::{json, Map, Value as Json};
use std::collections::HashMap;
use uuid::Uuid;

const TEMPLATE: &str = "staff_seo_weekly";
const ASSISTANT_PATH: &str = "/online-store/seo/assistant";
const MAX_ROWS: usize = 200;
const TOP_QUERIES: usize = 5;
const MOVER_MIN_IMPRESSIONS: i64 = 30;
const LIST_MAX: usize = 3;

// ---- JS string rules (as apps/api-rs kit_batch5.rs) --------------------------------------------

/// JS `\s` (and what `String.prototype.trim` removes).
fn js_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
        || ('\u{2000}'..='\u{200a}').contains(&c)
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(js_ws)
}

/// `s.replace(/\s+/g, ' ')`.
fn collapse(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_ws = false;
    for c in s.chars() {
        if js_ws(c) {
            if !in_ws {
                out.push(' ');
            }
            in_ws = true;
        } else {
            out.push(c);
            in_ws = false;
        }
    }
    out
}

fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

fn word_count(s: &str) -> usize {
    s.split(js_ws).filter(|w| !w.is_empty()).count()
}

fn truthy(v: &Json) -> bool {
    match v {
        Json::Null => false,
        Json::Bool(b) => *b,
        Json::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Json::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// `seoBodyText`: a stored string as is, else the rich-text tree's words.
fn body_text(v: &Json) -> String {
    if let Json::String(s) = v {
        return s.clone();
    }
    fn visit(n: &Json, out: &mut String) {
        let Json::Object(o) = n else {
            if n.is_array() {
                out.push(' ');
            }
            return;
        };
        if let Some(Json::String(t)) = o.get("text") {
            out.push_str(t);
        }
        if let Some(root) = o.get("root").filter(|r| truthy(r)) {
            visit(root, out);
        }
        if let Some(Json::Array(kids)) = o.get("children") {
            for k in kids {
                visit(k, out);
            }
        }
        out.push(' ');
    }
    let mut out = String::new();
    visit(v, &mut out);
    js_trim(&collapse(&out)).to_string()
}

/// `Math.round(x * 10) / 10`.
fn round1(x: f64) -> f64 {
    (x * 10.0 + 0.5).floor() / 10.0
}

/// A JS number as JSON: whole numbers without a decimal point, like `JSON.stringify`.
fn num(x: f64) -> Json {
    if x.fract() == 0.0 && x.abs() < 9e15 {
        json!(x as i64)
    } else {
        json!(x)
    }
}

/// `n.toLocaleString('en-IN')` for a whole number: 1,23,456.
pub fn count_in(n: i64) -> String {
    let digits = n.abs().to_string();
    let out = if digits.len() <= 3 {
        digits
    } else {
        let (head, tail) = digits.split_at(digits.len() - 3);
        let mut groups: Vec<String> = vec![];
        let mut h = head.to_string();
        while h.len() > 2 {
            groups.insert(0, h[h.len() - 2..].to_string());
            h.truncate(h.len() - 2);
        }
        if !h.is_empty() {
            groups.insert(0, h);
        }
        format!("{},{tail}", groups.join(","))
    };
    if n < 0 { format!("-{out}") } else { out }
}

// ---- Google numbers (search-console/insights.ts) -----------------------------------------------

#[derive(Clone, Copy, Debug, Default)]
struct Stats {
    clicks: i64,
    impressions: i64,
    ctr: f64,
    position: f64,
}

struct SearchRow {
    period: String,
    dimension: String,
    path: Option<String>,
    query: Option<String>,
    clicks: i64,
    impressions: i64,
    position: f64,
}

/// `sumStats`.
fn sum_stats(rows: &[&SearchRow]) -> Stats {
    let (mut clicks, mut impressions, mut weighted) = (0i64, 0i64, 0f64);
    for r in rows {
        clicks += r.clicks;
        impressions += r.impressions;
        weighted += r.position * r.impressions as f64;
    }
    if impressions == 0 {
        return Stats { clicks, ..Stats::default() };
    }
    Stats { clicks, impressions, ctr: clicks as f64 / impressions as f64, position: weighted / impressions as f64 }
}

/// `statsBy`, keeping first-seen order.
fn stats_by<'a>(rows: impl Iterator<Item = &'a SearchRow>, key: impl Fn(&SearchRow) -> Option<String>) -> (Vec<String>, HashMap<String, Stats>) {
    let mut order = vec![];
    let mut groups: HashMap<String, Vec<&SearchRow>> = HashMap::new();
    for r in rows {
        let Some(k) = key(r) else { continue };
        if !groups.contains_key(&k) {
            order.push(k.clone());
        }
        groups.entry(k).or_default().push(r);
    }
    let stats = order.iter().map(|k| (k.clone(), sum_stats(&groups[k]))).collect();
    (order, stats)
}

fn expected_ctr(p: f64) -> f64 {
    if p < 1.5 {
        0.28
    } else if p < 2.5 {
        0.15
    } else if p < 3.5 {
        0.1
    } else if p < 4.5 {
        0.07
    } else if p < 5.5 {
        0.05
    } else if p < 10.5 {
        0.03
    } else {
        0.01
    }
}

fn almost_page_one(s: &Stats) -> bool {
    s.impressions >= 100 && s.position >= 8.0 && s.position <= 20.0
}

fn low_ctr(s: &Stats) -> bool {
    s.impressions >= 300 && s.position > 0.0 && s.position < 8.0 && s.ctr < expected_ctr(s.position) * 0.5
}

// ---- items and their gaps (seo/service.ts, seo/checks.ts) ---------------------------------------

struct Item {
    resource: &'static str,
    id: String,
    title: String,
    handle: String,
    seo_title: Option<String>,
    seo_description: Option<String>,
    body_text: String,
    image_count: i64,
    no_alt: i64,
    vendor: Option<String>,
    has_barcode: bool,
    has_category: bool,
    keyword_count: Option<i64>,
    product_count: i64,
    has_image: bool,
    search: Option<Stats>,
}

async fn seo_items(tx: &Transaction<'_>) -> anyhow::Result<Vec<Item>> {
    let mut items = vec![];
    // rust-api-ok: loadSeoProductItems, capped at 5000 like SEO_REPORT_MAX_ITEMS
    let products = tx
        .q(
            r#"select "product"."id"::text, "product"."title", "product"."handle", "product"."seo_title", "product"."seo_description", "product"."description", "product"."vendor", "product"."category_id"::text, cardinality("product"."seo_keywords")::int8, "photos"."total"::int8, "photos"."no_alt"::int8, "barcodes"."with_barcode"::int8
             from "product"
             left join (select "product_media"."product_id", count(*)::int as "total", count(*) filter (where coalesce(trim("media"."alt"), '') = '')::int as "no_alt" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" group by "product_media"."product_id") "photos" on "photos"."product_id" = "product"."id"
             left join (select "variant"."product_id", count(*) filter (where not coalesce(trim("variant"."barcode"), '') = '')::int as "with_barcode" from "variant" group by "variant"."product_id") "barcodes" on "barcodes"."product_id" = "product"."id"
             where ("product"."status" = 'active' and "product"."is_system_test" = false) order by "product"."title" limit 5000"#,
            &[],
        )
        .await?;
    for r in &products {
        let desc: Json = r.get::<_, Option<Json>>(5).unwrap_or(Json::Null);
        items.push(Item {
            resource: "product",
            id: r.get(0),
            title: r.get(1),
            handle: r.get(2),
            seo_title: r.get(3),
            seo_description: r.get(4),
            body_text: body_text(&desc),
            image_count: r.get::<_, Option<i64>>(9).unwrap_or(0),
            no_alt: r.get::<_, Option<i64>>(10).unwrap_or(0),
            vendor: r.get(6),
            has_barcode: r.get::<_, Option<i64>>(11).unwrap_or(0) > 0,
            has_category: r.get::<_, Option<String>>(7).is_some_and(|c| !c.is_empty()),
            keyword_count: r.get(8),
            product_count: 0,
            has_image: false,
            search: None,
        });
    }
    // rust-api-ok: loadSeoCollectionItems, capped at 5000
    let collections = tx
        .q(
            r#"select "collection"."id"::text, "collection"."title", "collection"."handle", "collection"."seo_title", "collection"."seo_description", "collection"."description", "collection"."image_media_id" is not null, "members"."live"::int8
             from "collection"
             left join (select "collection_product"."collection_id", count(*)::int as "live" from "collection_product" inner join "product" on "product"."id" = "collection_product"."product_id" where ("product"."status" = 'active' and "product"."is_system_test" = false) group by "collection_product"."collection_id") "members" on "members"."collection_id" = "collection"."id"
             where "collection"."status" = 'active' order by "collection"."title" limit 5000"#,
            &[],
        )
        .await?;
    for r in &collections {
        let desc: Json = r.get::<_, Option<Json>>(5).unwrap_or(Json::Null);
        items.push(Item {
            resource: "collection",
            id: r.get(0),
            title: r.get(1),
            handle: r.get(2),
            seo_title: r.get(3),
            seo_description: r.get(4),
            body_text: body_text(&desc),
            image_count: 0,
            no_alt: 0,
            vendor: None,
            has_barcode: false,
            has_category: true,
            keyword_count: None,
            product_count: r.get::<_, Option<i64>>(7).unwrap_or(0),
            has_image: r.get(6),
            search: None,
        });
    }
    // rust-api-ok: loadSeoPageItems, capped at 5000
    let pages = tx.q(r#"select "id"::text, "title", "handle", "seo_title", "seo_description", "body" from "page" where "page"."published_at" is not null order by "page"."title" limit 5000"#, &[]).await?;
    for r in &pages {
        let body: Json = r.get::<_, Option<Json>>(5).unwrap_or(Json::Null);
        items.push(Item {
            resource: "page",
            id: r.get(0),
            title: r.get(1),
            handle: r.get(2),
            seo_title: r.get(3),
            seo_description: r.get(4),
            body_text: body_text(&body),
            image_count: 0,
            no_alt: 0,
            vendor: None,
            has_barcode: false,
            has_category: true,
            keyword_count: None,
            product_count: 0,
            has_image: true,
            search: None,
        });
    }
    Ok(items)
}

fn effective_title(i: &Item) -> String {
    let t = i.seo_title.as_deref().map(js_trim).filter(|t| !t.is_empty()).unwrap_or_else(|| js_trim(&i.title));
    collapse(t)
}

fn handle_ok(h: &str) -> bool {
    regex::Regex::new(r"^[a-z0-9]+(?:-[a-z0-9]+)*$").expect("handle").is_match(h)
}

/// `itemIssues`: the kinds only (the email reads no details).
fn item_gaps(item: &Item) -> Vec<&'static str> {
    let mut out = vec![];
    let title = effective_title(item);
    if title.is_empty() {
        out.push("title_missing");
    } else if js_len(&title) > 60 {
        out.push("title_long");
    } else if js_len(&title) < 15 {
        out.push("title_short");
    }
    let seo_desc = item.seo_description.as_deref().map(js_trim).filter(|d| !d.is_empty());
    let description = collapse(seo_desc.unwrap_or_else(|| js_trim(&item.body_text)));
    if description.is_empty() {
        out.push("description_missing");
    } else if seo_desc.is_some() {
        let n = js_len(&description);
        if n > 160 {
            out.push("description_long");
        } else if n < 70 {
            out.push("description_short");
        }
    }
    if !handle_ok(&item.handle) || js_len(&item.handle) > 70 {
        out.push("handle_bad");
    }
    match item.resource {
        "product" => {
            if item.image_count == 0 {
                out.push("image_missing");
            } else if item.no_alt != 0 {
                out.push("alt_missing");
            }
            if word_count(&item.body_text) < 50 {
                out.push("content_thin");
            }
            if item.vendor.as_deref().map(js_trim).is_none_or(str::is_empty) {
                out.push("shopping_brand_missing");
            }
            if !item.has_barcode {
                out.push("shopping_gtin_missing");
            }
            if !item.has_category {
                out.push("category_missing");
            }
            if item.keyword_count == Some(0) {
                out.push("keyword_missing");
            }
        }
        "collection" => {
            if item.product_count == 0 {
                out.push("collection_empty");
            }
            if !item.has_image {
                out.push("collection_image_missing");
            }
        }
        "page" => {
            if word_count(&item.body_text) < 80 {
                out.push("page_thin");
            }
        }
        _ => {}
    }
    if let Some(s) = &item.search {
        if almost_page_one(s) {
            out.push("almost_page_one");
        } else if low_ctr(s) {
            out.push("low_ctr");
        }
    }
    out
}

/// Items of one kind sharing a text: each gets the duplicate kind.
fn duplicate_gaps(items: &[Item], resource: &str, text: impl Fn(&Item) -> String, kind: &'static str, gaps: &mut [Vec<&'static str>]) {
    let mut groups: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, item) in items.iter().enumerate().filter(|(_, it)| it.resource == resource) {
        let key = text(item).to_lowercase();
        if !key.is_empty() {
            groups.entry(key).or_default().push(i);
        }
    }
    for group in groups.values().filter(|g| g.len() > 1) {
        for &i in group {
            gaps[i].push(kind);
        }
    }
}

const SNIPPET_GAPS: [&str; 9] = ["title_missing", "title_long", "title_short", "title_duplicate", "description_missing", "description_long", "description_short", "description_duplicate", "low_ctr"];
const TITLE_GAPS: [&str; 4] = ["title_missing", "title_long", "title_short", "title_duplicate"];
const DESCRIPTION_GAPS: [&str; 5] = ["description_missing", "description_long", "description_short", "description_duplicate", "low_ctr"];

fn position_weight(p: f64) -> f64 {
    if !p.is_finite() || p <= 0.0 {
        0.0
    } else if p < 4.0 {
        0.25
    } else if p <= 15.0 {
        1.0 - (0.4 * (p - 4.0)) / 11.0
    } else if p <= 30.0 {
        0.2
    } else {
        0.05
    }
}

/// `opportunityScore`: `Math.round` of impressions × weight (× 1.25 with a snippet gap).
fn opportunity(s: &Stats, gaps: &[&str]) -> i64 {
    if s.impressions < 10 {
        return 0;
    }
    let boost = if gaps.iter().any(|g| SNIPPET_GAPS.contains(g)) { 1.25 } else { 1.0 };
    (s.impressions as f64 * position_weight(s.position) * boost + 0.5).floor() as i64
}

struct Query {
    query: String,
    stats: Stats,
}

struct Row {
    resource: &'static str,
    id: String,
    title: String,
    path: String,
    current: Stats,
    previous: Stats,
    queries: Vec<Query>,
    gaps: Vec<&'static str>,
    opportunity: i64,
}

fn assistant_path(resource: &str, handle: &str) -> String {
    let dir = match resource {
        "product" => "products",
        "collection" => "collections",
        _ => "pages",
    };
    format!("/{dir}/{}", handle.to_lowercase())
}

/// `seoAssistantRows`: every live item Google showed, biggest opportunity first.
async fn assistant_rows(tx: &Transaction<'_>, store: Uuid) -> anyhow::Result<Vec<Row>> {
    let stored: Vec<SearchRow> = tx
        .q(
            "select period, dimension, path, query, clicks::int8, impressions::int8, position from search_console_row where store_id = $1 and dimension in ('page', 'page_query')",
            &[&store],
        )
        .await?
        .iter()
        .map(|r| SearchRow { period: r.get(0), dimension: r.get(1), path: r.get(2), query: r.get(3), clicks: r.get(4), impressions: r.get(5), position: r.get(6) })
        .collect();
    if stored.is_empty() {
        return Ok(vec![]);
    }
    let pages = |period: &str| stats_by(stored.iter().filter(|r| r.dimension == "page" && r.period == period), |r| r.path.clone()).1;
    let current = pages("current");
    let previous = pages("previous");
    // queriesByPath: rows grouped by path (first seen order), then by query.
    let mut by_path: HashMap<String, Vec<&SearchRow>> = HashMap::new();
    for r in stored.iter().filter(|r| r.dimension == "page_query" && r.period == "current") {
        match (&r.path, &r.query) {
            (Some(p), Some(q)) if !p.is_empty() && !q.is_empty() => by_path.entry(p.clone()).or_default().push(r),
            _ => {}
        }
    }
    let mut items = seo_items(tx).await?;
    for item in &mut items {
        item.search = current.get(&assistant_path(item.resource, &item.handle)).copied();
    }
    let mut gaps: Vec<Vec<&'static str>> = items.iter().map(item_gaps).collect();
    for resource in ["product", "collection", "page"] {
        duplicate_gaps(&items, resource, effective_title, "title_duplicate", &mut gaps);
        duplicate_gaps(&items, resource, |i| i.seo_description.as_deref().map(js_trim).unwrap_or("").to_string(), "description_duplicate", &mut gaps);
    }
    let mut rows = vec![];
    for (item, gaps) in items.into_iter().zip(gaps) {
        let path = assistant_path(item.resource, &item.handle);
        let Some(cur) = current.get(&path).copied().filter(|c| c.impressions != 0) else { continue };
        let mut queries: Vec<Query> = match by_path.get(&path) {
            Some(list) => {
                let (order, stats) = stats_by(list.iter().copied(), |r| r.query.clone());
                order.into_iter().map(|q| Query { stats: stats[&q], query: q }).collect()
            }
            None => vec![],
        };
        queries.sort_by(|a, b| b.stats.impressions.cmp(&a.stats.impressions).then(b.stats.clicks.cmp(&a.stats.clicks)));
        queries.truncate(TOP_QUERIES);
        rows.push(Row {
            resource: item.resource,
            opportunity: opportunity(&cur, &gaps),
            id: item.id,
            title: item.title,
            path: path.clone(),
            current: cur,
            previous: previous.get(&path).copied().unwrap_or_default(),
            queries,
            gaps,
        });
    }
    rows.sort_by(|a, b| b.opportunity.cmp(&a.opportunity).then(b.current.impressions.cmp(&a.current.impressions)));
    rows.truncate(MAX_ROWS);
    Ok(rows)
}

// ---- the week's figures (weekly.ts) -------------------------------------------------------------

fn snapshot(rows: &[Row]) -> Json {
    let mut out = Map::new();
    for r in rows {
        out.insert(r.path.clone(), json!({ "position": num(round1(r.current.position)), "impressions": r.current.impressions, "clicks": r.current.clicks }));
    }
    Json::Object(out)
}

fn admin_path(resource: &str, id: &str) -> String {
    let id = super::indexnow::encode_uri_component(id);
    match resource {
        "product" => format!("/products/{id}"),
        "collection" => format!("/products/collections/{id}"),
        _ => format!("/online-store/pages/{id}"),
    }
}

/// `seoWeekly` + the email's links: (up, down, suggestions, clicks, impressions, sinceLastWeek).
fn weekly(rows: &[Row], last: Option<&Json>, admin: &str, url: &str) -> (Vec<Json>, Vec<Json>, Vec<Json>, i64, i64, bool) {
    let mut moves: Vec<(f64, Json)> = vec![];
    for r in rows {
        if r.current.impressions < MOVER_MIN_IMPRESSIONS || r.current.position <= 0.0 {
            continue;
        }
        let before = match last {
            Some(l) => l.get(&r.path).and_then(|p| p.get("position")).and_then(Json::as_f64),
            None => Some(r.previous.position),
        };
        let Some(before) = before.filter(|b| *b > 0.0) else { continue };
        let to = round1(r.current.position);
        let from = round1(before);
        let delta = from - to;
        if delta.abs() < 1.0 {
            continue;
        }
        let m = json!({ "resource": r.resource, "id": r.id, "title": r.title, "path": r.path, "from": num(from), "to": num(to), "url": format!("{admin}{}", admin_path(r.resource, &r.id)) });
        moves.push((delta, m));
    }
    let mut up: Vec<&(f64, Json)> = moves.iter().filter(|m| m.0 > 0.0).collect();
    up.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut down: Vec<&(f64, Json)> = moves.iter().filter(|m| m.0 < 0.0).collect();
    down.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let up = up.into_iter().take(LIST_MAX).map(|m| m.1.clone()).collect();
    let down = down.into_iter().take(LIST_MAX).map(|m| m.1.clone()).collect();
    let suggestions = rows
        .iter()
        .filter(|r| r.opportunity > 0)
        .take(LIST_MAX)
        .map(|r| {
            let kind = if r.gaps.iter().any(|g| TITLE_GAPS.contains(g)) {
                "title"
            } else if r.gaps.iter().any(|g| DESCRIPTION_GAPS.contains(g)) {
                "description"
            } else {
                "snippet"
            };
            json!({ "resource": r.resource, "id": r.id, "title": r.title, "kind": kind, "impressions": r.current.impressions, "position": num(round1(r.current.position)),
                    "topQuery": r.queries.first().map(|q| q.query.clone()), "url": url })
        })
        .collect();
    let clicks = rows.iter().map(|r| r.current.clicks).sum();
    let impressions = rows.iter().map(|r| r.current.impressions).sum();
    (up, down, suggestions, clicks, impressions, last.is_some())
}

/// `sendSeoWeeklyEmail` for one store: true when it went out.
async fn send(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, now: i64, admin_url: &str) -> anyhow::Result<bool> {
    if !report_due(Kind::Weekly, now) {
        return Ok(false);
    }
    let apps: Option<Json> = tx.q_opt("select apps from store where id = $1", &[&store]).await?.and_then(|r| r.get(0));
    if !parse_installed(apps.as_ref()).iter().any(|a| a == SEARCH_CONSOLE_APP_ID) {
        return Ok(false);
    }
    let entry = app_entry(apps.as_ref(), SEARCH_CONSOLE_APP_ID);
    let filled = |k: &str| entry.get(k).and_then(Json::as_str).is_some_and(|s| !s.is_empty());
    if !(filled("refreshToken") && filled("property")) {
        return Ok(false);
    }
    let week_key = weekly_period(now).key;
    let rows = assistant_rows(tx, store).await?;
    let claimed = tx
        .q_opt(
            "insert into seo_weekly_snapshot (id, store_id, week_key, pages, created_at) values ($1, $2, $3, $4, $5) on conflict (store_id, week_key) do nothing returning id",
            &[&Uuid::now_v7(), &store, &week_key, &snapshot(&rows), &at(now)],
        )
        .await?;
    let Some(claim) = claimed else { return Ok(false) };
    let claim: Uuid = claim.get(0);
    let last: Option<Json> = tx
        .q_opt("select pages from seo_weekly_snapshot where store_id = $1 and week_key < $2 order by week_key desc limit 1", &[&store, &week_key])
        .await?
        .map(|r| r.get(0));
    let admin = admin_url.trim_end_matches('/');
    let url = format!("{admin}{ASSISTANT_PATH}");
    let (up, down, suggestions, clicks, impressions, since_last) = weekly(&rows, last.as_ref(), admin, &url);
    if up.is_empty() && down.is_empty() && suggestions.is_empty() {
        return Ok(false);
    }
    let w = wall(now);
    let seo = json!({
        "periodLabel": format!("Week of {}", w.format("%B %-d")),
        "clicksLabel": count_in(clicks),
        "impressionsLabel": count_in(impressions),
        "sinceLastWeek": since_last,
        "up": up,
        "down": down,
        "suggestions": suggestions,
        "url": url,
    });
    let name: String = tx.q_opt("select name from store where id = $1", &[&store]).await?.map(|r| r.get(0)).unwrap_or_default();
    let mut data = plain_data(&name);
    data.insert("actionUrl".into(), json!(url));
    data.insert("seoWeekly".into(), seo);
    let data = Json::Object(data);
    let owners = tx
        .q(
            r#"select "user"."email", "user"."phone" from "store_member" inner join "role" on "role"."id" = "store_member"."role_id" inner join "user" on "user"."id" = "store_member"."user_id" where ("store_member"."store_id" = $1 and "store_member"."status" = 'active' and "role"."slug" = 'owner')"#,
            &[&store],
        )
        .await?;
    let mut sent = false;
    for o in &owners {
        let email: String = o.get(0);
        let phone: Option<String> = o.get(1);
        // rust-api-ok: one delivery per owner, as deliverToMember is called per owner in TS
        let results = deliver_to_member(tx, deps, store, TEMPLATE, &email, phone.as_deref(), Switches { email: true, whatsapp: false, push: false }, &data).await?;
        if !results.is_empty() {
            sent = true;
        }
    }
    let sent_at = sent.then(|| at(now));
    tx.exec("update seo_weekly_snapshot set sent_at = $2 where id = $1", &[&claim, &sent_at]).await?;
    Ok(sent)
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = crate::db::store_ids(&ctx.pool, "select stores_with_search_console_connected() as id", &[]).await?;
    let render = crate::render::Renderer::default();
    let deps = Deps { http: &ctx.http, render: &render };
    let now = now_ms();
    let admin_url = std::env::var("ADMIN_URL").unwrap_or_default();
    let mut sent = 0;
    for store in &stores {
        let out: anyhow::Result<bool> = async {
            let sid: Uuid = store.parse()?;
            let mut client = ctx.pool.get().await?;
            let tx = client.transaction().await?;
            // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
            tx.exec("select set_config('app.store_id', $1, true)", &[&store]).await?;
            let n = send(&tx, &deps, sid, now, &admin_url).await?;
            tx.commit().await?;
            Ok(n)
        }
        .await;
        match out {
            Ok(true) => sent += 1,
            Ok(false) => {}
            Err(e) => eprintln!("seo weekly email failed {store}: {e:#}"),
        }
    }
    if sent > 0 {
        eprintln!("seo weekly emails sent {sent}");
    }
    Ok(json!({ "stores": stores.len(), "sent": sent }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indian_counts() {
        assert_eq!(count_in(0), "0");
        assert_eq!(count_in(999), "999");
        assert_eq!(count_in(1234), "1,234");
        assert_eq!(count_in(123456), "1,23,456");
        assert_eq!(count_in(12345678), "1,23,45,678");
    }

    #[test]
    fn rounding_like_js() {
        assert_eq!(round1(5.25), 5.3);
        assert_eq!(num(5.0).to_string(), "5");
        assert_eq!(num(5.3).to_string(), "5.3");
        assert!((position_weight(4.0) - 1.0).abs() < 1e-12);
    }
}
