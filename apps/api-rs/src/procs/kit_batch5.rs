//! Kit batch 5 (bulk round, 26 Dec): the SEO report and its Store health summary
//! (core/src/seo/{service,checks,links}.ts, store-health/seo-health.ts), the GST invoices Queue
//! and an automation with its definition checks. JS string rules are kept exactly: lengths
//! count UTF-16 units, `\s` is JS's whitespace set, and titles sort like `localeCompare`
//! (Postgres ICU, `en-US-x-icu`). Anything the copy cannot be sure of hands back to TS.
use super::{query_c, In, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// JS truthiness of a JSON value.
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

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

/// JS `.length`: UTF-16 code units.
fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `text.split(/\s+/).filter(Boolean).length`.
fn word_count(s: &str) -> usize {
    s.split(js_ws).filter(|w| !w.is_empty()).count()
}

/// `seoBodyText` (seo/checks.ts): a stored string as is, else the rich-text tree's text.
fn body_text(v: &Value) -> String {
    if let Value::String(s) = v {
        return s.clone();
    }
    fn visit(n: &Value, out: &mut String) {
        let Value::Object(o) = n else {
            if n.is_array() {
                out.push(' ');
            }
            return;
        };
        if let Some(Value::String(t)) = o.get("text") {
            out.push_str(t);
        }
        if let Some(root) = o.get("root").filter(|r| truthy(r)) {
            visit(root, out);
        }
        if let Some(Value::Array(kids)) = o.get("children") {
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

/// `seoBodyLinks` (seo/links.ts): every link and autolink URL in the tree.
fn body_links(v: &Value) -> Vec<String> {
    fn visit(n: &Value, out: &mut Vec<String>) {
        let Value::Object(o) = n else { return };
        let kind = o.get("type").and_then(Value::as_str);
        if matches!(kind, Some("link" | "autolink")) {
            if let Some(Value::String(u)) = o.get("url") {
                out.push(u.clone());
            }
        }
        if let Some(root) = o.get("root").filter(|r| truthy(r)) {
            visit(root, out);
        }
        if let Some(Value::Array(kids)) = o.get("children") {
            for k in kids {
                visit(k, out);
            }
        }
    }
    let mut out = vec![];
    visit(v, &mut out);
    out
}

pub(super) struct Item {
    resource: &'static str,
    pub(super) id: String,
    pub(super) title: String,
    handle: String,
    seo_title: Option<String>,
    seo_description: Option<String>,
    pub(super) body_text: String,
    pub(super) image_count: i64,
    no_alt: i64,
    pub(super) vendor: Option<String>,
    pub(super) has_barcode: bool,
    pub(super) has_category: bool,
    keyword_count: Option<i64>,
    product_count: i64,
    has_image: bool,
    links: Vec<String>,
    /// Google numbers (impressions, position, ctr) for the SEO assistant; None in the report.
    search: Option<(f64, f64, f64)>,
}

/// `loadSeoProductItems` for catalog readiness: the live products only.
pub(super) async fn seo_product_facts(ctx: &Ctx<'_>) -> R<Vec<Item>> {
    Ok(seo_items(ctx).await?.into_iter().filter(|i| i.resource == "product").collect())
}

async fn seo_items(ctx: &Ctx<'_>) -> R<Vec<Item>> {
    let mut items = vec![];
    // rust-api-ok: loadSeoProductItems, capped at 5000 like SEO_REPORT_MAX_ITEMS
    let products = query_c(
        ctx,
        r#"select "product"."id"::text, "product"."title", "product"."handle", "product"."seo_title", "product"."seo_description", "product"."description", "product"."vendor", "product"."category_id", cardinality("product"."seo_keywords")::int8, "photos"."total"::int8, "photos"."no_alt"::int8, "barcodes"."with_barcode"::int8
             from "product"
             left join (select "product_media"."product_id", count(*)::int as "total", count(*) filter (where coalesce(trim("media"."alt"), '') = '')::int as "no_alt" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" group by "product_media"."product_id") "photos" on "photos"."product_id" = "product"."id"
             left join (select "variant"."product_id", count(*) filter (where not coalesce(trim("variant"."barcode"), '') = '')::int as "with_barcode" from "variant" group by "variant"."product_id") "barcodes" on "barcodes"."product_id" = "product"."id"
             where ("product"."status" = 'active' and "product"."is_system_test" = false) order by "product"."title" limit 5000"#,
        &[],
    )
    .await?;
    for r in &products {
        let desc: Option<Value> = r.get(5);
        let desc = desc.unwrap_or(Value::Null);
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
            links: body_links(&desc),
            search: None,
        });
    }
    // rust-api-ok: loadSeoCollectionItems, capped at 5000
    let collections = query_c(
        ctx,
        r#"select "collection"."id"::text, "collection"."title", "collection"."handle", "collection"."seo_title", "collection"."seo_description", "collection"."description", "collection"."image_media_id" is not null, "members"."live"::int8
             from "collection"
             left join (select "collection_product"."collection_id", count(*)::int as "live" from "collection_product" inner join "product" on "product"."id" = "collection_product"."product_id" where ("product"."status" = 'active' and "product"."is_system_test" = false) group by "collection_product"."collection_id") "members" on "members"."collection_id" = "collection"."id"
             where "collection"."status" = 'active' order by "collection"."title" limit 5000"#,
        &[],
    )
    .await?;
    for r in &collections {
        let desc: Value = r.get::<_, Option<Value>>(5).unwrap_or(Value::Null);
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
            links: body_links(&desc),
            search: None,
        });
    }
    // rust-api-ok: loadSeoPageItems, capped at 5000
    let pages = query_c(ctx, r#"select "id"::text, "title", "handle", "seo_title", "seo_description", "body" from "page" where "page"."published_at" is not null order by "page"."title" limit 5000"#, &[]).await?;
    for r in &pages {
        let body: Value = r.get::<_, Option<Value>>(5).unwrap_or(Value::Null);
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
            links: body_links(&body),
            search: None,
        });
    }
    Ok(items)
}

