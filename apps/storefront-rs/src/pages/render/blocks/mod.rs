//! Our native **Blocks** theme drawn by Rust (phase 1: the collection page): a theme whose
//! templates are Puck trees of groups and blocks (`packages/blocks/src/sections/blocks-theme*.tsx`,
//! drawn by React through `renderBlock` in `packages/blocks/src/slots.tsx`). Each block writer
//! here writes the bytes React's server render writes for it; a block type with no writer yet
//! hands the page back with `blocks:<Type>`, so Next keeps drawing it.
//!
//! - `html.rs`: escaping, inline styles as React writes them, the shared class helpers
//!   (`leafBox`, `groupLayout`, `sectionLayout`).
//! - `layout.rs`: groups, sections, columns, heading, text, button, grid, empty state, trail.
//! - `card.rs` + `card_data.rs`: the product card tree and its data (`listCardProducts`).
//! - `browse.rs`: the collection page's listing blocks and their data (`blocksBrowseView`).
//!
//! The walk mirrors `renderBlock`: hidden blocks (`_hidden`) are left out, the block's
//! `defaultProps` go under its saved props (shallow), every slot is a `<div>` with the class and
//! style the block passes, a leaf block (`block()` in blocks-theme-fields.tsx, not `own`) sits in
//! the box `leafBox` gives it, and `_showOn` wraps it in `onItsScreens`' div.
pub mod browse;
pub mod card;
pub mod card_script;
pub mod card_strip;
pub mod cart;
pub mod card_data;
pub mod chrome;
pub mod content;
pub mod content_kit;
pub mod content_data;
pub mod footer;
pub mod footer_leaves;
pub mod footer_popup;
pub mod header;
pub mod header_icons;
#[cfg(test)]
mod grid_tests;
pub mod header_kit;
pub mod header_menu;
pub mod header_script;
pub mod home;
pub mod home_data;
pub mod home_script;
#[cfg(test)]
mod home_tests;
pub mod html;
pub mod kit_orbit;
pub mod kit_products_data;
pub mod kit_reviews;
pub mod kit_reviews_data;
pub mod kit_section;
pub mod layout;
pub mod market_price;
pub mod more;
pub mod product;
pub mod product_below;
pub mod product_below_data;
pub mod product_below_parts;
pub mod product_below_script;
pub mod product_below_tabs;
pub mod product_breaks;
pub mod product_emi;
pub mod product_kit;
pub mod product_parts;
pub mod product_reviews;
pub mod product_script;
#[cfg(test)]
mod scan_tests;
pub mod scheme;
pub mod search;
#[cfg(test)]
mod search_tests;
pub mod sections;
#[cfg(test)]
mod sections_tests;

use html::{esc, leaf_box, Style};
use serde_json::Value as Json;
use std::cell::RefCell;
use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};

pub type Props = serde_json::Map<String, Json>;

/// One picture of a product card (`MediaImage`).
#[derive(Clone, Debug, Default)]
pub struct Media {
    pub url: String,
    pub alt: Option<String>,
    /// `{ "<width>": { "avif": url, "webp": url } }`, as stored in `media.variants`.
    pub variants: Option<Json>,
    pub thumbhash: Option<String>,
    pub width: Option<f64>,
}

/// A product as a card draws it (`CardProduct`, `listCardProducts` in storefront lib/catalog.ts).
#[derive(Clone, Debug, Default)]
pub struct CardProduct {
    pub id: String,
    pub handle: String,
    pub title: String,
    pub vendor: Option<String>,
    pub product_type: Option<String>,
    pub price_paise: Option<i64>,
    pub mrp_paise: Option<i64>,
    pub available: i64,
    pub images: Vec<Media>,
    pub quick_add_variant_id: Option<String>,
    /// Each priced variant's id and price, when the product has several.
    pub variant_prices: Option<Vec<(String, i64)>>,
    /// `preorder.buttonLabel`: out of stock but still selling as a pre-order.
    pub preorder: Option<String>,
    pub preorder_on: bool,
    pub coming_soon: bool,
    /// Average stars and count of published reviews.
    pub rating: Option<(f64, i64)>,
    /// ISO time the product was added (`toISOString`).
    pub created_at: Option<String>,
    pub swatches: Option<Vec<String>>,
}

/// One value of a filter group.
#[derive(Clone, Debug, Default)]
pub struct FilterValue {
    pub value: String,
    pub label: String,
    pub count: i64,
    pub checked: bool,
}

/// A price group's range (in rupees).
#[derive(Clone, Debug, Default)]
pub struct PriceRange {
    pub max: f64,
    pub min: Option<f64>,
    pub to: Option<f64>,
    pub min_param: String,
    pub max_param: String,
}

