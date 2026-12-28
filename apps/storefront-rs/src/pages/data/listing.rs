//! Collection and search listings for imported themes: ports of core catalog/browse.ts
//! (`browseProducts` in SQL, its facets), browse-filters.ts, browse-params.ts (Shopify-style
//! `filter.*` params, `sort_by`, `page`), filter-config.ts / filter-groups.ts (the store's filter
//! settings), the built-in SQL search (search-text.ts, search-sql.ts, search-words.ts, boosts),
//! theme-import/liquid-filters.ts (`collection.filters`) and data.ts `browse`.
//!
//! Not ported: the search engine app (Meilisearch); a store with it installed is refused by
//! `browse` (`Unsupported`), so a caller falls back to Next.
use super::collate::{locale_cmp, natural_cmp};
use super::db::{sold_in_catalog, Tx};
use super::model::{BrowseData, Facets};
use super::pricing::MarketPricing;
use super::products::products_by_handles;
use super::AnyErr;
use serde_json::{json, Map, Value};
use uuid::Uuid;

/// A listing's search params, in order: each key and its values (`listingQuery`).
pub type Query = Vec<(String, Vec<String>)>;

pub fn listing_query(search: &str) -> Query {
    let s = search.strip_prefix('?').unwrap_or(search);
    let mut out: Query = vec![];
    for (k, v) in form_urlencoded::parse(s.as_bytes()) {
        match out.iter_mut().find(|(x, _)| *x == k) {
            Some((_, list)) => list.push(v.into_owned()),
            None => out.push((k.into_owned(), vec![v.into_owned()])),
        }
    }
    out
}

fn get<'q>(q: &'q Query, key: &str) -> Option<&'q Vec<String>> {
    q.iter().find(|(k, _)| k == key).map(|(_, v)| v)
}

fn first<'q>(q: &'q Query, key: &str) -> Option<&'q str> {
    get(q, key).and_then(|v| v.first()).map(String::as_str)
}

/// JS `String.prototype.trim` whitespace.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// First `n` UTF-16 units, like JS `slice(0, n)`.
fn utf16_slice(s: &str, n: usize) -> String {
    let u: Vec<u16> = s.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&u)
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

// ---- browse-params.ts ----

pub const SORTS: [&str; 8] = [
    "manual",
    "relevance",
    "best-selling",
    "title-ascending",
    "title-descending",
    "price-ascending",
    "price-descending",
    "created-descending",
];

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Filters {
    pub available: Option<bool>,
    pub gift_card: Option<bool>,
    pub price_min: Option<i64>,
    pub price_max: Option<i64>,
    pub product_types: Vec<String>,
    pub vendors: Vec<String>,
    pub tags: Vec<String>,
    pub tag_groups: Vec<(String, Vec<String>)>,
    pub options: Vec<(String, Vec<String>)>,
    pub metafields: Vec<(String, Vec<String>)>,
}

fn list(v: Option<&Vec<String>>) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for s in v.map(|v| v.as_slice()).unwrap_or(&[]) {
        let t = js_trim(s);
        let n = utf16_len(t);
        if n > 0 && n <= 100 && !out.iter().any(|x| x == t) {
            out.push(t.to_string());
        }
    }
    out.truncate(20);
    out
}

/// `Number(raw)` for what `rupees` passes (digits, a dot, an exponent): NaN as None.
fn js_number(s: &str) -> Option<f64> {
    let t = js_trim(s);
    if t.is_empty() {
        return Some(0.0);
    }
    let ok = t.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-'));
    if !ok {
        return None;
    }
    t.parse::<f64>().ok()
}

fn rupees(v: Option<&Vec<String>>) -> Option<i64> {
    let raw = list(v).into_iter().next()?;
    let cleaned: String = raw.chars().filter(|c| !(*c == ',' || *c == '₹' || c.is_whitespace())).collect();
    let n = js_number(&cleaned)?;
    (n.is_finite() && n >= 0.0).then(|| (n * 100.0 + 0.5).floor() as i64)
}

