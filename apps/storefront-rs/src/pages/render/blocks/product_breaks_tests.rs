//! Exact-HTML tests of the Quantity breaks cards and the EMI strip in the Blocks buy box against
//! React's server render (`testdata/product_breaks_*.html`, each starting with `<!--CASE {...}-->`:
//! the block tree, the product, the deal, the look, the colours and the EMI config; written by
//! the scratchpad's `gen_breaks.tsx`, which renders `QuantityBreakCards` and the storefront's
//! `EmiOffers` as `productPage.aboveBuy` / `UnderPrice`). React's `useId` ids are compared as one.
use super::super::{draw, Cx, Page};
use crate::pages::render::main_product::breaks::{style, Addon, BVariant, Breaks, Colours, Extras, Gift, Look, Tier};
use crate::pages::render::main_product::load::Loaded;
use crate::pages::render::main_product::{Input, Settings};
use serde_json::{json, Value as Json};
use std::cell::RefCell;

fn fixture(name: &str) -> (Json, String) {
    let path = format!("{}/src/pages/render/blocks/testdata/product_breaks_{name}.html", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|_| panic!("{path}"));
    let (head, html) = text.split_once("-->\n").unwrap();
    let case: Json = serde_json::from_str(head.strip_prefix("<!--CASE ").unwrap()).unwrap();
    (case, html.trim_end().to_string())
}

fn norm(s: &str) -> String {
    regex::Regex::new(r"_R_[0-9a-z]+_").unwrap().replace_all(s, "_R_ID_").into_owned()
}

fn st(v: &Json) -> String {
    v.as_str().unwrap_or("").to_string()
}

/// The deal as `main_product::breaks::load` would give it.
fn breaks(c: &Json) -> Option<Breaks> {
    let d = c.get("deal").filter(|d| !d.is_null())?;
    let p = &c["product"];
    let l = &c["look"];
    let t = &c["theme"];
    let look = Look {
        heading: st(&l["heading"]),
        savings: st(&l["savings"]),
        accent_colour: st(&l["accentColour"]),
        saving_colour: st(&l["savingColour"]),
        card_colour: st(&l["cardColour"]),
        corners: st(&l["corners"]),
        show_each: l["showEach"] == true,
        show_picker: l["showPicker"] == true,
        show_badge: l["showBadge"] == true,
        hide_stepper: l["hideStepper"] == true,
    };
    let colours = Colours {
        background: st(&t["background"]),
        text: st(&t["text"]),
        muted: st(&t["muted"]),
        line: st(&t["line"]),
        accent: st(&t["accent"]),
        accent_text: st(&t["accentText"]),
        savings: st(&t["savings"]),
    };
    let x = &d["extras"];
    let extras = x.is_object().then(|| Extras {
        gifts: x["gifts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|g| Gift {
                quantity: g["quantity"].as_i64().unwrap(),
                product_id: st(&g["productId"]),
                title: st(&g["title"]),
                worth: g["worthPaise"].as_i64().unwrap(),
                count: g["count"].as_i64().unwrap(),
                variants: g["variants"].as_array().unwrap().iter().map(|v| (st(&v["id"]), st(&v["title"]))).collect(),
            })
            .collect(),
        show_locked: x["showLocked"] == true,
        gift_line: st(&x["giftLine"]),
        gift_tag: st(&x["giftTag"]),
        addons: x["addons"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| Addon { product_id: st(&a["productId"]), variant_id: st(&a["variantId"]), title: st(&a["title"]), price: a["pricePaise"].as_i64().unwrap(), deal_price: a["dealPricePaise"].as_i64().unwrap() })
            .collect(),
        addon_from: x["addonFrom"].as_i64(),
        addon_title: st(&x["addonTitle"]),
        addon_line: st(&x["addonLine"]),
        addon_tag: st(&x["addonTag"]),
    });
    let vs = p["variants"].as_array().unwrap();
    let style = style(&look, &colours);
    Some(Breaks {
        deal_id: st(&d["id"]),
        deal_title: st(&d["title"]),
        tiers: d["tiers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| Tier { quantity: t["quantity"].as_i64().unwrap(), method: st(&t["method"]), value: t["value"].as_i64().unwrap(), name: st(&t["name"]), label: st(&t["label"]), badge: st(&t["badge"]) })
            .collect(),
        default_quantity: d["defaultQuantity"].as_i64().unwrap(),
        extras,
        product_id: st(&p["id"]),
        product_title: st(&p["title"]),
        first_variant_id: vs.iter().find(|v| v["purchasable"] == true).or(vs.first()).map(|v| st(&v["id"])).unwrap_or_default(),
        options: p["options"].as_array().unwrap().iter().map(|o| (st(&o["id"]), st(&o["name"]), o["values"].as_array().unwrap().iter().map(|v| (st(&v["id"]), st(&v["value"]))).collect())).collect(),
        variants: vs
            .iter()
            .map(|v| {
                let available = v["available"].as_i64().unwrap_or(0);
                BVariant {
                    id: st(&v["id"]),
                    title: st(&v["title"]),
                    price: v["pricePaise"].as_i64().unwrap_or(0),
                    cap: (available > 0 && available < 999).then_some(available),
                    purchasable: v["purchasable"] == true && !v["pricePaise"].is_null(),
                    option_value_ids: v["optionValueIds"].as_array().unwrap().iter().map(st).collect(),
                }
            })
            .collect(),
        look,
        style,
    })
}

