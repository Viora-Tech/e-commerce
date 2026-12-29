//! Exact-HTML tests of the home kit blocks against React's server render
//! (`testdata/home_cases.json`, from `tools/page_parity/gen_blocks_home.tsx`: every top-level
//! section of the "Waimers native v2" home and About templates plus single blocks, each with the
//! props their `resolveData` adds and the page's later loading on). A case this port hands back
//! (`blocks:...`) is listed, not compared: Next draws that page.
use super::content::Content;
use super::{draw, Cx, Page};
use serde_json::Value as Json;
use std::cell::RefCell;

fn content_of(meta: &Json) -> Content {
    let mut c = Content::default();
    for (id, props) in meta.get("inject").and_then(Json::as_object).into_iter().flatten() {
        if let Some(p) = props.as_object() {
            c.inject.insert(id.clone(), p.clone());
        }
    }
    c.later = meta.get("later") == Some(&Json::Bool(true));
    c
}

#[test]
fn home_blocks_match_react() {
    let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/home_cases.json")).unwrap();
    let preload = regex::Regex::new(r#"<link rel="preload" as="image"[^>]*/>"#).unwrap();
    let mut failed = vec![];
    let mut handed = vec![];
    let mut equal = 0;
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let content = content_of(&case["meta"]);
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: Some(&content) };
        let mut out = String::new();
        draw(&case["item"], Cx { page: &page, card: None }, &mut out);
        // React hoists a preload for each eager plain picture into the head; compared without.
        let want = preload.replace_all(case["html"].as_str().unwrap(), "").into_owned();
        let skips = page.skips.borrow().clone();
        if !skips.is_empty() {
            handed.push(format!("{name}: {skips:?}"));
            continue;
        }
        if out != want {
            let at = out.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(out.len().min(want.len()));
            let lo = at.saturating_sub(120);
            failed.push(format!(
                "{name} at {at}\n  rust:  {}\n  react: {}",
                out.get(lo..(at + 200).min(out.len())).unwrap_or("?"),
                want.get(lo..(at + 200).min(want.len())).unwrap_or("?")
            ));
        } else {
            equal += 1;
        }
    }
    println!("home cases: {equal} equal, {} handed back:\n{}", handed.len(), handed.join("\n"));
    assert!(failed.is_empty(), "{} of {} cases differ:\n{}", failed.len(), cases.len(), failed.join("\n"));
}