/// `BrowseFilterGroup`.
#[derive(Clone, Debug, Default)]
pub struct FilterGroupView {
    pub id: String,
    pub title: String,
    pub param: String,
    /// 'list' | 'boolean' | 'price_range'
    pub kind: String,
    pub values: Vec<FilterValue>,
    pub price: Option<PriceRange>,
    pub open: bool,
}

/// `BlocksBrowseView`: the listing the collection page's blocks read.
#[derive(Clone, Debug, Default)]
pub struct BrowseView {
    /// 'collection' | 'search'
    pub kind: &'static str,
    pub path: String,
    pub title: String,
    /// Lexical JSON or plain text; Null without one.
    pub description: Json,
    pub image_url: Option<String>,
    pub image_variants: Option<Json>,
    pub q: Option<String>,
    pub corrected: Option<String>,
    pub products: Vec<CardProduct>,
    pub total: i64,
    pub page: i64,
    pub pages: i64,
    pub sort: String,
    pub sort_param: Option<String>,
    /// value, label
    pub sorts: Vec<(String, String)>,
    pub groups: Vec<FilterGroupView>,
    /// label, href
    pub active: Vec<(String, String)>,
    pub clear_href: String,
    pub page_href: String,
}

/// What every block on the page can read (`puck.metadata`).
pub struct Page<'a> {
    pub browse: Option<&'a BrowseView>,
    /// The store's Shopify money format, when it has one (`formatPaise` otherwise).
    pub money_format: Option<&'a str>,
    /// Block types with no writer, in the order met.
    pub skips: RefCell<Vec<String>>,
    /// The header and footer groups' store data (None in unit tests of the main section).
    pub chrome: Option<&'a chrome::Chrome>,
    /// A product page's buy box data (the same load as the imported theme's buy box).
    pub product: Option<&'a crate::pages::render::main_product::load::Loaded>,
    /// The page's market when it shows another currency or adjusts rupees (`useMarketPricing`).
    pub pricing: Option<&'a crate::pages::data::pricing::MarketPricing>,
    /// A content page's, blog's or blog post's data, and what its blocks load (`content.rs`).
    pub content: Option<&'a content::Content>,
}

/// The render context of one block: the page, and the product card it sits in (if any).
#[derive(Clone, Copy)]
pub struct Cx<'a> {
    pub page: &'a Page<'a>,
    pub card: Option<&'a card::Scope<'a>>,
}

impl<'a> Cx<'a> {
    /// Notes a block (or a setting of one) this port cannot draw: the page goes to Next.
    pub fn skip(&self, why: &str) {
        let why = if why.starts_with("blocks:") { why.to_string() } else { format!("blocks:{why}") };
        let mut s = self.page.skips.borrow_mut();
        if !s.contains(&why) {
            s.push(why);
        }
    }
    pub fn with_card(&self, card: &'a card::Scope<'a>) -> Cx<'a> {
        Cx { page: self.page, card: Some(card) }
    }
}