fn stored_key(raw: &str) -> String {
    let lower = raw.to_lowercase();
    let mut out = String::new();
    let mut gap = false;
    for c in lower.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if gap && !out.is_empty() {
                out.push('_');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    out
}

fn is_metafield_key(s: &str) -> bool {
    let Some((a, b)) = s.split_once('.') else { return false };
    let part = |p: &str| {
        let mut ch = p.chars();
        matches!(ch.next(), Some(c) if c.is_ascii_lowercase())
            && p.len() <= 64
            && p.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
    };
    !b.contains('.') && part(a) && part(b)
}

pub fn is_tag_prefix(s: &str) -> bool {
    regex::Regex::new(r"^[a-z0-9][a-z0-9_]{0,39}(?:-[a-z0-9_]{1,40}){0,2}$").unwrap().is_match(s)
}

fn yes_no(v: &[String]) -> Option<bool> {
    let one = v.iter().any(|x| x == "1");
    let zero = v.iter().any(|x| x == "0");
    if one && !zero {
        Some(true)
    } else if zero && !one {
        Some(false)
    } else {
        None
    }
}

/// `parseBrowseFilters`.
pub fn parse_filters(q: &Query) -> Filters {
    let mut f = Filters::default();
    for (key, value) in q {
        if let Some(name) = key.strip_prefix("filter.v.option.") {
            let name = js_trim(name).to_lowercase();
            let values = list(Some(value));
            if !name.is_empty() && !values.is_empty() {
                set(&mut f.options, &name, values);
            }
        }
    }
    for (key, value) in q {
        if let Some(prefix) = key.strip_prefix("filter.p.tag.") {
            let prefix = js_trim(prefix).to_lowercase();
            let values = list(Some(value));
            if is_tag_prefix(&prefix) && !values.is_empty() {
                set(&mut f.tag_groups, &prefix, values);
            }
        }
    }
    for (key, value) in q {
        if let Some(rest) = key.strip_prefix("filter.p.m.") {
            let mut parts = rest.split('.');
            let ns = parts.next().unwrap_or("");
            let k: Vec<&str> = parts.collect();
            let field = format!("{}.{}", stored_key(ns), stored_key(&k.join(".")));
            let values = list(Some(value));
            if is_metafield_key(&field) && !values.is_empty() {
                set(&mut f.metafields, &field, values);
            }
        }
    }
    f.available = yes_no(&list(get(q, "filter.v.availability")));
    f.gift_card = yes_no(&list(get(q, "filter.p.gift_card")));
    f.price_min = rupees(get(q, "filter.v.price.gte"));
    f.price_max = rupees(get(q, "filter.v.price.lte"));
    if let (Some(a), Some(b)) = (f.price_min, f.price_max) {
        if a > b {
            f.price_min = Some(b);
            f.price_max = Some(a);
        }
    }
    f.product_types = list(get(q, "filter.p.product_type"));
    f.vendors = list(get(q, "filter.p.vendor"));
    f.tags = list(get(q, "filter.p.tag"));
    f
}

fn set(map: &mut Vec<(String, Vec<String>)>, key: &str, values: Vec<String>) {
    match map.iter_mut().find(|(k, _)| k == key) {
        Some((_, v)) => *v = values,
        None => map.push((key.to_string(), values)),
    }
}

/// `parsePage`.
pub fn parse_page(raw: Option<&str>) -> i64 {
    let Some(s) = raw else { return 1 };
    let t = s.trim_start();
    let (neg, digits) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let d: String = digits.chars().take_while(|c| c.is_ascii_digit()).collect();
    if d.is_empty() || neg {
        return 1;
    }
    let n: f64 = d.parse().unwrap_or(0.0);
    if n > 0.0 {
        n.min(1000.0) as i64
    } else {
        1
    }
}

/// JS `String(n)` for paise / 100.
pub(crate) fn js_num_str(paise: i64) -> String {
    if paise % 100 == 0 {
        (paise / 100).to_string()
    } else {
        format!("{}", paise as f64 / 100.0)
    }
}

/// `filterEntries`.
pub(crate) fn filter_entries(f: &Filters) -> Vec<(String, String)> {
    let mut out = vec![];
    if let Some(a) = f.available {
        out.push(("filter.v.availability".into(), if a { "1" } else { "0" }.into()));
    }
    if let Some(g) = f.gift_card {
        out.push(("filter.p.gift_card".into(), if g { "1" } else { "0" }.into()));
    }
    if let Some(p) = f.price_min {
        out.push(("filter.v.price.gte".into(), js_num_str(p)));
    }
    if let Some(p) = f.price_max {
        out.push(("filter.v.price.lte".into(), js_num_str(p)));
    }
    for v in &f.product_types {
        out.push(("filter.p.product_type".into(), v.clone()));
    }
    for v in &f.vendors {
        out.push(("filter.p.vendor".into(), v.clone()));
    }
    for v in &f.tags {
        out.push(("filter.p.tag".into(), v.clone()));
    }
    for (p, vs) in &f.tag_groups {
        for v in vs {
            out.push((format!("filter.p.tag.{p}"), v.clone()));
        }
    }
    for (n, vs) in &f.options {
        for v in vs {
            out.push((format!("filter.v.option.{n}"), v.clone()));
        }
    }
    for (n, vs) in &f.metafields {
        for v in vs {
            out.push((format!("filter.p.m.{n}"), v.clone()));
        }
    }
    out
}

/// `browseHref` (no page part: the Liquid filters never set one).
pub fn browse_href(path: &str, q: Option<&str>, f: &Filters, sort: Option<&str>) -> String {
    let mut ser = form_urlencoded::Serializer::new(String::new());
    if let Some(q) = q.filter(|q| !q.is_empty()) {
        ser.append_pair("q", q);
    }
    for (k, v) in filter_entries(f) {
        ser.append_pair(&k, &v);
    }
    if let Some(s) = sort.filter(|s| !s.is_empty()) {
        ser.append_pair("sort_by", s);
    }
    let qs = ser.finish();
    if qs.is_empty() {
        path.to_string()
    } else {
        format!("{path}?{qs}")
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Slot {
    Available,
    GiftCard,
    Price,
    ProductTypes,
    Vendors,
    Tags,
    Options(String),
    Metafields(String),
    TagGroups(String),
}

pub(crate) fn picked(f: &Filters, slot: &Slot) -> Vec<String> {
    let keyed = |m: &Vec<(String, Vec<String>)>, k: &str| m.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone()).unwrap_or_default();
    match slot {
        Slot::Available => f.available.map(|a| vec![if a { "1" } else { "0" }.to_string()]).unwrap_or_default(),
        Slot::GiftCard => f.gift_card.map(|a| vec![if a { "1" } else { "0" }.to_string()]).unwrap_or_default(),
        Slot::Price => vec![],
        Slot::ProductTypes => f.product_types.clone(),
        Slot::Vendors => f.vendors.clone(),
        Slot::Tags => f.tags.clone(),
        Slot::Options(k) => keyed(&f.options, k),
        Slot::Metafields(k) => keyed(&f.metafields, k),
        Slot::TagGroups(k) => keyed(&f.tag_groups, k),
    }
}

/// `withValues`.
fn with_values(f: &Filters, slot: &Slot, values: Vec<String>) -> Filters {
    let mut n = f.clone();
    let yes_no = if values.len() == 1 { Some(values[0] == "1") } else { None };
    let keyed = |m: &mut Vec<(String, Vec<String>)>, k: &str, values: Vec<String>| {
        if values.is_empty() {
            m.retain(|(x, _)| x != k);
        } else {
            set(m, k, values);
        }
    };
    match slot {
        Slot::Available => n.available = yes_no,
        Slot::GiftCard => n.gift_card = yes_no,
        Slot::Price => {
            if values.is_empty() {
                n.price_min = None;
                n.price_max = None;
            }
        }
        Slot::ProductTypes => n.product_types = values,
        Slot::Vendors => n.vendors = values,
        Slot::Tags => n.tags = values,
        Slot::Options(k) => keyed(&mut n.options, k, values),
        Slot::Metafields(k) => keyed(&mut n.metafields, k, values),
        Slot::TagGroups(k) => keyed(&mut n.tag_groups, k, values),
    }
    n
}

// ---- filter-config.ts / filter-groups.ts ----

#[derive(Clone, Debug, PartialEq)]
pub struct GroupConfig {
    pub source: String,
    pub key: Option<String>,
    pub label: Option<String>,
}

const SOURCES: [&str; 9] = ["availability", "price", "option", "metafield", "tagGroup", "productType", "vendor", "giftCard", "tags"];
const KEYED: [&str; 3] = ["option", "metafield", "tagGroup"];

fn group_id(source: &str, key: Option<&str>) -> String {
    if KEYED.contains(&source) {
        format!("{source}:{}", key.unwrap_or(""))
    } else {
        source.to_string()
    }
}

/// `readFilterConfig`: the stored config, or None when there is none or it does not validate.
pub fn read_filter_config(raw: &Value) -> Option<Vec<GroupConfig>> {
    let groups = raw.get("groups")?.as_array()?;
    if groups.len() > 30 {
        return None;
    }
    let mut parsed = vec![];
    for g in groups {
        let source = g.get("source")?.as_str()?;
        if !SOURCES.contains(&source) {
            return None;
        }
        let key = match g.get("key") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) => {
                let k = js_trim(s).to_lowercase();
                if utf16_len(&k) > 130 {
                    return None;
                }
                Some(k)
            }
            _ => return None,
        };
        let label = match g.get("label") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) => {
                let l = js_trim(s).to_string();
                if utf16_len(&l) > 60 {
                    return None;
                }
                Some(l)
            }
            _ => return None,
        };
        if KEYED.contains(&source) {
            let k = key.as_deref().filter(|k| !k.is_empty())?;
            let ok = match source {
                "metafield" => is_metafield_key(k),
                "tagGroup" => is_tag_prefix(k),
                _ => utf16_len(k) <= 100,
            };
            if !ok {
                return None;
            }
        }
        parsed.push(GroupConfig { source: source.into(), key, label });
    }
    let mut seen = std::collections::HashSet::new();
    let mut out = vec![];
    for g in parsed {
        if !seen.insert(group_id(&g.source, g.key.as_deref())) {
            continue;
        }
        let keyed = KEYED.contains(&g.source.as_str());
        out.push(GroupConfig {
            key: if keyed { g.key } else { None },
            label: g.label.filter(|l| !l.is_empty()),
            source: g.source,
        });
    }
    Some(out)
}

