//! Shopify app blocks and app embeds in imported themes. Port of
//! `packages/core/src/theme-import/app-block-slots.ts` (which app blocks one of our widgets
//! draws, and the slot attribute), `app-blocks.ts` (the `block` object's `@app` type, the slot or
//! editor placeholder HTML) and `imported-app-embeds.ts` (embeds under `settings.blocks`).

use super::schema::field;
use crate::liquid::tags::shopify::escape_attr;
use crate::liquid::value::*;
use percent_encoding::percent_decode_str;
use regex::Regex;
use std::sync::OnceLock;

/// The attribute on a slot the storefront fills with one of our widgets.
pub const APP_BLOCK_SLOT_ATTR: &str = "data-commerce-app-block";
/// The attribute on the editor's placeholder for an app block none of our apps draws.
pub const APP_BLOCK_MISSING_ATTR: &str = "data-commerce-app-block-missing";

/// Where an app block's own type rides on the `block` object (its `type` reads `@app`).
pub const APP_BLOCK_TYPE_KEY: &str = "commerce_app_type";
/// Shopify's `block.type` for an app block.
pub const APP_BLOCK_LIQUID_TYPE: &str = "@app";

/// Our widgets that stand in for app blocks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppBlockSlot {
    Reviews,
    ReviewsCarousel,
    ProductOffers,
}

impl AppBlockSlot {
    pub fn name(self) -> &'static str {
        match self {
            AppBlockSlot::Reviews => "reviews",
            AppBlockSlot::ReviewsCarousel => "reviews-carousel",
            AppBlockSlot::ProductOffers => "product-offers",
        }
    }
}

fn re(cell: &'static OnceLock<Regex>, src: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(src).expect("app block regex"))
}

fn app_block_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"(?i)^shopify://apps/([^/]+)/blocks/([^/]+)")
}

/// Whether a block's type names a Shopify app block rather than a theme block.
pub fn is_app_block_type(t: &str) -> bool {
    app_block_re().is_match(t)
}

/// The widget of ours that draws an app block, or `None` when we have none for it.
pub fn app_block_slot(t: &str) -> Option<AppBlockSlot> {
    static REVIEWS_APPS: OnceLock<Regex> = OnceLock::new();
    static REVIEW_WIDGET: OnceLock<Regex> = OnceLock::new();
    static CARDS: OnceLock<Regex> = OnceLock::new();
    static OFFERS: OnceLock<Regex> = OnceLock::new();
    static JUDGEME: OnceLock<Regex> = OnceLock::new();
    let c = app_block_re().captures(t)?;
    let app = c.get(1).map_or("", |m| m.as_str());
    let block = c.get(2).map_or("", |m| m.as_str());
    if re(&JUDGEME, r"(?i)^judge-me").is_match(app) && re(&CARDS, r"(?i)^cards_carousel$").is_match(block) {
        return Some(AppBlockSlot::ReviewsCarousel);
    }
    if re(&OFFERS, r"(?i)^(kaching[\w-]*|bundler[\w-]*|frequently[\w-]*bought[\w-]*|fbt[\w-]*|fast-bundle[\w-]*|selleasy[\w-]*|wide-bundles?[\w-]*|bundle[\w-]*)$").is_match(app) {
        return Some(AppBlockSlot::ProductOffers);
    }
    let reviews_app = re(&REVIEWS_APPS, r"(?i)^(judge-me[\w-]*|loox[\w-]*|yotpo[\w-]*|okendo[\w-]*|stamped[\w-]*|product-reviews)$").is_match(app);
    let widget = re(&REVIEW_WIDGET, r"(?i)^(review_widget|reviews?_widget|reviews?|product[_-]reviews?|main[_-]widget)$").is_match(block);
    (reviews_app && widget).then_some(AppBlockSlot::Reviews)
}

/// `judge-me-reviews` → `Judge me reviews`.
fn words(handle: &str) -> String {
    static SEP: OnceLock<Regex> = OnceLock::new();
    let text = re(&SEP, r"[-_]+").replace_all(handle, " ").trim().to_string();
    let mut chars = text.chars();
    match chars.next() {
        None => String::new(),
        Some(f) => f.to_uppercase().collect::<String>() + &chars.as_str().to_lowercase(),
    }
}

/// An app block's name for the merchant: the app, then the block (`Klaviyo: Back in stock`).
pub fn app_block_name(t: &str) -> String {
    let Some(c) = app_block_re().captures(t) else { return String::new() };
    let decode = |s: &str| percent_decode_str(s).decode_utf8_lossy().into_owned();
    let app = words(&decode(c.get(1).map_or("", |m| m.as_str())));
    let block = words(&decode(c.get(2).map_or("", |m| m.as_str())));
    if !block.is_empty() && block.to_lowercase() != app.to_lowercase() {
        format!("{app}: {block}")
    } else {
        app
    }
}

/// The `block` object's type fields for one stored block type (`liquidBlockType`).
pub fn liquid_block_type(t: &str, into: &mut Obj) {
    if is_app_block_type(t) {
        into.insert("type", Value::from(APP_BLOCK_LIQUID_TYPE));
        into.insert(APP_BLOCK_TYPE_KEY, Value::from(t));
    } else {
        into.insert("type", Value::from(t));
    }
}

fn read(v: &Value, key: &str) -> Value {
    crate::liquid::context::read_property(v, &Value::from(key))
}

/// The block's real type: the app's own for an app block, else its type (`sourceType`).
pub fn source_type(block: &Value) -> String {
    if let Value::Str(s) = read(block, APP_BLOCK_TYPE_KEY) {
        return s.to_string();
    }
    match read(block, "type") {
        Value::Str(s) => s.to_string(),
        _ => String::new(),
    }
}

