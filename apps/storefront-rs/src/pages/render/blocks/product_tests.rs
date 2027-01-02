//! Exact-HTML tests of the product buy box blocks against React's server render
//! (`testdata/product_buy_*.html`, each starting with `<!--CASE {...}-->`: the block tree, the
//! product and the page data). `page_*` render the store's own product template's
//! `BlocksMainProduct`; `looks*` a made-up tree with the other looks. React's `useId` ids
//! (`_R_…_`) are compared as one (none appear today).
use super::super::{draw, Cx, Page};
use super::*;
use crate::pages::render::main_product::load::Loaded;
use crate::pages::render::main_product::{Input, Settings};
use std::cell::RefCell;

fn fixture(name: &str) -> (Json, String) {
    let path = format!("{}/src/pages/render/blocks/testdata/product_buy_{name}.html", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|_| panic!("{path}"));
    let (head, html) = text.split_once("-->\n").unwrap();
    let case: Json = serde_json::from_str(head.strip_prefix("<!--CASE ").unwrap()).unwrap();
    (case, html.trim_end().to_string())
}

fn norm(s: &str) -> String {
    regex::Regex::new(r"_R_[0-9a-z]+_").unwrap().replace_all(s, "_R_ID_").into_owned()
}

fn loaded(c: &Json) -> Loaded {
    let defaults: Json = serde_json::from_str(include_str!("../generated/main-product-defaults.json")).unwrap();
    let settings: Settings = serde_json::from_value(defaults["defaults"].clone()).unwrap();
    let product = serde_json::from_value(c["product"].clone()).expect("product");
    let rating = c["rating"].as_array().map(|r| (r[0].as_f64().unwrap(), r[1].as_i64().unwrap()));
    Loaded {
        visit: None,
        input: Input {
            product,
            settings,
            upi_discount: serde_json::from_value(c["upi"].clone()).expect("upi"),
            money_format: None,
            policy_panels: serde_json::from_value(c["panels"].clone()).expect("panels"),
            launch: None,
            preorder: serde_json::from_value(c["preorder"].clone()).expect("preorder"),
            pricing: None,
            not_sold_here: c["notSoldHere"] == Json::Bool(true),
        },
        rating,
        reviews: vec![],
        product_id: uuid::Uuid::default(),
        description: String::new(),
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

fn render(item: &Json, l: &Loaded) -> (String, Vec<String>) {
    let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: Some(l), pricing: None, content: None };
    let mut out = String::new();
    draw(item, Cx { page: &page, card: None }, &mut out);
    let skips = page.skips.borrow().clone();
    (out, skips)
}

/// Where two strings first differ, with some context.
fn diff(got: &str, want: &str) -> String {
    let at = got.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(got.len().min(want.len()));
    let from = at.saturating_sub(160);
    let cut = |s: &str| {
        let mut a = from.min(s.len());
        while !s.is_char_boundary(a) {
            a -= 1;
        }
        let mut b = (at + 160).min(s.len());
        while !s.is_char_boundary(b) {
            b += 1;
        }
        s[a..b].to_string()
    };
    format!("at byte {at}\n got: {}\nwant: {}", cut(got), cut(want))
}

const CASES: [&str; 7] = ["page_multi", "page_soldout", "page_preorder", "page_unpriced", "page_notsold", "looks", "looks_novariant"];

#[test]
fn matches_react() {
    let mut bad = vec![];
    for name in CASES {
        let (case, want) = fixture(name);
        let l = loaded(&case);
        let (got, skips) = render(&case["item"], &l);
        if !skips.is_empty() {
            bad.push(format!("{name}: skips {skips:?}"));
        }
        if norm(&got) != norm(&want) {
            bad.push(format!("{name}: {}", diff(&norm(&got), &norm(&want))));
        }
    }
    assert!(bad.is_empty(), "\n{}", bad.join("\n\n"));
}

#[test]
fn hands_back_what_is_not_ported() {
    let (case, _) = fixture("page_multi");
    let l = loaded(&case);
    let leaf = |kind: &str, props: Json| json!({ "type": "BlocksMainProduct", "props": { "id": "m", "content": [{ "type": kind, "props": props }] } });
    let skips = |item: Json, l: &Loaded| render(&item, l).1;
    // The swipe-row gallery, the other pickers and the compact buttons draw (`page_cases_match_react`).
    for item in [
        leaf("BlocksProductGallery", json!({ "id": "g" })),
        leaf("BlocksVariantPicker", json!({ "id": "v", "look": "pills" })),
        leaf("BlocksBuyButtons", json!({ "id": "b" })),
    ] {
        let (out, skips) = render(&item, &l);
        assert!(skips.is_empty() && out.len() > 200, "{skips:?}");
    }
    // Lexical JSON (the retired field) draws (`lexical_cases_match_react`) unless the TS would
    // throw on it; other JSON-looking text is text.
    let lexical = r#"{"root":{"type":"root","children":[]}}"#;
    assert!(skips(leaf("KitProductFolds", json!({ "id": "f", "rows": [{ "title": "A", "field": "", "text": lexical }] })), &l).is_empty());
    let throws = r#"{"root":{"type":"root","children":[null]}}"#;
    assert_eq!(skips(leaf("KitProductFolds", json!({ "id": "f", "rows": [{ "title": "A", "field": "", "text": throws }] })), &l), vec!["blocks:KitProductFolds:richtext"]);
    assert!(skips(leaf("KitProductFolds", json!({ "id": "f", "rows": [{ "title": "A", "field": "", "text": "{\"root\":{}}" }] })), &l).is_empty());
    // Off a product page the section draws nothing.
    let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: None };
    let mut out = String::new();
    draw(&leaf("BlocksProductTitle", json!({ "id": "t" })), Cx { page: &page, card: None }, &mut out);
    assert_eq!(out, "");
}