const SMALL: [&str; 6] = ["and", "or", "of", "for", "the", "to"];

pub(crate) fn tag_value_label(rest: &str) -> String {
    rest.split(|c: char| c == '-' || c == '_' || c.is_whitespace())
        .filter(|w| !w.is_empty())
        .enumerate()
        .map(|(i, w)| {
            let small = SMALL.contains(&w.to_lowercase().as_str());
            if i > 0 && small {
                w.to_lowercase()
            } else if utf16_len(w) <= 3 && w.chars().any(|c| c.is_ascii_alphabetic()) && !small {
                w.to_uppercase()
            } else {
                let mut c = w.chars();
                c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn tag_prefix_label(prefix: &str) -> String {
    let text = prefix.split(['-', '_']).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    let mut c = text.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

fn tag_group_values(tags: &[(String, i64)], prefix: &str) -> Vec<(String, i64)> {
    let head = format!("{prefix}-");
    let mut out: Vec<(String, i64)> = vec![];
    for (v, n) in tags {
        let lower = v.to_lowercase();
        if !lower.starts_with(&head) || lower.len() == head.len() {
            continue;
        }
        let rest = lower[head.len()..].to_string();
        match out.iter_mut().find(|(x, _)| *x == rest) {
            Some((_, c)) => *c += n,
            None => out.push((rest, *n)),
        }
    }
    out.sort_by(|a, b| natural_cmp(&a.0, &b.0, false));
    out
}

pub(crate) struct Group {
    pub id: String,
    pub source: String,
    pub label: Option<String>,
    pub slot: Slot,
    pub param: String,
    pub kind: &'static str,
    pub values: Vec<(String, i64, Option<String>)>,
    pub price_max: Option<i64>,
}

/// `resolveFilterGroups(facets, config, surface)`: `theme` (our own listing) also offers the
/// gift card and tag groups by default; `liquid` (an imported theme's `collection.filters`) not.
pub(crate) fn resolve_groups(f: &Facets, config: Option<&Vec<GroupConfig>>, theme: bool) -> Vec<Group> {
    let chosen = config.is_some();
    let defaults: Vec<GroupConfig>;
    let groups = match config {
        Some(c) => c,
        None => {
            let g = |s: &str, k: Option<&str>| GroupConfig { source: s.into(), key: k.map(String::from), label: None };
            let mut d = vec![g("availability", None)];
            if theme {
                d.push(g("giftCard", None));
            }
            d.push(g("price", None));
            for o in &f.options {
                d.push(g("option", Some(&o.0)));
            }
            for m in &f.metafields {
                d.push(g("metafield", Some(&m.0)));
            }
            d.push(g("productType", None));
            d.push(g("vendor", None));
            if theme {
                d.push(g("tags", None));
            }
            defaults = d;
            &defaults
        }
    };
    let mut out = vec![];
    let plain = |v: &[(String, i64)]| v.iter().map(|(a, n)| (a.clone(), *n, None)).collect::<Vec<_>>();
    for g in groups {
        let label = g.label.clone();
        let id = group_id(&g.source, g.key.as_deref());
        let mut push = |slot: Slot, param: String, values: Vec<(String, i64, Option<String>)>, fallback: Option<String>, kind: &'static str| {
            if !values.is_empty() {
                out.push(Group { id: id.clone(), source: g.source.clone(), label: label.clone().or(fallback), slot, param, kind, values, price_max: None });
            }
        };
        match g.source.as_str() {
            "availability" => {
                if f.in_stock + f.out_of_stock > 0 {
                    push(Slot::Available, "filter.v.availability".into(), vec![("1".into(), f.in_stock, None), ("0".into(), f.out_of_stock, None)], None, "list");
                }
            }
            "giftCard" => {
                if f.gift_cards > 0 && f.products > 0 {
                    push(Slot::GiftCard, "filter.p.gift_card".into(), vec![("0".into(), f.products, None), ("1".into(), f.gift_cards, None)], None, "list");
                }
            }
            "price" => {
                if let Some(m) = f.price_max.filter(|m| *m > 0) {
                    out.push(Group { id: id.clone(), source: "price".into(), label: label.clone(), slot: Slot::Price, param: "filter.v.price".into(), kind: "price_range", values: vec![], price_max: Some(m) });
                }
            }
            "productType" => {
                if f.product_types.len() > if chosen { 0 } else { 1 } {
                    push(Slot::ProductTypes, "filter.p.product_type".into(), plain(&f.product_types), None, "list");
                }
            }
            "vendor" => {
                if f.vendors.len() > if chosen { 0 } else { 1 } {
                    push(Slot::Vendors, "filter.p.vendor".into(), plain(&f.vendors), None, "list");
                }
            }
            "tags" => {
                let t: Vec<_> = f.tags.iter().take(30).cloned().collect();
                push(Slot::Tags, "filter.p.tag".into(), plain(&t), None, "list");
            }
            "option" => {
                if let Some(o) = f.options.iter().find(|o| Some(&o.0) == g.key.as_ref()) {
                    push(Slot::Options(o.0.clone()), format!("filter.v.option.{}", o.0), plain(&o.2), Some(o.1.clone()), "list");
                }
            }
            "metafield" => {
                if let Some(m) = f.metafields.iter().find(|m| Some(&m.0) == g.key.as_ref()) {
                    let kind = if m.2 == "boolean" { "boolean" } else { "list" };
                    push(Slot::Metafields(m.0.clone()), format!("filter.p.m.{}", m.0), plain(&m.3), Some(m.1.clone()), kind);
                }
            }
            "tagGroup" => {
                let prefix = g.key.clone().unwrap_or_default();
                let values = tag_group_values(&f.tags, &prefix).into_iter().map(|(v, n)| {
                    let l = tag_value_label(&v);
                    (v, n, Some(l))
                }).collect();
                push(Slot::TagGroups(prefix.clone()), format!("filter.p.tag.{prefix}"), values, Some(tag_prefix_label(&prefix)), "list");
            }
            _ => {}
        }
    }
    out
}

fn default_label(source: &str) -> Option<&'static str> {
    Some(match source {
        "availability" => "Availability",
        "price" => "Price",
        "productType" => "Product type",
        "vendor" => "Brand",
        "giftCard" => "Product kind",
        "tags" => "Tags",
        _ => return None,
    })
}

fn value_label(g: &Group, value: &str) -> Option<String> {
    let yes = value == "1";
    Some(match (g.source.as_str(), g.kind) {
        ("availability", _) => if yes { "In stock" } else { "Out of stock" }.into(),
        ("giftCard", _) => if yes { "Gift cards" } else { "Products" }.into(),
        (_, "boolean") => if yes { "Yes" } else { "No" }.into(),
        _ => return None,
    })
}

/// `liquidFilters`: Shopify's `filters` for a listing, as JSON.
pub fn liquid_filters(facets: &Facets, f: &Filters, path: &str, q: Option<&str>, sort: Option<&str>, config: Option<&Vec<GroupConfig>>) -> Value {
    let href = |x: &Filters| browse_href(path, q, x, sort);
    let groups = resolve_groups(facets, config, false);
    Value::Array(
        groups
            .iter()
            .map(|g| {
                if g.kind == "price_range" {
                    return json!({
                        "label": g.label.clone().unwrap_or_else(|| "Price".into()),
                        "param_name": g.param,
                        "type": "price_range",
                        "presentation": "text",
                        "operator": "OR",
                        "values": [], "active_values": [], "inactive_values": [],
                        "url_to_remove": href(&with_values(f, &g.slot, vec![])),
                        "min_value": {"param_name": "filter.v.price.gte", "value": f.price_min},
                        "max_value": {"param_name": "filter.v.price.lte", "value": f.price_max},
                        "range_max": g.price_max,
                    });
                }
                let chosen = picked(f, &g.slot);
                let kind = if g.kind == "boolean" { "boolean" } else { "list" };
                let values: Vec<Value> = g
                    .values
                    .iter()
                    .map(|(v, n, l)| {
                        let active = chosen.contains(v);
                        let add = if active { chosen.clone() } else { chosen.iter().cloned().chain([v.clone()]).collect() };
                        let rm: Vec<String> = chosen.iter().filter(|x| *x != v).cloned().collect();
                        json!({
                            "label": l.clone().or_else(|| value_label(g, v)).unwrap_or_else(|| v.clone()),
                            "value": v,
                            "param_name": g.param,
                            "count": n,
                            "active": active,
                            "url_to_add": href(&with_values(f, &g.slot, add)),
                            "url_to_remove": href(&with_values(f, &g.slot, rm)),
                            "image": null,
                            "swatch": null,
                        })
                    })
                    .collect();
                let mut out = Map::new();
                out.insert("label".into(), json!(g.label.clone().or_else(|| default_label(&g.source).map(String::from)).unwrap_or_else(|| g.id.clone())));
                out.insert("param_name".into(), json!(g.param));
                out.insert("type".into(), json!(kind));
                out.insert("presentation".into(), json!("text"));
                out.insert("operator".into(), json!("OR"));
                out.insert("active_values".into(), Value::Array(values.iter().filter(|v| v["active"] == true).cloned().collect()));
                out.insert("inactive_values".into(), Value::Array(values.iter().filter(|v| v["active"] != true).cloned().collect()));
                out.insert("url_to_remove".into(), json!(href(&with_values(f, &g.slot, vec![]))));
                if kind == "boolean" {
                    if let Some(t) = values.iter().find(|v| v["value"] == "1") {
                        out.insert("true_value".into(), t.clone());
                    }
                    if let Some(t) = values.iter().find(|v| v["value"] == "0") {
                        out.insert("false_value".into(), t.clone());
                    }
                }
                out.insert("values".into(), Value::Array(values));
                Value::Object(out)
            })
            .collect(),
    )
}

// ---- search: search-text.ts, search-words.ts, search-sql.ts ----

#[derive(Clone, Debug)]
pub struct Plan {
    pub terms: Vec<String>,
    pub groups: Vec<Vec<String>>,
    pub splits: Vec<Vec<String>>,
    pub any: bool,
    pub corrected: Option<String>,
}

pub fn search_terms(query: &str) -> Vec<String> {
    let q = utf16_slice(js_trim(query), 100).to_lowercase();
    let mut out: Vec<String> = vec![];
    for w in q.split_whitespace() {
        if !out.iter().any(|x| x == w) {
            out.push(w.to_string());
        }
    }
    out.truncate(8);
    out
}

fn max_edits(len: usize) -> usize {
    if len < 4 {
        0
    } else if len >= 8 {
        2
    } else {
        1
    }
}

fn edit_distance(a: &[u16], b: &[u16], max: usize) -> usize {
    if a.len().abs_diff(b.len()) > max {
        return max + 1;
    }
    if a == b {
        return 0;
    }
    let mut prev2: Vec<usize> = vec![];
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut row = vec![i];
        let mut row_min = i;
        for j in 1..=b.len() {
            let cost = if a[i - 1] == b[j - 1] { 0 } else { 1 };
            let mut d = (prev[j] + 1).min(row[j - 1] + 1).min(prev[j - 1] + cost);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                d = d.min(prev2.get(j - 2).copied().unwrap_or(0) + 1);
            }
            row.push(d);
            row_min = row_min.min(d);
        }
        if row_min > max {
            return max + 1;
        }
        prev2 = prev;
        prev = row;
    }
    prev[b.len()].min(max + 1)
}

fn correct_term(term: &str, vocab: &[(String, i64)]) -> Option<String> {
    let t: Vec<u16> = term.encode_utf16().collect();
    let allowed = max_edits(t.len());
    if allowed == 0 || term.chars().any(|c| c.is_ascii_digit()) {
        return None;
    }
    if vocab.iter().any(|(w, _)| w.contains(term)) {
        return None;
    }
    let mut best: Option<&(String, i64)> = None;
    let mut best_d = allowed + 1;
    for v in vocab {
        let w: Vec<u16> = v.0.encode_utf16().collect();
        if w.len() < 4 {
            continue;
        }
        let d = edit_distance(&t, &w, allowed);
        if d < best_d || (d == best_d && best.is_some_and(|b| v.1 > b.1)) {
            best = Some(v);
            best_d = d;
        }
    }
    best.filter(|_| best_d <= allowed).map(|b| b.0.clone())
}

fn split_term(term: &str, vocab: &[(String, i64)]) -> Vec<String> {
    let u: Vec<u16> = term.encode_utf16().collect();
    if u.len() < 6 || term.chars().any(|c| c.is_ascii_digit() || c.is_whitespace()) {
        return vec![];
    }
    let counts: std::collections::HashMap<&str, i64> = vocab.iter().map(|(w, n)| (w.as_str(), *n)).collect();
    let mut found: Vec<(String, i64)> = vec![];
    for i in 3..=u.len() - 3 {
        let l = String::from_utf16_lossy(&u[..i]);
        let r = String::from_utf16_lossy(&u[i..]);
        if let (Some(a), Some(b)) = (counts.get(l.as_str()), counts.get(r.as_str())) {
            found.push((format!("{l} {r}"), (*a).min(*b)));
        }
    }
    found.sort_by(|a, b| b.1.cmp(&a.1));
    found.into_iter().take(2).map(|f| f.0).collect()
}

fn synonyms_of(term: &str, groups: &[Vec<String>]) -> Vec<String> {
    let mut all = vec![term.to_string()];
    for g in groups {
        if g.iter().any(|w| w == term) {
            for w in g {
                if !all.contains(w) {
                    all.push(w.clone());
                }
            }
        }
    }
    all
}

fn plan_search(terms: &[String], vocab: &[(String, i64)], syn: &[Vec<String>], correct: bool) -> Plan {
    let mut changed = false;
    let fixed: Vec<String> = terms
        .iter()
        .map(|t| {
            if !correct || synonyms_of(t, syn).len() > 1 {
                return t.clone();
            }
            match correct_term(t, vocab) {
                Some(c) if c != *t => {
                    changed = true;
                    c
                }
                _ => t.clone(),
            }
        })
        .collect();
    Plan {
        groups: fixed.iter().map(|t| synonyms_of(t, syn)).collect(),
        splits: fixed.iter().map(|t| split_term(t, vocab)).collect(),
        corrected: changed.then(|| fixed.join(" ")),
        terms: fixed,
        any: false,
    }
}

/// `searchVocabulary`: kept a minute per store and catalog, at most 500 kept (like Next).
async fn vocabulary(tx: &Tx<'_>) -> Result<std::sync::Arc<Vec<(String, i64)>>, AnyErr> {
    use std::sync::{Arc, Mutex, OnceLock};
    use std::time::{Duration, Instant};
    type Kept = Mutex<Vec<(String, Instant, Arc<Vec<(String, i64)>>)>>;
    static KEPT: OnceLock<Kept> = OnceLock::new();
    let kept = KEPT.get_or_init(Kept::default);
    let key = format!("{}|{}", tx.store, tx.catalog.map(|c| c.to_string()).unwrap_or_default());
    if let Some((_, at, words)) = kept.lock().unwrap().iter().find(|(k, _, _)| *k == key) {
        if at.elapsed() < Duration::from_secs(60) {
            return Ok(words.clone());
        }
    }
    let words = Arc::new(read_vocabulary(tx).await?);
    let mut list = kept.lock().unwrap();
    list.retain(|(k, _, _)| *k != key);
    if list.len() >= 500 {
        list.remove(0);
    }
    list.push((key, Instant::now(), words.clone()));
    Ok(words)
}

async fn read_vocabulary(tx: &Tx<'_>) -> Result<Vec<(String, i64)>, AnyErr> {
    let sold = sold_in_catalog("p.id");
    let sql = format!(
        "select w as word, count(distinct src.id)::int8 as count from ( \
           select p.id, lower(concat_ws(' ', p.title, p.vendor, p.product_type, array_to_string(p.tags, ' '))) as txt \
           from product p where p.status = 'active' and not p.is_system_test and {sold} \
           union all \
           select po.product_id, lower(pov.value) from product_option po \
           join product_option_value pov on pov.option_id = po.id \
           join product p on p.id = po.product_id and p.status = 'active' and not p.is_system_test and {sold} \
         ) src, lateral regexp_split_to_table(src.txt, '[^[:alnum:]]+') w where length(w) >= 3 group by w"
    );
    Ok(tx.query(&sql, &[]).await?.iter().map(|r| (r.get(0), r.get(1))).collect())
}

async fn synonyms(tx: &Tx<'_>) -> Result<Vec<Vec<String>>, AnyErr> {
    let rows = tx.query("select preferences -> 'searchSynonyms' from store where id = $1", &[&tx.store]).await?;
    let raw: Option<Value> = rows.first().and_then(|r| r.get(0));
    let Some(Value::Array(groups)) = raw else { return Ok(vec![]) };
    let mut out = vec![];
    if groups.len() > 200 {
        return Ok(vec![]);
    }
    for g in groups {
        let Value::Array(words) = g else { return Ok(vec![]) };
        let mut clean: Vec<String> = vec![];
        for w in words {
            let Value::String(s) = w else { return Ok(vec![]) };
            let t = js_trim(&s);
            if t.is_empty() || utf16_len(t) > 60 {
                return Ok(vec![]);
            }
            let n = t.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
            if !clean.contains(&n) {
                clean.push(n);
            }
        }
        if clean.len() >= 2 {
            out.push(clean);
        }
    }
    Ok(out)
}

fn lit(s: &str) -> String {
    format!("'{}'", s.replace('\0', "").replace('\'', "''"))
}

fn escape_like(q: &str) -> String {
    q.chars().fold(String::new(), |mut o, c| {
        if matches!(c, '\\' | '%' | '_') {
            o.push('\\');
        }
        o.push(c);
        o
    })
}

const DESCRIPTION_TEXT: &str = "case jsonb_typeof(p.description) when 'string' then p.description #>> '{}' \
  when 'object' then jsonb_path_query_array(p.description, 'lax $.**.text')::text end";

fn field_match(pt: &str) -> String {
    let p = lit(pt);
    format!(
        "(p.title ilike {p} or p.vendor ilike {p} or p.product_type ilike {p} or p.handle ilike {p} \
         or exists (select 1 from unnest(p.tags) t where t ilike {p}) \
         or exists (select 1 from variant sv where sv.product_id = p.id and sv.archived_at is null and sv.hidden_on_store = false and sv.sku ilike {p}) \
         or exists (select 1 from product_option spo join product_option_value spov on spov.option_id = spo.id \
           where spo.product_id = p.id and spov.value ilike {p}))"
    )
}

fn title_match(pt: &str) -> String {
    format!("p.title ilike {}", lit(pt))
}

fn anywhere(pt: &str) -> String {
    format!("({} or {DESCRIPTION_TEXT} ilike {})", field_match(pt), lit(pt))
}

fn contains(w: &str) -> String {
    format!("%{}%", escape_like(w))
}

fn every(parts: Vec<String>) -> String {
    format!("({})", parts.join(" and "))
}

fn term_match(plan: &Plan, i: usize, m: fn(&str) -> String, sm: fn(&str) -> String) -> String {
    let mut parts: Vec<String> = plan.groups.get(i).map(|g| g.iter().map(|w| m(&contains(w))).collect()).unwrap_or_default();
    for phrase in plan.splits.get(i).map(|s| s.as_slice()).unwrap_or(&[]) {
        parts.push(every(phrase.split(' ').map(|w| sm(&contains(w))).collect()));
    }
    format!("({})", parts.join(" or "))
}

fn all_terms(plan: &Plan, m: fn(&str) -> String, sm: fn(&str) -> String) -> String {
    every((0..plan.terms.len()).map(|i| term_match(plan, i, m, sm)).collect())
}

fn regex_literal(t: &str) -> String {
    t.chars().fold(String::new(), |mut o, c| {
        if ".*+?^${}()|[]\\".contains(c) {
            o.push('\\');
        }
        o.push(c);
        o
    })
}

/// `searchClauses`: (match, relevance).
fn search_clauses(plan: &Plan) -> Option<(String, String)> {
    if plan.terms.is_empty() {
        return None;
    }
    let query = plan.terms.join(" ");
    let phrase = escape_like(&query);
    let all = all_terms(plan, anywhere, field_match);
    let tier = format!(
        "case when p.title ilike {} then 0 when p.title ~* {} then 1 when p.title ilike {} then 2 when {} then 3 when {} then 4 else 5 end",
        lit(&format!("{phrase}%")),
        lit(&format!("\\m{}", regex_literal(&query))),
        lit(&format!("%{phrase}%")),
        all_terms(plan, title_match, title_match),
        all_terms(plan, field_match, field_match),
    );
    if !plan.any {
        return Some((all, tier));
    }
    let each: Vec<String> = (0..plan.terms.len()).map(|i| term_match(plan, i, field_match, field_match)).collect();
    let missing = each.iter().map(|m| format!("(case when {m} then 0 else 1 end)")).collect::<Vec<_>>().join(" + ");
    Some((format!("({all} or {})", each.join(" or ")), format!("case when {all} then {tier} else 5 + {missing} end")))
}

/// The store's boosts and pins for a search (`searchBoostsFor` + `boostClauses`): (pin, pinned, adjust).
async fn boosts(tx: &Tx<'_>, query: &str) -> Result<(String, Option<String>, Option<String>), AnyErr> {
    use unicode_normalization::UnicodeNormalization;
    let term: String = query.nfkc().collect::<String>().to_lowercase();
    let term = term.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>();
    let term = term.split_whitespace().collect::<Vec<_>>().join(" ");
    let term = term.trim_matches(|c: char| !c.is_alphanumeric()).to_string();
    let rows = tx
        .query(
            "select 'rule' as row_kind, field, value, action, null::uuid as product_id, 0 as position from search_boost \
             union all select 'pin', null, null, null, sp.product_id, sp.position from search_pin sp where sp.term = $1 \
             order by row_kind, position",
            &[&term],
        )
        .await?;
    let mut pins: Vec<Uuid> = vec![];
    let mut boost: [Vec<String>; 3] = Default::default();
    let mut bury: [Vec<String>; 3] = Default::default();
    let idx = |f: &str| match f {
        "tag" => Some(0),
        "type" => Some(1),
        "vendor" => Some(2),
        _ => None,
    };
    for r in &rows {
        let kind: String = r.get(0);
        if kind == "pin" {
            if let Some(id) = r.get::<_, Option<Uuid>>(4) {
                if !pins.contains(&id) {
                    pins.push(id);
                }
            }
        } else {
            let field: String = r.get(1);
            let value: String = r.get::<_, String>(2).trim().to_string();
            let action: String = r.get(3);
            let (Some(i), false) = (idx(&field), value.is_empty()) else { continue };
            let list = if action == "bury" { &mut bury[i] } else { &mut boost[i] };
            if !list.contains(&value) {
                list.push(value);
            }
        }
    }
    for i in 0..3 {
        let b = bury[i].clone();
        boost[i].retain(|v| !b.contains(v));
    }
    pins.truncate(10);
    if pins.is_empty() && boost.iter().all(|l| l.is_empty()) && bury.iter().all(|l| l.is_empty()) {
        return Ok(("null::int".into(), None, None));
    }
    let arr = |v: &[String]| format!("array[{}]::text[]", v.iter().map(|x| lit(x)).collect::<Vec<_>>().join(", "));
    let hit = |l: &[Vec<String>; 3]| {
        let mut parts = vec![];
        if !l[0].is_empty() {
            parts.push(format!("p.tags && {}", arr(&l[0])));
        }
        if !l[1].is_empty() {
            parts.push(format!("p.product_type = any({})", arr(&l[1])));
        }
        if !l[2].is_empty() {
            parts.push(format!("p.vendor = any({})", arr(&l[2])));
        }
        (!parts.is_empty()).then(|| format!("({})", parts.join(" or ")))
    };
    let pin_arr = (!pins.is_empty()).then(|| format!("array[{}]::uuid[]", pins.iter().map(|p| lit(&p.to_string())).collect::<Vec<_>>().join(", ")));
    let mut parts = vec![];
    if let Some(up) = hit(&boost) {
        parts.push(format!("(case when {up} then -2 else 0 end)"));
    }
    if let Some(down) = hit(&bury) {
        parts.push(format!("(case when {down} then 1000 else 0 end)"));
    }
    Ok((
        pin_arr.as_ref().map(|a| format!("array_position({a}, p.id)")).unwrap_or_else(|| "null::int".into()),
        pin_arr.map(|a| format!("p.id = any({a})")),
        (!parts.is_empty()).then(|| format!("({})", parts.join(" + "))),
    ))
}

// ---- browse.ts ----

struct Input<'a> {
    collection: Option<&'a str>,
    filters: &'a Filters,
    sort: &'a str,
    page: i64,
    per_page: i64,
    unavailable: &'a str,
}