#[derive(Clone)]
struct Issue {
    kind: &'static str,
    severity: &'static str,
    resource: &'static str,
    id: String,
    title: String,
    detail: Option<String>,
}

fn severity_of(kind: &str) -> &'static str {
    match kind {
        "title_missing" | "description_missing" | "image_missing" => "high",
        "title_duplicate" | "title_long" | "alt_missing" | "content_thin" | "link_broken" | "link_old_store" | "collection_empty" | "low_ctr" => "medium",
        _ => "low",
    }
}

fn fix_with_ai(kind: &str) -> Option<&'static str> {
    match kind {
        "title_missing" | "description_missing" | "title_duplicate" | "title_long" | "title_short" | "description_long" | "description_short" | "description_duplicate" | "low_ctr" | "almost_page_one" => Some("seo"),
        "alt_missing" => Some("altText"),
        "content_thin" => Some("description"),
        "keyword_missing" => Some("keywords"),
        _ => None,
    }
}

fn effective_title(i: &Item) -> String {
    let t = i.seo_title.as_deref().map(js_trim).filter(|t| !t.is_empty()).unwrap_or_else(|| js_trim(&i.title));
    collapse(t)
}

fn handle_ok(h: &str) -> bool {
    regex::Regex::new(r"^[a-z0-9]+(?:-[a-z0-9]+)*$").expect("handle").is_match(h)
}

