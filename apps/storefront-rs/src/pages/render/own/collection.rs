//! The collection page's `MainCollection` (own/collection.ts + own/collection-load.ts): data, the
//! section with the theme's own product cards, its SEO, and the listing's small script.
use super::super::main_product::html::{esc, icon, store_money};
use super::blog::{breadcrumbs, pagination};
use crate::pages::data::db::Tx;
use crate::pages::data::listing::{self, Filters, Query};
use crate::AnyErr;
use serde_json::Value as Json;
use uuid::Uuid;

const PER_PAGE: i64 = 24;
pub const SORTS: [&str; 7] = ["manual", "best-selling", "title-ascending", "title-descending", "price-ascending", "price-descending", "created-descending"];

/// The listing's script (`COLLECTION_ISLAND`), after the section.
pub const ISLAND: &str = include_str!("../generated/own-collection-island.js");

pub struct FilterGroup {
    pub title: String,
    pub open: bool,
    pub param: String,
    /// value, label, count, checked
    pub values: Vec<(String, String, i64, bool)>,
    /// max label, placeholder, min, max
    pub price: Option<(String, String, String, String)>,
}

pub struct Collection {
    pub path: String,
    /// The search words kept in every link and form (`/search`); None on a collection page.
    pub q: Option<String>,
    /// The sort menu's choices (`COLLECTION_SORTS`, `SEARCH_SORTS`).
    pub sorts: &'static [&'static str],
    pub title: String,
    pub total: i64,
    pub page: i64,
    pub pages: i64,
    pub handles: Vec<String>,
    pub groups: Vec<FilterGroup>,
    pub entries: Vec<(String, String)>,
    pub sort_param: Option<String>,
    pub sort: String,
    pub chips: Vec<(String, String)>,
    pub filtered: bool,
}

pub struct Settings {
    pub show_breadcrumbs: bool,
    pub show_filters: bool,
    pub show_sort: bool,
    pub uppercase_title: bool,
    pub columns: Option<f64>,
    pub columns_mobile: Option<f64>,
}

impl Settings {
    pub fn of(p: &serde_json::Map<String, Json>) -> Settings {
        let not_false = |k: &str| p.get(k) != Some(&Json::Bool(false));
        Settings {
            show_breadcrumbs: not_false("showBreadcrumbs"),
            show_filters: not_false("showFilters"),
            show_sort: not_false("showSort"),
            uppercase_title: p.get("uppercaseTitle") == Some(&Json::Bool(true)),
            columns: p.get("columns").and_then(Json::as_f64),
            columns_mobile: p.get("columnsMobile").and_then(Json::as_f64),
        }
    }
}

pub struct Seo {
    pub title: String,
    pub description: Option<String>,
    pub canonical: String,
    pub json_ld: String,
    /// `noindex, follow`: a filtered or re-sorted view, or an empty collection.
    pub noindex_follow: bool,
    pub images: Option<Vec<(String, String)>>,
}

pub struct Loaded {
    pub collection: Collection,
    pub suffix: String,
    pub seo: Seo,
}

fn js(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

pub(crate) fn sort_label(s: &str) -> &str {
    match s {
        "manual" => "Featured",
        "relevance" => "Relevance",
        "best-selling" => "Best selling",
        "title-ascending" => "Alphabetically, A to Z",
        "title-descending" => "Alphabetically, Z to A",
        "price-ascending" => "Price, low to high",
        "price-descending" => "Price, high to low",
        "created-descending" => "Date, new to old",
        other => other,
    }
}

/// The merchant's saved order in the `sort_by` vocabulary (`DEFAULT_SORT`).
pub(crate) fn default_sort(order: &str) -> Option<&'static str> {
    Some(match order {
        "manual" => "manual",
        "title_asc" => "title-ascending",
        "title_desc" => "title-descending",
        "price_asc" => "price-ascending",
        "price_desc" => "price-descending",
        "created_desc" => "created-descending",
        _ => return None,
    })
}

/// `slugify` for an ASCII handle.
pub(crate) fn slugify(s: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for c in s.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            if dash && !out.is_empty() {
                out.push('-');
            }
            dash = false;
            out.push(c);
        } else {
            dash = true;
        }
    }
    out.chars().take(200).collect()
}

/// `URLSearchParams` over pairs.
fn query_string(pairs: &[(String, String)]) -> String {
    let mut ser = form_urlencoded::Serializer::new(String::new());
    for (k, v) in pairs {
        ser.append_pair(k, v);
    }
    ser.finish()
}

