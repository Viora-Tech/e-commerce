//! Exact-HTML tests of the kit's page blocks against React's server render
//! (`testdata/content_kit_cases.json`, from `tools/page_parity/gen_blocks_pages.tsx`: the real
//! FAQ, Roadmap, Contact and Find your match sections plus single blocks, after `resolveAllData`).
use super::super::content::{CartView, Content};
use super::super::{draw, Cx, Page};
use serde_json::{json, Value as Json};
use std::cell::RefCell;

#[test]
fn page_kit_blocks_match_react() {
    let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/content_kit_cases.json")).unwrap();
    let mut failed = vec![];
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let mut content = Content::default();
        if case["meta"]["cart"] == json!(true) {
            content.cart = Some(CartView::default());
        }
        let search = super::super::search::start_view();
        let browse = (case["meta"]["search"] == json!(true)).then_some(&search);
        let page = Page { browse, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: Some(&content) };
        let mut out = String::new();
        draw(&case["item"], Cx { page: &page, card: None }, &mut out);
        let want = case["html"].as_str().unwrap();
        let skips = page.skips.borrow().clone();
        if out != want || !skips.is_empty() {
            let at = out.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(out.len().min(want.len()));
            let lo = at.saturating_sub(120);
            failed.push(format!(
                "{name} skips={skips:?} at {at}\n  rust:  {}\n  react: {}",
                out.get(lo..(at + 200).min(out.len())).unwrap_or(""),
                want.get(lo..(at + 200).min(want.len())).unwrap_or("")
            ));
        }
    }
    assert!(failed.is_empty(), "{} of {} cases differ:\n{}", failed.len(), cases.len(), failed.join("\n"));
}

#[test]
fn script_only_for_blocks_that_need_one() {
    let plain = [json!({ "type": "KitAccordion", "props": { "id": "a", "multiOpen": true } })];
    assert_eq!(super::script_body(&[&plain]), "");
    let busy = [json!({ "type": "KitSection", "props": { "content": [
        { "type": "KitAccordion", "props": { "id": "a", "multiOpen": false } },
        { "type": "KitForm", "props": { "id": "f", "thanks": "Ta </script>" } },
        { "type": "KitStat", "props": { "id": "s", "size": "figure" } }
    ] } })];
    let js = super::script_body(&[&busy]);
    assert!(js.contains("[\"a\"]") && js.contains("\"f\":[\"Ta \\u003c/script>\"") && js.contains("[\"s\"]"), "{js}");
}

/// Settings saved in a shape the editor never writes (`testdata/odd_cases.json`, from
/// `tools/page_parity/gen_blocks_odd.tsx`): a Columns gap as text, blank, a flag, a list or out
/// of range (JS `Number` rules, `NaNrem` included); Timeline text as a number, a flag, JSON that
/// is not Lexical, or HTML the sanitiser empties. Each drawn as React draws it.
#[test]
fn odd_settings_match_react() {
    let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/odd_cases.json")).unwrap();
    let mut failed = vec![];
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let content = Content::default();
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: Some(&content) };
        let mut out = String::new();
        draw(&case["item"], Cx { page: &page, card: None }, &mut out);
        let want = case["html"].as_str().unwrap();
        let skips = page.skips.borrow().clone();
        if out != want || !skips.is_empty() {
            let at = out.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(out.len().min(want.len()));
            let lo = at.saturating_sub(120);
            failed.push(format!("{name} skips={skips:?} at {at}\n  rust:  {}\n  react: {}", out.get(lo..(at + 160).min(out.len())).unwrap_or("?"), want.get(lo..(at + 160).min(want.len())).unwrap_or("?")));
        }
    }
    assert!(failed.is_empty(), "{} of {} differ:\n{}", failed.len(), cases.len(), failed.join("\n"));
}