#[test]
fn script_carries_each_variant() {
    let (case, _) = fixture("page_multi");
    let l = loaded(&case);
    let items = vec![case["item"].clone()];
    let body = script_body(&[&items], &l, &Data::default(), None);
    assert!(body.starts_with("(function () {"));
    assert!(!body.to_lowercase().contains("</script"), "no closing script tag inside the script");
    let data: Json = serde_json::from_str(body.split("var D = ").nth(1).unwrap().split(";\n").next().unwrap()).unwrap();
    let v = data["v"].as_array().unwrap();
    assert_eq!(v.len(), 3);
    // The page opens on the first variant that can be bought (Black, the second).
    assert_eq!(data["f"], 1);
    assert_eq!(v[1]["id"], "var-black");
    // Every part on the page is drawn for every variant (the template has no stock note and no
    // EMI strip without the app: -1);
    // the sold-out White has its own buttons.
    assert!(v.iter().all(|x| x["p"].as_array().unwrap().iter().enumerate().all(|(k, i)| (i.as_i64().unwrap() >= 0) == (k != 3 && k != 8 && k != 9))));
    assert_ne!(v[0]["p"][4], v[1]["p"][4]);
    // The black variant's own pictures come first: another gallery.
    assert_ne!(v[1]["p"][7], v[2]["p"][7]);
    let none = script_body(&[&[]], &l, &Data::default(), None);
    assert_eq!(none, "");
}