/// A block type's writer: its `defaultProps`, whether it frames itself (`own`: no leaf box),
/// and its render.
pub struct Writer {
    pub defaults: fn() -> Json,
    pub own: bool,
    pub render: fn(&str, &Props, Cx<'_>, &mut String),
}

fn writer(kind: &str) -> Option<Writer> {
    layout::writer(kind).or_else(|| card::writer(kind)).or_else(|| browse::writer(kind)).or_else(|| header::writer(kind)).or_else(|| footer::writer(kind)).or_else(|| product::writer(kind)).or_else(|| product_below::writer(kind)).or_else(|| content::writer(kind)).or_else(|| content_kit::writer(kind)).or_else(|| cart::writer(kind)).or_else(|| search::writer(kind)).or_else(|| home::writer(kind)).or_else(|| kit_reviews::writer(kind)).or_else(|| kit_orbit::writer(kind)).or_else(|| sections::writer(kind)).or_else(|| more::writer(kind))
}

/// `isHiddenBlock`.
pub fn hidden(item: &Json) -> bool {
    item.pointer("/props/_hidden") == Some(&Json::Bool(true))
}

/// `renderBlock` for one stored block.
pub fn draw(item: &Json, cx: Cx<'_>, out: &mut String) {
    if hidden(item) {
        return;
    }
    let kind = item.get("type").and_then(Json::as_str).unwrap_or("");
    let Some(w) = writer(kind) else {
        cx.skip(kind);
        return;
    };
    let mut props: Props = match (w.defaults)() {
        Json::Object(o) => o,
        _ => Props::new(),
    };
    if let Some(saved) = item.get("props").and_then(Json::as_object) {
        for (k, v) in saved {
            props.insert(k.clone(), v.clone());
        }
    }
    // What the block's `resolveData` loaded (`resolveAllData` puts it in the props).
    let extra = props.get("id").and_then(Json::as_str).and_then(|id| cx.page.content.and_then(|c| c.inject.get(id)));
    if let Some(extra) = extra {
        for (k, v) in extra {
            props.insert(k.clone(), v.clone());
        }
    }
    let screens = match props.get("_showOn").and_then(Json::as_str) {
        Some("computer") => Some("contents max-md:hidden"),
        Some("phone") => Some("contents md:hidden"),
        _ => None,
    };
    if let Some(c) = screens {
        out.push_str(&format!("<div class=\"{c}\">"));
    }
    if w.own {
        (w.render)(kind, &props, cx, out);
    } else {
        let mut node = String::new();
        (w.render)(kind, &props, cx, &mut node);
        let (real, style) = leaf_box(&props);
        if real {
            out.push_str(&format!("<div{}{}>{node}</div>", html::attr("data-block-id", props.get("id").and_then(Json::as_str)), style.attr()));
        } else if style.keys() > 0 {
            out.push_str(&format!("<div{}>{node}</div>", style.attr()));
        } else {
            out.push_str(&node);
        }
    }
    if screens.is_some() {
        out.push_str("</div>");
    }
}

/// The children of a slot prop, each drawn (`withServerSlots`' `toSlot`, without its element).
pub fn children(content: Option<&Json>, cx: Cx<'_>, out: &mut String) {
    if let Some(items) = content.and_then(Json::as_array) {
        for item in items {
            draw(item, cx, out);
        }
    }
}

/// A slot drawn as `toSlot` draws it: `<tag class style>children</tag>` (`as` defaults to div).
pub fn slot(content: Option<&Json>, tag: &str, class: Option<&str>, style: Option<&Style>, cx: Cx<'_>, out: &mut String) {
    out.push('<');
    out.push_str(tag);
    if let Some(c) = class {
        out.push_str(&format!(" class=\"{}\"", esc(c)));
    }
    if let Some(st) = style {
        out.push_str(&st.attr());
    }
    out.push('>');
    children(content, cx, out);
    out.push_str("</");
    out.push_str(tag);
    out.push('>');
}

/// The colours default of a `block()` config (`coloursDefault`): its keys, empty.
pub fn colours_default(keys: &[&str]) -> Json {
    Json::Object(keys.iter().map(|k| (k.to_string(), Json::String(String::new()))).collect())
}

/// `PADDING_DEFAULT`.
pub fn padding_default() -> Json {
    serde_json::json!({ "top": 0, "bottom": 0, "left": 0, "right": 0 })
}

/// `block()`'s defaults: the block's own, then its empty colours and zero padding.
pub fn block_defaults(own: Json, colour_keys: &[&str], padding: bool) -> Json {
    let mut o = match own {
        Json::Object(o) => o,
        _ => Props::new(),
    };
    o.insert("colours".into(), colours_default(colour_keys));
    if padding {
        o.insert("padding".into(), padding_default());
    }
    Json::Object(o)
}

/// A skip reason as a `&'static str` (each block type's reason is made once).
pub fn intern(s: String) -> &'static str {
    static SET: OnceLock<Mutex<HashSet<&'static str>>> = OnceLock::new();
    let mut set = SET.get_or_init(Default::default).lock().unwrap();
    if let Some(x) = set.get(s.as_str()) {
        return x;
    }
    let leaked: &'static str = Box::leak(s.into_boxed_str());
    set.insert(leaked);
    leaked
}

/// Whether a theme is one of our Blocks themes (its own packs hold `blocks`, `isBlocksTheme`).
pub fn is_blocks_theme(settings: &Json) -> bool {
    settings.get("themePacks").and_then(Json::as_array).is_some_and(|a| a.iter().any(|p| p.as_str() == Some("blocks")))
}

/// The drawn page: its main section(s) and groups, and the blocks it could not draw.
/// This year as the server's clock reads it (`new Date().getFullYear()` on Next's server, UTC).
pub fn this_year() -> i32 {
    use chrono::Datelike;
    chrono::Utc::now().year()
}

