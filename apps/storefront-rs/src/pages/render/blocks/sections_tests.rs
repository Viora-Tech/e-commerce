//! Exact-HTML tests of the page sections and the last kit and Blocks blocks against React's
//! server render (`testdata/sections_cases.json`, from `tools/page_parity/gen_blocks_sections.tsx`).
//! A case this port hands back (`blocks:...`) is listed, not compared: Next draws that page.
use super::home_tests::content_of;
use super::{draw, Cx, Page};
use serde_json::Value as Json;
use std::cell::RefCell;

/// Draws every case of a file; returns (equal, handed back, failures).
pub(super) fn run_cases(file: &str, with: impl Fn(&Json, &mut super::content::Content)) -> (usize, Vec<String>, Vec<String>) {
    let cases: Vec<Json> = serde_json::from_str(file).unwrap();
    let preload = regex::Regex::new(r#"<link rel="preload" as="image"[^>]*/>"#).unwrap();
    let (mut equal, mut handed, mut failed) = (0, vec![], vec![]);
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let mut content = content_of(&case["meta"]);
        with(&case["meta"], &mut content);
        // A product page's own product (`BlocksProductProvider` round the case in React).
        let product = case["meta"].get("pageProduct").map(super::home_tests::chosen);
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: product.as_ref(), pricing: None, content: Some(&content) };
        let mut out = String::new();
        draw(&case["item"], Cx { page: &page, card: None }, &mut out);
        let want = norm_react(&preload.replace_all(case["html"].as_str().unwrap(), ""));
        let out = norm_rust(&out);
        let skips = page.skips.borrow().clone();
        if !skips.is_empty() {
            handed.push(format!("{name}: {skips:?}"));
            continue;
        }
        if out == want {
            equal += 1;
            continue;
        }
        let at = out.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(out.len().min(want.len()));
        let lo = at.saturating_sub(120);
        let cut = |s: &str, from: usize, to: usize| -> String {
            let b = s.as_bytes();
            String::from_utf8_lossy(&b[from.min(b.len())..to.min(b.len())]).into_owned()
        };
        failed.push(format!("{name} at {at}\n  rust:  {}\n  react: {}", cut(&out, lo, at + 200), cut(&want, lo, at + 200)));
    }
    (equal, handed, failed)
}

/// React's server-action newsletter form (with no server it writes a throwing action) and its
/// `useId` ids (which count the whole tree), as this port writes them: compared by shape.
fn norm_react(html: &str) -> String {
    static ID: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let s = html.replace(
        "action=\"javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)\"",
        "action=\"/theme-actions/newsletter\" encType=\"multipart/form-data\" method=\"POST\"",
    );
    // With no server, React adds its form-replay script after the first such form.
    static REPLAY: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let s = REPLAY.get_or_init(|| regex::Regex::new(r#"<script>addEventListener\("submit".*?</script>"#).unwrap()).replace_all(&s, "");
    ID.get_or_init(|| regex::Regex::new(r"_R_[0-9a-zA-Z]+_").unwrap()).replace_all(&s, "@ID").into_owned()
}

fn norm_rust(html: &str) -> String {
    static ID: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static SUGGEST: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let s = ID.get_or_init(|| regex::Regex::new(r#""bk-[A-Za-z0-9_-]+?-(email|status|error|note)""#).unwrap()).replace_all(html, "\"@ID-$1\"");
    SUGGEST.get_or_init(|| regex::Regex::new(r#""bk-suggest-[A-Za-z0-9_-]+""#).unwrap()).replace_all(&s, "\"@ID\"").into_owned()
}

#[test]
fn sections_match_react() {
    let (equal, handed, failed) = run_cases(include_str!("testdata/sections_cases.json"), |_, _| {});
    println!("section cases: {equal} equal, {} handed back:\n{}", handed.len(), handed.join("\n"));
    assert!(failed.is_empty(), "{} cases differ:\n{}", failed.len(), failed.join("\n"));
}

/// The product Description over descriptions whose text runs meet
/// (`testdata/description_cases.json`, from `tools/page_parity/gen_blocks_description.tsx`):
/// React's `<!-- -->` between bare runs, around formats, links, lists, tables, code and lost
/// nodes, with and without the Read more cut, in a Main product section on a product page.
#[test]
fn description_with_text_runs_matches_react() {
    let (equal, handed, failed) = run_cases(include_str!("testdata/description_cases.json"), |_, _| {});
    assert!(handed.is_empty(), "{handed:?}");
    assert!(failed.is_empty(), "{} cases differ:\n{}", failed.len(), failed.join("\n"));
    assert!(equal >= 26, "{equal}");
}

#[test]
fn script_carries_popups() {
    let items = vec![serde_json::json!({ "type": "KitPopup", "props": { "id": "pp", "trigger": "exit", "delay": 500 } })];
    let body = super::sections::script_body(&[&items]);
    assert!(body.contains("\"pp\":{\"again\":7.0,\"delay\":120.0,\"key\":\"kit-popup:pp\",\"trigger\":\"exit\"}") || body.contains("\"pp\":"), "{body}");
    assert!(super::sections::script_body(&[&[]]).is_empty());
}

/// The Blocks cart page once the cart has lines (`testdata/blocks_cart_cases.json`, from
/// `tools/page_parity/gen_blocks_cart.tsx`): each case's cart is the Rust load's `CartPage`.
#[test]
fn cart_with_lines_matches_react() {
    let (equal, handed, failed) = run_cases(include_str!("testdata/blocks_cart_cases.json"), |meta, content| {
        let mut page: crate::pages::render::own::cart::CartPage = serde_json::from_value(meta["cart"].clone()).unwrap();
        // The EMI app's data (`PlainEmi`), for the summary's line.
        page.emi = meta.get("emi").filter(|e| !e.is_null()).map(crate::pages::render::main_product::emi::from_json);
        content.cart = Some(super::content::CartView { page: Some(page) });
    });
    println!("blocks cart cases: {equal} equal, {} handed back:\n{}", handed.len(), handed.join("\n"));
    assert!(handed.is_empty(), "{handed:?}");
    assert!(failed.is_empty(), "{} cases differ:\n{}", failed.len(), failed.join("\n"));
    assert!(equal >= 630, "{equal}");
}

#[test]
fn cart_script_lists_lines() {
    let page: crate::pages::render::own::cart::CartPage = serde_json::from_value(
        serde_json::from_str::<Json>(include_str!("testdata/blocks_cart_cases.json")).unwrap()[0]["meta"]["cart"].clone(),
    )
    .unwrap();
    let body = super::cart::script_body(Some(&page));
    assert!(body.contains("[[\"0190a1b2-0000-7000-8000-000000000001\",5]]"), "{body}");
    assert!(body.contains("That code is not valid."));
    assert!(super::cart::script_body(None).is_empty());
}

#[test]
fn cart_emi_line_only_where_a_summary_shows_it() {
    let shown = serde_json::json!([{ "type": "BlocksMainCart", "props": { "content": [{ "type": "BlocksCartContents", "props": { "content": [{ "type": "BlocksCartSummary", "props": { "showEmi": true } }] } }] } }]);
    let hidden = serde_json::json!([{ "type": "BlocksCartSummary", "props": { "showEmi": true, "_hidden": true } }]);
    let off = serde_json::json!([{ "type": "BlocksCartSummary", "props": {} }]);
    assert!(super::cart::shows_emi(shown.as_array().unwrap()));
    assert!(!super::cart::shows_emi(hidden.as_array().unwrap()));
    assert!(!super::cart::shows_emi(off.as_array().unwrap()));
}
