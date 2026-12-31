//! The Blocks theme's product page below the buy box: Size guide, Size table, Tabs and Tab,
//! Accessories, the description write-up, Reviews, the "Closest" Product grid and the sticky
//! Add to cart bar. Writers: `product_below_tabs.rs` (tabs), `product_below_parts.rs` (the rest);
//! store reads (Puck's `resolveData` for Accessories and the grid): `product_below_data.rs`.
//! The page's small script binds by structure and the data written here (`script_body`).

use super::chrome::Base;
use super::product_below_data::{self as data, AddOn, Rule};
use super::product_below_parts as parts;
use super::product_below_tabs as tabs;
use super::{block_defaults, hidden, CardProduct, Props, Writer};
use crate::pages::data::db::Tx;
use crate::pages::render::main_product::load::Loaded;
use crate::pages::render::main_product::reviews_widget::{self, Shopper, Widget};
use crate::AnyErr;
use serde_json::{json, Value as Json};
use std::collections::HashMap;

/// What only these blocks read from the store, beyond the buy box data (`Loaded`), by block id.
#[derive(Default)]
pub struct Data {
    /// Each Accessories block's ticks (`resolved`), or why the page goes to Next.
    pub add_ons: HashMap<String, Result<Vec<AddOn>, &'static str>>,
    /// Each "Closest" Product grid's cards.
    pub related: HashMap<String, Vec<CardProduct>>,
    /// The Reviews app is installed (`appBlockContext.reviews` is set).
    pub reviews_app: bool,
    /// The app's widget data (`productReviews(…).widget`) when a Reviews block is drawn, or why
    /// the page goes to Next.
    pub reviews: Option<Result<Widget, &'static str>>,
}

fn d_tabs() -> Json {
    json!({
        "content": [
            { "type": "KitTab", "props": { "label": "Tab 1", "content": [] } },
            { "type": "KitTab", "props": { "label": "Tab 2", "content": [] } }
        ],
        "alignment": "center", "look": "pills", "gap": 24, "enter": false
    })
}
fn d_tab() -> Json {
    json!({ "label": "Tab 1", "content": [], "gap": 16 })
}
fn d_size_guide() -> Json {
    json!({ "field": "size_guide" })
}
fn d_size_table() -> Json {
    json!({ "field": "size_table", "showUnits": true })
}
fn d_add_ons() -> Json {
    json!({ "heading": "Goes well with it", "picks": "", "collection": "", "limit": 4, "rules": [], "never": "" })
}
fn d_write_up() -> Json {
    json!({ "contents": true })
}
fn d_reviews() -> Json {
    json!({ "text": "" })
}
fn d_sticky() -> Json {
    json!({ "placement": "corner", "addLabel": "Add to cart", "soldOutLabel": "Sold out" })
}
/// `BlocksProductGrid`'s defaults without its default card (a grid saved without one hands back).
fn d_grid() -> Json {
    block_defaults(json!({ "source": "collection", "collectionHandle": "", "limit": 4, "layout": "grid", "columns": 4, "phoneColumns": "2", "gap": 24, "rowGap": 0, "evenRows": false }), &["text"], true)
}

fn render(kind: &str, p: &Props, cx: super::Cx<'_>, out: &mut String) {
    match kind {
        "KitTabs" => tabs::kit_tabs(p, cx, out),
        "KitTab" => tabs::kit_tab(p, cx, out),
        "KitSizeGuide" => parts::size_guide(p, cx, out),
        "KitSizeTable" => parts::size_table(p, cx, out),
        "KitAddOns" => parts::kit_add_ons(p, cx, out),
        "KitProductWriteUp" => parts::product_write_up(p, cx, out),
        "KitProductReviews" => parts::product_reviews(p, cx, out),
        "StickyAtc" => parts::sticky_atc(p, cx, out),
        "BlocksProductGrid" => parts::product_grid(p, cx, out),
        _ => cx.skip(kind),
    }
}

