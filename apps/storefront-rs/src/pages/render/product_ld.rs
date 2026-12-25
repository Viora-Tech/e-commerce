//! A product page's structured data: `productGraph` with `gtinLd`, `priceValidUntil`,
//! `variesBy` and `variantOptionProps` (apps/storefront/src/lib/seo.ts, seo-variants.ts), and
//! the merchant facts from `merchant_ld`. INR, no reviews block (the Reviews app hands the page
//! back). JSON is written by hand in the TypeScript key order, as `JSON.stringify` writes it.

use super::main_product::load::Loaded;
use super::main_product::PlainOption;
use super::merchant_ld::{amount, js, obj, return_ld, shipping_ld, strikethrough, Policies};
use chrono::Datelike;
use serde_json::Value as Json;

/// JavaScript `String(number)` for the figures here.
fn num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

/// `gtinLd`.
pub fn gtin(barcode: Option<&str>) -> Option<String> {
    let code: String = barcode.unwrap_or("").chars().filter(|c| !c.is_whitespace()).collect();
    let n = code.len();
    (code.bytes().all(|b| b.is_ascii_digit()) && (n == 8 || (12..=14).contains(&n))).then_some(code)
}

/// `priceValidUntil`: one year on, as YYYY-MM-DD (UTC; 29 Feb rolls to 1 Mar like `Date.UTC`).
pub fn price_valid_until(now: chrono::DateTime<chrono::Utc>) -> String {
    let d = now.date_naive();
    match chrono::NaiveDate::from_ymd_opt(d.year() + 1, d.month(), d.day()) {
        Some(x) => x.format("%Y-%m-%d").to_string(),
        None => format!("{:04}-03-01", d.year() + 1),
    }
}

fn schema_prop(word: &str) -> Option<&'static str> {
    match word {
        "size" => Some("size"),
        "color" | "colour" => Some("color"),
        "material" => Some("material"),
        "pattern" => Some("pattern"),
        _ => None,
    }
}

/// `propOf` (seo-variants.ts): the whole name, else the first ASCII word Google knows.
pub fn prop_of(name: &str) -> Option<&'static str> {
    let lower = name.trim().to_lowercase();
    if let Some(p) = schema_prop(&lower) {
        return Some(p);
    }
    lower.split(|c: char| !c.is_ascii_lowercase() && !c.is_ascii_digit()).find_map(|w| match w {
        "colors" | "colours" => Some("color"),
        "sizes" => Some("size"),
        "materials" => Some("material"),
        "patterns" => Some("pattern"),
        other => schema_prop(other),
    })
}

/// `variantOptionProps`, as JSON pairs: the first option of each property; the rest extra.
pub fn option_props(options: &[PlainOption], ids: &[String]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let mut extra: Vec<String> = Vec::new();
    for o in options {
        let Some(v) = o.values.iter().find(|v| ids.contains(&v.id)).map(|v| v.value.clone()) else { continue };
        if v.is_empty() {
            continue;
        }
        match prop_of(&o.name) {
            Some(p) if !out.iter().any(|(k, _)| k == p) => out.push((p.to_string(), js(&v))),
            _ => extra.push(obj(&[("@type", js("PropertyValue")), ("name", js(&o.name)), ("value", js(&v))])),
        }
    }
    if !extra.is_empty() {
        out.push(("additionalProperty".into(), format!("[{}]", extra.join(","))));
    }
    out
}