/// The page-wide stylesheet the blocks are drawn for. Next's page links its own per-page sheet
/// (`/api/page-styles/<build>/<units>.css`); Rust does not know the build's numbering, so it links
/// the whole current sheet, which Next serves for any version (`now`). `RS_BLOCKS_STYLESHEETS`
/// (comma-separated) replaces it, e.g. on localhost where Next serves the sheet as dev chunks.
fn stylesheets() -> Vec<String> {
    match std::env::var("RS_BLOCKS_STYLESHEETS") {
        Ok(v) if !v.trim().is_empty() => v.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect(),
        _ => vec!["/api/page-styles/now/all.css".to_string()],
    }
}

/// The literal `SCHEME_BRIDGE_VARS` (`@commerce/core` blocks-tokens.ts) as declarations.
const SCHEME_BRIDGE: &str = "--background:var(--color-bg);--foreground:var(--color-ink);--muted-foreground:var(--color-muted);--muted:var(--color-surface);--primary:var(--color-brand);--primary-foreground:var(--color-on-brand);--border:var(--color-line);--input:var(--color-line);--ring:var(--color-accent);--button:var(--color-button,var(--color-brand));--button-foreground:var(--color-on-button,var(--color-on-brand))";

/// `[data-slot=product-card]` titles stay put inside an imported theme (`CARD_TITLE_STILL`).
const CARD_TITLE_STILL: &str = "[data-slot=product-card] h3,[data-slot=product-card] .heading-rise__inner{translate:none!important}";

/// `rem(px)` of blocks-tokens.ts: `Number((px / 16).toFixed(4))` + `rem`.
fn token_rem(px: f64) -> String {
    format!("{}rem", html::fixed4(px / 16.0))
}

/// `solidButtonVars(scheme)`.
fn solid_button(s: &Json) -> String {
    let Some(solid) = s.get("solidButton").and_then(Json::as_str).filter(|v| !v.is_empty()) else { return String::new() };
    let on = s.get("solidButtonText").and_then(Json::as_str).or_else(|| s.get("buttonText").and_then(Json::as_str)).unwrap_or("");
    format!("--color-button:{solid};--color-on-button:{on}")
}

/// `blocksShellCss(theme)`: the Blocks tokens inside the imported theme's shell, or None.
pub fn shell_css(theme: &Json) -> Option<String> {
    let b = theme.get("blocks")?;
    if b.get("useSchemes") != Some(&Json::Bool(true)) {
        return None;
    }
    let num = |k: &str| b.get(k).and_then(Json::as_f64);
    let mut root: Vec<String> = vec![];
    if let Some(r) = num("radius") {
        root.push(format!("--radius:{}", token_rem(r)));
    }
    if let Some(w) = num("borderWidth") {
        root.push(format!("--border-width:{}", token_rem(w)));
    }
    if let Some(w) = num("wideWidth").filter(|w| *w != 0.0) {
        root.push(format!("--bk-wide:{}", token_rem(w)));
    }
    if let Some(w) = num("wideSides").filter(|w| *w != 0.0) {
        root.push(format!("--bk-wide-sides:clamp(1rem,{}vw,{})", html::fixed4(w / 16.0), token_rem(w)));
    }
    let schemes: Vec<&Json> = theme.get("schemes").and_then(Json::as_array).map(|a| a.iter().collect()).unwrap_or_default();
    let light_id = theme.get("lightScheme").and_then(Json::as_str).unwrap_or("");
    let light = schemes.iter().find(|s| s.get("id").and_then(Json::as_str) == Some(light_id)).or(schemes.first());
    if let Some(l) = light {
        let v = solid_button(l);
        if !v.is_empty() {
            root.push(v);
        }
    }
    let ids: Vec<String> = schemes.iter().filter_map(|s| s.get("id").and_then(Json::as_str)).map(|id| format!(".color-{id}")).collect();
    let mut css = format!(":root{{{SCHEME_BRIDGE};{}}}", root.join(";"));
    if !ids.is_empty() {
        css.push_str(&format!("{}{{{SCHEME_BRIDGE}}}", ids.join(",")));
    }
    for s in &schemes {
        let v = solid_button(s);
        if let (false, Some(id)) = (v.is_empty(), s.get("id").and_then(Json::as_str)) {
            css.push_str(&format!(".color-{id}{{{v}}}"));
        }
    }
    css.push_str(CARD_TITLE_STILL);
    Some(css)
}

/// `emiRootAttrs(theme)`.
fn emi_root_attrs(theme: &Json) -> Vec<(String, String)> {
    let state = theme.pointer("/appEmbeds/emi-pay-later~1Offers");
    let on = state.and_then(|s| s.get("enabled")) == Some(&Json::Bool(true));
    let setting = |k: &str| on && state.and_then(|s| s.pointer(&format!("/settings/{k}"))) != Some(&Json::Bool(false));
    vec![
        ("data-card-emi".into(), if setting("onCards") { "on" } else { "off" }.into()),
        ("data-emi-price".into(), if setting("underPrice") { "on" } else { "off" }.into()),
    ]
}