fn item_issues(item: &Item, out: &mut Vec<Issue>) {
    let mut add = |kind: &'static str, detail: Option<String>| {
        out.push(Issue { kind, severity: severity_of(kind), resource: item.resource, id: item.id.clone(), title: item.title.clone(), detail })
    };
    let title = effective_title(item);
    if title.is_empty() {
        add("title_missing", None);
    } else if js_len(&title) > 60 {
        add("title_long", Some(js_len(&title).to_string()));
    } else if js_len(&title) < 15 {
        add("title_short", Some(js_len(&title).to_string()));
    }
    let seo_desc = item.seo_description.as_deref().map(js_trim).filter(|d| !d.is_empty());
    let description = collapse(seo_desc.unwrap_or_else(|| js_trim(&item.body_text)));
    if description.is_empty() {
        add("description_missing", None);
    } else if seo_desc.is_some() {
        let n = js_len(&description);
        if n > 160 {
            add("description_long", Some(n.to_string()));
        } else if n < 70 {
            add("description_short", Some(n.to_string()));
        }
    }
    if !handle_ok(&item.handle) || js_len(&item.handle) > 70 {
        add("handle_bad", Some(item.handle.clone()));
    }
    match item.resource {
        "product" => {
            if item.image_count == 0 {
                add("image_missing", None);
            } else if item.no_alt != 0 {
                add("alt_missing", Some(item.no_alt.to_string()));
            }
            let words = word_count(&item.body_text);
            if words < 50 {
                add("content_thin", Some(words.to_string()));
            }
            if item.vendor.as_deref().map(js_trim).is_none_or(str::is_empty) {
                add("shopping_brand_missing", None);
            }
            if !item.has_barcode {
                add("shopping_gtin_missing", None);
            }
            if !item.has_category {
                add("category_missing", None);
            }
            if item.keyword_count == Some(0) {
                add("keyword_missing", None);
            }
        }
        "collection" => {
            if item.product_count == 0 {
                add("collection_empty", None);
            }
            if !item.has_image {
                add("collection_image_missing", None);
            }
        }
        "page" => {
            let words = word_count(&item.body_text);
            if words < 80 {
                add("page_thin", Some(words.to_string()));
            }
        }
        _ => {}
    }
    // `item.search` (search-console/insights.ts `isAlmostPageOne`, `isLowCtr`).
    if let Some((impressions, position, ctr)) = item.search {
        if impressions >= 100.0 && (8.0..=20.0).contains(&position) {
            add("almost_page_one", Some(js_fixed1(position)));
        } else if impressions >= 300.0 && position > 0.0 && position < 8.0 && ctr < expected_ctr(position) * 0.5 {
            add("low_ctr", Some(js_int(impressions)));
        }
    }
}

/// `expectedCtr`.
fn expected_ctr(position: f64) -> f64 {
    if position < 1.5 {
        0.28
    } else if position < 2.5 {
        0.15
    } else if position < 3.5 {
        0.1
    } else if position < 4.5 {
        0.07
    } else if position < 5.5 {
        0.05
    } else if position < 10.5 {
        0.03
    } else {
        0.01
    }
}

/// `String(n)` for a whole number held as f64.
pub(super) fn js_int(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 9e15 {
        (n as i64).to_string()
    } else {
        super::zodish::num_value(n).to_string()
    }
}

/// JS `x.toFixed(1)` for a finite number below 1e21: the exact decimal value rounded to one
/// digit, a tie going up (Rust's own formatting rounds ties to even: 12.25 would read 12.2).
pub(super) fn js_fixed1(x: f64) -> String {
    let neg = x < 0.0;
    let exact = format!("{:.1100}", x.abs());
    let (int, frac) = exact.split_once('.').unwrap_or((&exact, "0"));
    let digits: Vec<u8> = frac.bytes().map(|b| b - b'0').collect();
    let mut tenths: u128 = int.parse::<u128>().unwrap_or(0) * 10 + u128::from(*digits.first().unwrap_or(&0));
    if digits.get(1).copied().unwrap_or(0) >= 5 {
        tenths += 1;
    }
    let sign = if neg && tenths != 0 { "-" } else { "" };
    format!("{sign}{}.{}", tenths / 10, tenths % 10)
}

/// One live item for the SEO assistant (seo/assistant/service.ts), with its report gaps.
pub(super) struct AssistItem {
    pub resource: &'static str,
    pub id: String,
    pub title: String,
    pub handle: String,
    pub seo_title: Option<String>,
    pub seo_description: Option<String>,
    pub body_text: String,
    pub vendor: Option<String>,
    /// The SEO report's issue kinds for this item, in report order, and each one's detail.
    pub gaps: Vec<&'static str>,
    pub details: Vec<Option<String>>,
}

/// `assistantPath(resource, handle)`.
pub(super) fn assistant_path(resource: &str, handle: &str) -> String {
    let dir = match resource {
        "product" => "products",
        "collection" => "collections",
        _ => "pages",
    };
    format!("/{dir}/{}", handle.to_lowercase())
}

