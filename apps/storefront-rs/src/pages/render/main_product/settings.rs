//! `plainSettings` (apps/storefront/src/lib/plain-html/main-product/settings.ts): the template's
//! saved `MainProduct` props over the imported-theme defaults (`withImportedDefaults`) and ours
//! (`mainProductSettings`), every copy value a string, rich copy sanitised (`sanitize.rs`).
//! Checked by the `settings` of every case in `generated/main-product-cases.json`.

use super::sanitize::rich;
use super::{Accordion, Badge, Settings};
use serde_json::{Map, Value as Json};
use std::sync::OnceLock;

const DEFAULTS_JSON: &str = include_str!("../generated/main-product-defaults.json");

/// (ours, imported) defaults.
fn defaults() -> &'static (Map<String, Json>, Map<String, Json>) {
    static D: OnceLock<(Map<String, Json>, Map<String, Json>)> = OnceLock::new();
    D.get_or_init(|| {
        let v: Json = serde_json::from_str(DEFAULTS_JSON).expect("main-product-defaults.json");
        let obj = |k: &str| v.get(k).and_then(Json::as_object).cloned().unwrap_or_default();
        (obj("defaults"), obj("imported"))
    })
}

/// Why a section's settings cannot be resolved here: rich copy the sanitiser is unsure of.
pub const UNSURE: &str = "main-product:rust-richtext";