/// The Cart drawer opens at the press (owner, 31 Dec 2026): both Add to cart buttons (full and
/// compact) announce the line before their request and take it back on a refusal, and the data
/// carries the names the line needs.
#[test]
fn add_to_cart_announces_the_line_at_the_press() {
    let (case, _) = fixture("page_multi");
    let l = loaded(&case);
    let items = vec![case["item"].clone()];
    let body = script_body(&[&items], &l, &Data::default(), None);
    let data: Json = serde_json::from_str(body.split("var D = ").nth(1).unwrap().split(";\n").next().unwrap()).unwrap();
    assert_eq!(data["t"], l.input.product.title.as_str());
    assert_eq!(data["h"], l.input.product.handle.as_str());
    let v = data["v"].as_array().unwrap();
    assert!(v.iter().zip(&l.input.product.variants).all(|(d, p)| d["n"] == p.title.as_str()));
    // Full buttons (`add`) and compact (`kput`): adding, then the request, then failed or added.
    for (start, end) in [("function add(btn)", "function buyNow("), ("function kput(btn)", "function kbuy(")] {
        let f = body.split(start).nth(1).unwrap().split(end).next().unwrap();
        let at = |needle: &str| f.find(needle).unwrap_or_else(|| panic!("{start}: {needle}"));
        assert!(at("'commerce:cart-adding'") < at("post('/theme-actions/cart-add'"), "{start}: announced before the request");
        assert!(at("'/theme-actions/cart-add'") < at("'commerce:cart-add-failed'"), "{start}");
        assert!(at("'commerce:cart-add-failed'") < at("'commerce:cart-added'"), "{start}");
    }
    // The picture and price are read from the page (no new markup hooks).
    assert!(body.contains("function adding(n, breaks)") && body.contains("'.price__current'") && body.contains(".product-gallery__slide.is-active img"));
    // A product with one variant sends no variant name.
    let mut one = loaded(&case);
    one.input.product.variants.truncate(1);
    let body = script_body(&[&items], &one, &Data::default(), None);
    let data: Json = serde_json::from_str(body.split("var D = ").nth(1).unwrap().split(";\n").next().unwrap()).unwrap();
    assert!(data["v"][0]["n"].is_null());
}

#[test]
fn share_and_pieces_draw_as_inside_a_product_block() {
    // React draws the same `BlocksPdpShare`, `KitProductPicture` and `KitProductLink` in the
    // page's product scope and in a Product block's; the Product block's are compared with React
    // in `home_tests` (`kp-*`).
    let (case, _) = fixture("page_multi");
    let l = loaded(&case);
    let leaves = [
        json!({ "type": "BlocksProductShare", "props": { "id": "sh" } }),
        json!({ "type": "BlocksProductShare", "props": { "id": "sh", "label": "Tell <friends>", "plain": true, "padding": { "top": 8, "bottom": 0, "left": 0, "right": 0 } } }),
        json!({ "type": "KitProductPicture", "props": { "id": "pp" } }),
        json!({ "type": "KitProductPicture", "props": { "id": "pp", "ratio": "wide", "ground": false, "second": false } }),
        json!({ "type": "KitProductLink", "props": { "id": "pl", "variant": "raised", "phoneFull": true } }),
    ];
    for leaf in leaves {
        let (page, skips) = render(&json!({ "type": "BlocksMainProduct", "props": { "id": "m", "content": [leaf.clone()] } }), &l);
        assert!(skips.is_empty(), "{skips:?}");
        let mut content = super::super::content::Content::default();
        content.chosen.insert("k".into(), loaded(&case));
        let kit_page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: Some(&content) };
        let mut kit = String::new();
        let item = json!({ "type": "KitProduct", "props": { "id": "k", "productHandle": "x", "resolved": { "handle": "x" }, "content": [leaf] } });
        draw(&item, Cx { page: &kit_page, card: None }, &mut kit);
        let open = format!("class=\"{}\">", super::super::html::esc(super::super::product_kit::KIT_SLOT));
        let inner = kit.split_once(&open).unwrap().1.strip_suffix("</div></div>").unwrap();
        assert!(inner.len() > 40, "{inner}");
        assert!(page.contains(inner), "page: {page}\nkit: {inner}");
    }
    // The page script gives the links their address.
    let items = vec![json!({ "type": "BlocksMainProduct", "props": { "id": "m", "content": [{ "type": "BlocksProductShare", "props": { "id": "sh" } }] } })];
    let body = script_body(&[&items], &l, &Data::default(), None);
    assert!(body.contains("\"share\":{\"h\":"));
    assert!(body.contains("'Link copied'"));
    // The Product picture follows the picked variant (part 9).
    let items = vec![json!({ "type": "BlocksMainProduct", "props": { "id": "m", "content": [{ "type": "KitProductPicture", "props": { "id": "pp" } }] } })];
    let body = script_body(&[&items], &l, &Data::default(), None);
    let data: Json = serde_json::from_str(body.split("var D = ").nth(1).unwrap().split(";\n").next().unwrap()).unwrap();
    assert!(data["v"].as_array().unwrap().iter().all(|v| v["p"][9].as_i64().unwrap() >= 0));
    // Outside the section (no product scope) the pieces draw nothing.
    let (out, skips) = render(&json!({ "type": "KitProductPicture", "props": { "id": "pp" } }), &l);
    assert_eq!((out.as_str(), skips.len()), ("", 0));
}

