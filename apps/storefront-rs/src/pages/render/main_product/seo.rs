//! The plain product page's head: `productSeo` (apps/storefront/src/lib/plain-html/main-product/
//! page.ts) with `productDescription`, `metaDescription`, `productGraph` and `shareImageUrl`
//! (lib/seo.ts, lib/seo-variants.ts, lib/share-image.ts), `seoProse` / `seoSnippet`
//! (core/catalog/seo-snippet.ts); the graph is `product_ld`, the merchant facts `merchant_ld`.

use super::load::Loaded;
use super::PlainImage;
use crate::liquid::filters::shopify_money::{currency_style, format_money};
use crate::pages::data::db::Tx;
use crate::pages::render::document::{meta_description, rich_plain};
use crate::AnyErr;
use regex::Regex;
use std::sync::OnceLock;
use uuid::Uuid;

/// The box's own stylesheet, in the head (`MAIN_PRODUCT_CSS`).
const HEAD_CSS: &str = include_str!("../generated/main-product-head.css");
/// The box's script, after its markup (`MAIN_PRODUCT_ISLAND`).
pub const ISLAND: &str = include_str!("../generated/main-product-island.js");
/// The Quantity breaks cards' rules, after the box's (`BREAKS_CSS`), and their script.
const BREAKS_CSS: &str = include_str!("../generated/main-product-breaks.css");
pub const BREAKS_ISLAND: &str = include_str!("../generated/main-product-breaks-island.js");
/// The EMI widget's rules (`EMI_CSS`) and its sheet's script (`EMI_ISLAND`).
pub(crate) const EMI_CSS: &str = include_str!("../generated/main-product-emi.css");
pub const EMI_ISLAND: &str = include_str!("../generated/main-product-emi-island.js");
/// The PIN code delivery check's button rules (`DELIVERY_CSS`) and its script (`DELIVERY_ISLAND`).
const DELIVERY_CSS: &str = include_str!("../generated/main-product-delivery.css");
pub const DELIVERY_ISLAND: &str = include_str!("../generated/main-product-delivery-island.js");
/// Link previews need about this width (`SHARE_WIDTH`).
const SHARE_WIDTH: i64 = 1200;

/// The head pieces `renderPlainPage` takes from `productSeo`.
pub struct ProductSeo {
    pub title: String,
    pub description: Option<String>,
    pub canonical: String,
    pub json_ld: String,
    /// (url, alt), at most four.
    pub images: Vec<(String, String)>,
    pub extra_head: String,
    /// The box draws Quantity breaks cards: their script follows the box's.
    pub breaks: bool,
    /// The box draws the EMI widget: its data script, followed by its island.
    pub emi: Option<String>,
    /// The page has the Reviews app's widget in a theme slot: its island follows the EMI one.
    pub reviews: bool,
    /// The box draws the PIN code delivery check: its script follows the EMI one.
    pub delivery: bool,
}

fn esc(v: &str) -> String {
    v.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// `paiseToAmount`: `(paise / 100).toFixed(2)`.
fn amount(paise: i64) -> String {
    crate::liquid::filters::shopify_money::js_to_fixed(paise as f64 / 100.0, 2)
}

/// `shareImageUrl`: the copy nearest 1200 wide, else the original.
fn share_image_url(i: &PlainImage) -> String {
    let Some(v) = &i.variants else { return i.url.clone() };
    let mut widths: Vec<(f64, &String)> = v.keys().map(|k| (k.parse::<f64>().unwrap_or(f64::NAN), k)).collect();
    widths.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let pick = widths.iter().filter(|(w, _)| *w <= SHARE_WIDTH as f64).last().or(widths.first());
    pick.and_then(|(_, k)| v.get(*k)).map(|c| c.webp.clone()).filter(|w| !w.is_empty()).unwrap_or_else(|| i.url.clone())
}

fn lines(plain: &str) -> Vec<String> {
    plain.split('\n').map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|l| !l.is_empty()).collect()
}

fn is_prose(line: &str) -> bool {
    static SPEC: OnceLock<Regex> = OnceLock::new();
    let spec = SPEC.get_or_init(|| Regex::new(r"^[\p{L}\p{N} ()/&.+-]{1,32}\s*[:：–-]\s*\S").unwrap());
    let words = line.split_whitespace().count();
    words >= 6 && (!spec.is_match(line) || words > 14)
}

