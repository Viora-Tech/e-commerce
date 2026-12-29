//! The header blocks against React's own server HTML: each `testdata/header_*.html` holds a case
//! (`<!--CASE {item, menus, policies, brand, markets, cart}-->`) and what React draws for it
//! (made by rendering the same block with the same loaders through `renderBlock`; the `waimers`
//! case is byte-equal to Next's page for /collections/glasspads). `useId` ids are compared as one.
use super::super::chrome::{Base, Chrome};
use super::super::{draw, Cx, Page};
use super::{client_data, script, Brand, Data, Link, Markets, Menu};
use serde_json::Value as Json;
use std::cell::RefCell;

fn link(j: &Json) -> Link {
    Link {
        label: j["label"].as_str().unwrap_or("").into(),
        href: j["href"].as_str().unwrap_or("").into(),
        links: j["links"].as_array().map(|a| a.iter().map(link).collect()).unwrap_or_default(),
    }
}

fn chrome_of(c: &Json) -> Chrome {
    let mut data = Data::default();
    for (h, m) in c["menus"].as_object().unwrap() {
        data.menus.insert(h.clone(), Menu { title: m["title"].as_str().unwrap_or("").into(), links: m["links"].as_array().unwrap().iter().map(link).collect() });
    }
    data.policies = c["policies"].as_array().unwrap().iter().map(link).collect();
    if let Some(b) = c["brand"].as_object() {
        data.brand = Brand {
            name: b["name"].as_str().unwrap_or("").into(),
            logo_url: b.get("logoUrl").and_then(Json::as_str).map(String::from),
            logo_dark_url: b.get("logoDarkUrl").and_then(Json::as_str).map(String::from),
        };
    }
    if let Some(m) = c["markets"].as_object() {
        data.markets = Some(Markets {
            current: m["current"].as_str().unwrap().into(),
            countries: m["countries"].as_array().unwrap().iter().map(|x| (x["code"].as_str().unwrap().into(), x["label"].as_str().unwrap().into())).collect(),
        });
    }
    Chrome { base: Base { cart_count: c["cart"].as_i64().unwrap_or(0), ..Base::default() }, header: data, footer: Default::default(), product: Default::default(), below: Default::default() }
}

fn norm(s: &str) -> String {
    regex::Regex::new(r"_R_[0-9a-z]+_").unwrap().replace_all(s.trim(), "_R_ID_").into_owned()
}

#[test]
fn fixtures_match_react() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/pages/render/blocks/testdata");
    let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()).map(|e| e.file_name().into_string().unwrap()).filter(|n| n.starts_with("header_")).collect();
    names.sort();
    assert!(names.len() > 10, "{names:?}");
    let mut bad = vec![];
    for name in &names {
        let text = std::fs::read_to_string(dir.join(name)).unwrap();
        let (head, want) = text.split_once('\n').unwrap();
        let case: Json = serde_json::from_str(head.trim_start_matches("<!--CASE ").trim_end_matches("-->")).unwrap();
        let chrome = chrome_of(&case);
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: Some(&chrome), product: None, pricing: None, content: None };
        let mut out = String::new();
        draw(&case["item"], Cx { page: &page, card: None }, &mut out);
        let skips = page.skips.borrow().clone();
        let (got, want) = (norm(&out), norm(want));
        if got != want || !skips.is_empty() {
            let at = got.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(got.len().min(want.len()));
            let lo = |s: &str| s.char_indices().map(|c| c.0).filter(|i| *i <= at.saturating_sub(150)).last().unwrap_or(0);
            let cut = |s: &str| -> String { s[lo(s)..].chars().take(400).collect() };
            bad.push(format!("{name}: skips {skips:?}\n  got:  {}\n  want: {}", cut(&got), cut(&want)));
        }
    }
    assert!(bad.is_empty(), "{} of {} differ:\n{}", bad.len(), names.len(), bad.join("\n"));
}

#[test]
fn client_data_reads_what_the_script_needs() {
    let text = std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/pages/render/blocks/testdata/header_waimers_menus.html")).unwrap();
    let (head, _) = text.split_once('\n').unwrap();
    let case: Json = serde_json::from_str(head.trim_start_matches("<!--CASE ").trim_end_matches("-->")).unwrap();
    let chrome = chrome_of(&case);
    let items = vec![case["item"].clone()];
    let d = client_data(&[&items], Some(&chrome));
    assert_eq!(d["BlocksSearchIcon-wm-header-9"]["popular"][1], "best sellers");
    assert_eq!(d["BlocksSearchIcon-wm-header-9"]["brands"][0]["label"], "Pads");
    assert_eq!(d["BlocksMenu-wm-header-4"]["preview"], "best-sellers");
    let js = script(&d);
    assert!(js.starts_with("(function(){var D={") && js.ends_with("})();"));
}
