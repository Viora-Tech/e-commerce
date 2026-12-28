//! The search page's `MainSearch` (`apps/storefront/src/components/search/main-search.tsx`, page
//! `app/-s/[storeId]/search/page.tsx`) on a plain page. Next has no plain version of this page:
//! this is a port of the React page's server HTML, with the listing parts shared with the
//! collection page (`collection::browse_html`) and the collection page's small script.
//!
//! Drawn: the query box with no words yet, a search that found nothing, and a search whose
//! filters (or page) leave no product on the page. A page with products hands back
//! (`own:MainSearch:cards`): on a theme whose card is not built from blocks the results are our
//! own `ProductCard` (`blockCardsFor` returns null), which no plain writer draws yet, and a
//! block-built card needs the kept `_themeSections`, which the Rust card render does not take.
//!
//! React also sends the Search & discovery count (`SearchBeacon`) and the Pixels app's Search
//! event (`PixelTrack`); `ISLAND` does the same on the plain page.
use super::super::main_product::html::{esc, icon};
use super::collection::{browse_html, has_active, listing_parts, no_matches, Collection, EMPTY_GRID};
use crate::pages::data::db::Tx;
use crate::pages::data::listing::{self, Query};
use crate::AnyErr;
use serde_json::Value as Json;

/// `SEARCH_PER_PAGE`.
const PER_PAGE: i64 = 24;
/// `SEARCH_SORTS` (data/browse.ts).
pub const SORTS: [&str; 5] = ["relevance", "best-selling", "price-ascending", "price-descending", "created-descending"];

/// What the search page shows (`MainSearch`'s props, worked out).
pub struct Search {
    /// The words as the box shows them (`text(q).trim().slice(0, 100)`).
    pub q: String,
    /// None until the shopper has typed something (`result === null`).
    pub listing: Option<Listed>,
    pub show_filters: bool,
    pub show_sort: bool,
}

pub struct Listed {
    pub view: Collection,
    /// `result.corrected`.
    pub corrected: Option<String>,
}

pub struct Loaded {
    pub search: Search,
    pub seo: super::OwnSeo,
}

fn js(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

/// JS `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

fn utf16_slice(s: &str, n: usize) -> String {
    let u: Vec<u16> = s.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&u)
}

/// `searchContent.titleFor` / `.title`.
pub fn title_for(q: &str) -> String {
    if q.is_empty() {
        "Search".into()
    } else {
        format!("Search: {q}")
    }
}

/// The search page's data, or why it is Next's. `props`: the `MainSearch` section's settings.
pub async fn load(tx: &Tx<'_>, query: &str, props: &serde_json::Map<String, Json>, money_format: Option<&str>, priced: bool) -> Result<Result<Loaded, &'static str>, AnyErr> {
    let raw: Query = listing::listing_query(query);
    let values = |k: &str| raw.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone());
    // `?view=` picks an alternate template on Next.
    if values("view").is_some() {
        return Ok(Err("search-view"));
    }
    // Next's `text()`: the first value of a repeated key.
    let q = utf16_slice(js_trim(values("q").and_then(|v| v.first().cloned()).as_deref().unwrap_or("")), 100);
    let not_false = |k: &str| props.get(k) != Some(&Json::Bool(false));
    let (show_filters, show_sort) = (not_false("showFilters"), not_false("showSort"));
    if q.is_empty() {
        return Ok(Ok(Loaded {
            seo: seo(&q, None),
            search: Search { q, listing: None, show_filters, show_sort },
        }));
    }
    // Prices (the price filter's labels) in a market's currency: not ported (as the collection page).
    if priced {
        return Ok(Err("search-market"));
    }
    // A search engine app answers the search on Next.
    let installed: Option<Json> = tx.query("select apps -> 'installed' from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    if installed.as_ref().and_then(Json::as_array).is_some_and(|a| a.iter().any(|x| x.as_str().is_some_and(|s| s.contains("meilisearch")))) {
        return Ok(Err("search-engine"));
    }
    // `parseBrowseSort(query.sort_by, SEARCH_SORTS, 'relevance')` and `parsePage`: a repeated key
    // or another listing's sort falls back, so the browse below only sees what Next would use.
    let mut q_norm: Query = raw.clone();
    q_norm.retain(|(k, v)| match k.as_str() {
        "sort_by" => v.len() == 1 && SORTS.contains(&v[0].as_str()),
        "page" => v.len() == 1,
        _ => true,
    });
    let filters = listing::parse_filters(&q_norm);
    let data = listing::browse_with(tx, None, &q_norm, PER_PAGE, None, None).await?;
    if !data.products.is_empty() {
        return Ok(Err("own:MainSearch:cards"));
    }
    let page = listing::parse_page(q_norm.iter().find(|(k, _)| k == "page").and_then(|(_, v)| v.first()).map(String::as_str));
    let sort = data.sort.clone();
    let sort_param = (sort != "relevance").then(|| sort.clone());
    let (groups, chips) = listing_parts(&data, &filters, "/search", Some(&q), sort_param.as_deref(), money_format);
    let view = Collection {
        path: "/search".into(),
        q: Some(q.clone()),
        sorts: &SORTS,
        title: String::new(),
        total: data.total,
        page,
        pages: ((data.total + PER_PAGE - 1) / PER_PAGE).max(1),
        handles: vec![],
        groups,
        entries: listing::filter_entries(&filters),
        sort_param,
        sort,
        chips,
        filtered: has_active(&filters),
    };
    Ok(Ok(Loaded {
        seo: seo(&q, Some(data.total)),
        search: Search { q, listing: Some(Listed { view, corrected: data.corrected.clone() }), show_filters, show_sort },
    }))
}