/// Whether a Liquid `block` object is an app block (`isLiquidAppBlock`).
pub fn is_liquid_app_block(block: &Value) -> bool {
    if !matches!(block, Value::Object(_) | Value::Drop(_) | Value::Array(_)) {
        return false;
    }
    is_app_block_type(&source_type(block))
}

const PLACEHOLDER_STYLE: &str = "margin:0.75rem 0;padding:0.75rem 1rem;border:0.0625rem dashed currentColor;border-radius:0.5rem;opacity:0.7;font:500 0.875rem/1.4 system-ui,sans-serif";

/// What an app block prints (`appBlockHtml`). `design_mode`: the editor canvas; `reviews_ready`:
/// the Reviews data pass has run (`ctx.cache.judgeme()` is not null).
pub fn app_block_html(block: &Value, design_mode: bool, reviews_ready: bool) -> String {
    let t = source_type(block);
    let slot = if t.is_empty() { None } else { app_block_slot(&t) };
    let attrs = match read(block, "shopify_attributes") {
        Value::Str(s) => format!(" {s}"),
        _ => String::new(),
    };
    // Reviews slots wait for the Reviews data pass; the offers slot is filled in the browser.
    let slot = match slot {
        Some(s) if s == AppBlockSlot::ProductOffers || reviews_ready => s,
        _ => return missing_app_block(&t, &attrs, design_mode),
    };
    let heading = if slot == AppBlockSlot::Reviews {
        "<h2 class=\"commerce-app-block__heading h4\">Customer reviews</h2>"
    } else {
        ""
    };
    format!(
        "<div class=\"commerce-app-block commerce-app-block--{n}\" {APP_BLOCK_SLOT_ATTR}=\"{e}\"{attrs}>{heading}</div>",
        n = slot.name(),
        e = escape_attr(slot.name())
    )
}

/// An app block none of our apps draws: a dashed box in the editor, nothing on the storefront.
fn missing_app_block(t: &str, attrs: &str, design_mode: bool) -> String {
    if !design_mode || !is_app_block_type(t) {
        return String::new();
    }
    let name = escape_attr(&app_block_name(t));
    format!(
        "<div class=\"commerce-app-block commerce-app-block--missing\" {APP_BLOCK_MISSING_ATTR}=\"{name}\" style=\"{PLACEHOLDER_STYLE}\"{attrs}>App block: {name} (not available)</div>"
    )
}

/// One app embed the imported theme was saved with (`ImportedAppEmbed`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportedAppEmbed {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub enabled: bool,
    /// `inbox`, `reviews`, or `None` when no app of ours draws it.
    pub ours: Option<&'static str>,
}

fn ours_for(t: &str) -> Option<&'static str> {
    static APP: OnceLock<Regex> = OnceLock::new();
    let app = re(&APP, r"(?i)^shopify://apps/([^/]+)/")
        .captures(t)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_lowercase())
        .unwrap_or_default();
    if app == "inbox" || app == "shopify-inbox" {
        Some("inbox")
    } else if app.starts_with("judge-me") {
        Some("reviews")
    } else {
        None
    }
}

/// The app embeds in an imported theme's settings (`current.blocks`), in saved order.
pub fn imported_app_embeds(settings: &Value) -> Vec<ImportedAppEmbed> {
    let Some(Value::Object(blocks)) = field(settings, "blocks") else { return Vec::new() };
    blocks
        .iter()
        .filter_map(|(id, raw)| {
            let Value::Object(_) = raw else { return None };
            let Value::Str(t) = read(raw, "type") else { return None };
            if !is_app_block_type(&t) {
                return None;
            }
            Some(ImportedAppEmbed {
                id: id.to_string(),
                kind: t.to_string(),
                name: app_block_name(&t),
                enabled: !matches!(read(raw, "disabled"), Value::Bool(true)),
                ours: ours_for(&t),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slots_and_names() {
        let t = "shopify://apps/judge-me-reviews/blocks/review_widget/abc";
        assert_eq!(app_block_slot(t), Some(AppBlockSlot::Reviews));
        assert_eq!(app_block_slot("shopify://apps/judge-me-reviews/blocks/cards_carousel/x"), Some(AppBlockSlot::ReviewsCarousel));
        assert_eq!(app_block_slot("shopify://apps/kaching-bundles/blocks/deals/x"), Some(AppBlockSlot::ProductOffers));
        assert_eq!(app_block_slot("shopify://apps/klaviyo/blocks/back_in_stock/x"), None);
        assert_eq!(app_block_name("shopify://apps/klaviyo/blocks/back_in_stock/x"), "Klaviyo: Back in stock");
        assert_eq!(app_block_name("shopify://apps/inbox/blocks/inbox/x"), "Inbox");
    }

    #[test]
    fn html_for_a_block() {
        let mut o = Obj::new();
        liquid_block_type("shopify://apps/judge-me-reviews/blocks/review_widget/abc", &mut o);
        o.insert("shopify_attributes", Value::from("data-block-id=\"b\""));
        let b = Value::from(o);
        assert!(is_liquid_app_block(&b));
        assert_eq!(app_block_html(&b, false, false), "");
        assert_eq!(
            app_block_html(&b, false, true),
            "<div class=\"commerce-app-block commerce-app-block--reviews\" data-commerce-app-block=\"reviews\" data-block-id=\"b\"><h2 class=\"commerce-app-block__heading h4\">Customer reviews</h2></div>"
        );
    }
}