pub fn writer(kind: &str) -> Option<Writer> {
    let own = |defaults: fn() -> Json| Some(Writer { defaults, own: true, render });
    match kind {
        "KitTabs" => own(d_tabs),
        "KitTab" => own(d_tab),
        "KitSizeGuide" => own(d_size_guide),
        "KitSizeTable" => own(d_size_table),
        "KitAddOns" => own(d_add_ons),
        "KitProductWriteUp" => own(d_write_up),
        "KitProductReviews" => own(d_reviews),
        "StickyAtc" => own(d_sticky),
        // A `block()` leaf: drawn in its leaf box.
        "BlocksProductGrid" => Some(Writer { defaults: d_grid, own: false, render }),
        _ => None,
    }
}

/// Saved props over the type's defaults (as `renderBlock` and Puck's resolve see them).
fn props_of(item: &Json, defaults: fn() -> Json) -> Props {
    let mut p = match defaults() {
        Json::Object(o) => o,
        _ => Props::new(),
    };
    if let Some(saved) = item.get("props").and_then(Json::as_object) {
        for (k, v) in saved {
            p.insert(k.clone(), v.clone());
        }
    }
    p
}

/// Every drawn block of these items and their slots (hidden ones and what they hold left out).
fn walk<'a>(items: &'a [Json], found: &mut Vec<&'a Json>) {
    for item in items {
        if hidden(item) {
            continue;
        }
        found.push(item);
        if let Some(props) = item.get("props").and_then(Json::as_object) {
            for v in props.values() {
                if let Some(a) = v.as_array().filter(|a| !a.is_empty() && a.iter().all(|x| x.get("type").is_some() && x.get("props").is_some())) {
                    walk(a, found);
                }
            }
        }
    }
}

fn kind(item: &Json) -> &str {
    item.get("type").and_then(Json::as_str).unwrap_or("")
}

fn str_of<'a>(p: &'a Props, k: &str) -> &'a str {
    p.get(k).and_then(Json::as_str).unwrap_or("")
}

/// The Accessories block's `resolveData` query; None for saved rules this port cannot read.
fn add_ons_query(p: &Props, product: &Loaded) -> Option<data::Query> {
    let rules = match p.get("rules") {
        Some(Json::Array(a)) => a.iter().map(Rule::from_json).collect::<Option<Vec<_>>>()?,
        _ => vec![],
    };
    // `Math.min(8, Math.max(1, Number(props.limit) || 4))`.
    let n = super::kit_section::js_number(p.get("limit"));
    let n = if n.is_nan() || n == 0.0 { 4.0 } else { n };
    Some(data::Query {
        product_id: product.product_id,
        handle: product.input.product.handle.clone(),
        title: product.input.product.title.clone(),
        picks: str_of(p, "picks").split(',').filter(|s| !s.is_empty()).map(String::from).collect(),
        collection: str_of(p, "collection").to_string(),
        rules,
        never: str_of(p, "never").to_string(),
        limit: n.clamp(1.0, 8.0),
    })
}

/// `shopper`: the signed-in customer (the widget's write state, name and email).
pub async fn load(tx: &Tx<'_>, base: &Base, product: &Loaded, template: &[Json], shopper: Option<&Shopper<'_>>) -> Result<Data, AnyErr> {
    let mut out = Data {
        reviews_app: base.apps.get("installed").and_then(Json::as_array).is_some_and(|a| a.iter().any(|x| x.as_str() == Some(crate::pages::render::main_product::reviews::APP_ID))),
        ..Data::default()
    };
    let mut found = vec![];
    walk(template, &mut found);
    if out.reviews_app && found.iter().any(|i| kind(i) == "KitProductReviews") {
        // A review request link (`?review=`) makes the shopper a verified buyer through a signed
        // token: Next's page, as on the plain product page.
        out.reviews = Some(if crate::pages::data::listing::listing_query(&base.query).iter().any(|(k, _)| k == "review") {
            Err("KitProductReviews:link")
        } else {
            let pr = &product.input.product;
            let facts = reviews_widget::ProductFacts { id: product.product_id, handle: &pr.handle, title: &pr.title, images: &pr.images };
            reviews_widget::load(tx, &facts, &base.store_name, shopper).await?
        });
    }
    for item in found {
        match kind(item) {
            "KitAddOns" => {
                let p = props_of(item, d_add_ons);
                let id = str_of(&p, "id").to_string();
                let got = match add_ons_query(&p, product) {
                    Some(q) => data::accessories(tx, &q).await?,
                    None => Err("blocks:KitAddOns:rules"),
                };
                out.add_ons.insert(id, got);
            }
            "BlocksProductGrid" => {
                let p = props_of(item, d_grid);
                if str_of(&p, "source") != "closest" {
                    continue;
                }
                let limit = parts::clamp_limit(p.get("limit"));
                let pictures = super::card_data::pictures_wanted(p.get("content").unwrap_or(&Json::Null));
                let cards = data::closest(tx, product.product_id, limit, pictures).await?;
                out.related.insert(str_of(&p, "id").to_string(), cards);
            }
            _ => {}
        }
    }
    Ok(out)
}