const SELLABLE: &str = "(b.in_stock or b.preorder_enabled)";

fn base_query(input: &Input, search: Option<(String, String)>, boost: &(String, Option<String>, Option<String>)) -> String {
    let join = input
        .collection
        .map(|c| format!("join collection_product cp on cp.product_id = p.id and cp.collection_id = {}", lit(c)))
        .unwrap_or_default();
    let (matched, relevance, pin) = match &search {
        Some((m, r)) => {
            let matched = match &boost.1 {
                Some(pinned) => format!("and ({m} or {pinned})"),
                None => format!("and {m}"),
            };
            let relevance = match &boost.2 {
                Some(adj) => format!("({r}) + {adj}"),
                None => r.clone(),
            };
            (matched, relevance, boost.0.clone())
        }
        None => (String::new(), "0".into(), "null::int".into()),
    };
    format!(
        "select p.id, p.handle, p.title, p.created_at, p.product_type, p.vendor, p.tags, p.is_gift_card, \
         {} as position, {relevance} as relevance, {pin} as pin, \
         (select min(v.price_paise) from variant v where v.product_id = p.id and v.archived_at is null and v.hidden_on_store = false) as min_price, \
         (select max(v.price_paise) from variant v where v.product_id = p.id and v.archived_at is null and v.hidden_on_store = false) as max_price, \
         exists (select 1 from variant v left join inventory_level il on il.variant_id = v.id and il.fulfils_online \
           where v.product_id = p.id and v.archived_at is null and v.hidden_on_store = false \
           and (not v.track_inventory or coalesce(il.on_hand, 0) - coalesce(il.reserved, 0) > 0)) as in_stock, \
         p.preorder_enabled \
         from product p {join} where p.status = 'active' and not p.is_system_test and {} {matched}",
        if input.collection.is_some() { "cp.position" } else { "0" },
        sold_in_catalog("p.id"),
    )
}

