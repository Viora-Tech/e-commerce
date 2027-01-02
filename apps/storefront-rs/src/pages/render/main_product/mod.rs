//! The product page's buy box (our `MainProduct` section, which an imported theme's product
//! template holds in place of the theme's main section) written as plain HTML: the Rust side of
//! `apps/storefront/src/lib/plain-html/main-product/` (`html.ts`, `settings.ts`, `load.ts`,
//! `page.ts`). Next and Rust write the same bytes: the writer and settings by the generated cases
//! (`generated/main-product-cases.json`, `tools/page_parity/gen_main_product.ts`), the data and
//! the whole page by `tools/page_parity/whole.py` product cases.

#![allow(dead_code)] // Settings the plain writer reads only to skip (stacked gallery, lens, ...).

pub mod breaks;
pub mod deals;
pub mod emi;
pub mod emi_plans;
pub mod reviews_widget;
pub mod reviews;
pub mod html;
pub mod lexical;
pub mod load;
pub mod notify;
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
    /// `media.thumbhash` (the blur a `Picture` draws under an eager picture).
    #[serde(default)]
    pub thumbhash: Option<String>,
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
    /// The variant's "Allow pre-order" switch (`preorderOf(v).enabled`).
    #[serde(default)]
    pub preorder: bool,
    /// Pre-order units left under the limit, beyond stock (`preorderRoom`); None when unlimited.
    #[serde(default)]
    pub preorder_room: Option<i64>,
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
    /// A launch date still ahead (`launch`): ISO time, its words and the countdown at load time.
    pub launch: Option<Launch>,
    /// The product's pre-order terms outside a campaign (`preorder`); None when off.
    pub preorder: Option<Preorder>,
    /// The market's pricing when it shows another currency or adjusts rupees (`pricing`).
    pub pricing: Option<crate::pages::data::pricing::MarketPricing>,
    /// Outside the market's catalog (`notSoldHere`): the page shows, never sells.
    pub not_sold_here: bool,
}

/// `MarketPricing` as the generated cases write it (JSON, variant ids as keys).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PricingJson {
    pub currency: String,
    pub rate: f64,
    pub adjustment_bp: f64,
    pub rounding: String,
    #[serde(default)]
    pub fixed_minor: BTreeMap<String, i64>,
    #[serde(default)]
    pub compare_at_fixed_minor: BTreeMap<String, i64>,
    #[serde(default)]
    pub hide_compare_at: bool,
}

impl PricingJson {
    pub fn pricing(self) -> crate::pages::data::pricing::MarketPricing {
        let ids = |m: BTreeMap<String, i64>| m.into_iter().filter_map(|(k, v)| uuid::Uuid::parse_str(&k).ok().map(|u| (u, v))).collect();
        crate::pages::data::pricing::MarketPricing {
            currency: self.currency,
            rate: self.rate,
            adjustment_bp: self.adjustment_bp,
            rounding: self.rounding,
            fixed_minor: ids(self.fixed_minor),
            compare_at_fixed_minor: ids(self.compare_at_fixed_minor),
            hide_compare_at: self.hide_compare_at,
        }
    }
}

/// `PlainPreorder`: the pre-order's words under the button.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preorder {
    pub button_label: String,
    /// The expected ship date in the store's words (`date_ist`).
    pub ship_date: Option<String>,
    pub note: Option<String>,
    pub deposit: Option<Deposit>,
    pub non_refundable_days: Option<i64>,
    /// A campaign's badge words, its pre-order price (when it differs) and its colours.
    #[serde(default)]
    pub badge_text: Option<String>,
    #[serde(default)]
    pub price_paise: Option<i64>,
    #[serde(default)]
    pub colours: Option<Colours>,
}

/// `campaignColours`: a campaign's hex colours (anything else dropped).
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Colours {
    pub button_background: Option<String>,
    pub button_text: Option<String>,
    pub badge_background: Option<String>,
    pub badge_text: Option<String>,
}

/// `DepositPreview`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Deposit {
    pub pay_now_paise: i64,
    pub pay_later_paise: i64,
}

const MONTHS_SHORT: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
const MONTHS_LONG: [&str; 12] =
    ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/// `formatInZone(at, { dateStyle: 'medium' })`: en-IN in India time ("28 Dec 2026", "3 Sept 2027").
pub fn date_ist(at: chrono::DateTime<chrono::Utc>) -> String {
    use chrono::Datelike;
    let t = at + chrono::Duration::minutes(330);
    format!("{} {} {}", t.day(), MONTHS_SHORT[t.month0() as usize], t.year())
}

/// The pre-order note's `{ship_date}` ("30 November 2026") and `{ship_month}` ("November 2026"):
/// en-GB in India time (`note.ts`).
pub fn note_date_ist(at: chrono::DateTime<chrono::Utc>, month_only: bool) -> String {
    use chrono::Datelike;
    let t = at + chrono::Duration::minutes(330);
    let month = MONTHS_LONG[t.month0() as usize];
    if month_only {
        format!("{month} {}", t.year())
    } else {
        format!("{} {month} {}", t.day(), t.year())
    }
}

