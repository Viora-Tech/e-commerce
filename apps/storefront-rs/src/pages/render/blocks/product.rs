//! The Blocks theme's product page section and its buy box blocks (`blocks-theme-product.tsx`,
//! `sections/kit-added/product.tsx`): `BlocksMainProduct` (the section holding the product and
//! the picked variant, `BlocksProductProvider`) and inside it the gallery, title, rating, price,
//! UPI line, variant picker, stock, buy buttons, specs, trust tiles and folds, each written as
//! React's server render writes it for the page's first variant (`firstVariant`: the first that
//! can be bought). The buy box data is the plain buy box's own load (`main_product::load`).
//!
//! - `product_parts.rs`: the blocks' HTML (each variant-dependent part also on its own, for the
//!   script's per-variant copies).
//! - `product_script.rs`: the plain script for picking a variant, the gallery, quantity, Add to
//!   cart and Buy it now.
//!
//! - `product_breaks.rs`: the Quantity breaks tier cards above the buy buttons, and their script.
//! - `product_emi.rs`: the EMI & offers strip under the price, and what the sheet's script reads.
//!
//! Handed back (`blocks:<Type>:<why>`): the looks not ported yet (an unlit gallery, a non-soft
//! picker, buy buttons without `full`). A deal under a running A/B test hands the whole page back
//! from the load (`main-product:breaks-ab`).

use super::chrome::Base;
use super::html::s;
use super::{block_defaults, Cx, Props, Writer};
use crate::pages::data::db::Tx;
use crate::pages::render::main_product::load::Loaded;
use crate::pages::render::main_product::{Input, PlainImage, PlainProduct, PlainVariant};
use crate::AnyErr;
use serde_json::{json, Value as Json};
use std::cell::{Cell, RefCell};

pub use super::product_parts as parts;

/// What only these blocks read from the store, beyond the buy box data (`Loaded`): nothing yet
/// (the product page's fields, collection, policy panels and UPI discount are all in `Loaded`).
#[derive(Default)]
pub struct Data {}

pub async fn load(_tx: &Tx<'_>, _base: &Base, _product: &Loaded, _template: &[serde_json::Value]) -> Result<Data, AnyErr> {
    Ok(Data::default())
}

/// The trail inside the section is the product's (`KitProductTrail` with `product`); layout.rs
/// draws only the collection's, so the section renames its trails to this type before drawing.
const PDP_TRAIL: &str = "BlocksPdpTrail";

thread_local! {
    /// Inside `BlocksMainProduct` (the product scope): a product block outside it draws nothing.
    static INSIDE: Cell<bool> = const { Cell::new(false) };
    /// Inside a kit Product block: its id (its product is `Content::chosen[id]`).
    pub static CHOSEN: RefCell<Option<String>> = const { RefCell::new(None) };
}

/// The product a product block reads: a Product block's chosen one (true), else the product
/// page's inside its section (false).
pub fn scope<'a>(cx: Cx<'a>) -> Option<(&'a Loaded, bool)> {
    if let Some(id) = CHOSEN.with(|c| c.borrow().clone()) {
        return cx.page.content.and_then(|c| c.chosen.get(&id)).map(|l| (l, true));
    }
    cx.page.product.filter(|_| INSIDE.with(Cell::get)).map(|l| (l, false))
}

/// `KitProductPicture` / `KitProductLink`: inside a Product block its product, inside the product
/// page's section the page's (the page script swaps the picture on a pick); nothing outside any
/// product scope (React's `useProductScope` is empty there, on a product page too).
pub fn kit_piece(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    if let Some((l, _)) = scope(cx) {
        super::product_kit::piece(kind, p, l, out);
    }
}