/// `productGraph`.
pub fn product_graph(l: &Loaded, description: Option<&str>, policies: &Policies, origin: &str, store_name: &str) -> String {
    let p = &l.input.product;
    let url = format!("{origin}/products/{}", p.handle);
    let seller = obj(&[("@type", js("Organization")), ("@id", js(&format!("{origin}/#organization"))), ("name", js(store_name))]);
    let many = p.variants.len() > 1;
    let until = price_valid_until(chrono::Utc::now());
    let priced: Vec<usize> = (0..p.variants.len()).filter(|i| p.variants[*i].price_paise.is_some()).collect();
    let number = |id: &str| match crate::pages::data::drops::numeric_id(id) {
        Json::String(t) => t,
        other => other.to_string(),
    };
    let mut offer_urls = Vec::new();
    let offers: Vec<String> = priced
        .iter()
        .map(|&i| {
            let v = &p.variants[i];
            let ld = &l.ld[i];
            let price = v.price_paise.unwrap();
            let offer_url = if many { format!("{url}?variant={}", number(&v.id)) } else { url.clone() };
            offer_urls.push(offer_url.clone());
            let mut pairs: Vec<(&str, String)> = vec![("@type", js("Offer")), ("url", js(&offer_url))];
            if many {
                pairs.push(("name", js(&v.title)));
            }
            if let Some(s) = ld.sku.as_deref().filter(|s| !s.is_empty()) {
                pairs.push(("sku", js(s)));
            }
            if let Some(g) = gtin(ld.barcode.as_deref()) {
                pairs.push(("gtin", js(&g)));
            }
            pairs.push(("price", js(&amount(price))));
            pairs.push(("priceCurrency", js("INR")));
            if let Some(spec) = strikethrough(price, v.mrp_paise) {
                pairs.push(("priceSpecification", spec));
            }
            pairs.push((
                "availability",
                js(if v.available > 0 {
                    "https://schema.org/InStock"
                } else if l.preorder_on && v.purchasable {
                    "https://schema.org/PreOrder"
                } else {
                    "https://schema.org/OutOfStock"
                }),
            ));
            // Google checks the feed's pre-order date against the page.
            if let Some(at) = l.preorder_ship_iso.as_deref().filter(|_| v.available <= 0 && v.purchasable && l.preorder_on) {
                pairs.push(("availabilityStarts", js(at)));
            }
            pairs.push(("itemCondition", js("https://schema.org/NewCondition")));
            pairs.push(("priceValidUntil", js(&until)));
            pairs.push(("seller", seller.clone()));
            if let Some(s) = shipping_ld(&policies.shipping, price) {
                pairs.push(("shippingDetails", s));
            }
            pairs.push(("hasMerchantReturnPolicy", return_ld(policies)));
            obj(&pairs)
        })
        .collect();
    let mut node: Vec<(&str, String)> = vec![
        ("@type", js(if many { "ProductGroup" } else { "Product" })),
        ("@id", js(&format!("{url}#product"))),
        ("name", js(&p.title)),
        ("url", js(&url)),
    ];
    if let Some(d) = description.filter(|d| !d.is_empty()) {
        node.push(("description", js(d)));
    }
    // Pictures only: videos are not the product's images here.
    let pictures: Vec<String> = p.images.iter().filter(|i| !i.is_video()).map(|i| js(&i.url)).collect();
    if !pictures.is_empty() {
        node.push(("image", format!("[{}]", pictures.join(","))));
    }
    let brand = p.vendor.as_deref().filter(|v| !v.is_empty()).unwrap_or(store_name);
    node.push(("brand", obj(&[("@type", js("Brand")), ("name", js(brand))])));
    if many {
        node.push(("productGroupID", js(&p.handle)));
        let mut varies: Vec<String> = Vec::new();
        for o in &p.options {
            if let Some(prop) = prop_of(&o.name) {
                let u = format!("https://schema.org/{prop}");
                if !varies.contains(&u) {
                    varies.push(u);
                }
            }
        }
        if !varies.is_empty() {
            node.push(("variesBy", format!("[{}]", varies.iter().map(|v| js(v)).collect::<Vec<_>>().join(","))));
        }
        let list: Vec<String> = priced
            .iter()
            .enumerate()
            .map(|(n, &i)| {
                let v = &p.variants[i];
                let ld = &l.ld[i];
                let mut pairs: Vec<(String, String)> =
                    vec![("@type".into(), js("Product")), ("name".into(), js(&format!("{} - {}", p.title, v.title))), ("url".into(), js(offer_urls.get(n).unwrap_or(&url)))];
                // Google needs a unique id per variant: the SKU, else a stable one from the group's.
                let code = gtin(ld.barcode.as_deref());
                match ld.sku.as_deref().filter(|s| !s.is_empty()) {
                    Some(s) => pairs.push(("sku".into(), js(s))),
                    None if code.is_none() => pairs.push(("sku".into(), js(&format!("{}-{}", p.handle, number(&v.id))))),
                    None => {}
                }
                if let Some(g) = code {
                    pairs.push(("gtin".into(), js(&g)));
                }
                if let Some(img) = v.image_url.as_deref().filter(|u| !u.is_empty()) {
                    pairs.push(("image".into(), js(img)));
                }
                pairs.extend(option_props(&p.options, &v.option_value_ids));
                pairs.push(("offers".into(), offers[n].clone()));
                let refs: Vec<(&str, String)> = pairs.iter().map(|(k, v)| (k.as_str(), v.clone())).collect();
                obj(&refs)
            })
            .collect();
        if !list.is_empty() {
            node.push(("hasVariant", format!("[{}]", list.join(","))));
        }
    }
    if p.variants.len() == 1 {
        if let Some(s) = l.ld[0].sku.as_deref().filter(|s| !s.is_empty()) {
            node.push(("sku", js(s)));
        }
        if let Some(g) = gtin(l.ld[0].barcode.as_deref()) {
            node.push(("gtin", js(&g)));
        }
    }
    // `offers: undefined` is left out by JSON.stringify; several: the range only (each Offer
    // sits in its variant).
    if offers.len() == 1 {
        node.push(("offers", offers[0].clone()));
    } else if offers.len() > 1 {
        let prices: Vec<i64> = priced.iter().map(|&i| p.variants[i].price_paise.unwrap()).collect();
        node.push((
            "offers",
            obj(&[
                ("@type", js("AggregateOffer")),
                ("priceCurrency", js("INR")),
                ("lowPrice", js(&amount(*prices.iter().min().unwrap()))),
                ("highPrice", js(&amount(*prices.iter().max().unwrap()))),
                ("offerCount", offers.len().to_string()),
            ]),
        ));
    }
    if let Some((value, count)) = l.rating.filter(|r| r.1 > 0) {
        node.push((
            "aggregateRating",
            obj(&[("@type", js("AggregateRating")), ("ratingValue", num(value)), ("reviewCount", count.to_string()), ("bestRating", "5".into()), ("worstRating", "1".into())]),
        ));
    }
    if !l.reviews.is_empty() {
        let list: Vec<String> = l
            .reviews
            .iter()
            .map(|r| {
                let mut pairs = vec![
                    ("@type", js("Review")),
                    ("author", obj(&[("@type", js("Person")), ("name", js(&r.author))])),
                    ("reviewRating", obj(&[("@type", js("Rating")), ("ratingValue", r.rating.to_string()), ("bestRating", "5".into())])),
                ];
                if !r.title.is_empty() {
                    pairs.push(("name", js(&r.title)));
                }
                pairs.push(("reviewBody", js(&r.body)));
                obj(&pairs)
            })
            .collect();
        node.push(("review", format!("[{}]", list.join(","))));
    }
    let crumb = |pos: usize, name: &str, path: &str| obj(&[("@type", js("ListItem")), ("position", pos.to_string()), ("name", js(name)), ("item", js(&format!("{origin}{path}")))]);
    let mut items = vec![crumb(1, "Home", "/")];
    if let Some(c) = &p.collection {
        items.push(crumb(2, &c.title, &c.url));
    }
    items.push(crumb(items.len() + 1, &p.title, &format!("/products/{}", p.handle)));
    let crumbs = obj(&[("@type", js("BreadcrumbList")), ("itemListElement", format!("[{}]", items.join(",")))]);
    let graph = obj(&[("@context", js("https://schema.org")), ("@graph", format!("[{},{crumbs}]", obj(&node)))]);
    graph.replace('<', "\\u003c")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pages::render::main_product::OptionValue;

    fn opt(name: &str, ids: &[(&str, &str)]) -> PlainOption {
        PlainOption { id: name.into(), name: name.into(), values: ids.iter().map(|(i, v)| OptionValue { id: (*i).into(), value: (*v).into() }).collect() }
    }

    #[test]
    fn dates_and_codes() {
        let d = chrono::DateTime::parse_from_rfc3339("2028-02-29T10:00:00Z").unwrap().with_timezone(&chrono::Utc);
        assert_eq!(price_valid_until(d), "2029-03-01");
        assert_eq!(gtin(Some("0123 4567")), Some("01234567".into()));
        assert_eq!(gtin(Some("ABC12345")), None);
    }

    #[test]
    fn options_google_reads_by_word_first_one_wins() {
        assert_eq!(prop_of("Colour"), Some("color"));
        assert_eq!(prop_of("Shell Colour"), Some("color"));
        assert_eq!(prop_of("Pad size"), Some("size"));
        assert_eq!(prop_of("Model"), None);
        assert_eq!(prop_of("constructor"), None);
        let options = [opt("Model", &[("m1", "A9")]), opt("Shell Colour", &[("c1", "White")]), opt("Cable color", &[("k1", "Black")]), opt("Pad size", &[("s1", "XL")])];
        let ids: Vec<String> = ["m1", "c1", "k1", "s1"].iter().map(|s| s.to_string()).collect();
        let props = option_props(&options, &ids);
        let keys: Vec<&str> = props.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(keys, ["color", "size", "additionalProperty"]);
        assert_eq!(
            props[2].1,
            r#"[{"@type":"PropertyValue","name":"Model","value":"A9"},{"@type":"PropertyValue","name":"Cable color","value":"Black"}]"#
        );
    }
}