/// `preorderNoteText`: the product's note, else the store's, with the ship date filled in; None
/// when neither has one, or it names the ship date and none is set.
pub fn preorder_note_text(product: Option<&str>, store: Option<&str>, ship: Option<chrono::DateTime<chrono::Utc>>) -> Option<String> {
    let note = product.map(js_trim).filter(|n| !n.is_empty()).or_else(|| store.map(js_trim).filter(|n| !n.is_empty()))?;
    // `/\{\s*(ship_date|ship_month)\s*\}/gi`.
    let mut out = String::new();
    let mut needs = false;
    let mut rest = note;
    while let Some(open) = rest.find('{') {
        let after = &rest[open + 1..];
        let inner_end = after.find('}');
        let key = inner_end.map(|e| after[..e].trim_matches(|c: char| c.is_whitespace()).to_ascii_lowercase());
        match (inner_end, key.as_deref()) {
            (Some(e), Some(k @ ("ship_date" | "ship_month"))) if !after[..e].trim().contains(char::is_whitespace) => {
                needs = true;
                out.push_str(&rest[..open]);
                match ship {
                    Some(d) => out.push_str(&note_date_ist(d, k == "ship_month")),
                    None => return None,
                }
                rest = &after[e + 1..];
            }
            _ => {
                out.push_str(&rest[..=open]);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    let _ = needs;
    Some(out)
}

/// JavaScript's `trim()` whitespace.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `PlainMainProductInput['launch']`.
#[derive(Clone, Debug, Deserialize)]
pub struct Launch {
    pub at: String,
    pub when: String,
    pub countdown: String,
}

impl Launch {
    /// `launchOf`: None once the time has come.
    pub fn of(at: Option<chrono::DateTime<chrono::Utc>>, now: chrono::DateTime<chrono::Utc>) -> Option<Launch> {
        let at = at?;
        let ms = (at - now).num_milliseconds();
        if ms <= 0 {
            return None;
        }
        Some(Launch { at: at.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(), when: when_ist(at), countdown: countdown(ms) })
    }
}

/// `formatCountdown`.
pub fn countdown(ms: i64) -> String {
    let t = ms.div_euclid(1000);
    let (d, h, m) = (t / 86400, (t % 86400) / 3600, (t % 3600) / 60);
    if d > 0 {
        format!("{d}d {h}h")
    } else if h > 0 {
        format!("{h}h {m}m")
    } else {
        format!("{m}m")
    }
}

/// `formatInZone(at, { dateStyle: 'medium', timeStyle: 'short' })`: en-IN in India time, as
/// Node's ICU writes it ("5 Jan 2027, 8:35 am", "3 Sept 2027, 12:00 pm").
pub fn when_ist(at: chrono::DateTime<chrono::Utc>) -> String {
    use chrono::{Datelike, Timelike};
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
    let t = at + chrono::Duration::minutes(330);
    let h = t.hour();
    let h12 = if h % 12 == 0 { 12 } else { h % 12 };
    format!("{} {} {}, {}:{:02} {}", t.day(), MONTHS[t.month0() as usize], t.year(), h12, t.minute(), if h < 12 { "am" } else { "pm" })
}

#[cfg(test)]
mod launch_tests {
    use super::{countdown, date_ist, preorder_note_text, when_ist};
    use chrono::{TimeZone, Utc};

    #[test]
    fn words_as_node_writes_them() {
        let at = |y, mo, d, h, mi| Utc.with_ymd_and_hms(y, mo, d, h, mi, 0).unwrap();
        assert_eq!(when_ist(at(2026, 12, 28, 12, 30)), "28 Dec 2026, 6:00 pm");
        assert_eq!(when_ist(at(2027, 1, 5, 3, 5)), "5 Jan 2027, 8:35 am");
        assert_eq!(when_ist(at(2026, 12, 28, 18, 45)), "29 Dec 2026, 12:15 am");
        assert_eq!(when_ist(at(2027, 9, 3, 6, 30)), "3 Sept 2027, 12:00 pm");
        assert_eq!(countdown(3 * 86_400_000 + 5 * 3_600_000 + 1000), "3d 5h");
        assert_eq!(countdown(2 * 3_600_000 + 61_000), "2h 1m");
        assert_eq!(countdown(59_999), "0m");
        assert_eq!(date_ist(at(2027, 9, 2, 20, 0)), "3 Sept 2027");
        let ship = Some(at(2026, 11, 29, 20, 0));
        assert_eq!(
            preorder_note_text(Some("  "), Some("Arrives end of { ship_month } ({SHIP_DATE}) {x} {ship_date"), ship).as_deref(),
            Some("Arrives end of November 2026 (30 November 2026) {x} {ship_date")
        );
        assert_eq!(preorder_note_text(Some("Own note"), Some("Store"), None).as_deref(), Some("Own note"));
        assert_eq!(preorder_note_text(None, Some("By {ship_date}"), None), None);
        assert_eq!(preorder_note_text(None, Some(" "), ship), None);
    }
}