/// `seoAssistantRows`' items: the live products, collections and pages (`loadSeo*Items`), each
/// with `search` = the stats `search(path)` gives (impressions, position, ctr), and their gaps
/// from `seoReport(items)` (no link checks).
pub(super) async fn assistant_items(ctx: &Ctx<'_>, search: &(dyn Fn(&str) -> Option<(f64, f64, f64)> + Sync)) -> R<Vec<AssistItem>> {
    let mut items = seo_items(ctx).await?;
    for it in items.iter_mut() {
        it.search = search(&assistant_path(it.resource, &it.handle));
    }
    let report = seo_report_of(ctx, &items, None).await?;
    let mut gaps: HashMap<String, (Vec<&'static str>, Vec<Option<String>>)> = HashMap::new();
    for i in &report.issues {
        let e = gaps.entry(format!("{}:{}", i.resource, i.id)).or_default();
        e.0.push(i.kind);
        e.1.push(i.detail.clone());
    }
    Ok(items
        .into_iter()
        .map(|it| {
            let (g, d) = gaps.remove(&format!("{}:{}", it.resource, it.id)).unwrap_or_default();
            AssistItem {
                resource: it.resource,
                id: it.id,
                title: it.title,
                handle: it.handle,
                seo_title: it.seo_title,
                seo_description: it.seo_description,
                body_text: it.body_text,
                vendor: it.vendor,
                gaps: g,
                details: d,
            }
        })
        .collect())
}

fn duplicates(items: &[&Item], text: impl Fn(&Item) -> String, kind: &'static str, out: &mut Vec<Issue>) {
    let mut order: Vec<String> = vec![];
    let mut groups: HashMap<String, Vec<&Item>> = HashMap::new();
    for item in items {
        let key = text(item).to_lowercase();
        if key.is_empty() {
            continue;
        }
        if !groups.contains_key(&key) {
            order.push(key.clone());
        }
        groups.entry(key).or_default().push(item);
    }
    for key in order {
        let group = &groups[&key];
        if group.len() < 2 {
            continue;
        }
        for item in group {
            let other = group.iter().find(|o| o.id != item.id).map(|o| o.title.clone());
            out.push(Issue { kind, severity: severity_of(kind), resource: item.resource, id: item.id.clone(), title: item.title.clone(), detail: other });
        }
    }
}

/// Each title's place in `localeCompare` order (ICU, as Bun's Intl), equal titles equal.
async fn title_ranks(ctx: &Ctx<'_>, titles: Vec<String>) -> R<HashMap<String, i64>> {
    let mut uniq: Vec<String> = titles;
    uniq.sort();
    uniq.dedup();
    let rows = query_c(ctx, r#"select t, dense_rank() over (order by t collate "en-US-x-icu")::int8 from unnest($1::text[]) t"#, &[&uniq]).await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1))).collect())
}

fn severity_order(s: &str) -> i32 {
    match s {
        "high" => 0,
        "medium" => 1,
        _ => 2,
    }
}

/// Link checks for `seo.report` (linkIssues): body links and menu entries.
struct Links {
    known: HashSet<String>,
    hosts: HashSet<String>,
    /// (menuId, menuTitle, itemTitle, url)
    menus: Vec<(String, String, String, String)>,
}

/// `normalizeStorePath`.
fn store_path(path: &str) -> String {
    let bare = path.split(['?', '#']).next().unwrap_or("").to_lowercase();
    let bare = bare.trim_end_matches('/');
    let bare = if bare.is_empty() { "/".to_string() } else { bare.to_string() };
    let nested = regex::Regex::new(r"^/collections/[^/]+(/products/[^/]+)$").expect("nested");
    nested.captures(&bare).map(|c| c[1].to_string()).unwrap_or(bare)
}

enum Target {
    Internal(String),
    OldStore(String),
    Other,
}

/// `linkTarget`: `new URL(raw)` is the url crate's WHATWG parser. Non-ASCII links (IDNA,
/// percent-encoding of other scripts) are where two parsers can still drift: those hand back.
fn link_target(url: &str, hosts: &HashSet<String>) -> Result<Target, Out> {
    let raw = js_trim(url);
    if raw.starts_with('/') && !raw.starts_with("//") {
        return Ok(Target::Internal(store_path(raw)));
    }
    if !raw.is_ascii() {
        return Err(hand_back("non-ASCII link (URL parsers may differ)"));
    }
    let Ok(parsed) = url::Url::parse(raw) else { return Ok(Target::Other) };
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Ok(Target::Other);
    }
    let host = parsed.host_str().unwrap_or("").to_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host).to_string();
    let path = parsed.path();
    if host.ends_with(".myshopify.com") {
        return Ok(Target::OldStore(format!("{host}{path}")));
    }
    if hosts.contains(&host) {
        return Ok(Target::Internal(store_path(path)));
    }
    Ok(Target::Other)
}