const FILTERABLE_TYPES: [&str; 10] = [
    "single_line_text",
    "number_integer",
    "number_decimal",
    "boolean",
    "choice",
    "color",
    "date",
    "rating",
    "measurement",
    "multi_line_text",
];

fn in_list(values: &[String]) -> String {
    format!("({})", values.iter().map(|v| lit(v)).collect::<Vec<_>>().join(", "))
}

fn filter_field(keys: Option<&[String]>) -> String {
    let types: Vec<String> = FILTERABLE_TYPES.iter().map(|s| s.to_string()).collect();
    let common = format!("d.storefront_access and d.owner_type = 'product' and d.type in {}", in_list(&types));
    match keys {
        Some(k) if !k.is_empty() => format!("{common} and (d.namespace || '.' || d.key) in {}", in_list(k)),
        Some(_) => "false".into(),
        None => format!(
            "{common} and (d.filterable or not exists (select 1 from metafield_definition fd where fd.owner_type = 'product' and fd.filterable))"
        ),
    }
}

const FIELD_VALUES: &str = "lateral (select case when d.type = 'boolean' then (case when x.value = 'true' then '1' else '0' end) \
  else trim(x.value) end as value from jsonb_array_elements_text( \
  case when jsonb_typeof(m.value) = 'array' then m.value else jsonb_build_array(m.value) end) as x(value)) as v";

