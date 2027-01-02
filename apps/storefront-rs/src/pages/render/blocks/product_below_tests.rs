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

/// The write-up over descriptions whose text runs meet (`testdata/product_write_up_cases.json`,
/// from `tools/page_parity/gen_blocks_write_up.tsx`): React's `<!-- -->` between bare runs, around
/// formats, links, lists, tables, code and lost nodes, on the `tabs_addons` fixture's product.
#[test]
fn write_up_with_text_runs_matches_react() {
    let path = format!("{}/src/pages/render/blocks/testdata/product_write_up_cases.json", env!("CARGO_MANIFEST_DIR"));
    let cases: Vec<Json> = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert!(cases.len() >= 20);
    let (mut case, _) = fixture("tabs_addons");
    let mut bad = vec![];
    for c in &cases {
        let name = c["name"].as_str().unwrap();
        case["product"]["description"] = c["description"].clone();
        case["product"]["fields"] = json!({ "package_contents": { "text": c["contents"], "html": "" } });
        case["item"] = json!({ "type": "KitProductWriteUp", "props": { "id": "KitProductWriteUp-t", "contents": true } });
        let (got, skips) = render_case(&case, false);
        if !skips.is_empty() {
            bad.push(format!("{name}: handed back {skips:?}"));
        } else if got != c["html"].as_str().unwrap() {
            bad.push(format!("{name}:\n got: {got}\nwant: {}", c["html"].as_str().unwrap()));
        }
    }
    assert!(bad.is_empty(), "{} of {} differ:\n{}", bad.len(), cases.len(), bad.join("\n\n"));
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
    // The app on but its data not loaded.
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

/// Accessories that sell on pre-order (`testdata/product_below_addons_preorder.json`, from
/// `tools/page_parity/gen_blocks_addons_preorder.ts`): each variant's `purchasable` as
/// `accessoriesFor` works it out, which items it keeps, and React's `KitAddOns` over them.
#[test]
fn accessories_on_pre_order() {
    use super::super::card_data::{campaign_from, Own, Variant};
    use super::super::product_below_data::add_on_variant;
    use super::super::product_below_parts::add_ons_html;
    let path = format!("{}/src/pages/render/blocks/testdata/product_below_addons_preorder.json", env!("CARGO_MANIFEST_DIR"));
    let cases: Json = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    let cases = cases.as_array().unwrap();
    assert_eq!(cases.len(), 6);
    for case in cases {
        let name = str_of(case, "name");
        let mut all = vec![];
        for p in case["products"].as_array().unwrap() {
            let own = Own {
                enabled: p["preorderEnabled"] == Json::Bool(true),
                limit: p["preorderLimit"].as_i64(),
                button: str_of(p, "preorderButtonLabel"),
                keeps: p["preorderOwn"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()).collect(),
            };
            let campaign = p.get("campaign").filter(|c| !c.is_null()).and_then(|c| {
                let channels: Vec<String> = c["channels"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
                campaign_from(&str_of(c, "status"), &channels, c["limit"].as_i64(), c.get("content"))
            });
            let launched = p["launchAt"].as_str().is_none_or(|t| chrono::Utc::now() >= t.parse::<chrono::DateTime<chrono::Utc>>().unwrap());
            let variants = p["variants"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| {
                    let stock = Variant {
                        id: str_of(v, "id"),
                        price: paise(v, "pricePaise"),
                        mrp: paise(v, "mrpPaise"),
                        on_hand: v["onHand"].as_i64(),
                        reserved: v["reserved"].as_i64(),
                        track: v["trackInventory"] == Json::Bool(true),
                        over: v.get("preorderOverride").filter(|o| !o.is_null()).cloned(),
                    };
                    add_on_variant(&own, campaign.as_ref(), &stock, str_of(v, "title"), p["soldHere"] == Json::Bool(true), launched)
                })
                .collect();
            all.push(AddOn { id: str_of(p, "id"), title: str_of(p, "title"), image: None, variants });
        }
        let got: Vec<Vec<bool>> = all.iter().map(|i| i.variants.iter().map(|v| v.purchasable).collect()).collect();
        let want: Vec<Vec<bool>> = serde_json::from_value(case["purchasable"].clone()).unwrap();
        assert_eq!(got, want, "{name}: purchasable");
        // `if (!product?.variants.some((v) => v.purchasable)) continue`.
        let items: Vec<AddOn> = all.into_iter().filter(|i| i.variants.iter().any(|v| v.purchasable)).collect();
        let kept: Vec<String> = items.iter().map(|i| i.id.clone()).collect();
        let want: Vec<String> = serde_json::from_value(case["kept"].clone()).unwrap();
        assert_eq!(kept, want, "{name}: kept");
        let mut html = String::new();
        add_ons_html("KitAddOns-preorder", "Complete your setup", &items, None, None, &mut html);
        assert_eq!(norm(&html), norm(case["html"].as_str().unwrap()), "{name}: html");
    }
}

fn reviews_cases() -> Vec<Json> {
    let text = include_str!("testdata/product_below_reviews.json");
    serde_json::from_str::<Json>(text).unwrap().as_array().unwrap().clone()
}

fn widget_of(c: &Json) -> crate::pages::render::main_product::reviews_widget::Widget {
    serde_json::from_value(c["widget"].clone()).unwrap()
}

/// React's `KitProductReviews` over the Reviews app's widget data, byte for byte
/// (`tools/page_parity/gen_blocks_reviews.tsx`).
#[test]
fn reviews_widget_as_react_draws_it() {
    let (base, _) = fixture("sticky_plain");
    let mut bad = vec![];
    let cases = reviews_cases();
    assert_eq!(cases.len(), 10);
    for c in &cases {
        let product = loaded(&base["product"]);
        let mut chrome = Chrome::default();
        chrome.below.reviews_app = true;
        chrome.below.reviews = Some(Ok(widget_of(c)));
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: Some(&chrome), product: Some(&product), pricing: None, content: None };
        let mut got = String::new();
        // Saved copy is not said while the app is on.
        draw(&json!({ "type": "KitProductReviews", "props": { "id": "r", "text": "<p>Old copy</p>" } }), Cx { page: &page, card: None }, &mut got);
        assert!(page.skips.borrow().is_empty(), "{}: {:?}", c["name"], page.skips.borrow());
        let want = c["html"].as_str().unwrap();
        if got != want {
            let at = got.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(got.len().min(want.len()));
            let from = at.saturating_sub(60);
            bad.push(format!("{}\n rust:  {}\n react: {}", c["name"], got.get(from..(at + 120).min(got.len())).unwrap_or(""), want.get(from..(at + 120).min(want.len())).unwrap_or("")));
        }
    }
    assert!(bad.is_empty(), "{} differ:\n{}", bad.len(), bad.join("\n\n"));
}

#[test]
fn reviews_hand_back_with_a_reason() {
    let (case, _) = fixture("sticky_plain");
    let product = loaded(&case["product"]);
    let mut chrome = Chrome::default();
    chrome.below.reviews_app = true;
    chrome.below.reviews = Some(Err("KitProductReviews:link"));
    let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: Some(&chrome), product: Some(&product), pricing: None, content: None };
    let mut out = String::new();
    draw(&json!({ "type": "KitProductReviews", "props": { "id": "r" } }), Cx { page: &page, card: None }, &mut out);
    assert_eq!(out, "");
    assert_eq!(page.skips.borrow().clone(), vec!["blocks:KitProductReviews:link"]);
}