fn path_exists(path: &str, known: &HashSet<String>) -> bool {
    if !["/products/", "/collections/", "/pages/"].iter().any(|p| path.starts_with(p)) {
        return true;
    }
    matches!(path, "/collections/all" | "/collections/vendors" | "/collections/types") || known.contains(path)
}

fn link_issues(items: &[Item], links: &Links, out: &mut Vec<Issue>) -> R<()> {
    let mut check = |url: &str, resource: &'static str, id: &str, title: &str, label: &dyn Fn(&str) -> String| -> R<()> {
        match link_target(url, &links.hosts)? {
            Target::OldStore(u) => out.push(Issue { kind: "link_old_store", severity: "medium", resource, id: id.into(), title: title.into(), detail: Some(label(&u)) }),
            Target::Internal(p) if !path_exists(&p, &links.known) => out.push(Issue { kind: "link_broken", severity: "medium", resource, id: id.into(), title: title.into(), detail: Some(label(&p)) }),
            _ => {}
        }
        Ok(())
    };
    for item in items {
        let mut seen = HashSet::new();
        for url in &item.links {
            if !seen.insert(url.clone()) {
                continue;
            }
            check(url, item.resource, &item.id, &item.title, &|d| d.to_string())?;
        }
    }
    for (menu_id, menu_title, item_title, url) in &links.menus {
        check(url, "menu", menu_id, menu_title, &|d| format!("{item_title} → {d}"))?;
    }
    Ok(())
}

struct Report {
    score: i64,
    issues: Vec<Issue>,
    fixable: [Vec<String>; 4],
}

/// `seoReport` (checks.ts) without Google numbers.
async fn seo_report_of(ctx: &Ctx<'_>, items: &[Item], links: Option<&Links>) -> R<Report> {
    let mut issues = vec![];
    for item in items {
        item_issues(item, &mut issues);
    }
    if let Some(l) = links {
        link_issues(items, l, &mut issues)?;
    }
    for resource in ["product", "collection", "page"] {
        let of_kind: Vec<&Item> = items.iter().filter(|i| i.resource == resource).collect();
        duplicates(&of_kind, effective_title, "title_duplicate", &mut issues);
        duplicates(&of_kind, |i| i.seo_description.as_deref().map(js_trim).unwrap_or("").to_string(), "description_duplicate", &mut issues);
    }
    let ranks = title_ranks(ctx, issues.iter().map(|i| i.title.clone()).collect()).await?;
    issues.sort_by(|a, b| severity_order(a.severity).cmp(&severity_order(b.severity)).then(ranks[&a.title].cmp(&ranks[&b.title])));
    let lost: i64 = issues
        .iter()
        .filter(|i| !matches!(i.kind, "low_ctr" | "almost_page_one"))
        .map(|i| match i.severity {
            "high" => 10,
            "medium" => 4,
            _ => 1,
        })
        .sum();
    let worst = (items.len().max(1) as f64) * 10.0;
    let score = if items.is_empty() { 100 } else { ((100.0 - (lost as f64 / worst) * 100.0) + 0.5).floor().max(0.0) as i64 };
    let mut fixable: [Vec<String>; 4] = Default::default();
    for i in &issues {
        let slot = match fix_with_ai(i.kind) {
            Some("seo") => 0,
            Some("altText") => 1,
            Some("description") => 2,
            Some("keywords") => 3,
            _ => continue,
        };
        if i.resource == "product" && !fixable[slot].contains(&i.id) {
            fixable[slot].push(i.id.clone());
        }
    }
    Ok(Report { score, issues, fixable })
}

fn issue_v(i: &Issue) -> V {
    V::obj()
        .set("kind", i.kind)
        .set("severity", i.severity)
        .set("resource", i.resource)
        .set("id", i.id.as_str())
        .set("title", i.title.as_str())
        .set("detail", i.detail.clone().map(V::S).unwrap_or(V::Null))
        .build()
}

