//! Exact-HTML tests of the home kit blocks against React's server render
//! (`testdata/home_cases.json`, from `tools/page_parity/gen_blocks_home.tsx`: every top-level
//! section of the "Waimers native v2" home and About templates plus single blocks, each with the
//! props their `resolveData` adds and the page's later loading on). A case this port hands back
//! (`blocks:...`) is listed, not compared: Next draws that page.
use super::content::Content;
use super::{draw, CardProduct, Cx, Media, Page};
use serde_json::Value as Json;
use std::cell::RefCell;

pub(super) fn content_of(meta: &Json) -> Content {
    let mut c = Content::default();
    for (id, props) in meta.get("inject").and_then(Json::as_object).into_iter().flatten() {
        if let Some(p) = props.as_object() {
            c.inject.insert(id.clone(), p.clone());
            // A kit Product's chosen product (`loadProductDetail`), as the Rust load gives it.
            if let Some(product) = p.get("resolved").and_then(|r| r.get("product")) {
                c.chosen.insert(id.clone(), chosen(product));
            }
        }
    }
    c.notify_app = meta.get("notifyApp") == Some(&Json::Bool(true));
    c.later = meta.get("later") == Some(&Json::Bool(true));
    for (id, cards) in meta.get("grids").and_then(Json::as_object).into_iter().flatten() {
        c.grids.insert(id.clone(), cards.as_array().map(|a| a.iter().map(card).collect()).unwrap_or_default());
    }
    c
}

/// The Rust load of a product the generator gives React as a `ProductDetail`.
pub(super) fn chosen(product: &Json) -> crate::pages::render::main_product::load::Loaded {
    use crate::pages::render::main_product::{load::Loaded, Input, Preorder, Settings};
    let defaults: Json = serde_json::from_str(include_str!("../generated/main-product-defaults.json")).unwrap();
    let settings: Settings = serde_json::from_value(defaults["defaults"].clone()).unwrap();
    let preorder = product.get("preorder").filter(|p| !p.is_null()).map(|p| Preorder {
        button_label: p["buttonLabel"].as_str().unwrap_or("").to_string(),
        ship_date: None,
        note: None,
        deposit: None,
        non_refundable_days: None,
        badge_text: None,
        price_paise: None,
        colours: None,
    });
    Loaded {
        visit: None,
        input: Input {
            product: serde_json::from_value(product.clone()).expect("product"),
            settings,
            upi_discount: None,
            money_format: None,
            policy_panels: vec![],
            launch: None,
            preorder,
            pricing: None,
            not_sold_here: product.get("notSoldHere") == Some(&Json::Bool(true)),
        },
        rating: None,
        reviews: vec![],
        product_id: uuid::Uuid::default(),
        description: product.get("description").filter(|d| !d.is_null()).map(|d| d.to_string()).unwrap_or_default(),
        seo_title: None,
        seo_description: None,
        ld: vec![],
        breaks: None,
        emi: None,
        preorder_on: false,
        preorder_ship_iso: None,
        notify: None,
    }
}

fn text(v: &Json, k: &str) -> Option<String> {
    v.get(k).and_then(Json::as_str).map(String::from)
}

/// A `CardProduct` as the generator writes it.
pub(super) fn card(v: &Json) -> CardProduct {
    CardProduct {
        id: text(v, "id").unwrap_or_default(),
        handle: text(v, "handle").unwrap_or_default(),
        title: text(v, "title").unwrap_or_default(),
        vendor: text(v, "vendor"),
        product_type: text(v, "productType"),
        price_paise: v.get("pricePaise").and_then(Json::as_i64),
        mrp_paise: v.get("mrpPaise").and_then(Json::as_i64),
        available: v["available"].as_i64().unwrap_or(0),
        images: v["images"]
            .as_array()
            .map(|a| a.iter().map(|i| Media { url: text(i, "url").unwrap_or_default(), alt: text(i, "alt"), variants: None, thumbhash: None, width: None }).collect())
            .unwrap_or_default(),
        quick_add_variant_id: text(v, "quickAddVariantId"),
        created_at: text(v, "createdAt"),
        ..Default::default()
    }
}

#[test]
fn found_product_hands_back() {
    let content = Content::default();
    let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: Some(&content) };
    let item = serde_json::json!({ "type": "KitProduct", "props": { "id": "k", "productHandle": "x", "resolved": { "handle": "x" }, "content": [] } });
    let mut out = String::new();
    draw(&item, Cx { page: &page, card: None }, &mut out);
    assert_eq!(page.skips.borrow().clone(), vec!["blocks:KitProduct:product".to_string()]);
}

#[test]
fn home_blocks_match_react() {
    let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/home_cases.json")).unwrap();
    let preload = regex::Regex::new(r#"<link rel="preload" as="image"[^>]*/>"#).unwrap();
    let mut failed = vec![];
    let mut handed = vec![];
    let mut equal = 0;
    let mut pieces = 0;
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let content = content_of(&case["meta"]);
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: Some(&content) };
        let mut out = String::new();
        draw(&case["item"], Cx { page: &page, card: None }, &mut out);
        // React hoists a preload for each eager plain picture into the head; compared without.
        let want = preload.replace_all(case["html"].as_str().unwrap(), "").into_owned();
        let mut skips = page.skips.borrow().clone();
        // A page sent by `STOREFRONT_RS_PAGES` asks Rust for its later pieces: the same HTML,
        // with the places' ids kept for the page script instead of handing the page back.
        if skips.iter().all(|s| s == "blocks:later-piece") && !skips.is_empty() {
            let mut content = content_of(&case["meta"]);
            content.rs_pieces = true;
            let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: Some(&content) };
            out.clear();
            draw(&case["item"], Cx { page: &page, card: None }, &mut out);
            skips = page.skips.borrow().clone();
            assert!(!content.later_ids.borrow().is_empty(), "{name}: no later ids");
            pieces += 1;
        }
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
    println!("home cases: {equal} equal ({pieces} with Rust later pieces), {} handed back:\n{}", handed.len(), handed.join("\n"));
    assert!(failed.is_empty(), "{} of {} cases differ:\n{}", failed.len(), cases.len(), failed.join("\n"));
}

#[test]
fn page_scripts_start_in_later_pieces() {
    let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/home_cases.json")).unwrap();
    let home: Vec<Json> = cases.iter().filter(|c| c["name"].as_str().is_some_and(|n| n.starts_with("home-") && !n.starts_with("home-piece"))).map(|c| c["item"].clone()).collect();
    let body = super::home_script::script_body(&[&home]);
    assert!(body.contains("document.addEventListener('commerce:piece-ready',run)"));
    assert!(body.contains("box.dataset.bkOn='1'"));
    // The home page's Product blocks carry their variants for the kit script.
    let mut content = Content::default();
    let meta = &cases.iter().find(|c| c["name"] == "home-4").unwrap()["meta"];
    content.chosen = content_of(meta).chosen;
    let kit = super::product_kit::script_body(&[&home], &content);
    assert!(kit.contains("commerce:piece-ready"));
    if let Ok(dir) = std::env::var("KIT_SCRIPT_OUT") {
        std::fs::write(format!("{dir}/home.js"), &body).unwrap();
        std::fs::write(format!("{dir}/kit.js"), &kit).unwrap();
    }
}