/// React's server render of product page trees (`testdata/product_page_cases.json`, from
/// `tools/page_parity/gen_blocks_product.tsx`) over the fixtures' product data: the swipe-row
/// galleries, the button / dropdown / swatch pickers, the compact buttons, the lit stacked
/// gallery, and the kit rows and trail outside the section and inside a Product block on a product
/// page. Every case is drawn equal or handed back on purpose (listed).
#[test]
fn page_cases_match_react() {
    let (equal, handed, bad, total) = run_page_cases("product_page_cases.json");
    println!("product page cases: {equal} of {total} equal, {} handed back:\n{}", handed.len(), handed.join("\n"));
    assert!(bad.is_empty(), "{} of {total} differ:\n{}", bad.len(), bad.join("\n\n"));
}

/// Folds rows and the UPI sheet over copy saved by the retired Lexical field, as a JSON string
/// and as an object (`testdata/product_lexical_cases.json`, from
/// `tools/page_parity/gen_blocks_lexical.tsx`): paragraphs, formats, headings, lists, links
/// (unsafe ones dropped), quote, rule, images, YouTube, table, code, collapsible, unicode.
/// Every case draws in Rust, byte-equal.
#[test]
fn lexical_cases_match_react() {
    let (equal, handed, bad, total) = run_page_cases("product_lexical_cases.json");
    assert!(handed.is_empty(), "{handed:?}");
    assert!(bad.is_empty(), "{} of {total} differ:\n{}", bad.len(), bad.join("\n\n"));
    assert!(equal >= 43, "{equal}");
}

/// Draws each `{ name, base, item, html }` case of a `testdata` file on its fixture's product:
/// (equal, handed back, differing, total).
fn run_page_cases(file: &str) -> (usize, Vec<String>, Vec<String>, usize) {
    let path = format!("{}/src/pages/render/blocks/testdata/{file}", env!("CARGO_MANIFEST_DIR"));
    let cases: Vec<Json> = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    let (mut equal, mut handed, mut bad) = (0, vec![], vec![]);
    for c in &cases {
        let name = c["name"].as_str().unwrap();
        let (head, fixture_html) = fixture(c["base"].as_str().unwrap());
        // The generator's re-draw of each fixture is the fixture itself.
        if name.starts_with("fixture-") {
            assert_eq!(c["html"].as_str().unwrap(), fixture_html, "{name}: the generator no longer draws the fixture");
        }
        let l = loaded(&head);
        let mut content = super::super::content::Content::default();
        content.chosen.insert("kp-t".into(), loaded(&head));
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: Some(&l), pricing: None, content: Some(&content) };
        // A Product block sells the fixture's product (the generator's `resolved`).
        let mut item = c["item"].clone();
        if item["type"] == "KitProduct" {
            item["props"]["resolved"] = json!({ "handle": "x" });
        }
        let mut got = String::new();
        draw(&item, Cx { page: &page, card: None }, &mut got);
        let skips = page.skips.borrow().clone();
        if !skips.is_empty() {
            handed.push(format!("{name}: {skips:?}"));
            continue;
        }
        let want = c["html"].as_str().unwrap();
        if norm(&got) == norm(want) {
            equal += 1;
        } else {
            bad.push(format!("{name}: {}", diff(&norm(&got), &norm(want))));
        }
    }
    (equal, handed, bad, cases.len())
}