fn filter_where(f: &Filters, keys: Option<&[String]>) -> String {
    let mut parts = vec!["true".to_string()];
    if let Some(a) = f.available {
        parts.push(if a { "b.in_stock" } else { "not b.in_stock" }.into());
    }
    if let Some(g) = f.gift_card {
        parts.push(if g { "b.is_gift_card" } else { "not b.is_gift_card" }.into());
    }
    if let Some(p) = f.price_min {
        parts.push(format!("b.min_price >= {p}"));
    }
    if let Some(p) = f.price_max {
        parts.push(format!("b.min_price <= {p}"));
    }
    if !f.product_types.is_empty() {
        parts.push(format!("b.product_type in {}", in_list(&f.product_types)));
    }
    if !f.vendors.is_empty() {
        parts.push(format!("b.vendor in {}", in_list(&f.vendors)));
    }
    if !f.tags.is_empty() {
        parts.push(format!("exists (select 1 from unnest(b.tags) t where t in {})", in_list(&f.tags)));
    }
    for (prefix, values) in &f.tag_groups {
        let tags: Vec<String> = values.iter().map(|v| format!("{prefix}-{v}").to_lowercase()).collect();
        parts.push(format!("exists (select 1 from unnest(b.tags) t where lower(t) in {})", in_list(&tags)));
    }
    for (name, values) in &f.options {
        parts.push(format!(
            "exists (select 1 from variant v join variant_option_value vov on vov.variant_id = v.id \
             join product_option_value pov on pov.id = vov.option_value_id join product_option po on po.id = pov.option_id \
             where v.product_id = b.id and v.archived_at is null and v.hidden_on_store = false \
             and lower(po.name) = {} and pov.value in {})",
            lit(name),
            in_list(values)
        ));
    }
    for (field, values) in &f.metafields {
        if keys.is_some_and(|k| !k.contains(field)) {
            continue;
        }
        let (ns, key) = field.split_once('.').unwrap_or((field, ""));
        parts.push(format!(
            "exists (select 1 from metafield m join metafield_definition d on d.id = m.definition_id cross join {FIELD_VALUES} \
             where m.owner_type = 'product' and m.owner_id = b.id and {} and d.namespace = {} and d.key = {} and v.value in {})",
            filter_field(keys),
            lit(ns),
            lit(key),
            in_list(values)
        ));
    }
    parts.join(" and ")
}

