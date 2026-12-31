//! The kit Product block's scope, hand-backs and script data. Its HTML is checked against React
//! in `home_tests.rs` (`kp-*` and the home page cases of `testdata/home_cases.json`).
use super::super::content::Content;
use super::super::{draw, Cx, Page};
use super::*;
use std::cell::RefCell;

fn product() -> Json {
    let img = |n: u32| json!({ "url": format!("/m/p{n}.jpg"), "alt": null, "contentType": "image/jpeg", "variants": null, "width": null });
    json!({
        "id": "prod-1", "handle": "pad", "title": "Pad & co", "vendor": null, "productType": null,
        "images": [img(1), img(2), img(3)],
        "options": [{ "id": "o1", "name": "Colour", "values": [{ "id": "black", "value": "Black" }, { "id": "white", "value": "White" }] }],
        "variants": [
            { "id": "v1", "title": "Black", "pricePaise": 100000, "mrpPaise": null, "available": 0, "purchasable": false, "optionValueIds": ["black"], "imageUrl": null, "imageUrls": [], "preorder": false },
            { "id": "v2", "title": "White", "pricePaise": 120000, "mrpPaise": 150000, "available": 3, "purchasable": true, "optionValueIds": ["white"], "imageUrl": "/m/p3.jpg", "imageUrls": ["/m/p3.jpg", "/m/p2.jpg"], "preorder": false }
        ],
        "fields": {}
    })
}

fn item() -> Json {
    json!({ "type": "KitProduct", "props": { "id": "kp", "productHandle": "pad", "resolved": { "handle": "pad" }, "content": [
        { "type": "BlocksProductGallery", "props": { "id": "g", "framed": true } },
        { "type": "BlocksVariantPicker", "props": { "id": "v", "look": "swatches", "fine": true } },
        { "type": "BlocksProductPrice", "props": { "id": "p" } },
        { "type": "BlocksBuyButtons", "props": { "id": "b", "addStyle": "raised", "showNotify": true } },
        { "type": "BlocksProductShare", "props": { "id": "s" } },
        { "type": "KitProductLink", "props": { "id": "l" } }
    ] } })
}

fn content(notify: bool) -> Content {
    let mut c = Content::default();
    c.chosen.insert("kp".into(), super::super::home_tests::chosen(&product()));
    c.notify_app = notify;
    c
}

fn render(item: &Json, c: &Content) -> (String, Vec<String>) {
    let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: Some(c) };
    let mut out = String::new();
    draw(item, Cx { page: &page, card: None }, &mut out);
    let skips = page.skips.borrow().clone();
    (out, skips)
}

#[test]
fn draws_in_the_products_scope() {
    let (out, skips) = render(&item(), &content(false));
    assert!(skips.is_empty(), "{skips:?}");
    assert!(out.starts_with("<div data-block-id=\"kp\" data-slot=\"kit-product\" class=\"min-w-0\">"));
    // The first variant that can be bought (White), its pictures first, its link to the product.
    assert!(out.contains("aria-label=\"White\" aria-pressed=\"true\""));
    assert!(out.contains("href=\"/products/pad\""));
    assert!(out.contains("data-slot=\"share\""));
    // Outside the block the pieces have no product.
    let (alone, skips) = render(&json!({ "type": "KitProductLink", "props": { "id": "x" } }), &content(false));
    assert_eq!((alone.as_str(), skips.len()), ("", 0));
}

#[test]
fn hands_back_what_it_cannot_draw() {
    // The Back in stock app's form in place of sold out buttons.
    assert_eq!(render(&item(), &content(true)).1, vec!["blocks:BlocksBuyButtons:notify"]);
    // Looks with their own page script.
    let mut it = item();
    it["props"]["content"] = json!([{ "type": "BlocksVariantPicker", "props": { "id": "u", "look": "soft" } }, { "type": "BlocksProductGallery", "props": { "id": "g", "lit": true } }]);
    assert_eq!(render(&it, &content(false)).1, vec!["blocks:KitProduct:BlocksVariantPicker", "blocks:KitProduct:BlocksProductGallery"]);
    // Found but not loaded.
    assert_eq!(render(&item(), &Content::default()).1, vec!["blocks:KitProduct:product"]);
}

#[test]
fn notify_app_with_every_variant_in_stock_draws_the_buttons() {
    // React's `signup` needs a variant that is "Sold out": with both variants purchasable the
    // app being installed changes nothing, so the page is the same bytes as without the app.
    let mut p = product();
    p["variants"][0]["purchasable"] = json!(true);
    p["variants"][0]["available"] = json!(2);
    let with = |notify: bool| {
        let mut c = Content::default();
        c.chosen.insert("kp".into(), super::super::home_tests::chosen(&p));
        c.notify_app = notify;
        c
    };
    let (on, skips) = render(&item(), &with(true));
    assert!(skips.is_empty(), "{skips:?}");
    let (off, _) = render(&item(), &with(false));
    assert_eq!(on, off);
    assert!(on.contains("data-slot=\"buy-buttons\""));
    // Without `showNotify` the sold out variant does not hand back either.
    let mut no_form = item();
    no_form["props"]["content"][3]["props"]["showNotify"] = json!(false);
    assert!(render(&no_form, &content(true)).1.is_empty());
}

#[test]
fn script_carries_each_variant() {
    let items = vec![item()];
    let body = script_body(&[&items], &content(false));
    assert!(body.starts_with("(function () {"));
    assert!(!body.to_lowercase().contains("</script"));
    let data: Json = serde_json::from_str(body.split("var D = ").nth(1).unwrap().split(", S = D.s").next().unwrap()).unwrap();
    let k = &data["k"]["kp"];
    assert_eq!(k["f"], 1);
    assert_eq!(k["v"].as_array().unwrap().len(), 2);
    // The sold out Black has its own buttons and price; both have a picker and a gallery.
    let p = |i: usize| k["v"][i]["p"].as_array().unwrap().clone();
    assert_ne!(p(0)[2], p(1)[2]);
    assert_ne!(p(0)[0], p(1)[0]);
    assert!(p(0)[1].as_i64().unwrap() >= 0 && p(0)[3].as_i64().unwrap() >= 0);
    assert_eq!(k["v"][0]["b"], true);
    assert_eq!(script_body(&[&[]], &content(false)), "");
}