/// With `PDP_DOM_OUT=<dir>`: writes a product section in the other looks (framed gallery, button
/// and dropdown pickers, compact buttons) and its page script, for a DOM click-through outside
/// cargo (happy-dom). Writes nothing otherwise.
#[test]
fn dump_other_looks_for_a_dom_check() {
    let Ok(dir) = std::env::var("PDP_DOM_OUT") else { return };
    let (case, _) = fixture("page_multi");
    let l = loaded(&case);
    let leaf = |t: &str, p: Json| json!({ "type": t, "props": p });
    for (name, look) in [("buttons", "buttons"), ("dropdown", "dropdown")] {
        let item = json!({ "type": "BlocksMainProduct", "props": { "id": "m", "content": [
            leaf("BlocksProductGallery", json!({ "id": "g", "framed": true })),
            leaf("BlocksProductPrice", json!({ "id": "p" })),
            leaf("BlocksVariantPicker", json!({ "id": "v", "look": look })),
            leaf("BlocksBuyButtons", json!({ "id": "b", "addStyle": "dark" })),
        ] } });
        let (html, skips) = render(&item, &l);
        assert!(skips.is_empty(), "{skips:?}");
        let body = script_body(&[&[item]], &l, &Data::default(), None);
        std::fs::write(format!("{dir}/{name}.html"), html).unwrap();
        std::fs::write(format!("{dir}/{name}.js"), body).unwrap();
    }
}

/// A case's `NotifyWidget` (as `notifyWidgetOf` gives it) as the Rust widget.
fn notify_of(w: &Json) -> crate::pages::render::main_product::notify::Notify {
    use crate::pages::render::main_product::notify::{widget_of, Notify, Settings};
    let t = |k: &str| w[k].as_str().unwrap().to_string();
    let s = Settings {
        enabled: true,
        whatsapp_enabled: false,
        ask_phone: true,
        button_text: t("buttonText"),
        button_style: t("buttonStyle"),
        button_background: t("buttonBackground"),
        button_text_color: t("buttonTextColor"),
        button_radius: t("buttonRadius"),
        display: t("display"),
        popup_heading: t("popupHeading"),
        popup_description: t("popupDescription"),
        email_placeholder: t("emailPlaceholder"),
        email_error: t("emailError"),
        submit_text: t("submitText"),
        disclaimer: t("disclaimer"),
        success_heading: t("successHeading"),
        success_message: t("successMessage"),
        newsletter: if w["newsletter"] == Json::Bool(true) { "ask".into() } else { "off".into() },
        newsletter_text: t("newsletterText"),
        newsletter_prechecked: w["newsletterPrechecked"] == Json::Bool(true),
        show_on: "all".into(),
        collection_ids: vec![],
        product_ids: vec![],
    };
    Notify { whatsapp: false, widget: widget_of(&s) }
}

/// Back in stock's sign-up in the full buy buttons against React's server render with the
/// storefront's real `NotifyMeForm` (`testdata/product_notify_cases.json`, from
/// `tools/page_parity/gen_blocks_notify.tsx`): a sold-out product gets the pop-up's button and
/// dialog (theme or custom colours) or the inline form, with the "Leave your details" words; a
/// product whose shown variant is in stock draws exactly what it draws without the app.
#[test]
fn notify_cases_match_react() {
    let path = format!("{}/src/pages/render/blocks/testdata/product_notify_cases.json", env!("CARGO_MANIFEST_DIR"));
    let cases: Vec<Json> = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert!(cases.len() >= 6);
    let mut bad = vec![];
    for c in &cases {
        let name = c["name"].as_str().unwrap();
        let (head, plain) = fixture(c["base"].as_str().unwrap());
        let mut l = loaded(&head);
        l.notify = Some(notify_of(&c["widget"]));
        let (got, skips) = render(&head["item"], &l);
        assert!(skips.is_empty(), "{name}: {skips:?}");
        // React adds its form-replay script (`addEventListener("submit", …)`, which hands a
        // submit made before hydration to React) after the first form with a function action;
        // the page without React has its own submit handler (`product_script.rs`) instead.
        let html = c["html"].as_str().unwrap();
        let want = html.split("<script>addEventListener(\"submit\"").next().unwrap();
        if want.len() != html.len() {
            assert!(html.ends_with("</script>") && !html[want.len()..].contains("</section>"), "{name}: React's script is not last");
        }
        if norm(&got) != norm(want) {
            bad.push(format!("{name}: {}", diff(&norm(&got), &norm(want))));
        }
        // In stock on arrival: nothing of the app in the page.
        if name.starts_with("multi-") {
            assert_eq!(norm(&got), norm(&plain), "{name}: an in-stock page changed");
            assert!(!got.contains("notify-me-email-"));
        } else {
            assert!(got.contains("notify-me-email-var-1"), "{name}");
        }
    }
    assert!(bad.is_empty(), "\n{}", bad.join("\n\n"));
}