/// `seo.health` (`loadSeoHealth` → `seoHealth`). `checkedAt` is this call's clock, as in TS.
pub async fn seo_health(ctx: &Ctx<'_>, i: In) -> R<V> {
    let _ = i;
    let items = seo_items(ctx).await?;
    let report = seo_report_of(ctx, &items, None).await?;
    let mut titles: Vec<String> = items.iter().map(|i| i.title.clone()).collect();
    titles.extend(report.issues.iter().map(|i| i.title.clone()));
    let ranks = title_ranks(ctx, titles).await?;
    let copy = regex::Regex::new(r"-copy(?:-\d+)?$").expect("copy");
    let sample = |mut hits: Vec<(&'static str, String, String)>| -> (usize, Vec<V>) {
        hits.sort_by(|a, b| ranks[&a.2].cmp(&ranks[&b.2]));
        let n = hits.len();
        (n, hits.into_iter().take(5).map(|(r, id, t)| V::obj().set("resource", r).set("id", id).set("title", t).build()).collect())
    };
    let mut checks = vec![];
    let mut passed = 0;
    for id in ["description_missing", "title_short", "title_duplicate", "alt_missing", "handle_copy"] {
        if id == "handle_copy" {
            let hits = items.iter().filter(|i| i.resource == "product" && copy.is_match(&i.handle.to_lowercase())).map(|i| ("product", i.id.clone(), i.title.clone())).collect();
            let (n, items_v) = sample(hits);
            passed += (n == 0) as i64;
            checks.push(V::obj().set("id", id).set("count", n as i64).set("items", V::A(items_v)).build());
            continue;
        }
        let kinds: &[&str] = match id {
            "description_missing" => &["description_missing"],
            "title_short" => &["title_missing", "title_short"],
            "title_duplicate" => &["title_duplicate"],
            _ => &["alt_missing"],
        };
        let mut seen = HashSet::new();
        let mut hits = vec![];
        let mut images = 0f64;
        for issue in &report.issues {
            if !kinds.contains(&issue.kind) || issue.resource == "menu" {
                continue;
            }
            if !seen.insert(format!("{}:{}", issue.resource, issue.id)) {
                continue;
            }
            hits.push((issue.resource, issue.id.clone(), issue.title.clone()));
            if id == "alt_missing" {
                images += issue.detail.as_deref().and_then(|d| d.parse::<f64>().ok()).filter(|x| x.is_finite()).unwrap_or(0.0);
            }
        }
        let (n, items_v) = sample(hits);
        passed += (n == 0) as i64;
        let mut c = V::obj().set("id", id).set("count", n as i64);
        if id == "alt_missing" {
            c = c.set("images", images as i64);
        }
        checks.push(c.set("items", V::A(items_v)).build());
    }
    let count = |r: &str| items.iter().filter(|i| i.resource == r).count() as i64;
    let now = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
    Ok(V::obj()
        .set("checked", V::obj().set("product", count("product")).set("collection", count("collection")).set("page", count("page")).build())
        .set("checks", V::A(checks))
        .set("passed", passed)
        .set("checkedAt", now)
        .build())
}