/// `browseHref`: the words first, then the filters, the sort and the page.
pub(crate) fn href_of(path: &str, q: Option<&str>, entries: &[(String, String)], sort: Option<&str>, page: i64) -> String {
    let mut pairs: Vec<(String, String)> = q.filter(|q| !q.is_empty()).map(|q| ("q".to_string(), q.to_string())).into_iter().collect();
    pairs.extend_from_slice(entries);
    if let Some(s) = sort {
        pairs.push(("sort_by".into(), s.to_string()));
    }
    if page > 1 {
        pairs.push(("page".into(), page.to_string()));
    }
    let qs = query_string(&pairs);
    if qs.is_empty() {
        path.to_string()
    } else {
        format!("{path}?{qs}")
    }
}

pub(crate) fn theme_title(source: &str) -> Option<&'static str> {
    Some(match source {
        "availability" => "Availability",
        "giftCard" => "Type of item",
        "price" => "Price",
        "productType" => "Product type",
        "vendor" => "Brand",
        "tags" => "Tags",
        _ => return None,
    })
}

pub(crate) fn value_label(source: &str, kind: &str, value: &str) -> Option<&'static str> {
    let yes = value == "1";
    Some(match (source, kind) {
        ("availability", _) => if yes { "In stock" } else { "Out of stock" },
        ("giftCard", _) => if yes { "Gift cards" } else { "Products" },
        (_, "boolean") => if yes { "Yes" } else { "No" },
        _ => return None,
    })
}

/// `activeFilters`: each filter on, with its chip kind, value and the filters without it.
fn active_filters(f: &Filters) -> Vec<(String, String, Filters)> {
    let mut out = vec![];
    if let Some(a) = f.available {
        out.push(("available".into(), a.to_string(), Filters { available: None, ..f.clone() }));
    }
    if let Some(g) = f.gift_card {
        out.push(("giftCard".into(), g.to_string(), Filters { gift_card: None, ..f.clone() }));
    }
    if f.price_min.is_some() || f.price_max.is_some() {
        out.push(("price".into(), String::new(), Filters { price_min: None, price_max: None, ..f.clone() }));
    }
    for v in &f.product_types {
        out.push(("productType".into(), v.clone(), Filters { product_types: f.product_types.iter().filter(|x| *x != v).cloned().collect(), ..f.clone() }));
    }
    for v in &f.vendors {
        out.push(("vendor".into(), v.clone(), Filters { vendors: f.vendors.iter().filter(|x| *x != v).cloned().collect(), ..f.clone() }));
    }
    for v in &f.tags {
        out.push(("tag".into(), v.clone(), Filters { tags: f.tags.iter().filter(|x| *x != v).cloned().collect(), ..f.clone() }));
    }
    let keyed = |list: &Vec<(String, Vec<String>)>, name: &str, values: Vec<String>| -> Vec<(String, Vec<String>)> {
        let mut l = list.clone();
        if values.is_empty() {
            l.retain(|(k, _)| k != name);
        } else if let Some(e) = l.iter_mut().find(|(k, _)| k == name) {
            e.1 = values;
        }
        l
    };
    for (name, values) in &f.tag_groups {
        for v in values {
            let rest = values.iter().filter(|x| *x != v).cloned().collect();
            out.push((format!("tagGroup:{name}"), v.clone(), Filters { tag_groups: keyed(&f.tag_groups, name, rest), ..f.clone() }));
        }
    }
    for (name, values) in &f.options {
        for v in values {
            let rest = values.iter().filter(|x| *x != v).cloned().collect();
            out.push((format!("option:{name}"), v.clone(), Filters { options: keyed(&f.options, name, rest), ..f.clone() }));
        }
    }
    for (name, values) in &f.metafields {
        for v in values {
            let rest = values.iter().filter(|x| *x != v).cloned().collect();
            out.push((format!("metafield:{name}"), v.clone(), Filters { metafields: keyed(&f.metafields, name, rest), ..f.clone() }));
        }
    }
    out
}

pub(crate) fn has_active(f: &Filters) -> bool {
    *f != Filters::default()
}

