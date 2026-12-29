//! Prices in a market (Settings › Markets, `/ae`): React's `Price` and `ProductCardSaleBadge`
//! (packages/blocks/src/components/price.tsx, product-card-sale-badge.tsx) with the page's
//! `MarketPricing` (`useMarketPricing`). Each amount is `formatPresentment`'s: a catalog's fixed
//! price for the variant, else converted with the market's rate, adjustment and rounding. The
//! writers outside a market keep their own rupee paths; these are used only with a pricing.
use super::html::{esc, num};
use crate::pages::data::pricing::{presentment_minor, MarketPricing as Pricing};
use crate::pages::render::main_product::html::{compare_at_minor, format_market_minor, format_presentment};
use uuid::Uuid;

/// What one `Price` draws.
pub struct PriceArgs<'a> {
    pub price: Option<i64>,
    pub mrp: Option<i64>,
    /// `variantId`: the variant priced (its fixed catalog price wins).
    pub variant: Option<&'a str>,
    /// `variants`: a card's priced variants when it has several (id, paise).
    pub variants: Option<&'a [(String, i64)]>,
    /// `showSaving` ("Save …" after the compare-at price).
    pub saving: bool,
    /// `percentBadge` (the "−17%" tag).
    pub badge: bool,
    /// `showFrom` ("From" before a lowest price that varies).
    pub show_from: bool,
}

/// `lowestPresentment`: the variant shown lowest in the market, its rupee price, and whether the
/// prices differ as shown.
pub fn lowest(variants: &[(String, i64)], p: &Pricing) -> Option<(String, i64, bool)> {
    let shown: Vec<(&String, i64, i64)> = variants.iter().map(|(id, paise)| (id, *paise, presentment_minor(*paise, p, Uuid::parse_str(id).ok()))).collect();
    let (first, rest) = shown.split_first()?;
    let low = rest.iter().fold(first, |low, v| if v.2 < low.2 { v } else { low });
    Some((low.0.clone(), low.1, rest.iter().any(|v| v.2 != first.2)))
}

/// `Price` with a market's pricing.
pub fn price(a: &PriceArgs<'_>, p: &Pricing) -> String {
    let Some(price) = a.price else {
        return "<div class=\"price\"><span class=\"price__current\">Price coming soon</span></div>".into();
    };
    let low = a.variants.and_then(|vs| lowest(vs, p));
    let shown_paise = low.as_ref().map_or(price, |l| l.1);
    let shown_id: Option<&str> = low.as_ref().map(|l| l.0.as_str()).or(a.variant);
    let id = shown_id.and_then(|i| Uuid::parse_str(i).ok());
    let same_row = shown_paise == price;
    let market_compare = if same_row { compare_at_minor(a.mrp, price, p, id) } else { None };
    let market_price = market_compare.map(|_| presentment_minor(price, p, id));
    let on_sale = market_compare.is_some();
    let current = format_presentment(shown_paise, p, id);
    let current = if low.as_ref().is_some_and(|l| l.2) && a.show_from { format!("From {current}") } else { current };
    let mut out = format!("<div class=\"price{}\"><span class=\"price__current\">{}</span>", if on_sale { " price--on-sale" } else { "" }, esc(&current));
    if let (Some(c), Some(mp)) = (market_compare, market_price) {
        out.push_str(&format!("<span class=\"price__compare\"><s>{}</s></span>", esc(&format_market_minor(c, p))));
        if a.saving {
            out.push_str(&format!("<span class=\"price__save\">{}</span>", esc(&format!("Save {}", format_market_minor(c - mp, p)))));
        }
        if a.badge {
            let pct = js_round((1.0 - mp as f64 / c as f64) * 100.0);
            out.push_str(&format!("<span class=\"badge badge--sale price__badge\">−{}%</span>", num(pct)));
        }
    }
    out.push_str("</div>");
    out
}

/// `ProductCardSaleBadge` with a market's pricing: none beside a fixed catalog price or when the
/// lowest variant shown is not the card's own price; else the rupee percentage.
pub fn sale_badge(price: Option<i64>, mrp: Option<i64>, variant: Option<&str>, variants: Option<&[(String, i64)]>, p: &Pricing) -> String {
    let (Some(price), Some(mrp)) = (price, mrp) else { return String::new() };
    if mrp == 0 || mrp <= price {
        return String::new();
    }
    let low = variants.and_then(|vs| lowest(vs, p));
    let shown_id = low.as_ref().map(|l| l.0.as_str()).or(variant);
    let shown_paise = low.as_ref().map_or(price, |l| l.1);
    let fixed = shown_id.and_then(|i| Uuid::parse_str(i).ok()).is_some_and(|i| p.fixed_minor.contains_key(&i));
    if fixed || shown_paise != price {
        return String::new();
    }
    let percent = js_round(((mrp - price) as f64 / mrp as f64) * 100.0);
    format!("<span class=\"badge badge--sale product-card__badge product-card__badge--sale\">−{}%</span>", num(percent))
}

/// `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn aed() -> Pricing {
        Pricing {
            currency: "AED".into(),
            rate: 0.0431,
            adjustment_bp: 0.0,
            rounding: "x99".into(),
            fixed_minor: HashMap::new(),
            compare_at_fixed_minor: HashMap::new(),
            hide_compare_at: false,
        }
    }

    const V1: &str = "01a291d0-82c7-77d4-8cac-d661facb6401";
    const V2: &str = "01a291d0-82c7-77d4-8cac-d661facb6402";

    fn args<'a>(price: i64, mrp: Option<i64>, variants: Option<&'a [(String, i64)]>) -> PriceArgs<'a> {
        PriceArgs { price: Some(price), mrp, variant: None, variants, saving: true, badge: true, show_from: true }
    }

    #[test]
    fn converts_with_compare_saving_and_badge() {
        // ₹1,999 → AED 86.16 → x99 → 86.99; ₹2,999 → 129.26 → 129.99.
        let h = price(&args(199_900, Some(299_900), None), &aed());
        assert_eq!(
            h,
            "<div class=\"price price--on-sale\"><span class=\"price__current\">AED\u{a0}86.99</span><span class=\"price__compare\"><s>AED\u{a0}129.99</s></span><span class=\"price__save\">Save AED\u{a0}43</span><span class=\"badge badge--sale price__badge\">−33%</span></div>"
        );
    }

    #[test]
    fn lowest_varies_reads_from() {
        let vs = vec![(V1.to_string(), 299_900), (V2.to_string(), 199_900)];
        let h = price(&args(199_900, None, Some(&vs)), &aed());
        assert_eq!(h, "<div class=\"price\"><span class=\"price__current\">From AED\u{a0}86.99</span></div>");
    }

    #[test]
    fn fixed_price_wins_and_hides_the_badge() {
        let mut p = aed();
        p.fixed_minor.insert(Uuid::parse_str(V1).unwrap(), 5_000);
        let h = price(&PriceArgs { variant: Some(V1), ..args(199_900, Some(299_900), None) }, &p);
        assert_eq!(h, "<div class=\"price\"><span class=\"price__current\">AED\u{a0}50</span></div>");
        assert_eq!(sale_badge(Some(199_900), Some(299_900), Some(V1), None, &p), "");
        assert!(sale_badge(Some(199_900), Some(299_900), Some(V2), None, &p).contains("−33%"));
    }
}
