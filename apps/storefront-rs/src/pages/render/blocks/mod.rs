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
pub mod card_data;
pub mod html;
pub mod layout;

use crate::pages::data::db::Tx;
use crate::pages::routes::Kind;
use crate::AnyErr;
use axum::body::Body;
use axum::http::{header, StatusCode};
use axum::response::Response;
use html::{esc, leaf_box, Style};
use serde_json::Value as Json;
use std::cell::RefCell;
use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};
use uuid::Uuid;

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
    layout::writer(kind).or_else(|| card::writer(kind)).or_else(|| browse::writer(kind))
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
fn intern(s: String) -> &'static str {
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
pub struct Drawn {
    pub header: String,
    pub main: String,
    pub footer: String,
    pub skips: Vec<String>,
}

/// One template's visible top-level sections drawn (`renderTemplate`).
fn draw_template(items: &[Json], cx: Cx<'_>) -> String {
    let mut out = String::new();
    for item in items {
        draw(item, cx, &mut out);
    }
    out
}

/// A page on a Blocks theme, or why Next draws it. Phase 1 draws collection pages; every other
/// kind hands back `blocks:page:<kind>`. With `force` (local parity runs) every reason is put in
/// `ignored` and the page is drawn with the blocks it can draw.
#[allow(clippy::too_many_arguments)]
pub async fn page(
    tx: &Tx<'_>,
    req: &super::PageRequest<'_>,
    kind: &Kind,
    theme_id: Uuid,
    store_name: &str,
    own_suffix: &str,
    force: bool,
    ignored: &mut Vec<&'static str>,
    started: std::time::Instant,
) -> Result<Result<Response, &'static str>, AnyErr> {
    macro_rules! skip {
        ($r:expr) => {{
            let r: &'static str = $r;
            if force {
                ignored.push(r);
            } else {
                return Ok(Err(r));
            }
        }};
    }
    let Kind::Collection(handle) = kind else {
        return Ok(Err(intern(format!("blocks:page:{}", super::page_kind_name(kind)))));
    };
    if req.market.is_some() {
        skip!("blocks:market");
    }
    let money_format = crate::pages::data::source::money_format(tx).await?;
    let mut loaded = match browse::load(tx, handle, req.query, req.origin, store_name, money_format.as_deref()).await? {
        Ok(l) => l,
        Err(why) => return Ok(Err(why)),
    };
    let suffix = if loaded.suffix.is_empty() { own_suffix.to_string() } else { loaded.suffix.clone() };
    let mut groups: Vec<Vec<Json>> = Vec::new();
    for key in ["collection", "header", "footer"] {
        let sfx = if key == "collection" { suffix.as_str() } else { "" };
        match super::template_row(tx, theme_id, key, sfx).await? {
            Some(row) => groups.push(super::template_items(&row)),
            // No stored row: Next draws the Blocks theme's code default (`blocksPageTemplate`).
            None => {
                skip!(intern(format!("blocks:no-template:{key}")));
                groups.push(vec![]);
            }
        }
    }
    // `picturesWanted`: a Card image that scrubs through more pictures than the route loaded gets
    // the cards loaded again with that many, and their pictures swapped in.
    let want = card_data::pictures_wanted(&Json::Array(groups[0].clone()));
    if want > card_data::COLLECTION_PICTURES && !loaded.view.products.is_empty() {
        let handles: Vec<String> = loaded.view.products.iter().map(|p| p.handle.clone()).collect();
        let more = card_data::load(tx, &handles, want).await?;
        for p in loaded.view.products.iter_mut() {
            if let Some(m) = more.iter().find(|m| m.id == p.id) {
                p.images = m.images.clone();
            }
        }
    }
    let page = Page { browse: Some(&loaded.view), money_format: money_format.as_deref(), skips: RefCell::new(vec![]) };
    let cx = Cx { page: &page, card: None };
    let drawn = Drawn {
        main: draw_template(&groups[0], cx),
        header: draw_template(&groups[1], cx),
        footer: draw_template(&groups[2], cx),
        skips: page.skips.borrow().clone(),
    };
    for s in &drawn.skips {
        skip!(intern(s.clone()));
    }
    // Phase 1: a bare document around the drawn groups (the theme's head, tokens and stylesheet
    // come with phase 2); only parity runs see it, as every live header still hands back.
    let body = format!(
        "<!DOCTYPE html><html lang=\"en\"><head><meta charSet=\"utf-8\"/><title>{}</title><link rel=\"canonical\" href=\"{}\"/></head><body>{}<main id=\"MainContent\" data-section-files=\"\" tabindex=\"-1\" role=\"main\">{}</main>{}{}</body></html>",
        esc(&loaded.title),
        esc(&loaded.canonical),
        drawn.header,
        drawn.main,
        drawn.footer,
        browse::script(&loaded.view),
    );
    let mut res = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CACHE_CONTROL, "private, no-cache, no-store, max-age=0")
        .header("x-rs-render-ms", format!("{:.1}", started.elapsed().as_secs_f64() * 1000.0))
        .header("x-rs-blocks", "1");
    if !ignored.is_empty() {
        res = res.header("x-rs-ignored", ignored.join(","));
    }
    Ok(Ok(res.body(Body::from(body)).unwrap()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn render(item: Json) -> (String, Vec<String>) {
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]) };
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