/// `metaDescription` over `collectionDescription`.
pub(crate) fn description(seo: Option<&str>, title: &str, store: &str, lead: &[String]) -> Option<String> {
    let text = match seo.filter(|s| !s.is_empty()) {
        Some(s) => s.to_string(),
        None if lead.is_empty() => format!("Shop {title} at {store}."),
        None => format!("Shop {title} at {store}: {} and more.", lead.join(", ")),
    };
    super::super::document::meta_description(&text)
}

/// `collectionGraph`: the CollectionPage with its listed products, and the breadcrumb.
pub(crate) fn graph(origin: &str, path: &str, title: &str, description: &str, total: i64, first: i64, items: &[(&str, &str)]) -> String {
    let origin_path = format!("{origin}{path}");
    let items: Vec<String> = items
        .iter()
        .enumerate()
        .map(|(i, (handle, name))| {
            format!(
                "{{\"@type\":\"ListItem\",\"position\":{},\"url\":{},\"name\":{}}}",
                first + i as i64,
                js(&format!("{origin}/products/{handle}")),
                js(name)
            )
        })
        .collect();
    let desc_ld = if description.is_empty() { String::new() } else { format!(",\"description\":{}", js(description)) };
    format!(
        "{{\"@context\":\"https://schema.org\",\"@graph\":[{{\"@type\":\"CollectionPage\",\"@id\":{u},\"name\":{t},\"url\":{u}{desc_ld},\"mainEntity\":{{\"@type\":\"ItemList\",\"numberOfItems\":{n},\"itemListElement\":[{items}]}}}},{{\"@type\":\"BreadcrumbList\",\"itemListElement\":[{{\"@type\":\"ListItem\",\"position\":1,\"name\":\"Home\",\"item\":{home}}},{{\"@type\":\"ListItem\",\"position\":2,\"name\":\"Collections\",\"item\":{all}}},{{\"@type\":\"ListItem\",\"position\":3,\"name\":{t},\"item\":{u}}}]}}]}}",
        u = js(&origin_path),
        t = js(title),
        n = total,
        items = items.join(","),
        home = js(&format!("{origin}/")),
        all = js(&format!("{origin}/collections")),
    )
    .replace('<', "\\u003c")
}