/// Picking a variant: each sold-out variant's buttons part carries its own form (its id, the
/// "Product - Variant" line), the in-stock ones none, and the script gets the sign-up words.
#[test]
fn script_carries_the_notify_form_per_variant() {
    let (case, _) = fixture("page_multi");
    let mut l = loaded(&case);
    let cases: Vec<Json> = serde_json::from_str(&std::fs::read_to_string(format!("{}/src/pages/render/blocks/testdata/product_notify_cases.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    l.notify = Some(notify_of(&cases[0]["widget"]));
    let items = vec![case["item"].clone()];
    let body = script_body(&[&items], &l, &Data::default(), None);
    let data: Json = serde_json::from_str(body.split("var D = ").nth(1).unwrap().split(";\n").next().unwrap()).unwrap();
    let table = data["s"].as_array().unwrap();
    let buy = |i: usize| table[data["v"][i]["p"][4].as_u64().unwrap() as usize].as_str().unwrap().to_string();
    let white = buy(0);
    assert_eq!(data["v"][0]["id"], "var-white");
    assert!(white.contains("<input id=\"notify-me-email-var-white\""), "{white}");
    assert!(white.contains(" - var-white becomes available?"), "{white}");
    assert!(white.contains("This option is gone. Leave your details and we&#x27;ll let you know when it&#x27;s back."));
    assert!(!buy(1).contains("notify-me") && !buy(2).contains("notify-me"));
    assert_eq!(data["nt"]["e"], "Enter a valid email address");
    assert_eq!(data["nt"]["h"], "Thank you!");
    assert!(body.contains("'/theme-actions/island-notify'"));
    // Without the app: no words, no form.
    l.notify = None;
    let plain = script_body(&[&items], &l, &Data::default(), None);
    let data: Json = serde_json::from_str(plain.split("var D = ").nth(1).unwrap().split(";\n").next().unwrap()).unwrap();
    assert!(data["s"].as_array().unwrap().iter().all(|h| !h.as_str().unwrap().contains("notify-me-email-")));
    assert!(data["nt"].is_null());
}

/// With `NOTIFY_DOM_OUT=<dir>`: writes the multi-variant product section with Back in stock's
/// pop-up and its page script, for a DOM click-through outside cargo (happy-dom). Writes nothing
/// otherwise.
#[test]
fn dump_notify_for_a_dom_check() {
    let Ok(dir) = std::env::var("NOTIFY_DOM_OUT") else { return };
    let cases: Vec<Json> = serde_json::from_str(&std::fs::read_to_string(format!("{}/src/pages/render/blocks/testdata/product_notify_cases.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    for (name, at) in [("popup", 0), ("inline", 2)] {
        let (case, _) = fixture("page_multi");
        let mut l = loaded(&case);
        l.notify = Some(notify_of(&cases[at]["widget"]));
        let items = vec![case["item"].clone()];
        let (html, skips) = render(&case["item"], &l);
        assert!(skips.is_empty(), "{skips:?}");
        std::fs::write(format!("{dir}/{name}.html"), html).unwrap();
        std::fs::write(format!("{dir}/{name}.js"), script_body(&[&items], &l, &Data::default(), None)).unwrap();
    }
}