/// The head (`generateMetadata`: "Search: <words>", `noindex, follow`), and `MainSearch`'s
/// `SearchResultsPage` graph once there is a result (no products listed: a page with products
/// hands back). Its addresses are relative, as React writes them.
fn seo(q: &str, total: Option<i64>) -> super::OwnSeo {
    super::OwnSeo {
        title: title_for(q),
        description: None,
        canonical: String::new(),
        json_ld: total.map(|n| {
            format!(
                "{{\"@context\":\"https://schema.org\",\"@type\":\"SearchResultsPage\",\"name\":{},\"mainEntity\":{{\"@type\":\"ItemList\",\"numberOfItems\":{n},\"itemListElement\":[]}}}}",
                js(&title_for(q))
            )
            .replace('<', "\\u003c")
        }),
        og_type: "website",
        extra_head: String::new(),
        images: None,
        noindex: false,
        noindex_follow: true,
    }
}

/// `MainSearch`: the title, the query box, then the prompt, the empty box or the listing.
pub fn html(s: &Search) -> String {
    let form = format!(
        "<search class=\"search-page__search\"><form action=\"/search\" method=\"get\" class=\"search-page__form\"><label for=\"search-q\" class=\"visually-hidden\">Search products</label><span class=\"search-page__field\">{}<input id=\"search-q\" class=\"search-page__input\" type=\"search\" name=\"q\" placeholder=\"Search products\" autoComplete=\"off\" value=\"{}\"/></span><button class=\"btn btn--primary search-page__submit\" type=\"submit\">Search</button></form></search>",
        icon("search", 16),
        esc(&s.q)
    );
    let body = match &s.listing {
        None => "<div class=\"flex flex-col gap-2\"><p class=\"h4\">What are you looking for?</p><p class=\"text-body text-muted\">Search by product name, type, brand or SKU.</p></div>".to_string(),
        Some(l) if l.view.total == 0 && !l.view.filtered => format!(
            "<div class=\"flex flex-col items-start gap-2 rounded-2xl border border-line p-8\"><p class=\"h4\">{}</p><p class=\"text-body text-muted\">Check the spelling or try a more general word.</p><a href=\"/collections\" class=\"btn btn--secondary btn--small mt-2\">Browse collections</a></div>",
            esc(&format!("No results for \"{}\"", s.q))
        ),
        Some(l) => {
            let corrected = l
                .corrected
                .as_ref()
                .map(|c| {
                    format!(
                        "<p class=\"text-body text-muted\">{} <span class=\"font-medium text-ink\">{}</span></p>",
                        esc(&format!("No results for \"{}\".", s.q)),
                        esc(&format!("Showing results for \"{c}\""))
                    )
                })
                .unwrap_or_default();
            // No products reach here (a page with products hands back).
            let grid = |clear: &str| if l.view.filtered { no_matches(clear) } else { EMPTY_GRID.to_string() };
            corrected + &browse_html(&l.view, s.show_filters, s.show_sort, true, &grid)
        }
    };
    format!("<section class=\"page-width py-10 md:py-12\"><h1 class=\"section-title search-page__title\">Search</h1>{form}{body}</section>")
}

/// `SearchBeacon` and `PixelTrack` (search page.tsx) for a search with words: the Search &
/// discovery count once, after a yes to analytics in the consent cookie (React's
/// `analyticsConsented` reads the same cookie), and the Pixels app's `Search` event, queued on
/// `__commerceTrack` as `trackCommerce` does (the Pixels module sends it after a yes to marketing).
pub fn island(q: &str, results: Option<i64>) -> String {
    let beacon = match results {
        Some(n) => format!(
            "var m=/(?:^|;\\s*)wc_consent=([^;]*)/.exec(document.cookie),v=m?decodeURIComponent(m[1]):'';if(/^a1m[01]/.test(v)){{var b=JSON.stringify({{discovery:{{kind:'search',query:q,results:{n}}}}});try{{if(navigator.sendBeacon&&navigator.sendBeacon('/api/beacon',new Blob([b],{{type:'application/json'}})))return}}catch(e){{}}fetch('/api/beacon',{{method:'POST',keepalive:true,headers:{{'content-type':'application/json'}},body:b}}).catch(function(){{}})}}"
        ),
        None => String::new(),
    };
    format!(
        "(function(){{var q={};var d={{name:'Search',searchString:q}},w=window;w.__commerceTrack=w.__commerceTrack||[];w.__commerceTrack.push(d);if(w.__commerceTrack.length>20)w.__commerceTrack.shift();w.dispatchEvent(new CustomEvent('commerce:track',{{detail:d}}));{beacon}}})()",
        js(q).replace('<', "\\u003c")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompt_and_empty() {
        let s = Search { q: String::new(), listing: None, show_filters: true, show_sort: true };
        let h = html(&s);
        assert!(h.contains("What are you looking for?"));
        assert!(h.contains("value=\"\""));
        assert_eq!(title_for("a<b"), "Search: a<b");
        let j = seo("a<b", Some(0)).json_ld.unwrap();
        assert!(j.contains("Search: a\\u003cb") && j.contains("\"numberOfItems\":0"));
        assert!(island("x</script>", Some(0)).contains("\\u003c/script>"));
        assert!(!island("x", None).contains("/api/beacon"));
    }
}