pub fn writer(kind: &str) -> Option<Writer> {
    let w = |defaults: fn() -> Json, own: bool| Some(Writer { defaults, own, render });
    match kind {
        // `SECTION_GROUP_DEFAULTS` with the product's row.
        "BlocksMainProduct" => w(
            || {
                json!({
                    "content": [], "direction": "row", "align": "start", "justify": "start", "gap": 48, "wrap": false,
                    "stackOnPhone": true, "contentWidth": "page", "paddingTop": 32, "paddingBottom": 64
                })
            },
            true,
        ),
        PDP_TRAIL => w(|| json!({}), true),
        "BlocksProductGallery" => w(
            || block_defaults(json!({ "layout": "thumbnails", "ratio": "square", "zoom": true, "framed": false, "width": "fill", "alignment": "left" }), &["background"], true),
            false,
        ),
        "BlocksProductTitle" => w(|| block_defaults(json!({ "showVendor": false, "size": "medium", "level": "h1", "width": "fit", "alignment": "left" }), &["text"], true), false),
        "BlocksProductPrice" => w(
            || {
                block_defaults(
                    json!({ "showCompare": true, "showSaving": true, "showTaxNote": true, "plain": false, "size": "medium", "width": "fit", "alignment": "left" }),
                    &["text"],
                    true,
                )
            },
            false,
        ),
        "BlocksProductRating" => w(|| block_defaults(json!({ "showCount": true, "width": "fit", "alignment": "left" }), &["text"], true), false),
        "BlocksVariantPicker" => w(|| block_defaults(json!({ "look": "buttons", "fine": false, "width": "fill", "alignment": "left" }), &["text", "border"], true), false),
        "BlocksStockNote" => w(|| block_defaults(json!({ "threshold": 5, "width": "fit", "alignment": "left" }), &["text"], true), false),
        "BlocksBuyButtons" => w(
            || {
                block_defaults(
                    json!({
                        "showQuantity": true, "showBuyNow": true, "addStyle": "outline", "showNotify": false,
                        "notifyHeading": "Currently out of stock", "notifyText": "Leave your email and we will tell you when it is back.",
                        "width": "fill", "alignment": "left"
                    }),
                    &["button", "buttonText", "input"],
                    true,
                )
            },
            false,
        ),
        "BlocksProductShare" => w(|| block_defaults(json!({ "label": "Share", "plain": false, "width": "fit", "alignment": "left" }), &["text", "border"], true), false),
        "KitProductEmi" => w(|| json!({}), true),
        "KitProductUpi" => w(|| json!({ "note": "Pay less with UPI", "heading": "", "body": "", "helpLabel": "", "helpLink": "", "previewPercent": 2 }), true),
        "KitProductStock" => w(|| json!({ "threshold": 25 }), true),
        "KitProductSpecs" => w(|| json!({ "lines": parts::SPEC_LINES }), true),
        "KitProductTrust" => w(
            || {
                json!({
                    "tiles": [{ "icon": "guaranteed", "label": "1 year warranty" }, { "icon": "payment", "label": "Secure payments" }],
                    "askLabel": "Ask us about this product", "askNumber": "", "askMessage": "Hi, I have a question about the [product]:"
                })
            },
            true,
        ),
        "KitProductFolds" => w(
            || json!({ "rows": [{ "title": "Specification", "field": "specification", "text": "" }], "specLines": parts::SHEET_LINES, "policies": true }),
            true,
        ),
        _ => None,
    }
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    if kind == "BlocksMainProduct" {
        return main_product(p, cx, out);
    }
    // Outside the section (or off a product page) a product block has no product: nothing.
    let Some((l, chosen)) = scope(cx) else {
        // Kit rows drawn with no product scope: the tiles with no dispatch promise (they read
        // only the scope); the rows and the spec sheet read the page's fields and policies
        // (`fieldsOf(meta)`, `productPage.policyPanels`): a product page's, else none.
        match (kind, cx.page.product) {
            ("KitProductTrust", _) => parts::trust_alone(p, out),
            ("KitProductFolds", Some(page)) => parts::folds_block(p, &Pdp::first(page), cx, out),
            ("KitProductFolds", None) => parts::folds_alone(p, cx, out),
            ("KitProductSpecs", Some(page)) => parts::specs_block(p, &Pdp::first(page), out),
            _ => {}
        }
        return;
    };
    if chosen {
        return super::product_kit::render_chosen(kind, p, l, cx, out);
    }
    let pdp = Pdp::first(l);
    match kind {
        // The same links as inside a Product block (`BlocksPdpShare`); the page script gives them
        // their address.
        "BlocksProductShare" => super::product_kit::share_block(p, &pdp, out),
        PDP_TRAIL => parts::trail(&pdp, out),
        "BlocksProductGallery" => parts::gallery_block(p, &pdp, cx, out),
        "BlocksProductTitle" => parts::title_block(p, &pdp, out),
        "BlocksProductPrice" => parts::price_block(p, &pdp, cx, out),
        "BlocksProductRating" => parts::rating_block(p, &pdp, out),
        "BlocksVariantPicker" => parts::picker_block(p, &pdp, cx, out),
        "BlocksStockNote" => parts::note_block(p, &pdp, cx, out),
        "BlocksBuyButtons" => parts::buy_block(p, &pdp, cx, out),
        "KitProductEmi" => parts::emi_block(&pdp, out),
        "KitProductUpi" => parts::upi_block(p, &pdp, cx, out),
        "KitProductStock" => parts::stock_block(p, &pdp, out),
        "KitProductSpecs" => parts::specs_block(p, &pdp, out),
        "KitProductTrust" => parts::trust_block(p, &pdp, out),
        "KitProductFolds" => parts::folds_block(p, &pdp, cx, out),
        _ => cx.skip(kind),
    }
}

