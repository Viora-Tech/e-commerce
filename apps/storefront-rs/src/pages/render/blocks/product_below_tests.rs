//! Exact-HTML tests of the product page's lower blocks against React's server render
//! (`testdata/product_below_*.html`; each starts with `<!--CASE {...}-->`: the block, the product
//! and what the loaders gave). `tabs_es2`, `sticky_es2`, `sticky_1337` and `size_empty` are the
//! same bytes as Next's saved pages (/products/es2-esports-mousepad-3mm and
//! /products/1337gear-shion-glasspad); the others are `renderToString` with fake loaders, checked
//! first against those pages. React's `useId` ids (`_R_…_`) are compared as one.
use super::super::chrome::Chrome;
use super::super::product_below_data::{AddOn, AddOnVariant};
use super::super::{draw, CardProduct, Cx, Media, Page};
use super::*;
use crate::pages::render::main_product::load::Loaded;
use crate::pages::render::main_product::{FieldText, ImageCopy, Input, PlainImage, PlainProduct, PlainVariant, Settings};
use std::cell::RefCell;
use std::collections::BTreeMap;

fn fixture(name: &str) -> (Json, String) {
    let path = format!("{}/src/pages/render/blocks/testdata/product_below_{name}.html", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|_| panic!("{path}"));
    let (head, html) = text.split_once("-->\n").unwrap();
    let case: Json = serde_json::from_str(head.strip_prefix("<!--CASE ").unwrap()).unwrap();
    (case, html.trim_end().to_string())
}

fn norm(s: &str) -> String {
    regex::Regex::new(r"_R_[0-9a-z]+_").unwrap().replace_all(s, "_R_ID_").into_owned()
}

fn str_of(v: &Json, k: &str) -> String {
    v.get(k).and_then(Json::as_str).unwrap_or("").to_string()
}

fn paise(v: &Json, k: &str) -> Option<i64> {
    v.get(k).and_then(Json::as_i64)
}

fn image(v: &Json) -> PlainImage {
    let variants: Option<BTreeMap<String, ImageCopy>> = v.get("variants").filter(|x| !x.is_null()).map(|x| serde_json::from_value(x.clone()).unwrap());
    PlainImage {
        url: str_of(v, "url"),
        alt: v.get("alt").and_then(Json::as_str).map(String::from),
        content_type: v.get("contentType").and_then(Json::as_str).map(String::from),
        variants,
        width: v.get("width").and_then(Json::as_i64),
        compact_url: None,
        thumbhash: None,
    }
}