fn order_by(sort: &str, unavailable: &str) -> String {
    if unavailable == "last" {
        return format!("{SELLABLE} desc, {}", order_by(sort, "show"));
    }
    match sort {
        "relevance" => format!("b.pin nulls last, b.relevance, {SELLABLE} desc, b.created_at desc, b.title, b.id"),
        "best-selling" => "(select coalesce(sum(ol.quantity), 0) from order_line ol join variant v on v.id = ol.variant_id \
           join \"order\" o on o.id = ol.order_id where v.product_id = b.id and o.status not in ('draft', 'cancelled') and not o.is_test \
           ) desc, b.title, b.id"
            .into(),
        "title-ascending" => "b.title, b.id".into(),
        "title-descending" => "b.title desc, b.id".into(),
        "price-ascending" => "b.min_price nulls last, b.title, b.id".into(),
        "price-descending" => "b.min_price desc nulls last, b.title, b.id".into(),
        "created-descending" => "b.created_at desc, b.id".into(),
        _ => "b.position, b.title, b.id".into(),
    }
}

fn num(r: &tokio_postgres::Row, i: usize) -> i64 {
    r.try_get::<_, Option<i64>>(i).ok().flatten().unwrap_or(0)
}

/// `metafieldFacets`.
fn metafield_facets(rows: Vec<(String, String, String, String, i64, bool)>, chosen: bool) -> Vec<(String, String, String, Vec<(String, i64)>)> {
    let marked = chosen || rows.iter().any(|r| r.5);
    let mut out: Vec<(String, String, String, Vec<(String, i64)>)> = vec![];
    for (field, name, kind, value, n, _) in rows {
        if value.is_empty() {
            continue;
        }
        let i = match out.iter().position(|f| f.0 == field) {
            Some(i) => i,
            None => {
                out.push((field.clone(), name, if kind == "boolean" { "boolean".into() } else { "list".into() }, vec![]));
                out.len() - 1
            }
        };
        out[i].3.push((value, n));
    }
    out.into_iter()
        .filter(|f| {
            if marked {
                return true;
            }
            let n = f.3.len();
            let products: i64 = f.3.iter().map(|v| v.1).sum();
            n >= 2 && n <= 25 && products as f64 / n as f64 >= 1.5 && f.3.iter().all(|v| utf16_len(&v.0) <= 60)
        })
        .map(|mut f| {
            if f.2 == "boolean" {
                f.3.sort_by(|a, b| locale_cmp(&b.0, &a.0));
            } else {
                f.3.sort_by(|a, b| natural_cmp(&a.0, &b.0, true));
            }
            f.3.truncate(100);
            f
        })
        .collect()
}