/// JSON for inside a `<script>` (no `</script>` or `<!--` can close it).
fn script_json(v: &Json) -> String {
    v.to_string().replace('<', "\\u003c").replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029")
}

/// The blocks' script body (no tag), or empty: the tabs (buttons and phone rows), the
/// Accessories ticks (and `window.bkExtras`, which any Add to cart on the page takes them from)
/// and the sticky bar (shown once `[data-buy-buttons]` has scrolled up out of view; follows
/// `variant:changed`; adds through `/cart/add.js`, the ticked accessories after it).
pub fn script_body(items: &[&[Json]], product: &Loaded, data: &Data, money_format: Option<&str>) -> String {
    let mut found = vec![];
    for list in items {
        walk(list, &mut found);
    }
    let has = |k: &str| found.iter().any(|i| kind(i) == k);
    let tabs_on = has("KitTabs") || has("KitTab");
    let mut add_ons = vec![];
    for item in found.iter().filter(|i| kind(i) == "KitAddOns") {
        let id = item.pointer("/props/id").and_then(Json::as_str).unwrap_or("");
        if let Some(Ok(list)) = data.add_ons.get(id) {
            for a in list {
                if parts::picked_of(a).is_none() {
                    continue;
                }
                add_ons.push(json!({
                    "input": parts::add_on_input_id(id, a),
                    "item": a.id,
                    "variants": a.variants.iter().map(|v| json!({ "id": v.id, "ok": v.purchasable, "price": parts::variant_price(product.input.pricing.as_ref(), &v.id, v.price_paise, v.mrp_paise, money_format, false, true) })).collect::<Vec<_>>(),
                }));
            }
        }
    }
    let sticky = found.iter().find(|i| kind(i) == "StickyAtc").map(|item| {
        let p = props_of(item, d_sticky);
        let pr = &product.input.product;
        json!({
            "add": parts::label_of(&p, "addLabel", "Add to cart").unwrap_or("Add to cart"),
            "sold": parts::label_of(&p, "soldOutLabel", "Sold out").unwrap_or("Sold out"),
            "many": pr.variants.len() > 1,
            "variants": pr.variants.iter().map(|v| json!({ "id": v.id, "title": v.title, "ok": v.purchasable, "price": parts::variant_price(product.input.pricing.as_ref(), &v.id, v.price_paise, v.mrp_paise, money_format, true, false) })).collect::<Vec<_>>(),
        })
    });
    // The Reviews block's widget (`product_reviews_script.js`), once for the page.
    let reviews = match &data.reviews {
        Some(Ok(w)) if has("KitProductReviews") => super::product_reviews::SCRIPT.replace("__DATA__", &script_json(&super::product_reviews::script_data(w))),
        _ => String::new(),
    };
    if !tabs_on && add_ons.is_empty() && sticky.is_none() {
        return reviews;
    }
    let d = json!({ "tabs": tabs_on, "product": product.input.product.id, "addOns": add_ons, "sticky": sticky });
    SCRIPT.replace("__DATA__", &script_json(&d)) + &reviews
}

use super::product_below_script::SCRIPT;

#[cfg(test)]
#[path = "product_below_tests.rs"]
mod tests;