fn loaded(p: &Json) -> Loaded {
    let defaults: Json = serde_json::from_str(include_str!("../generated/main-product-defaults.json")).unwrap();
    let settings: Settings = serde_json::from_value(defaults["defaults"].clone()).unwrap();
    let fields = p
        .get("fields")
        .and_then(Json::as_object)
        .map(|o| o.iter().map(|(k, f)| (k.clone(), FieldText { text: str_of(f, "text"), html: str_of(f, "html") })).collect())
        .unwrap_or_default();
    let product = PlainProduct {
        id: str_of(p, "id"),
        handle: str_of(p, "handle"),
        title: str_of(p, "title"),
        vendor: None,
        product_type: None,
        collection: None,
        images: p["images"].as_array().unwrap().iter().map(image).collect(),
        options: vec![],
        variants: p["variants"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| PlainVariant {
                id: str_of(v, "id"),
                title: str_of(v, "title"),
                price_paise: paise(v, "pricePaise"),
                mrp_paise: paise(v, "mrpPaise"),
                available: 0,
                purchasable: v["purchasable"] == Json::Bool(true),
                option_value_ids: vec![],
                image_url: None,
                image_urls: vec![],
                preorder: false,
                preorder_room: None,
            })
            .collect(),
        fields,
    };
    Loaded {
        visit: None,
        input: Input { product, settings, upi_discount: None, money_format: None, policy_panels: vec![], launch: None, preorder: None, pricing: None, not_sold_here: false },
        rating: None,
        reviews: vec![],
        product_id: uuid::Uuid::parse_str(&str_of(p, "id")).unwrap_or_default(),
        description: serde_json::to_string(&p["description"]).unwrap(),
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

fn add_on(v: &Json) -> AddOn {
    AddOn {
        id: str_of(v, "id"),
        title: str_of(v, "title"),
        image: v.get("image").filter(|i| !i.is_null()).map(image),
        variants: v["variants"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| AddOnVariant { id: str_of(x, "id"), title: str_of(x, "title"), price_paise: paise(x, "pricePaise"), mrp_paise: paise(x, "mrpPaise"), purchasable: x["purchasable"] == Json::Bool(true) })
            .collect(),
    }
}

fn card(v: &Json) -> CardProduct {
    CardProduct {
        id: str_of(v, "id"),
        handle: str_of(v, "handle"),
        title: str_of(v, "title"),
        vendor: v.get("vendor").and_then(Json::as_str).map(String::from),
        product_type: v.get("productType").and_then(Json::as_str).map(String::from),
        price_paise: paise(v, "pricePaise"),
        mrp_paise: paise(v, "mrpPaise"),
        available: v["available"].as_i64().unwrap(),
        images: v["images"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| Media { url: str_of(i, "url"), alt: i.get("alt").and_then(Json::as_str).map(String::from), variants: None, thumbhash: None, width: None })
            .collect(),
        quick_add_variant_id: v.get("quickAddVariantId").and_then(Json::as_str).map(String::from),
        created_at: v.get("createdAt").and_then(Json::as_str).map(String::from),
        ..Default::default()
    }
}

/// Every block of a type in a tree (to key the loaders' results by id).
fn ids_of(item: &Json, kind: &str, out: &mut Vec<String>) {
    if item.get("type").and_then(Json::as_str) == Some(kind) {
        out.push(item.pointer("/props/id").and_then(Json::as_str).unwrap_or("").to_string());
    }
    match item {
        Json::Array(a) => a.iter().for_each(|x| ids_of(x, kind, out)),
        Json::Object(o) => o.values().for_each(|x| ids_of(x, kind, out)),
        _ => {}
    }
}

fn render_case(case: &Json, reviews_app: bool) -> (String, Vec<String>) {
    let product = loaded(&case["product"]);
    let mut chrome = Chrome::default();
    chrome.below.reviews_app = reviews_app;
    let mut ids = vec![];
    ids_of(&case["item"], "KitAddOns", &mut ids);
    for id in ids {
        let items = case["addOns"].as_array().map(|a| a.iter().map(add_on).collect()).unwrap_or_default();
        chrome.below.add_ons.insert(id, Ok(items));
    }
    let mut ids = vec![];
    ids_of(&case["item"], "BlocksProductGrid", &mut ids);
    for id in ids {
        let cards = case["related"].as_array().map(|a| a.iter().map(card).collect()).unwrap_or_default();
        chrome.below.related.insert(id, cards);
    }
    let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: Some(&chrome), product: Some(&product), pricing: None, content: None };
    let mut out = String::new();
    draw(&case["item"], Cx { page: &page, card: None }, &mut out);
    let skips = page.skips.borrow().clone();
    (out, skips)
}

fn check(name: &str) {
    let (case, want) = fixture(name);
    let (got, skips) = render_case(&case, false);
    assert!(skips.is_empty(), "{name}: handed back {skips:?}");
    assert_eq!(norm(&got), norm(&want), "{name}");
}

#[test]
fn tabs_as_on_the_es2_page() {
    check("tabs_es2");
}

#[test]
fn tabs_with_accessories_write_up_and_box() {
    check("tabs_addons");
}

#[test]
fn tabs_every_look() {
    for name in ["tabs_plain", "tabs_underline", "tabs_outline", "tabs_joined", "tabs_one"] {
        check(name);
    }
}

#[test]
fn sticky_bar() {
    for name in ["sticky_es2", "sticky_1337", "sticky_bar", "sticky_plain"] {
        check(name);
    }
}

#[test]
fn empty_size_guide() {
    check("size_empty");
}

#[test]
fn closest_grid() {
    check("related");
}

#[test]
fn hands_back_what_is_not_ported() {
    let (mut case, _) = fixture("sticky_plain");
    case["product"]["fields"] = json!({ "size_guide": { "text": "S | 10 x 5 | 16-17 cm\n", "html": "" }, "size_table": { "text": "Size | Chest\n", "html": "" } });
    case["item"] = json!({ "type": "KitSizeGuide", "props": { "id": "g" } });
    assert_eq!(render_case(&case, false).1, vec!["blocks:KitSizeGuide:sizes"]);
    case["item"] = json!({ "type": "KitSizeTable", "props": { "id": "t" } });
    assert_eq!(render_case(&case, false).1, vec!["blocks:KitSizeTable:rows"]);
    case["item"] = json!({ "type": "KitProductReviews", "props": { "id": "r", "text": "" } });
    assert_eq!(render_case(&case, true).1, vec!["blocks:KitProductReviews:reviews"]);
    // Without the app and without copy: nothing, as React's hint is editor-only.
    assert_eq!(render_case(&case, false), (String::new(), vec![]));
    case["item"] = json!({ "type": "BlocksProductGrid", "props": { "id": "x", "source": "related", "content": [] } });
    assert_eq!(render_case(&case, false).1, vec!["blocks:BlocksProductGrid:related"]);
    case["item"] = json!({ "type": "KitAddOns", "props": { "id": "a" } });
    case["addOns"] = Json::Null;
    let product = loaded(&case["product"]);
    let chrome = Chrome::default();
    let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: Some(&chrome), product: Some(&product), pricing: None, content: None };
    draw(&case["item"], Cx { page: &page, card: None }, &mut String::new());
    assert_eq!(page.skips.borrow().clone(), vec!["blocks:KitAddOns:not-loaded"]);
}

#[test]
fn script_has_the_page_data() {
    let (case, _) = fixture("tabs_addons");
    let product = loaded(&case["product"]);
    let mut data = Data::default();
    data.add_ons.insert("KitAddOns-wm-tabs-1".into(), Ok(case["addOns"].as_array().unwrap().iter().map(add_on).collect()));
    let sticky = json!({ "type": "StickyAtc", "props": { "id": "s" } });
    let items = vec![case["item"].clone(), sticky];
    let js = script_body(&[&items], &product, &data, None);
    assert!(js.starts_with("(function () {"));
    assert!(js.contains("\"input\":\"_R_kitaddonswmtabs122222222222242228222222222222222_\""), "{js}");
    assert!(js.contains("\"sticky\":{\"add\":\"Add to cart\""));
    assert!(!js.contains("__DATA__") && !js.contains("<tape>"));
    assert_eq!(script_body(&[&[]], &product, &Data::default(), None), "");
}