async fn run_browse(
    tx: &Tx<'_>,
    input: &Input<'_>,
    keys: Option<&[String]>,
    search: Option<(String, String)>,
    boost: &(String, Option<String>, Option<String>),
) -> Result<(Vec<String>, i64, Facets), AnyErr> {
    let base = base_query(input, search, boost);
    let filters = filter_where(input.filters, keys);
    let whr = if input.unavailable == "hide" { format!("{filters} and {SELLABLE}") } else { filters };
    let offset = (input.page.max(1) - 1) * input.per_page;
    // One statement: the listing's product set (`b`, with its per-product price and stock
    // subqueries) is read once, and the page, the total and the five facets come from it.
    let sql = format!(
        "with b as materialized ({base}), f as materialized (select * from b where {whr}) select \
         (select coalesce(json_agg(q.handle order by q.rn), '[]'::json) from ( \
           select b.handle, row_number() over (order by {}) as rn from f b order by rn limit {} offset {offset}) q) as page, \
         (select count(*) from f) as total, \
         count(*) filter (where in_stock), count(*) filter (where not in_stock), \
         count(*) filter (where is_gift_card), count(*) filter (where not is_gift_card), \
         min(min_price)::int8, max(max_price)::int8, \
         (select coalesce(json_agg(json_build_array(x.kind, x.value, x.n)), '[]'::json) from ( \
           select 'type' as kind, product_type as value, count(*) as n from b \
           where coalesce(product_type, '') <> '' group by product_type \
           union all select 'vendor', vendor, count(*) from b where coalesce(vendor, '') <> '' group by vendor \
           union all select 'tag', t, count(*) from b, unnest(b.tags) t where t <> '' group by t) x) as facets, \
         (select coalesce(json_agg(json_build_array(o.key, o.name, o.value, o.n) order by o.opos, o.key, o.vpos, o.value), '[]'::json) from ( \
           select lower(po.name) as key, min(po.name) as name, pov.value, count(distinct b.id) as n, \
           min(po.position) as opos, min(pov.position) as vpos from b \
           join variant v on v.product_id = b.id and v.archived_at is null and v.hidden_on_store = false \
           join variant_option_value vov on vov.variant_id = v.id \
           join product_option_value pov on pov.id = vov.option_value_id \
           join product_option po on po.id = pov.option_id \
           where lower(po.name) <> 'title' group by lower(po.name), pov.value) o) as options, \
         (select coalesce(json_agg(json_build_array(mf.field, mf.name, mf.type, mf.value, mf.n, mf.flagged) order by mf.pos, mf.field, mf.value), '[]'::json) from ( \
           select d.namespace || '.' || d.key as field, min(d.name) as name, min(d.type) as type, \
           v.value, count(distinct b.id) as n, min(d.position) as pos, bool_or(d.filterable) as flagged from b \
           join metafield m on m.owner_type = 'product' and m.owner_id = b.id \
           join metafield_definition d on d.id = m.definition_id and {} cross join {FIELD_VALUES} \
           where v.value <> '' group by d.namespace, d.key, v.value) mf) as fields \
         from b",
        order_by(input.sort, input.unavailable),
        input.per_page,
        filter_field(keys)
    );
    let rows = tx.query_once(&sql, &[]).await?;
    let s = rows.first().ok_or("listing read returned no row")?;
    let arr = |i: usize| match s.get::<_, Option<Value>>(i) {
        Some(Value::Array(a)) => a,
        _ => vec![],
    };
    let jnum = |v: &Value| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)).unwrap_or(0);
    let jstr = |v: &Value| v.as_str().map(String::from).unwrap_or_default();
    let page: Vec<String> = arr(0).iter().map(jstr).collect();
    let total = num(s, 1);
    let facet_rows = arr(8);
    let values = |kind: &str| {
        let mut v: Vec<(String, i64)> =
            facet_rows.iter().filter(|r| r[0].as_str() == Some(kind)).map(|r| (jstr(&r[1]), jnum(&r[2]))).collect();
        v.sort_by(|a, b| locale_cmp(&a.0, &b.0));
        v
    };
    let mut options: Vec<(String, String, Vec<(String, i64)>)> = vec![];
    for r in &arr(9) {
        let key = jstr(&r[0]);
        let i = match options.iter().position(|o| o.0 == key) {
            Some(i) => i,
            None => {
                options.push((key, jstr(&r[1]), vec![]));
                options.len() - 1
            }
        };
        options[i].2.push((jstr(&r[2]), jnum(&r[3])));
    }
    let facets = Facets {
        in_stock: num(s, 2),
        out_of_stock: num(s, 3),
        gift_cards: num(s, 4),
        products: num(s, 5),
        price_min: s.get(6),
        price_max: s.get(7),
        product_types: values("type"),
        vendors: values("vendor"),
        tags: values("tag"),
        options,
        metafields: metafield_facets(
            arr(10).iter().map(|r| (jstr(&r[0]), jstr(&r[1]), jstr(&r[2]), jstr(&r[3]), jnum(&r[4]), r[5].as_bool() == Some(true))).collect(),
            keys.is_some(),
        ),
    };
    Ok((page, total, facets))
}

/// A store this port cannot answer for yet (the search engine app): the caller uses Next.
#[derive(Debug)]
pub struct Unsupported(pub &'static str);
impl std::fmt::Display for Unsupported {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "not ported: {}", self.0)
    }
}
impl std::error::Error for Unsupported {}

/// `browse` of data.ts over `browseProducts`: one page of products with the request's
/// filters, sort and page, its facets and the store's filter settings.
pub async fn browse(
    tx: &Tx<'_>,
    collection: Option<&str>,
    query: &Query,
    per_page: i64,
    pricing: Option<&MarketPricing>,
) -> Result<BrowseData, AnyErr> {
    browse_with(tx, collection, query, per_page, pricing, None).await
}

/// `browse`, or with `fixed` our own collection page's listing: its sort and page already worked
/// out (`loadCollectionView`), and no search words.
pub async fn browse_with(
    tx: &Tx<'_>,
    collection: Option<&str>,
    query: &Query,
    per_page: i64,
    pricing: Option<&MarketPricing>,
    fixed: Option<(&str, i64)>,
) -> Result<BrowseData, AnyErr> {
    let q = if fixed.is_some() { String::new() } else { utf16_slice(js_trim(first(query, "q").unwrap_or("")), 100) };
    let filters = parse_filters(query);
    let fallback = if collection.is_some() { "manual" } else if !q.is_empty() { "relevance" } else { "title-ascending" };
    let sort = match fixed {
        Some((s, _)) => s.to_string(),
        None => first(query, "sort_by").filter(|s| SORTS.contains(s)).unwrap_or(fallback).to_string(),
    };
    let run_sort = if sort == "manual" && collection.is_none() { "title-ascending".to_string() } else { sort.clone() };
    let unavailable = if q.is_empty() {
        "show"
    } else {
        match first(query, "options[unavailable_products]") {
            Some("last") => "last",
            Some("hide") => "hide",
            _ => "show",
        }
    };
    let installed: Option<Value> = tx.query("select apps -> 'installed' from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    if installed.as_ref().and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str().is_some_and(|s| s.contains("meilisearch")))) && !q.is_empty() {
        return Err(Box::new(Unsupported("search engine app")));
    }
    let cfg: Option<Value> = tx.query("select preferences -> 'storefrontFilters' from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    let config = cfg.as_ref().filter(|v| !v.is_null()).and_then(read_filter_config);
    let keys: Option<Vec<String>> = config.as_ref().map(|c| c.iter().filter(|g| g.source == "metafield").filter_map(|g| g.key.clone()).collect());
    let page = match fixed {
        Some((_, p)) => p,
        None => parse_page(first(query, "page")),
    };
    let input = Input { collection, filters: &filters, sort: &run_sort, page, per_page, unavailable };
    let terms = search_terms(&q);
    let mut corrected: Option<String> = None;
    let (handles, total, facets) = if terms.is_empty() {
        run_browse(tx, &input, keys.as_deref(), None, &("null::int".into(), None, None)).await?
    } else {
        let boost = if q.trim().is_empty() { ("null::int".into(), None, None) } else { boosts(tx, &q).await? };
        let syn = synonyms(tx).await?;
        let vocab = vocabulary(tx).await?;
        // `bestPlan`
        let mut plan = plan_search(&terms, &vocab, &syn, false);
        let mut result = run_browse(tx, &input, keys.as_deref(), search_clauses(&plan), &boost).await?;
        if result.1 == 0 {
            let fixed = plan_search(&terms, &vocab, &syn, true);
            if fixed.corrected.is_some() {
                let again = run_browse(tx, &input, keys.as_deref(), search_clauses(&fixed), &boost).await?;
                if again.1 > 0 {
                    corrected = fixed.corrected.clone();
                    plan = fixed;
                    result = again;
                }
            }
        }
        if result.1 < 5 && plan.terms.len() > 1 {
            let mut any = plan.clone();
            any.any = true;
            let relaxed = run_browse(tx, &input, keys.as_deref(), search_clauses(&any), &boost).await?;
            if relaxed.1 > result.1 {
                result = relaxed;
            }
        }
        result
    };
    let by_handle = products_by_handles(tx, &handles, pricing).await?;
    Ok(BrowseData {
        products: handles.iter().filter_map(|h| by_handle.get(h).cloned()).collect(),
        total,
        facets,
        filter_config: config,
        filters,
        sort,
        q,
        corrected,
    })
}
