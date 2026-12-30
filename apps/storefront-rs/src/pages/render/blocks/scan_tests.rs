//! Which blocks of a theme's saved templates this port still hands back. Not a parity test: it
//! draws every top-level section of each `<template>.json` in `$BLOCKS_TEMPLATES` (the theme's
//! `theme_template.sections`, read from a local database) with no store data and lists the
//! `blocks:` reasons met (data a loader would bring shows as `not-loaded` / `own-product`). A
//! product template draws over the `page_multi` buy box fixture.
//!
//!   BLOCKS_TEMPLATES=<dir> cargo test --bin storefront-rs scan_templates -- --ignored --nocapture
use super::content::Content;
use super::{draw, Cx, Page};
use serde_json::Value as Json;
use std::cell::RefCell;

#[test]
#[ignore]
fn scan_templates() {
    let Ok(dir) = std::env::var("BLOCKS_TEMPLATES") else { return };
    let case = std::fs::read_to_string(format!("{}/src/pages/render/blocks/testdata/product_buy_page_multi.html", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let head: Json = serde_json::from_str(case.split_once("-->\n").unwrap().0.strip_prefix("<!--CASE ").unwrap()).unwrap();
    let mut loaded = super::home_tests::chosen(&head["product"]);
    loaded.rating = Some((4.5, 10));
    let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".json")).collect();
    names.sort();
    for name in names {
        let tpl: Json = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/{name}")).unwrap()).unwrap();
        let content = Content::default();
        let product = name.starts_with("product.").then_some(&loaded);
        // Top-level imported sections are drawn by the Liquid engine among the blocks (the route).
        for item in tpl["content"].as_array().into_iter().flatten().filter(|i| i["type"] != "LiquidSection") {
            let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product, pricing: None, content: Some(&content) };
            let mut out = String::new();
            draw(item, Cx { page: &page, card: None }, &mut out);
            let skips = page.skips.borrow().clone();
            if !skips.is_empty() {
                let section = item.pointer("/props/_name").and_then(Json::as_str).unwrap_or("");
                println!("{name} | {section} | {skips:?}");
            }
        }
    }
}