/// `collectionLeadTitles`: the first three product titles in the collection's own order (the
/// description written for a collection with none of its own).
pub(crate) async fn lead_titles(tx: &Tx<'_>, id: Option<Uuid>, sort_order: &str) -> Result<Vec<String>, AnyErr> {
    Ok(if let Some(id) = id {
        let order = match sort_order {
            "title_asc" => "t",
            "title_desc" => "td",
            "created_desc" => "c",
            _ => "m",
        };
        tx.query(
            "select p.title from collection_product cp join product p on p.id = cp.product_id \
             where cp.collection_id = $1 and p.status = 'active' \
             and (nullif(current_setting('app.catalog_id', true), '') is null or p.id in ( \
             select x.product_id from catalog_product x where x.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid \
             union select col.product_id from catalog_collection cc join collection_product col on col.collection_id = cc.collection_id \
             where cc.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid)) \
             order by case when $2 = 't' then p.title end asc, case when $2 = 'td' then p.title end desc, \
             case when $2 = 'c' then p.created_at end desc, case when $2 = 'm' then cp.position end asc, \
             case when $2 = 'm' then p.title end asc, case when $2 = 'm' then p.id end asc limit 3",
            &[&id, &order],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect()
    } else {
        tx.query(
            "select p.title from product p where p.status = 'active' and p.is_system_test = false \
             and (nullif(current_setting('app.catalog_id', true), '') is null or p.id in ( \
             select x.product_id from catalog_product x where x.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid \
             union select col.product_id from catalog_collection cc join collection_product col on col.collection_id = cc.collection_id \
             where cc.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid)) \
             order by p.title asc limit 3",
            &[],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect()
    })
}

/// `loadPlainCollection`; `Err` with Next's skip reason.
#[allow(clippy::too_many_arguments)]
pub async fn load(tx: &Tx<'_>, raw_handle: &str, query: &str, origin: &str, store_name: &str, money_format: Option<&str>, priced: bool) -> Result<Result<Loaded, &'static str>, AnyErr> {
    let q: Query = listing::listing_query(query);
    let values = |k: &str| q.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone());
    if values("view").is_some() {
        return Ok(Err("collection-view"));
    }
    let handle = crate::liquid::filters::url::decode_uri_component(raw_handle).unwrap_or_else(|_| raw_handle.to_string());
    if handle.chars().any(|c| !(' '..='~').contains(&c)) {
        return Ok(Err("collection-handle"));
    }
    if priced {
        return Ok(Err("collection-market"));
    }
    let one = |k: &str| values(k).filter(|v| v.len() == 1).map(|v| v[0].clone());
    let page = listing::parse_page(one("page").as_deref());
    let filters = listing::parse_filters(&q);

    // `getCollectionByHandle`: the decoded handle, its lower case, its slug; the earliest wins.
    let mut tries: Vec<String> = vec![];
    for t in [handle.clone(), handle.to_lowercase(), slugify(&handle)] {
        if !t.is_empty() && !tries.contains(&t) {
            tries.push(t);
        }
    }
    let rows = tx
        .query(
            "select c.id, c.handle, c.title, c.description, c.seo_title, c.seo_description, c.sort_order, c.template_suffix, m.url \
             from collection c left join media m on m.id = c.image_media_id \
             where c.handle = any($1) and c.status = 'active' limit 10",
            &[&tries],
        )
        .await?;
    let best = rows.iter().filter_map(|r| tries.iter().position(|t| *t == r.get::<_, String>(1)).map(|i| (i, r))).min_by_key(|(i, _)| *i).map(|(_, r)| r);
    struct Found {
        id: Option<Uuid>,
        handle: String,
        title: String,
        seo_title: String,
        seo_description: String,
        sort_order: String,
        suffix: String,
        image: Option<String>,
    }
    let found = match best {
        Some(r) => {
            let desc: Option<Json> = r.get(3);
            if !matches!(desc, None | Some(Json::Null)) && desc != Some(Json::String(String::new())) {
                return Ok(Err("collection-description"));
            }
            Found {
                id: Some(r.get(0)),
                handle: r.get(1),
                title: r.get(2),
                seo_title: r.get::<_, Option<String>>(4).unwrap_or_default(),
                seo_description: r.get::<_, Option<String>>(5).unwrap_or_default(),
                sort_order: r.get(6),
                suffix: r.get::<_, Option<String>>(7).unwrap_or_default(),
                image: r.get(8),
            }
        }
        None if handle == "all" => Found {
            id: None,
            handle: "all".into(),
            title: "All products".into(),
            seo_title: String::new(),
            seo_description: String::new(),
            sort_order: "title_asc".into(),
            suffix: String::new(),
            image: None,
        },
        None => return Ok(Err("not-found")),
    };
    let Some(default) = default_sort(&found.sort_order) else { return Ok(Err("collection-sort")) };
    // `parseBrowseSort(query.sort_by ?? legacy, COLLECTION_SORTS, defaultSort)`.
    let sort: String = match values("sort_by") {
        Some(v) => v.first().filter(|s| v.len() == 1 && SORTS.contains(&s.as_str())).cloned().unwrap_or_else(|| default.to_string()),
        None => one("sort").and_then(|s| default_sort(&s)).filter(|s| SORTS.contains(s)).unwrap_or(default).to_string(),
    };
    let id_s = found.id.map(|i| i.to_string());
    let data = listing::browse_with(tx, id_s.as_deref(), &q, PER_PAGE, None, Some((&sort, page))).await?;
    if page > 1 && data.products.is_empty() {
        return Ok(Err("not-found"));
    }
    // `collectionLeadTitles`, only when the merchant wrote no description.
    let lead: Vec<String> = if !found.seo_description.is_empty() { vec![] } else { lead_titles(tx, found.id, &found.sort_order).await? };

    let sort_param = (sort != default).then(|| sort.clone());
    let path = format!("/collections/{}", found.handle);
    let (groups, chips) = listing_parts(&data, &filters, &path, None, sort_param.as_deref(), money_format);

    let variant = has_active(&filters) || values("sort_by").is_some();
    let empty = !variant && data.total == 0;
    let listed: Vec<(&str, &str)> = data.products.iter().map(|p| (p.handle.as_str(), p.title.as_str())).collect();
    let json_ld = graph(origin, &path, &found.title, &found.seo_description, data.total, (page - 1) * PER_PAGE + 1, &listed);
    let own_title = if found.seo_title.is_empty() { &found.title } else { &found.seo_title };
    let seo = Seo {
        title: super::super::merchant_ld::paged_title(own_title, page),
        description: description(Some(&found.seo_description), &found.title, store_name, &lead),
        canonical: if page > 1 { format!("{path}?page={page}") } else { path.clone() },
        json_ld,
        noindex_follow: variant || empty,
        images: found.image.clone().map(|u| vec![(u, found.title.clone())]),
    };
    let entries = listing::filter_entries(&filters);
    let filtered = has_active(&filters);
    Ok(Ok(Loaded {
        collection: Collection {
            path,
            q: None,
            sorts: &SORTS,
            title: found.title,
            total: data.total,
            page,
            pages: ((data.total + PER_PAGE - 1) / PER_PAGE).max(1),
            handles: data.products.iter().map(|p| p.handle.clone()).collect(),
            groups,
            entries,
            sort_param,
            sort,
            chips,
            filtered,
        },
        suffix: found.suffix,
        seo,
    }))
}

/// The filter groups (`FilterForm`, the `theme` surface) and the chips with their links
/// (`BrowseResults`), for a listing at `path` (with the search words `q`).
pub(crate) fn listing_parts(data: &crate::pages::data::model::BrowseData, filters: &Filters, path: &str, q: Option<&str>, sort_param: Option<&str>, money_format: Option<&str>) -> (Vec<FilterGroup>, Vec<(String, String)>) {
    let facets = &data.facets;
    let filters = filters.clone();
    let groups: Vec<FilterGroup> = listing::resolve_groups(facets, data.filter_config.as_ref(), true)
        .into_iter()
        .map(|g| {
            let picked = listing::picked(&filters, &g.slot);
            let price = g.kind == "price_range";
            let max = g.price_max.unwrap_or(0);
            FilterGroup {
                title: g.label.clone().or_else(|| theme_title(&g.source).map(String::from)).unwrap_or_else(|| g.id.clone()),
                open: g.source == "availability" || if price { filters.price_min.is_some() || filters.price_max.is_some() } else { !picked.is_empty() },
                param: g.param.clone(),
                values: if price {
                    vec![]
                } else {
                    g.values
                        .iter()
                        .map(|(v, n, l)| {
                            let label = l.clone().or_else(|| value_label(&g.source, g.kind, v).map(String::from)).unwrap_or_else(|| v.clone());
                            (v.clone(), label, *n, picked.contains(v))
                        })
                        .collect()
                },
                price: price.then(|| {
                    (
                        store_money(max, money_format),
                        ((max + 99).div_euclid(100)).to_string(),
                        filters.price_min.map(listing::js_num_str).unwrap_or_default(),
                        filters.price_max.map(listing::js_num_str).unwrap_or_default(),
                    )
                }),
            }
        })
        .collect();
    let chips: Vec<(String, String)> = active_filters(&filters)
        .into_iter()
        .map(|(kind, value, without)| {
            let label = if kind == "available" {
                if value == "true" { "In stock" } else { "Out of stock" }.to_string()
            } else if kind == "giftCard" {
                if value == "true" { "Gift cards" } else { "Products only" }.to_string()
            } else if kind.starts_with("tagGroup:") {
                listing::tag_value_label(&value)
            } else if kind == "price" {
                let min = filters.price_min.map(|p| store_money(p, None));
                let max = filters.price_max.map(|p| store_money(p, None));
                match (min, max) {
                    (Some(a), Some(b)) => format!("{a} to {b}"),
                    (Some(a), None) => format!("From {a}"),
                    (None, b) => format!("Up to {}", b.unwrap_or_default()),
                }
            } else {
                match facets.metafields.iter().find(|m| kind == format!("metafield:{}", m.0)) {
                    Some(m) if m.2 == "boolean" => format!("{}: {}", m.1, if value == "1" { "Yes" } else { "No" }),
                    _ => value,
                }
            };
            (label, href_of(path, q, &listing::filter_entries(&without), sort_param, 1))
        })
        .collect();

    (groups, chips)
}

// ---- the section ----

fn product_count(n: i64) -> String {
    format!("{n} {}", if n == 1 { "product" } else { "products" })
}

const SUMMARY: &str = "flex min-h-11 cursor-pointer list-none items-center justify-between text-body font-medium text-ink [&amp;::-webkit-details-marker]:hidden";
const ROW: &str = "flex min-h-11 cursor-pointer items-center gap-3 py-1 text-small text-ink md:min-h-0";
const SORT_BUTTON: &str = "flex items-center gap-2 rounded-[var(--radius-input,0.5rem)] border border-line px-3 py-2 text-small transition-colors duration-150 hover:border-[var(--color-ink)]";
const SORT_LIST: &str = "pointer-events-none absolute right-0 z-20 mt-2 min-w-[12rem] origin-top-right scale-[0.97] rounded-[var(--radius-card,0.75rem)] border border-line bg-[var(--color-bg)] text-[var(--color-ink)] py-1 opacity-0 shadow-lg transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none data-[open]:pointer-events-auto data-[open]:scale-100 data-[open]:opacity-100 motion-reduce:transition-none";
const SORT_OPTION: &str = "flex w-full cursor-pointer items-center justify-between gap-4 px-3 py-2 text-left text-small";

fn price_inputs(prefix: &str, p: &(String, String, String, String)) -> String {
    let input = |id: &str, label: &str, name: &str, placeholder: &str, value: &str| {
        format!(
            "<label class=\"field min-w-0 flex-1\" for=\"{prefix}-{id}\"><span class=\"field__label text-small\">{label}</span><input id=\"{prefix}-{id}\" class=\"field__input w-full min-w-0\" type=\"number\" min=\"0\" inputMode=\"numeric\" placeholder=\"{}\" name=\"{name}\" value=\"{}\"/></label>",
            esc(placeholder),
            esc(value)
        )
    };
    format!(
        "<div class=\"flex flex-col gap-2\"><p class=\"text-small text-muted\">{}</p><div class=\"flex items-center gap-3\">{}{}</div></div>",
        esc(&format!("The highest price is {}", p.0)),
        input("min", "From", "filter.v.price.gte", "0", &p.2),
        input("max", "To", "filter.v.price.lte", &p.1, &p.3)
    )
}

fn filter_form(c: &Collection, prefix: &str) -> String {
    let mut groups = String::new();
    for g in &c.groups {
        let body = match &g.price {
            Some(p) => price_inputs(prefix, p),
            None => g
                .values
                .iter()
                .map(|(v, label, n, checked)| {
                    format!(
                        "<label class=\"{ROW}\"><input type=\"checkbox\" class=\"size-4 accent-[var(--color-ink)]\" name=\"{}\" value=\"{}\"{}/><span class=\"flex-1\">{}</span><span class=\"text-small text-muted\">({n})</span></label>",
                        esc(&g.param),
                        esc(v),
                        if *checked { " checked=\"\"" } else { "" },
                        esc(label)
                    )
                })
                .collect(),
        };
        groups.push_str(&format!(
            "<details{} class=\"group/filter border-b border-line py-2\"><summary class=\"{SUMMARY}\">{}<span aria-hidden=\"true\" class=\"transition-transform group-open/filter:rotate-180\">{}</span></summary><div class=\"flex flex-col gap-1 pt-1 pb-2\">{body}</div></details>",
            if g.open { " open=\"\"" } else { "" },
            esc(&g.title),
            icon("chevron-down", 16)
        ));
    }
    let q = c.q.as_deref().filter(|q| !q.is_empty()).map(|q| format!("<input type=\"hidden\" name=\"q\" value=\"{}\"/>", esc(q))).unwrap_or_default();
    let sort = c.sort_param.as_ref().map(|s| format!("<input type=\"hidden\" name=\"sort_by\" value=\"{}\"/>", esc(s))).unwrap_or_default();
    format!(
        "<form class=\"flex flex-col\" action=\"{}\" method=\"get\" data-filter-form=\"\">{q}{sort}{groups}<div class=\"mt-6 max-md:sticky max-md:bottom-0 max-md:z-10 max-md:bg-bg max-md:py-3\"><button type=\"submit\" class=\"btn btn--secondary btn--small w-full\">Apply</button></div></form>",
        esc(&c.path)
    )
}

fn sort_menu(c: &Collection) -> String {
    // `keep`: the words, then the filters (BrowseResults).
    let kept: Vec<(String, String)> = c.q.iter().filter(|q| !q.is_empty()).map(|q| ("q".to_string(), q.clone())).chain(c.entries.iter().cloned()).collect();
    let keep: String = kept.iter().map(|(k, v)| format!("<input type=\"hidden\" name=\"{}\" value=\"{}\"/>", esc(k), esc(v))).collect();
    let options: String = c
        .sorts
        .iter()
        .map(|o| format!("<option value=\"{}\"{}>{}</option>", esc(o), if *o == c.sort { " selected=\"\"" } else { "" }, esc(sort_label(o))))
        .collect();
    let items: String = c
        .sorts
        .iter()
        .map(|o| {
            let on = *o == c.sort;
            let check = if on {
                "<svg aria-hidden=\"true\" viewBox=\"0 0 16 16\" class=\"size-3.5\"><path d=\"M3 8.5l3 3 7-7\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\"></path></svg>"
            } else {
                ""
            };
            format!(
                "<button id=\"sort-opt-{o}\" type=\"button\" role=\"option\" tabindex=\"-1\" aria-selected=\"{on}\" data-sort=\"{o}\" class=\"{SORT_OPTION} {}\">{}{check}</button>",
                if on { "bg-surface" } else { "" },
                esc(sort_label(o))
            )
        })
        .collect();
    format!(
        "<div class=\"relative ml-auto\" data-sort-menu=\"\" data-action=\"{p}\" data-keep=\"{}\"><noscript><form class=\"flex items-center gap-2\" action=\"{p}\" method=\"get\">{keep}<label for=\"sort-by\" class=\"text-small text-muted whitespace-nowrap\">Sort by</label><select id=\"sort-by\" name=\"sort_by\" class=\"field__input !w-auto py-2\">{options}</select><button type=\"submit\" class=\"btn btn--secondary btn--small\">Apply</button></form></noscript><button type=\"button\" aria-haspopup=\"listbox\" aria-expanded=\"false\" aria-controls=\"sort-by-list\" class=\"{SORT_BUTTON}\"><span class=\"text-muted\">Sort by</span><span class=\"font-medium\">{}</span><svg aria-hidden=\"true\" viewBox=\"0 0 16 16\" class=\"size-3.5 transition-transform duration-150 \"><path d=\"M4 6l4 4 4-4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></button><div id=\"sort-by-list\" role=\"listbox\" tabindex=\"-1\" aria-label=\"Sort by\" class=\"{SORT_LIST}\">{items}</div></div>",
        esc(&query_string(&kept)),
        esc(sort_label(&c.sort)),
        p = esc(&c.path),
    )
}

/// `perRow`: a positive whole number of columns, or None for the grid's own.
fn per_row(v: Option<f64>, max: f64) -> Option<i64> {
    v.filter(|n| *n >= 1.0).map(|n| crate::liquid::filters::shopify_money::js_round(n).min(max) as i64)
}

/// `collectionMainHtml`: None when a product has no theme card (our own card would draw).
pub fn html(c: &Collection, s: &Settings, cards: Option<&(String, Vec<String>)>) -> Option<String> {
    let empty = c.handles.is_empty();
    if !empty && cards.is_none_or(|(_, list)| (0..c.handles.len()).any(|i| list.get(i).is_none_or(|h| h.is_empty()))) {
        return None;
    }
    let crumbs = if s.show_breadcrumbs { breadcrumbs(&[("Collections", Some("/collections")), (&c.title, None)]) } else { String::new() };
    let header = format!(
        "<header class=\"collection__header\"><h1 class=\"collection__title{}\">{}</h1><p class=\"collection__count\">{}</p></header>",
        if s.uppercase_title { " uppercase!" } else { "" },
        esc(&c.title),
        product_count(c.total)
    );
    let grid = |clear: &str| {
        if c.filtered && empty {
            no_matches(clear)
        } else if let (false, Some((head, list))) = (empty, cards) {
            let desktop = per_row(s.columns, 6.0);
            let phone = per_row(s.columns_mobile, 2.0);
            let style: Vec<String> = [desktop.map(|d| format!("--columns-desktop:{d}")), phone.map(|p| format!("--columns-mobile:{p}"))].into_iter().flatten().collect();
            format!(
                "<div class=\"collection__grid shopify-section\"{}{}{}>{head}{}</div>",
                desktop.map(|d| format!(" data-columns=\"{d}\"")).unwrap_or_default(),
                phone.map(|p| format!(" data-columns-mobile=\"{p}\"")).unwrap_or_default(),
                if style.is_empty() { String::new() } else { format!(" style=\"{}\"", style.join(";")) },
                list[..c.handles.len()].concat()
            )
        } else {
            EMPTY_GRID.to_string()
        }
    };
    Some(format!("<section class=\"section-collection page-width\">{crumbs}{header}{}</section>", browse_html(c, s.show_filters, s.show_sort, false, &grid)))
}

/// `CollectionGrid` with no products: "Nothing in this collection yet." (`collectionsContent.empty`).
pub const EMPTY_GRID: &str = "<p class=\"text-body collection__empty\">Nothing in this collection yet.</p>";

/// BrowseResults' box when the filters leave nothing.
pub fn no_matches(clear: &str) -> String {
    format!("<div class=\"flex flex-col items-start gap-2 rounded-2xl border border-line p-8\"><p class=\"h4\">No products match these filters</p><p class=\"text-body text-muted\">Try removing a filter or two.</p><a href=\"{clear}\" class=\"btn btn--secondary btn--small mt-2\">Clear all</a></div>")
}

/// `BrowseResults`: the filters (sidebar and the phone's drawer), the count (a search shows it
/// here; a collection page in its header), chips, the sort menu, `grid` (given the escaped "Clear
/// all" link) and the pages.
pub fn browse_html(c: &Collection, show_filters: bool, show_sort: bool, show_count: bool, grid: &dyn Fn(&str) -> String) -> String {
    let q = c.q.as_deref();
    let clear = esc(&href_of(&c.path, q, &[], c.sort_param.as_deref(), 1));
    let aside = if show_filters {
        format!(
            "<aside class=\"browse__filters\" aria-label=\"Filters\"><div class=\"browse__filters-head\"><h2 class=\"browse__filters-title\">Filters</h2>{}</div>{}</aside>",
            if c.filtered { format!("<a class=\"browse__clear\" href=\"{clear}\">Clear all</a>") } else { String::new() },
            filter_form(c, "desktop")
        )
    } else {
        String::new()
    };
    let drawer = if show_filters {
        format!(
            "<details class=\"group md:hidden\"><summary class=\"btn btn--secondary btn--small list-none [&amp;::-webkit-details-marker]:hidden\">Filters</summary><div class=\"fixed inset-0 z-50 flex flex-col bg-bg\"><div class=\"flex items-center justify-between border-b border-line px-4 py-4\"><div class=\"flex flex-col\"><span class=\"h4\">Filters</span><span class=\"text-small text-muted\">{}</span></div><a href=\"{}\" aria-label=\"Close\" class=\"header__icon-btn\" data-drawer-close=\"\">{}</a></div><div class=\"flex-1 overflow-y-auto px-4 pb-6\">{}</div></div></details>",
            product_count(c.total),
            esc(&href_of(&c.path, q, &c.entries, c.sort_param.as_deref(), c.page)),
            icon("close", 24),
            filter_form(c, "mobile")
        )
    } else {
        String::new()
    };
    let count = if show_count { format!("<span class=\"text-small text-muted\">{}</span>", product_count(c.total)) } else { String::new() };
    let chips = if c.chips.is_empty() {
        String::new()
    } else {
        let li: String = c
            .chips
            .iter()
            .map(|(label, href)| {
                format!(
                    "<li><a href=\"{}\" aria-label=\"{}\" class=\"browse__chip\">{}<span aria-hidden=\"true\">×</span></a></li>",
                    esc(href),
                    esc(&format!("Remove filter {label}")),
                    esc(label)
                )
            })
            .collect();
        format!("<ul class=\"browse__chips\">{li}<li><a href=\"{clear}\" class=\"browse__clear\">Clear all</a></li></ul>")
    };
    let sort = if show_sort { sort_menu(c) } else { String::new() };
    let pager = pagination(c.page, c.pages, &|n| href_of(&c.path, q, &c.entries, c.sort_param.as_deref(), n));
    format!(
        "<div class=\"{}\">{aside}<div class=\"flex min-w-0 flex-col gap-6\"><div class=\"flex flex-wrap items-center justify-between gap-3\">{drawer}{count}{chips}{sort}</div>{}{pager}</div></div>",
        if show_filters { "browse browse--filters" } else { "browse" },
        grid(&clear)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugs_and_hrefs() {
        assert_eq!(slugify("Glass Pads!"), "glass-pads");
        assert_eq!(slugify("--a__b--"), "a-b");
        let e = vec![("filter.p.vendor".to_string(), "A B".to_string())];
        assert_eq!(href_of("/collections/x", None, &e, Some("price-ascending"), 2), "/collections/x?filter.p.vendor=A+B&sort_by=price-ascending&page=2");
        assert_eq!(href_of("/collections/x", None, &[], None, 1), "/collections/x");
        assert_eq!(href_of("/search", Some("a b"), &e, None, 3), "/search?q=a+b&filter.p.vendor=A+B&page=3");
    }
}