/// `plainSettings(props, rating)`; `Err(UNSURE)` when rich copy is beyond `sanitize.rs`.
pub fn plain_settings(props: &Json, rating: Option<(f64, i64)>) -> Result<Settings, &'static str> {
    let (d, imported) = defaults();
    // `withImportedDefaults`: saved props over the imported defaults.
    let mut raw: Map<String, Json> = imported.clone();
    if let Some(p) = props.as_object() {
        for (k, v) in p {
            raw.insert(k.clone(), v.clone());
        }
    }
    let get = |k: &str| raw.get(k);
    let bool_of = |k: &str| match get(k) {
        Some(Json::Bool(b)) => *b,
        _ => d.get(k).and_then(Json::as_bool).unwrap_or(false),
    };
    let num_of = |k: &str| match get(k) {
        Some(Json::Number(n)) if n.as_f64().is_some_and(f64::is_finite) => n.as_f64().unwrap(),
        _ => d.get(k).and_then(Json::as_f64).unwrap_or(0.0),
    };
    let dstr = |k: &str| d.get(k).and_then(Json::as_str).unwrap_or("").to_string();
    // `str` / `text`: the saved string, else the default (a React node never reaches here).
    let str_of = |k: &str| match get(k) {
        Some(Json::String(s)) => s.clone(),
        _ => dstr(k),
    };
    let items = |k: &str| -> Vec<Map<String, Json>> {
        let list = match get(k) {
            Some(Json::Array(a)) => a.clone(),
            _ => d.get(k).and_then(Json::as_array).cloned().unwrap_or_default(),
        };
        list.into_iter().filter_map(|v| v.as_object().cloned()).collect()
    };
    let s = |m: &Map<String, Json>, k: &str| m.get(k).and_then(Json::as_str).map(str::to_string);
    let mut accordions = Vec::new();
    for a in items("accordions") {
        accordions.push(Accordion {
            title: s(&a, "title").unwrap_or_default(),
            body: rich(&s(&a, "body").unwrap_or_default()).ok_or(UNSURE)?,
            metafield_key: s(&a, "metafieldKey").unwrap_or_default().trim().to_string(),
        });
    }
    let trust_badges = items("trustBadges")
        .iter()
        .map(|b| Badge { icon: s(b, "icon").unwrap_or_else(|| "check".into()), label: s(b, "label").unwrap_or_default() })
        .collect();
    let pick = |k: &str, yes: &str, no: &str| if get(k).and_then(Json::as_str) == Some(yes) { yes.to_string() } else { no.to_string() };
    Ok(Settings {
        show_emi_hint: bool_of("showEmiHint"),
        show_tax_note: bool_of("showTaxNote"),
        show_saving: bool_of("showSaving"),
        show_upi_price: bool_of("showUpiPrice"),
        show_dispatch_line: bool_of("showDispatchLine"),
        show_delivery_estimate: bool_of("showDeliveryEstimate"),
        gallery_layout: pick("galleryLayout", "stacked", "rail"),
        lens_zoom: bool_of("lensZoom"),
        show_vendor: bool_of("showVendor"),
        show_rating: bool_of("showRating"),
        show_rating_invite: bool_of("showRatingInvite"),
        show_preorder_badge: bool_of("showPreorderBadge"),
        // The stars are the product's real figure (the page overrides any typed one).
        rating_value: rating.map_or(0.0, |r| r.0),
        rating_count: rating.map_or(0, |r| r.1),
        show_payment_signals: bool_of("showPaymentSignals"),
        payment_note: str_of("paymentNote"),
        upi_percent: num_of("upiPercent").clamp(0.0, 50.0),
        offer_heading: str_of("offerHeading"),
        offer_body: rich(&str_of("offerBody")).ok_or(UNSURE)?,
        offer_support_label: str_of("offerSupportLabel"),
        offer_support_url: str_of("offerSupportUrl"),
        show_stock_bar: bool_of("showStockBar"),
        stock_threshold: num_of("stockThreshold").max(1.0),
        show_preorder_link: bool_of("showPreorderLink"),
        preorder_link_url: str_of("preorderLinkUrl"),
        delivery_text: str_of("deliveryText"),
        show_specs: bool_of("showSpecs"),
        spec_fields: str_of("specFields"),
        spec_rows: str_of("specRows"),
        show_description: bool_of("showDescription"),
        show_accordions: bool_of("showAccordions"),
        accordions,
        show_policy_panels: bool_of("showPolicyPanels"),
        show_trust_badges: bool_of("showTrustBadges"),
        trust_badges,
        trust_whatsapp_label: str_of("trustWhatsappLabel"),
        show_assurance: bool_of("showAssurance"),
        assurance_returns: str_of("assuranceReturns"),
        assurance_returns_preorder: str_of("assuranceReturnsPreorder"),
        show_returns_line: bool_of("showReturnsLine"),
        show_whatsapp_ask: bool_of("showWhatsappAsk"),
        whatsapp_number: str_of("whatsappNumber"),
        whatsapp_message: str_of("whatsappMessage"),
        show_share: bool_of("showShare"),
        uppercase_title: bool_of("uppercaseTitle"),
        add_to_cart_style: pick("addToCartStyle", "solid", "outline"),
        trust_badges_layout: pick("trustBadgesLayout", "grid", "chips"),
    })
}

/// `unsupported`: a block of the box the plain writer does not draw yet, switched on.
pub fn unsupported(s: &Settings) -> Option<&'static str> {
    if s.gallery_layout == "stacked" {
        Some("main-product:stacked")
    } else if s.show_description {
        Some("main-product:description")
    } else if s.show_share {
        Some("main-product:share")
    } else if s.show_whatsapp_ask {
        Some("main-product:whatsapp")
    } else if s.show_assurance {
        Some("main-product:assurance")
    } else if s.show_delivery_estimate {
        Some("main-product:delivery-estimate")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("../generated/main-product-cases.json");

    #[test]
    fn settings_match_next() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        let mut bad = Vec::new();
        for c in &cases {
            let rating = c["rating"].as_object().map(|r| (r["value"].as_f64().unwrap(), r["count"].as_i64().unwrap()));
            let got = plain_settings(&c["props"], rating).expect("settings");
            let want: Settings = serde_json::from_value(c["settings"].clone()).unwrap();
            if format!("{got:?}") != format!("{want:?}") {
                bad.push(format!("{}\n  rust: {got:?}\n  next: {want:?}", c["name"]));
            }
        }
        assert!(bad.is_empty(), "{} of {} differ:\n{}", bad.len(), cases.len(), bad.join("\n"));
    }
}