/// Renames every `KitProductTrail` in the section's slots to the product trail's type.
fn rename_trails(v: &mut Json) {
    match v {
        Json::Array(a) => a.iter_mut().for_each(rename_trails),
        Json::Object(o) => {
            if o.get("type").and_then(Json::as_str) == Some("KitProductTrail") && o.contains_key("props") {
                o.insert("type".into(), Json::String(PDP_TRAIL.into()));
            }
            for (k, x) in o.iter_mut() {
                if k != "type" {
                    rename_trails(x);
                }
            }
        }
        _ => {}
    }
}

/// `BlocksMainProduct`: nothing off a product page; else the product scope around
/// `BlocksSectionFrame as="section" slot="blocks-main-product"`.
fn main_product(p: &Props, cx: Cx<'_>, out: &mut String) {
    if cx.page.product.is_none() {
        return;
    }
    let mut props = p.clone();
    if let Some(c) = props.get_mut("content") {
        rename_trails(c);
    }
    let was = INSIDE.with(|i| i.replace(true));
    super::kit_section::section_frame(&props, "section", "blocks-main-product", "", cx, out);
    INSIDE.with(|i| i.set(was));
}

/// The product scope for one picked variant (`useProductScope` + `useBuyState`).
pub struct Pdp<'a> {
    pub l: &'a Loaded,
    pub v: Option<&'a PlainVariant>,
}

impl<'a> Pdp<'a> {
    /// The page's first state: `firstVariant`, the first that can be bought, else the first.
    pub fn first(l: &'a Loaded) -> Pdp<'a> {
        let vs = &l.input.product.variants;
        Pdp { l, v: vs.iter().find(|v| v.purchasable).or(vs.first()) }
    }
    pub fn with(l: &'a Loaded, v: &'a PlainVariant) -> Pdp<'a> {
        Pdp { l, v: Some(v) }
    }
    pub fn input(&self) -> &'a Input {
        &self.l.input
    }
    pub fn product(&self) -> &'a PlainProduct {
        &self.l.input.product
    }
    /// A launch still ahead (`countdown > 0`).
    pub fn launching(&self) -> bool {
        self.l.input.launch.is_some()
    }
    /// `variantOnPreorder`.
    pub fn preorder(&self) -> bool {
        self.l.input.preorder.is_some() && self.v.is_none_or(|v| v.preorder && v.available <= 0)
    }
    /// `noDispatch`: a pre-order, a launch ahead, or a variant that cannot be bought.
    pub fn no_dispatch(&self) -> bool {
        self.preorder() || self.launching() || !self.v.is_some_and(|v| v.purchasable)
    }
    /// `useFormatPaise` without a variant.
    pub fn money(&self, paise: i64) -> String {
        self.money_of(paise, None)
    }
    /// `useFormatPaise`: the market's currency (one unit of `variant`), else the store's format.
    pub fn money_of(&self, paise: i64, variant: Option<&str>) -> String {
        use crate::pages::render::main_product::html::{format_presentment, store_money};
        match &self.l.input.pricing {
            Some(p) => format_presentment(paise, p, variant.and_then(|v| uuid::Uuid::parse_str(v).ok())),
            None => store_money(paise, self.l.input.money_format.as_deref()),
        }
    }
    /// The gallery's pictures in the picked variant's order (`galleryForVariant`), as indexes.
    pub fn order(&self) -> Vec<usize> {
        gallery_for_variant(&self.product().images, self.v)
    }
    /// `slideForVariant` over `order`.
    pub fn slide(&self, order: &[usize]) -> usize {
        let images = &self.product().images;
        match variant_image_urls(self.v).first() {
            Some(main) => order.iter().position(|&i| &images[i].url == main).unwrap_or(0),
            None => 0,
        }
    }
}

