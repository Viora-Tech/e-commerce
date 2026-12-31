//! The Blocks theme's search page (`sections/blocks-theme-search.tsx`): the Search page section
//! and its Search box, over the route's search listing (`browseView`, kind `search`). The listing
//! blocks inside it are the collection page's (`browse.rs`, `layout.rs`). Before a search the view
//! is `start_view`; with words, `load` builds it as the search route does (`browseProducts` with
//! the words, `listCardProducts` over the found handles, `blocksBrowseView` kind `search`).
use super::html::{bk, button, esc, s};
use super::{block_defaults, BrowseView, Cx, Props, Writer};
use crate::pages::data::db::Tx;
use crate::pages::data::listing::{self, Query};
use crate::pages::render::own::collection as own;
use crate::pages::render::own::search::SORTS;
use crate::AnyErr;
use crate::pages::render::main_product::html::icon;
use serde_json::{json, Value as Json};

pub fn writer(kind: &str) -> Option<Writer> {
    let (defaults, own): (fn() -> Json, bool) = match kind {
        "BlocksMainSearch" => (
            || {
                let mut d = super::layout::section_group_defaults();
                d["gap"] = json!(32);
                d["paddingTop"] = json!(40);
                d["paddingBottom"] = json!(64);
                // Its starting blocks are the editor's; a saved section has its own.
                d["content"] = json!([]);
                block_defaults(d, &["background", "text"], false)
            },
            true,
        ),
        "BlocksSearchBox" => (
            || block_defaults(json!({ "placeholder": "Search products", "button": "Search", "width": "fill", "alignment": "left" }), &["input", "button", "buttonText"], true),
            false,
        ),
        _ => return None,
    };
    Some(Writer { defaults, own, render })
}

const FILTERS_WIDE: &str = "[&_:has([data-filters-wide]):has([data-slot=results-grid])]:flex-col! [&_:has([data-filters-wide]):has([data-slot=results-grid])]:items-stretch! [&_:has([data-filters-wide]):not(:has([data-slot=results-grid]))]:max-w-none! [&_:has([data-filters-wide]):not(:has([data-slot=results-grid]))]:w-full!";

fn view<'a>(cx: &Cx<'a>) -> Option<&'a BrowseView> {
    cx.page.browse.filter(|v| v.kind == "search")
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "BlocksMainSearch" => {
            if view(&cx).is_some() {
                super::layout::section_frame(p, "section", "blocks-main-search", FILTERS_WIDE, cx, out);
            }
        }
        "BlocksSearchBox" => search_box(p, view(&cx).and_then(|v| v.q.as_deref()).unwrap_or(""), out),
        _ => cx.skip(kind),
    }
}

/// `BlocksSearchBox`: a GET form to /search that keeps the words searched.
fn search_box(p: &Props, q: &str, out: &mut String) {
    let large = s(p, "look") == Some("field");
    let placeholder = s(p, "placeholder").filter(|v| !v.is_empty()).unwrap_or("Search products");
    let input_class = if large {
        "h-full w-full min-w-0 border-0! bg-transparent! p-0! text-base! text-(--foreground)! shadow-none! outline-none! placeholder:text-(--muted-foreground)".to_string()
    } else {
        format!("h-11 w-full min-w-0 rounded-(--radius)! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! border-(--input)! bg-transparent! px-4 text-sm text-(--foreground) placeholder:text-(--muted-foreground) {}", bk::FOCUS)
    };
    // React writes an input's name and value after its other attributes.
    let input = format!("<input type=\"search\" placeholder=\"{}\" aria-label=\"Search\" class=\"{}\" name=\"q\" value=\"{}\"/>", esc(placeholder), esc(&input_class), esc(q));
    let form_class = if large { "flex w-full items-center gap-2" } else { "flex w-full max-w-[40rem] items-center gap-2" };
    // ... and a form's action and method after its class.
    out.push_str(&format!("<form class=\"{form_class}\" action=\"/search\" method=\"get\">"));
    if large {
        out.push_str(&format!(
            "<span class=\"{}\">{}{input}</span>",
            esc("flex h-12 min-w-0 flex-1 items-center gap-2 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! border-(--border) bg-(--background) px-3.5 text-(--muted-foreground) focus-within:border-(--foreground)! focus-within:ring-2 focus-within:ring-(--ring)"),
            icon("search", 16)
        ));
    } else {
        out.push_str(&input);
    }
    let label = match s(p, "button").filter(|b| !b.is_empty()) {
        Some(b) => esc(b),
        None => icon("search", 18),
    };
    out.push_str(&format!(
        "<button type=\"submit\" class=\"{}\" aria-label=\"Search\">{label}</button></form>",
        esc(&format!("{} {} {}", button::BASE, if large { button::RAISED } else { button::DEFAULT }, bk::FOCUS))
    ));
}

