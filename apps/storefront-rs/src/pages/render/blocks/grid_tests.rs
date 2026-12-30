//! Exact-HTML tests of BlocksProductGrid's grid settings (`numbered`, `rowGap`, `evenRows`,
//! `wideColumns`) and the "Waimers native v2" Hall of fame page against React's server render
//! (`testdata/grid_cases.json`, from `tools/page_parity/gen_blocks_grid.tsx`).
use super::home_tests::content_of;
use super::{draw, Cx, Page};
use serde_json::Value as Json;
use std::cell::RefCell;

#[test]
fn grid_settings_match_react() {
    let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/grid_cases.json")).unwrap();
    let mut failed = vec![];
    let mut equal = 0;
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let content = content_of(&case["meta"]);
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: Some(&content) };
        let mut out = String::new();
        draw(&case["item"], Cx { page: &page, card: None }, &mut out);
        let skips = page.skips.borrow().clone();
        let want = case["html"].as_str().unwrap();
        if !skips.is_empty() {
            failed.push(format!("{name}: handed back {skips:?}"));
        } else if out != want {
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
    println!("grid cases: {equal} of {} equal", cases.len());
    assert!(failed.is_empty(), "{} of {} cases differ:\n{}", failed.len(), cases.len(), failed.join("\n"));
}

#[test]
fn odd_grid_settings_draw_as_unset() {
    // React passes `rowGap || undefined` (then `typeof === 'number'`), `numbered === true`,
    // `evenRows === true` and no `wideColumns`: odd saved values draw the plain grid.
    let mut content = super::content::Content::default();
    content.grids.insert("g".into(), vec![super::CardProduct { id: "p".into(), handle: "h".into(), title: "T".into(), ..Default::default() }]);
    let draw_with = |extra: Json| {
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: Some(&content) };
        let mut props = serde_json::json!({ "id": "g", "content": [{ "type": "BlocksCardTitle", "props": { "id": "t" } }] });
        for (k, v) in extra.as_object().unwrap() {
            props[k] = v.clone();
        }
        let mut out = String::new();
        draw(&serde_json::json!({ "type": "BlocksProductGrid", "props": props }), Cx { page: &page, card: None }, &mut out);
        assert!(page.skips.borrow().is_empty());
        out
    };
    let plain = draw_with(serde_json::json!({}));
    assert_eq!(draw_with(serde_json::json!({ "numbered": "yes", "evenRows": 1, "rowGap": "40", "wideColumns": 5 })), plain);
}