/// `seo.report` (`loadSeoReport`): every check plus links; with Search Console numbers it hands back.
pub async fn seo_report(ctx: &Ctx<'_>, i: In) -> R<V> {
    let _ = i;
    let store = &ctx.scope.member.store_id;
    let apps = query_c(ctx, r#"select "apps" from "store" where "id" = $1"#, &[store]).await?;
    let raw: Value = apps.first().and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let parsed = super::zparse::parse_or(crate::zprog!("apps_settings"), &raw, &json!({})).map_err(hand_back)?;
    if parsed["installed"].as_array().is_some_and(|xs| xs.iter().any(|x| x == "google-search-console")) {
        return Err(hand_back("Search Console installed: Google numbers per item"));
    }
    let items = seo_items(ctx).await?;
    // linkContext
    let mut known = HashSet::new();
    // rust-api-ok: every live handle, as linkContext reads them
    for r in query_c(ctx, r#"select lower("handle") from "product" where ("product"."status" = 'active' and "product"."is_system_test" = false)"#, &[]).await? {
        known.insert(format!("/products/{}", r.get::<_, String>(0)));
    }
    // rust-api-ok: every active collection handle
    for r in query_c(ctx, r#"select lower("handle") from "collection" where "collection"."status" = 'active'"#, &[]).await? {
        known.insert(format!("/collections/{}", r.get::<_, String>(0)));
    }
    // rust-api-ok: every published page handle
    for r in query_c(ctx, r#"select lower("handle") from "page" where "page"."published_at" is not null"#, &[]).await? {
        known.insert(format!("/pages/{}", r.get::<_, String>(0)));
    }
    // rust-api-ok: every redirect path
    for r in query_c(ctx, r#"select "path" from "url_redirect""#, &[]).await? {
        known.insert(store_path(&r.get::<_, String>(0)));
    }
    let mut hosts = HashSet::new();
    // rust-api-ok: the store's domains
    for r in query_c(ctx, r#"select "hostname" from "store_domain""#, &[]).await? {
        let h = r.get::<_, String>(0).to_lowercase();
        hosts.insert(h.strip_prefix("www.").unwrap_or(&h).to_string());
    }
    let mut menus = vec![];
    // rust-api-ok: every menu, as menuLinks reads them
    for r in query_c(ctx, r#"select "id"::text, "title", "items" from "navigation_menu""#, &[]).await? {
        let (id, title): (String, String) = (r.get(0), r.get(1));
        let items: Value = r.get::<_, Option<Value>>(2).unwrap_or(Value::Null);
        fn walk(id: &str, title: &str, items: &[Value], out: &mut Vec<(String, String, String, String)>) -> Result<(), Out> {
            for item in items {
                let Value::Object(o) = item else { return Err(hand_back("menu item that is not an object")) };
                let value = o.get("value").filter(|v| truthy(v));
                if let Some(v) = value {
                    let Value::String(v) = v else { return Err(hand_back("menu value that is not text")) };
                    let url = match o.get("type").and_then(Value::as_str) {
                        Some("product") => Some(format!("/products/{v}")),
                        Some("collection") => Some(format!("/collections/{v}")),
                        Some("page") => Some(format!("/pages/{v}")),
                        Some("url") => Some(v.clone()),
                        _ => None,
                    };
                    if let Some(url) = url {
                        let Some(Value::String(t)) = o.get("title") else { return Err(hand_back("menu title that is not text")) };
                        out.push((id.into(), title.into(), t.clone(), url));
                    }
                }
                match o.get("children") {
                    None | Some(Value::Null) => {}
                    Some(Value::Array(kids)) => walk(id, title, kids, out)?,
                    Some(_) => return Err(hand_back("menu children that are not a list")),
                }
            }
            Ok(())
        }
        if let Value::Array(xs) = &items {
            walk(&id, &title, xs, &mut menus)?;
        }
    }
    let links = Links { known, hosts, menus };
    let report = seo_report_of(ctx, &items, Some(&links)).await?;
    let menu_ids: HashSet<&String> = links.menus.iter().map(|m| &m.0).collect();
    let count = |r: &str| items.iter().filter(|i| i.resource == r).count() as i64;
    let ids = |xs: &Vec<String>| V::A(xs.iter().map(|x| V::S(x.clone())).collect());
    Ok(V::obj()
        .set("score", report.score)
        .set("checked", V::obj().set("product", count("product")).set("collection", count("collection")).set("page", count("page")).set("menu", menu_ids.len() as i64).build())
        .set("issues", V::A(report.issues.iter().map(issue_v).collect()))
        .set("fixable", V::obj().set("seo", ids(&report.fixable[0])).set("altText", ids(&report.fixable[1])).set("description", ids(&report.fixable[2])).set("keywords", ids(&report.fixable[3])).build())
        .build())
}

/// Integer-like keys come first in a JS object, so a record keyed by them is not in JSON order.
pub(super) fn js_index_key(k: &str) -> bool {
    !k.is_empty() && k.bytes().all(|c| c.is_ascii_digit()) && (k == "0" || !k.starts_with('0')) && k.len() < 10
}

/// `automations.get` (`getWorkflow`): the summary, the draft or live definition, versions and
/// open runs. Definitions parse with the shape (draft) or shape + `definitionIssues` (live), as
/// tools/zod.ts wrote them; null for no such workflow.
pub async fn automation_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.uuid("id")?;
    let since = chrono::Utc::now() - chrono::Duration::days(30);
    let rows = query_c(
        ctx,
        r#"select w."id" as "id", w."name" as "name", w."description" as "description", w."status" as "status", w."origin" as "origin", w."template_id" as "templateId", w."trigger_type" as "triggerType", w."draft_definition" is not null as "hasDraft", (select v."number" from "automation_version" v where v."id" = w."published_version_id" and v."workflow_id" = w."id") as "publishedVersion", w."problem" as "problem", (select count(*) filter (where r."started_at" >= $2)::int from "automation_run" r where r."workflow_id" = w."id") as "runsLast30Days", (select count(*) filter (where r."started_at" >= $2 and r."status" = 'failed')::int from "automation_run" r where r."workflow_id" = w."id") as "errorRuns30d", to_char((select max(r."started_at") from "automation_run" r where r."workflow_id" = w."id") at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "lastRunAt", to_char(w."updated_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "updatedAt",
                  w."draft_definition", w."published_version_id"::text,
                  (select count(*)::int8 from "automation_run" r where r."workflow_id" = w."id" and r."status" in ('queued', 'running', 'waiting', 'awaiting_approval'))
             from "automation_workflow" w where w."id" = $1::text::uuid"#,
        &[&id, &since],
    )
    .await?;
    let Some(w) = rows.first() else { return Ok(V::Null) };
    let mut summary = super::kit::obj(w);
    if let V::O(f) = &mut summary {
        f.truncate(14);
    }
    let draft: Value = w.get::<_, Option<Value>>(14).unwrap_or(Value::Null);
    let live_id: Option<String> = w.get(15);
    let open: i64 = w.get(16);
    // rust-api-ok: one workflow's versions, as getWorkflow reads them
    let versions = query_c(ctx, r#"select "id"::text, "number"::int8, to_char("published_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), "published_by", "definition" from "automation_version" where "workflow_id" = $1::text::uuid order by "number" desc"#, &[&id]).await?;
    let nums: Vec<i64> = versions.iter().map(|v| v.get(1)).collect();
    if nums.windows(2).any(|p| p[0] == p[1]) {
        return Err(hand_back("two versions share a number"));
    }
    let parse = |prog: &Value, raw: &Value| -> R<Option<Value>> {
        let v = super::zparse::safe_parse(prog, raw).map_err(hand_back)?;
        if let Some(nodes) = v.as_ref().and_then(|d| d.get("nodes")).and_then(Value::as_object) {
            if nodes.keys().any(|k| js_index_key(k)) {
                return Err(hand_back("step ids JS would reorder"));
            }
        }
        Ok(v)
    };
    let published = match versions.iter().find(|v| Some(v.get::<_, String>(0)) == live_id) {
        Some(v) => parse(crate::zprog!("workflow_def"), &v.get::<_, Option<Value>>(4).unwrap_or(Value::Null))?,
        None => None,
    };
    let draft_truthy = match &draft {
        Value::Null | Value::Bool(false) => false,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    };
    let from_draft = if draft_truthy { parse(crate::zprog!("workflow_draft"), &draft)? } else { None };
    let trigger = w.get::<_, String>(6);
    let definition = from_draft.or_else(|| published.clone()).unwrap_or_else(|| json!({ "schemaVersion": 1, "trigger": { "type": trigger, "config": {} }, "start": null, "nodes": {}, "settings": {} }));
    let linear = definition["nodes"].as_object().is_none_or(|ns| {
        ns.values().all(|n| match n["kind"].as_str() {
            Some("condition") => n["otherwise"].is_null(),
            Some("action") => n["action"].as_str().is_some_and(|a| a.starts_with("marketing.")),
            k => k == Some("wait"),
        })
    });
    let versions_v: Vec<V> = versions.iter().map(|v| V::obj().set("id", super::cell(v, 0)).set("number", super::cell(v, 1)).set("publishedAt", super::cell(v, 2)).set("publishedBy", super::cell(v, 3)).build()).collect();
    let V::O(mut f) = summary else { return Err(hand_back("summary")) };
    f.push(("definition".into(), V::J(definition)));
    f.push(("published".into(), published.map(V::J).unwrap_or(V::Null)));
    f.push(("versions".into(), V::A(versions_v)));
    f.push(("openRuns".into(), V::I(open)));
    f.push(("editableInGrowth".into(), V::Bool(linear)));
    Ok(V::O(f))
}
