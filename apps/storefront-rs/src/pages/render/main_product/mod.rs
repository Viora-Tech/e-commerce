//! The product page's buy box (our `MainProduct` section, which an imported theme's product
//! template holds in place of the theme's main section) written as plain HTML: the Rust side of
//! `apps/storefront/src/lib/plain-html/main-product/` (`html.ts`, `settings.ts`, `load.ts`,
//! `page.ts`). Next and Rust write the same bytes: the writer and settings by the generated cases
//! (`generated/main-product-cases.json`, `tools/page_parity/gen_main_product.ts`), the data and
//! the whole page by `tools/page_parity/whole.py` product cases.

#![allow(dead_code)] // Settings the plain writer reads only to skip (stacked gallery, lens, ...).

pub mod breaks;
pub mod emi;
pub mod reviews;
pub mod html;
pub mod load;
pub mod seo;
pub mod sanitize;
pub mod settings;

use serde::Deserialize;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct ImageCopy {
    pub avif: String,
    pub webp: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlainImage {
    pub url: String,
    pub alt: Option<String>,
    pub content_type: Option<String>,
    /// `media.variants`: width (as text) to its copies. Kept in the order widths sort.
    pub variants: Option<BTreeMap<String, ImageCopy>>,
    pub width: Option<i64>,
    /// A video's smaller copy, which the gallery plays (`videoSrc`).
    #[serde(default)]
    pub compact_url: Option<String>,
}

impl PlainImage {
    /// `isVideo`.
    pub fn is_video(&self) -> bool {
        self.content_type.as_deref().is_some_and(|c| c.starts_with("video/"))
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlainVariant {
    pub id: String,
    pub title: String,
    pub price_paise: Option<i64>,
    pub mrp_paise: Option<i64>,
    pub available: i64,
    pub purchasable: bool,
    pub option_value_ids: Vec<String>,
    pub image_url: Option<String>,
    pub image_urls: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct OptionValue {
    pub id: String,
    pub value: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct PlainOption {
    pub id: String,
    pub name: String,
    pub values: Vec<OptionValue>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Crumb {
    pub title: String,
    pub url: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct FieldText {
    pub text: String,
    pub html: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlainProduct {
    pub id: String,
    pub handle: String,
    pub title: String,
    pub vendor: Option<String>,
    pub product_type: Option<String>,
    pub collection: Option<Crumb>,
    pub images: Vec<PlainImage>,
    pub options: Vec<PlainOption>,
    pub variants: Vec<PlainVariant>,
    pub fields: BTreeMap<String, FieldText>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyPanel {
    pub title: String,
    pub text: String,
    pub href: String,
    pub link_label: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Accordion {
    pub title: String,
    pub body: String,
    #[serde(rename = "metafieldKey")]
    pub metafield_key: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Badge {
    pub icon: String,
    pub label: String,
}

/// `PlainSettings`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub show_emi_hint: bool,
    pub show_tax_note: bool,
    pub show_saving: bool,
    pub show_upi_price: bool,
    pub show_dispatch_line: bool,
    pub show_delivery_estimate: bool,
    pub gallery_layout: String,
    pub lens_zoom: bool,
    pub show_vendor: bool,
    pub show_rating: bool,
    pub show_rating_invite: bool,
    pub show_preorder_badge: bool,
    pub rating_value: f64,
    pub rating_count: i64,
    pub show_payment_signals: bool,
    pub payment_note: String,
    pub upi_percent: f64,
    pub offer_heading: String,
    pub offer_body: String,
    pub offer_support_label: String,
    pub offer_support_url: String,
    pub show_stock_bar: bool,
    pub stock_threshold: f64,
    pub show_preorder_link: bool,
    pub preorder_link_url: String,
    pub delivery_text: String,
    pub show_specs: bool,
    pub spec_fields: String,
    pub spec_rows: String,
    pub show_description: bool,
    pub show_accordions: bool,
    pub accordions: Vec<Accordion>,
    pub show_policy_panels: bool,
    pub show_trust_badges: bool,
    pub trust_badges: Vec<Badge>,
    pub trust_whatsapp_label: String,
    pub show_assurance: bool,
    pub assurance_returns: String,
    pub assurance_returns_preorder: String,
    pub show_returns_line: bool,
    pub show_whatsapp_ask: bool,
    pub whatsapp_number: String,
    pub whatsapp_message: String,
    pub show_share: bool,
    pub uppercase_title: bool,
    pub add_to_cart_style: String,
    pub trust_badges_layout: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct UpiDiscount {
    #[serde(rename = "type")]
    pub kind: String,
    pub value: f64,
}

/// `PlainMainProductInput`.
#[derive(Clone, Debug)]
pub struct Input {
    pub product: PlainProduct,
    pub settings: Settings,
    pub upi_discount: Option<UpiDiscount>,
    pub money_format: Option<String>,
    pub policy_panels: Vec<PolicyPanel>,
}