fn loaded(c: &Json) -> Loaded {
    let defaults: Json = serde_json::from_str(include_str!("../generated/main-product-defaults.json")).unwrap();
    let settings: Settings = serde_json::from_value(defaults["defaults"].clone()).unwrap();
    let product = serde_json::from_value(c["product"].clone()).expect("product");
    Loaded {
        visit: None,
        input: Input {
            product,
            settings,
            upi_discount: serde_json::from_value(c["upi"].clone()).expect("upi"),
            money_format: None,
            policy_panels: vec![],
            launch: None,
            preorder: None,
            pricing: None,
            not_sold_here: false,
        },
        rating: None,
        reviews: vec![],
        product_id: uuid::Uuid::default(),
        description: String::new(),
        seo_title: None,
        seo_description: None,
        ld: vec![],
        breaks: breaks(c),
        emi: c.get("emi").filter(|e| !e.is_null()).map(crate::pages::render::main_product::emi::from_json),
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

fn diff(got: &str, want: &str) -> String {
    let at = got.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(got.len().min(want.len()));
    let cut = |s: &str| {
        let mut a = at.saturating_sub(200).min(s.len());
        while !s.is_char_boundary(a) {
            a -= 1;
        }
        let mut b = (at + 200).min(s.len());
        while !s.is_char_boundary(b) {
            b += 1;
        }
        s[a..b].to_string()
    };
    format!("at byte {at}\n got: {}\nwant: {}", cut(got), cut(want))
}

const CASES: [&str; 17] = [
    "single_tiers",
    "single_capped",
    "methods",
    "multi_picker",
    "multi_four",
    "multi_nopicker",
    "gifts",
    "gifts_locked_next",
    "gifts_hidden_locked",
    "addons",
    "addon_one_titled",
    "addon_one_open",
    "soldout_page",
    "live",
    "emi_snapmint",
    "emi_deals_single",
    "emi_low_price",
];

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

/// The script's data: the deal, the product as the cards read it and the EMI sheet's JSON; the
/// cards' script and the plain sheet script are in the body only when the page has them.
#[test]
fn script_carries_deal_and_emi() {
    let (case, _) = fixture("live");
    let l = loaded(&case);
    let items = vec![case["item"].clone()];
    let body = super::super::product_script::body(&[&items], &l);
    assert!(!body.to_lowercase().contains("</script"), "no closing script tag inside the script");
    let data: Json = serde_json::from_str(body.split("var D = ").nth(1).unwrap().split(";\n").next().unwrap()).unwrap();
    assert_eq!(data["qb"]["deal"]["id"], "01a2-deal-0001");
    assert_eq!(data["qb"]["deal"]["tiers"].as_array().unwrap().len(), 3);
    assert_eq!(data["qb"]["product"]["variants"][0]["purchasable"], false);
    // The sold-out White draws no cards.
    assert_eq!(data["qb"]["nd"], json!(["var-white"]));
    let emi: Json = serde_json::from_str(data["emi"].as_str().unwrap()).unwrap();
    assert_eq!(emi["p"][0]["id"], "snapmint");
    // The EMI strip is a part of each variant: the plain cards with the sheet's hooks.
    let strip = &data["s"][data["v"][1]["p"][8].as_i64().unwrap() as usize];
    assert!(strip.as_str().unwrap().contains("data-emi-open=\"cardless\""));
    assert!(body.contains("break-add") && body.contains("data-wc-product-box") && body.contains("[data-emi-data]"));
    // Without a deal or the app the page carries neither.
    let (plain_case, _) = fixture("emi_snapmint");
    let mut plain = loaded(&plain_case);
    plain.emi = None;
    let items = vec![plain_case["item"].clone()];
    let body = super::super::product_script::body(&[&items], &plain);
    let data: Json = serde_json::from_str(body.split("var D = ").nth(1).unwrap().split(";\n").next().unwrap()).unwrap();
    assert!(data["qb"].is_null() && data["emi"].is_null());
    assert!(!body.contains("[data-emi-data]") && !body.contains("emOffer("));
}

/// Writes each case's script data for the scratchpad's JS check (`QB_DUMP=<dir>`).
#[test]
fn dump_script_data() {
    let Ok(dir) = std::env::var("QB_DUMP") else { return };
    for name in CASES {
        let (case, _) = fixture(name);
        let l = loaded(&case);
        // The section and its script, for a browser check of the clicks.
        let items = vec![case["item"].clone()];
        let (html, _) = render(&case["item"], &l);
        let body = super::super::product_script::body(&[&items], &l);
        std::fs::write(format!("{dir}/{name}.page.html"), format!("<!doctype html><html><body>{html}<script>{body}</script></body></html>")).unwrap();
        let Some(b) = l.breaks.as_ref() else { continue };
        let data = super::client(b, &l).unwrap();
        std::fs::write(format!("{dir}/{name}.json"), data.to_string()).unwrap();
    }
}

/// The cards in a market (`testdata/blocks_breaks_market_cases.json`, written by
/// tools/page_parity/gen_blocks_breaks_market.tsx): React's `QuantityBreakCards` inside
/// `MoneyFormatProvider` with the market's pricing, against `product_breaks::cards`.
#[test]
fn market_cards_match_react() {
    use crate::pages::data::pricing::MarketPricing;
    let path = format!("{}/src/pages/render/blocks/testdata/blocks_breaks_market_cases.json", env!("CARGO_MANIFEST_DIR"));
    let cases: Vec<Json> = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    let ids = |v: &Json| -> std::collections::HashMap<uuid::Uuid, i64> {
        v.as_object().map(|o| o.iter().map(|(k, n)| (k.parse().unwrap(), n.as_i64().unwrap())).collect()).unwrap_or_default()
    };
    let mut bad = vec![];
    let mut dumped = vec![];
    for c in &cases {
        let name = st(&c["name"]);
        let mut l = loaded(&c["case"]);
        let p = &c["pricing"];
        l.input.pricing = Some(MarketPricing {
            currency: st(&p["currency"]),
            rate: p["rate"].as_f64().unwrap(),
            adjustment_bp: p["adjustmentBp"].as_f64().unwrap(),
            rounding: st(&p["rounding"]),
            fixed_minor: ids(&p["fixedMinor"]),
            compare_at_fixed_minor: Default::default(),
            hide_compare_at: false,
        });
        let b = l.breaks.as_ref().unwrap();
        let got = super::cards(b, &super::super::product::Pdp { l: &l, v: None });
        let want = st(&c["html"]);
        if norm(&got) != norm(&want) {
            bad.push(format!("{name}: {}", diff(&norm(&got), &norm(&want))));
        }
        // The script gets the market to convert with.
        let data = super::client(b, &l).unwrap();
        assert_eq!(data["m"]["currency"], p["currency"], "{name}");
        dumped.push(json!({ "name": name, "qb": data, "html": want }));
    }
    // The scratchpad's JS check of the script's redraw (`QB_MARKET_DUMP=<file>`).
    if let Ok(file) = std::env::var("QB_MARKET_DUMP") {
        std::fs::write(file, Json::Array(dumped).to_string()).unwrap();
    }
    assert!(cases.len() >= 60 && bad.is_empty(), "{} cases\n{}", cases.len(), bad.join("\n\n"));
}