/// `blocksBrowseView` for the search page before any words are searched (`result` null): no
/// products, nothing picked; only the words (none) and the kind are read by its blocks.
pub fn start_view() -> BrowseView {
    BrowseView {
        kind: "search",
        path: "/search".into(),
        title: "Search".into(),
        q: Some(String::new()),
        page: 1,
        pages: 1,
        sort: "relevance".into(),
        ..Default::default()
    }
}

/// `SEARCH_PER_PAGE`.
const PER_PAGE: i64 = 24;

/// JS `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `.slice(0, n)` in UTF-16 units.
fn utf16_slice(s: &str, n: usize) -> String {
    let u: Vec<u16> = s.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&u)
}

/// The words as the search page reads them (`text(query.q).trim().slice(0, 100)`): the first
/// value of a repeated key.
pub fn words(raw: &Query) -> String {
    let first = raw.iter().find(|(k, _)| k == "q").and_then(|(_, v)| v.first()).map(String::as_str).unwrap_or("");
    utf16_slice(js_trim(first), 100)
}

/// The search page's listing once words are searched (`app/-s/[storeId]/search/page.tsx` with a
/// Blocks theme): `browseProducts` (`listing::browse_with`, the same search the Liquid `search`
/// drop and the plain search page use), the found products as cards (`listCardProducts`), and
/// `blocksBrowseView({ kind: 'search', path: '/search', ... })`. A search engine app answers on
/// Next (`blocks:search-engine`).
pub async fn load(tx: &Tx<'_>, query: &str, money_format: Option<&str>) -> Result<Result<BrowseView, &'static str>, AnyErr> {
    let raw: Query = listing::listing_query(query);
    let q = words(&raw);
    let installed: Option<Json> = tx.query("select apps -> 'installed' from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    if installed.as_ref().and_then(Json::as_array).is_some_and(|a| a.iter().any(|x| x.as_str().is_some_and(|s| s.contains("meilisearch")))) {
        return Ok(Err("blocks:search-engine"));
    }
    // `parseBrowseSort(query.sort_by, SEARCH_SORTS, 'relevance')` and `parsePage`: a repeated key
    // or another listing's sort falls back, so the browse only sees what Next would use.
    let mut q_norm: Query = raw.clone();
    q_norm.retain(|(k, v)| match k.as_str() {
        "sort_by" => v.len() == 1 && SORTS.contains(&v[0].as_str()),
        "page" => v.len() == 1,
        _ => true,
    });
    let filters = listing::parse_filters(&q_norm);
    let data = listing::browse_with(tx, None, &q_norm, PER_PAGE, None, None).await?;
    let page = listing::parse_page(q_norm.iter().find(|(k, _)| k == "page").and_then(|(_, v)| v.first()).map(String::as_str));
    let handles: Vec<String> = data.products.iter().map(|p| p.handle.clone()).collect();
    // The route's own count; a Card image that scrubs through more is loaded again in mod.rs.
    let products = super::card_data::load(tx, &handles, super::card_data::COLLECTION_PICTURES).await?;
    let sort = data.sort.clone();
    let sort_param = (sort != "relevance").then(|| sort.clone());
    let (_, active) = own::listing_parts(&data, &filters, "/search", Some(&q), sort_param.as_deref(), money_format);
    let groups = super::browse::filter_groups(&data, &filters);
    let entries = listing::filter_entries(&filters);
    let total = data.total;
    Ok(Ok(BrowseView {
        kind: "search",
        path: "/search".into(),
        title: crate::pages::render::own::search::title_for(&q),
        description: Json::Null,
        image_url: None,
        image_variants: None,
        corrected: data.corrected.clone(),
        products,
        total,
        page,
        pages: ((total + PER_PAGE - 1) / PER_PAGE).max(1),
        sorts: SORTS.iter().map(|s| (s.to_string(), own::sort_label(s).to_string())).collect(),
        groups,
        active,
        clear_href: own::href_of("/search", Some(&q), &[], sort_param.as_deref(), 1),
        page_href: own::href_of("/search", Some(&q), &entries, sort_param.as_deref(), 987654321).replace("987654321", "{page}"),
        q: Some(q),
        sort,
        sort_param,
    }))
}