/// Every card a chip or "Show more" adds is the same bytes React draws for it.
#[test]
fn reviews_script_has_every_card() {
    let cases = reviews_cases();
    let many = cases.iter().find(|c| c["name"] == "many pages").unwrap();
    let w = widget_of(many);
    let d = super::super::product_reviews::script_data(&w);
    let cards = d["cards"].as_array().unwrap();
    assert_eq!(cards.len(), 14);
    let html = many["html"].as_str().unwrap();
    for (i, c) in cards.iter().enumerate() {
        assert_eq!(html.contains(c["html"].as_str().unwrap()), i < 6, "card {i}");
    }
    assert_eq!(d["chips"], json!(["all", "five", "four", "low"]));
    let photos = cases.iter().find(|c| c["name"] == "photos").unwrap();
    let d = super::super::product_reviews::script_data(&widget_of(photos));
    assert_eq!(d["chips"], json!(["all", "photos", "five", "four", "low"]));
    assert_eq!(d["cards"][0]["photos"], json!(true));
    let off = cases.iter().find(|c| c["name"] == "photos off").unwrap();
    assert_eq!(super::super::product_reviews::script_data(&widget_of(off))["chips"], json!(["all", "five", "four", "low"]));
    // The page script: filled and closed against `</script>`.
    let mut chrome = Chrome::default();
    chrome.below.reviews_app = true;
    let mut esc = widget_of(cases.iter().find(|c| c["name"] == "escaping").unwrap());
    esc.reviews[0].body = "</script><script>alert(1)</script>".into();
    chrome.below.reviews = Some(Ok(esc));
    let (base, _) = fixture("sticky_plain");
    let product = loaded(&base["product"]);
    let item = json!({ "type": "KitProductReviews", "props": { "id": "r" } });
    let body = script_body(&[std::slice::from_ref(&item)], &product, &chrome.below, None);
    assert!(body.starts_with("(function () {"), "{}", &body[..80.min(body.len())]);
    assert!(!body.contains("__DATA__") && !body.contains("</script"));
    // No Reviews block, no script.
    assert_eq!(script_body(&[&[]], &product, &chrome.below, None), "");
}
