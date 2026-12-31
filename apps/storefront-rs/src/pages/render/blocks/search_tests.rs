//! The Blocks search page once words are searched: the "Waimers native v2" search template drawn
//! over `blocksBrowseView`s for `kind: 'search'`, byte-equal with React's `renderToString`
//! (`testdata/blocks_search_cases.json`, from `tools/page_parity/gen_blocks_search.tsx`).
use super::{draw, BrowseView, Cx, FilterGroupView, FilterValue, Page};
use serde_json::Value as Json;
use std::cell::RefCell;

fn text(v: &Json, k: &str) -> String {
    v.get(k).and_then(Json::as_str).unwrap_or_default().to_string()
}

/// A `BlocksBrowseView` as the generator writes it.
fn view_of(v: &Json) -> BrowseView {
    let pairs = |k: &str, a: &str, b: &str| -> Vec<(String, String)> {
        v[k].as_array().into_iter().flatten().map(|x| (text(x, a), text(x, b))).collect()
    };
    BrowseView {
        kind: "search",
        path: text(v, "path"),
        title: text(v, "title"),
        description: Json::Null,
        q: v.get("q").and_then(Json::as_str).map(String::from),
        corrected: v.get("corrected").and_then(Json::as_str).map(String::from),
        products: v["products"].as_array().into_iter().flatten().map(super::home_tests::card).collect(),
        total: v["total"].as_i64().unwrap(),
        page: v["page"].as_i64().unwrap(),
        pages: v["pages"].as_i64().unwrap(),
        sort: text(v, "sort"),
        sort_param: v.get("sortParam").and_then(Json::as_str).map(String::from),
        sorts: pairs("sorts", "value", "label"),
        groups: v["groups"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|g| FilterGroupView {
                id: text(g, "id"),
                title: text(g, "title"),
                param: text(g, "param"),
                kind: text(g, "type"),
                values: g["values"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|x| FilterValue { value: text(x, "value"), label: text(x, "label"), count: x["count"].as_i64().unwrap_or(0), checked: x["checked"] == Json::Bool(true) })
                    .collect(),
                price: None,
                open: g["open"] == Json::Bool(true),
            })
            .collect(),
        active: pairs("active", "label", "href"),
        clear_href: text(v, "clearHref"),
        page_href: text(v, "pageHref"),
        ..Default::default()
    }
}

#[test]
fn search_results_match_react() {
    let kit: Vec<Json> = serde_json::from_str(include_str!("testdata/content_kit_cases.json")).unwrap();
    let template = &kit.iter().find(|c| c["name"] == "search-0").expect("search-0")["item"];
    let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/blocks_search_cases.json")).unwrap();
    assert_eq!(cases.len(), 4);
    let preload = regex::Regex::new(r#"<link rel="preload" as="image"[^>]*/>"#).unwrap();
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let view = view_of(&case["view"]);
        let page = Page { browse: Some(&view), money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: None };
        let mut out = String::new();
        draw(template, Cx { page: &page, card: None }, &mut out);
        assert!(page.skips.borrow().is_empty(), "{name}: {:?}", page.skips.borrow());
        let want = preload.replace_all(case["html"].as_str().unwrap(), "").into_owned();
        if out != want {
            let at = out.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(out.len().min(want.len()));
            panic!("{name}: differs at {at}\n rust: {}\nreact: {}", out.get(at.saturating_sub(200)..(at + 300).min(out.len())).unwrap_or(""), want.get(at.saturating_sub(200)..(at + 300).min(want.len())).unwrap_or(""));
        }
    }
}

#[test]
fn words_as_next_reads_them() {
    use crate::pages::data::listing::listing_query;
    assert_eq!(super::search::words(&listing_query("q=%20%20glass%20&q=other")), "glass");
    assert_eq!(super::search::words(&listing_query("sort_by=price-ascending")), "");
    let long = "a".repeat(150);
    assert_eq!(super::search::words(&listing_query(&format!("q={long}"))).len(), 100);
}