/// The document's Blocks parts: stylesheets + tokens in the head, `<html>` attributes, scripts.
pub fn document_parts(
    theme: &Json,
    view: Option<&BrowseView>,
    product: Option<&crate::pages::render::main_product::load::Loaded>,
    content: &content::Content,
    money_format: Option<&str>,
    market: Option<&str>,
    chrome: &chrome::Chrome,
    groups: [&[Json]; 3],
) -> super::document::BlocksParts {
    let [template_items, header_items, footer_items] = groups;
    let mut head: String = stylesheets().iter().map(|h| format!("<link rel=\"stylesheet\" href=\"{}\">", esc(h))).collect();
    if let Some(css) = shell_css(theme) {
        head.push_str(&format!("<style>{css}</style>"));
    }
    let mut client = header::client_data(&[header_items, footer_items], Some(chrome));
    // Prices in the header's lists read as the store writes them (`useFormatPaise`).
    if let (Some(o), Some(f)) = (client.as_object_mut(), money_format) {
        o.insert("moneyFormat".into(), Json::String(f.to_string()));
    }
    // In a market they convert (`formatPresentment`): `breaksMarket`'s rate, rounding and locale.
    if let (Some(o), Some(m)) = (client.as_object_mut(), market.and_then(|m| serde_json::from_str::<Json>(m).ok())) {
        o.insert("market".into(), m);
    }
    let mut scripts = vec![];
    if let Some(view) = view {
        scripts.push(browse::script_body(view));
    }
    if let Some(p) = product {
        scripts.push(product::script_body(&[template_items], p, &chrome.product, money_format));
        scripts.push(product_below::script_body(&[template_items], p, &chrome.below, money_format));
    }
    scripts.push(content_kit::script_body(&[template_items]));
    scripts.push(home_script::script_body(&[template_items]));
    scripts.push(sections::script_body(&[template_items, header_items, footer_items]));
    scripts.push(more::script_body(&[template_items, header_items, footer_items]));
    // A card's Quick add (`card_script.rs`), once for every grid on the page.
    scripts.push(card_script::script_body(&[template_items, header_items, footer_items]));
    // Card pictures as a film strip (`card_strip.rs`): the other pictures and the pointer handlers.
    let cards: Vec<&CardProduct> = view.map(|v| v.products.iter().collect::<Vec<_>>()).unwrap_or_default().into_iter().chain(content.grids.values().flatten()).collect();
    scripts.push(card_strip::script_body(&[template_items, header_items, footer_items], &cards));
    // The PIN code delivery check on a product page: the plain box's script answers it.
    if (product.is_some() || content.product_page) && template_items.iter().any(|i| i.to_string().contains("\"BlocksDeliveryEstimate\"")) {
        scripts.push(crate::pages::render::main_product::seo::DELIVERY_ISLAND.to_string());
    }
    scripts.push(product_kit::script_body(&[template_items], content));
    scripts.push(cart::script_body(content.cart.as_ref().and_then(|c| c.page.as_ref())));
    scripts.push(header::script(&client));
    scripts.push(footer::script_body(&[header_items, footer_items]));
    super::document::BlocksParts { head, html_attrs: emi_root_attrs(theme), scripts: scripts.into_iter().filter(|s| !s.is_empty()).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn render(item: Json) -> (String, Vec<String>) {
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: None };
        let mut out = String::new();
        draw(&item, Cx { page: &page, card: None }, &mut out);
        let skips = page.skips.borrow().clone();
        (out, skips)
    }

    #[test]
    fn unknown_block_hands_back() {
        let (out, skips) = render(json!({ "type": "BlocksNoSuch", "props": { "id": "x" } }));
        assert_eq!(out, "");
        assert_eq!(skips, vec!["blocks:BlocksNoSuch".to_string()]);
    }

    #[test]
    fn hidden_block_is_left_out() {
        let (out, skips) = render(json!({ "type": "BlocksNoSuch", "props": { "_hidden": true } }));
        assert_eq!((out.as_str(), skips.len()), ("", 0));
    }

    #[test]
    fn detects_blocks_theme() {
        assert!(is_blocks_theme(&json!({ "themePacks": ["zero-drift", "blocks"] })));
        assert!(!is_blocks_theme(&json!({ "themePacks": [] })));
        assert!(!is_blocks_theme(&json!({})));
    }
}