/// `variantImageUrls`.
pub fn variant_image_urls(v: Option<&PlainVariant>) -> Vec<String> {
    match v {
        None => vec![],
        Some(v) if !v.image_urls.is_empty() => v.image_urls.clone(),
        Some(v) => v.image_url.iter().cloned().collect(),
    }
}

/// `galleryForVariant`: the variant's own pictures first when it has two or more.
pub fn gallery_for_variant(images: &[PlainImage], v: Option<&PlainVariant>) -> Vec<usize> {
    let all: Vec<usize> = (0..images.len()).collect();
    let urls = variant_image_urls(v);
    if urls.len() < 2 {
        return all;
    }
    let own: Vec<usize> = urls.iter().filter_map(|u| images.iter().position(|i| &i.url == u)).collect();
    if own.is_empty() {
        return all;
    }
    let mut out = own.clone();
    out.extend(all.into_iter().filter(|i| !own.contains(i)));
    out
}

/// A block's props as `draw` merges them: its defaults, then what was saved.
pub fn props_of(item: &Json) -> Option<Props> {
    let kind = item.get("type").and_then(Json::as_str)?;
    let w = writer(kind).or_else(|| super::kit_orbit::writer(kind).filter(|_| kind == "KitProductPicture"))?;
    let mut props: Props = match (w.defaults)() {
        Json::Object(o) => o,
        _ => Props::new(),
    };
    if let Some(saved) = item.get("props").and_then(Json::as_object) {
        for (k, v) in saved {
            props.insert(k.clone(), v.clone());
        }
    }
    Some(props)
}

/// Every shown block of the given types inside the page's (first, shown) `BlocksMainProduct`.
pub fn blocks_inside<'j>(items: &[&'j [Json]], kinds: &[&str]) -> Vec<(&'j str, Props)> {
    fn find_main<'j>(v: &'j Json) -> Option<&'j Json> {
        match v {
            Json::Array(a) => a.iter().find_map(find_main),
            Json::Object(o) => {
                if super::hidden(v) {
                    return None;
                }
                if o.get("type").and_then(Json::as_str) == Some("BlocksMainProduct") {
                    return Some(v);
                }
                o.get("props").and_then(Json::as_object).and_then(|p| p.values().find_map(find_main))
            }
            _ => None,
        }
    }
    fn walk<'j>(v: &'j Json, kinds: &[&str], out: &mut Vec<(&'j str, Props)>) {
        match v {
            Json::Array(a) => a.iter().for_each(|x| walk(x, kinds, out)),
            Json::Object(o) => {
                if super::hidden(v) {
                    return;
                }
                if let (Some(k), true) = (o.get("type").and_then(Json::as_str), o.contains_key("props")) {
                    if kinds.contains(&k) {
                        if let Some(p) = props_of(v) {
                            out.push((k, p));
                        }
                    }
                }
                o.values().for_each(|x| walk(x, kinds, out));
            }
            _ => {}
        }
    }
    let mut out = vec![];
    let main = items.iter().find_map(|list| list.iter().find_map(find_main));
    if let Some(m) = main.and_then(|m| m.get("props")) {
        walk(m, kinds, &mut out);
    }
    out
}

/// The blocks' script body (no tag), or empty: the variants' parts as data and the script.
pub fn script_body(items: &[&[serde_json::Value]], product: &Loaded, _data: &Data, _money_format: Option<&str>) -> String {
    super::product_script::body(items, product)
}

/// `str(value)`: a string prop, else ''.
pub fn str_of<'p>(p: &'p Props, k: &str) -> &'p str {
    s(p, k).unwrap_or("")
}

#[cfg(test)]
#[path = "product_tests.rs"]
mod tests;