/// `seoProse`.
fn seo_prose(plain: &str) -> String {
    lines(plain).into_iter().filter(|l| is_prose(l)).collect::<Vec<_>>().join(" ")
}

/// `seoSnippet`.
fn seo_snippet(plain: &str) -> String {
    let p = seo_prose(plain);
    if p.is_empty() {
        lines(plain).join(" ")
    } else {
        p
    }
}

/// `productSeo`.
pub async fn product_seo(tx: &Tx<'_>, store: Uuid, origin: &str, store_name: &str, l: &Loaded) -> Result<ProductSeo, AnyErr> {
    let policies = crate::pages::render::merchant_ld::offer_policies(tx, store).await?;
    let p = &l.input.product;
    let first = p.variants.iter().find(|v| v.purchasable).or(p.variants.first());
    let text = rich_plain(&l.description);
    let seo_desc = l.seo_description.as_deref().unwrap_or("");
    let price = first.and_then(|v| v.price_paise);
    // `productDescription`.
    let prose = seo_prose(&text);
    let description = if !seo_desc.is_empty() || !prose.is_empty() {
        meta_description(if seo_desc.is_empty() { &prose } else { seo_desc })
    } else {
        let vendor = p.vendor.as_deref().filter(|v| !v.is_empty() && v.to_lowercase() != store_name.to_lowercase());
        let money = price.map(|x| format_money(x as f64, currency_style("INR").expect("INR")));
        meta_description(&format!(
            "Buy {}{} at {store_name}{}.",
            p.title,
            vendor.map(|v| format!(" by {v}")).unwrap_or_default(),
            money.map(|m| format!(", from {m}")).unwrap_or_default()
        ))
    };
    let snippet = seo_snippet(&text);
    let ld_description = meta_description(if seo_desc.is_empty() { &snippet } else { seo_desc });
    let canonical = format!("/products/{}", p.handle);
    let images: Vec<(String, String)> = p
        .images
        .iter()
        .filter(|i| !i.is_video())
        .take(4)
        .map(|i| (share_image_url(i), i.alt.clone().filter(|a| !a.is_empty()).unwrap_or_else(|| p.title.clone())))
        .collect();
    let tag = |name: &str, content: &str| format!("<meta name=\"{}\" content=\"{}\">", esc(name), esc(content));
    let breaks_css = if l.breaks.is_some() { BREAKS_CSS } else { "" };
    let emi_css = if l.emi.is_some() { EMI_CSS } else { "" };
    let delivery_css = if l.input.settings.show_delivery_estimate { DELIVERY_CSS } else { "" };
    let mut extra = format!("<style>{HEAD_CSS}{breaks_css}{emi_css}{delivery_css}</style><link rel=\"alternate\" type=\"text/markdown\" href=\"{}\">", esc(&format!("{origin}{canonical}.md")));
    if let Some(pr) = price {
        extra.push_str(&tag("product:price:amount", &amount(pr)));
        extra.push_str(&tag("product:price:currency", "INR"));
        extra.push_str(&tag("og:price:amount", &amount(pr)));
        extra.push_str(&tag("og:price:currency", "INR"));
        extra.push_str(&tag("product:availability", if first.is_some_and(|v| v.purchasable) { "in stock" } else { "out of stock" }));
    }
    let json_ld = crate::pages::render::product_ld::product_graph(l, ld_description.as_deref().or(description.as_deref()), &policies, origin, store_name);
    // `productTitle`: a thin title gets its collection or brand.
    let seo_title = crate::pages::render::merchant_ld::product_title(l.seo_title.as_deref(), &p.title, p.vendor.as_deref(), p.collection.as_ref().map(|c| c.title.as_str()), store_name);
    Ok(ProductSeo { title: format!("{seo_title} | {store_name}"), description, canonical, json_ld, images, extra_head: extra, breaks: l.breaks.is_some(), emi: l.emi.as_ref().map(super::emi::data_script), reviews: false, delivery: l.input.settings.show_delivery_estimate })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snippets_and_dates() {
        let t = "Specification\nMaterial: Stainless steel\nThis pad glides smoothly across every surface you own.";
        assert_eq!(seo_prose(t), "This pad glides smoothly across every surface you own.");
        assert_eq!(seo_snippet("Weight: 58 g\nSize: XL"), "Weight: 58 g Size: XL");
        assert_eq!(amount(249950), "2499.50");
    }
}
