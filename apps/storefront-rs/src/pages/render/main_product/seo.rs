//! The plain product page's head: `productSeo` (apps/storefront/src/lib/plain-html/main-product/
//! page.ts) with `productDescription`, `metaDescription`, `productGraph` and `shareImageUrl`
//! (lib/seo.ts, lib/seo-variants.ts, lib/share-image.ts), `seoProse` / `seoSnippet`
//! (core/catalog/seo-snippet.ts) and `productOfferPolicies` (core/seo/offer-policies.ts).
//! JSON-LD is written by hand in the TypeScript key order, as `JSON.stringify` writes it.

use super::load::Loaded;
use super::{PlainImage, PlainOption};
use crate::liquid::filters::shopify_money::{currency_style, format_money};
use crate::pages::data::db::Tx;
use crate::pages::render::document::{meta_description, rich_plain};
use crate::AnyErr;
use chrono::Datelike;
use regex::Regex;
use serde_json::Value as Json;
use std::sync::OnceLock;
use uuid::Uuid;

/// The box's own stylesheet, in the head (`MAIN_PRODUCT_CSS`).
const HEAD_CSS: &str = include_str!("../generated/main-product-head.css");
/// The box's script, after its markup (`MAIN_PRODUCT_ISLAND`).
pub const ISLAND: &str = include_str!("../generated/main-product-island.js");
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
}

fn js(v: &str) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into())
}

fn esc(v: &str) -> String {
    v.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// JSON object from (key, raw JSON) pairs, in order.
fn obj(pairs: &[(&str, String)]) -> String {
    let body: Vec<String> = pairs.iter().map(|(k, v)| format!("{}:{v}", js(k))).collect();
    format!("{{{}}}", body.join(","))
}

/// JavaScript `String(number)` for the figures here.
fn num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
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

/// `productOfferPolicies`: returns and India shipping, as JSON-LD parts.
struct Policies {
    returns: (bool, i64),
    /// (from, free above, min days, max days); None when no zone reaches India.
    shipping: Option<(Option<i64>, Option<i64>, i64, i64)>,
}

async fn offer_policies(tx: &Tx<'_>, store: Uuid) -> Result<Policies, AnyErr> {
    let s = tx.query("select returns, shipping from store where id = $1", &[&store]).await?;
    let returns: Option<Json> = s.first().and_then(|r| r.get(0));
    let shipping: Option<Json> = s.first().and_then(|r| r.get(1));
    // `parseReturnPolicy`: the two fields read here (a value of the wrong type falls back).
    let r = returns.unwrap_or(Json::Object(Default::default()));
    let enabled = match r.get("enabled") {
        None => true,
        Some(Json::Bool(b)) => *b,
        Some(_) => true,
    };
    let window = match r.get("windowDays").and_then(Json::as_f64) {
        Some(w) if w.fract() == 0.0 && (1.0..=90.0).contains(&w) => w as i64,
        _ => 7,
    };
    let int_in = |v: Option<&Json>, d: i64| match v.and_then(Json::as_f64) {
        Some(w) if w.fract() == 0.0 && (1.0..=30.0).contains(&w) => w as i64,
        _ => d,
    };
    let policy = shipping.as_ref().and_then(|s| s.get("policy"));
    let (dmin, dmax) = (int_in(policy.and_then(|p| p.get("defaultMinTransitDays")), 3), int_in(policy.and_then(|p| p.get("defaultMaxTransitDays")), 6));
    let rows = tx
        .query(
            "select z.country_codes, r.condition, r.price_paise, r.free_above_paise, r.min_transit_days, r.max_transit_days \
             from shipping_rate r inner join shipping_zone z on z.id = r.zone_id",
            &[],
        )
        .await?;
    let india: Vec<&tokio_postgres::Row> = rows.iter().filter(|r| r.get::<_, Vec<String>>(0).iter().any(|c| c == "IN")).collect();
    let shipping = if india.is_empty() {
        None
    } else {
        let int = |r: &tokio_postgres::Row, i: usize| r.get::<_, Option<i32>>(i).map(i64::from);
        let flat: Vec<i64> = india.iter().filter(|r| r.get::<_, String>(1) == "none").filter_map(|r| int(r, 2)).collect();
        let free: Vec<i64> = india.iter().filter_map(|r| int(r, 3)).filter(|v| *v > 0).collect();
        let mins: Vec<i64> = india.iter().map(|r| int(r, 4).unwrap_or(dmin)).collect();
        let maxes: Vec<i64> = india.iter().map(|r| int(r, 5).unwrap_or(dmax)).collect();
        let min = *mins.iter().min().unwrap();
        let max = maxes.iter().copied().chain([min]).max().unwrap();
        Some((flat.iter().min().copied(), free.iter().min().copied(), min, max))
    };
    Ok(Policies { returns: (enabled, window), shipping })
}

/// `returnPolicyLd`.
fn return_ld(r: (bool, i64)) -> String {
    if r.0 {
        obj(&[
            ("@type", js("MerchantReturnPolicy")),
            ("applicableCountry", js("IN")),
            ("returnPolicyCategory", js("https://schema.org/MerchantReturnFiniteReturnWindow")),
            ("merchantReturnDays", r.1.to_string()),
            ("returnMethod", js("https://schema.org/ReturnByMail")),
        ])
    } else {
        obj(&[("@type", js("MerchantReturnPolicy")), ("applicableCountry", js("IN")), ("returnPolicyCategory", js("https://schema.org/MerchantReturnNotPermitted"))])
    }
}

/// `shippingLd`.
fn shipping_ld(s: &Option<(Option<i64>, Option<i64>, i64, i64)>, price: i64) -> Option<String> {
    let free = match s {
        None => true,
        Some((_, above, _, _)) => above.is_some_and(|a| price >= a),
    };
    let rate = if free { Some(0) } else { s.as_ref().and_then(|x| x.0) }?;
    let mut pairs = vec![
        ("@type", js("OfferShippingDetails")),
        ("shippingRate", obj(&[("@type", js("MonetaryAmount")), ("value", js(&amount(rate))), ("currency", js("INR"))])),
        ("shippingDestination", obj(&[("@type", js("DefinedRegion")), ("addressCountry", js("IN"))])),
    ];
    if let Some((_, _, min, max)) = s {
        let q = |a: i64, b: i64| obj(&[("@type", js("QuantitativeValue")), ("minValue", a.to_string()), ("maxValue", b.to_string()), ("unitCode", js("DAY"))]);
        pairs.push(("deliveryTime", obj(&[("@type", js("ShippingDeliveryTime")), ("handlingTime", q(0, 1)), ("transitTime", q(*min, *max))])));
    }
    Some(obj(&pairs))
}

/// `gtinLd`.
fn gtin(barcode: Option<&str>) -> Option<String> {
    let code: String = barcode.unwrap_or("").chars().filter(|c| !c.is_whitespace()).collect();
    let n = code.len();
    (code.bytes().all(|b| b.is_ascii_digit()) && (n == 8 || (12..=14).contains(&n))).then_some(code)
}

/// `priceValidUntil`: one year on, as YYYY-MM-DD (UTC; 29 Feb rolls to 1 Mar like `Date.UTC`).
fn price_valid_until(now: chrono::DateTime<chrono::Utc>) -> String {
    let d = now.date_naive();
    match chrono::NaiveDate::from_ymd_opt(d.year() + 1, d.month(), d.day()) {
        Some(x) => x.format("%Y-%m-%d").to_string(),
        None => format!("{:04}-03-01", d.year() + 1),
    }
}

/// `SCHEMA_PROPS` (seo-variants.ts).
fn prop_of(name: &str) -> Option<&'static str> {
    match name.trim().to_lowercase().as_str() {
        "size" => Some("size"),
        "color" | "colour" => Some("color"),
        "material" => Some("material"),
        "pattern" => Some("pattern"),
        _ => None,
    }
}

/// `variantOptionProps`, as JSON pairs.
fn option_props(options: &[PlainOption], ids: &[String]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let mut extra: Vec<String> = Vec::new();
    for o in options {
        let Some(v) = o.values.iter().find(|v| ids.contains(&v.id)).map(|v| v.value.clone()) else { continue };
        if v.is_empty() {
            continue;
        }
        match prop_of(&o.name) {
            Some(p) => match out.iter_mut().find(|(k, _)| k == p) {
                Some(slot) => slot.1 = js(&v),
                None => out.push((p.to_string(), js(&v))),
            },
            None => extra.push(obj(&[("@type", js("PropertyValue")), ("name", js(&o.name)), ("value", js(&v))])),
        }
    }
    if !extra.is_empty() {
        out.push(("additionalProperty".into(), format!("[{}]", extra.join(","))));
    }
    out
}

/// `productGraph` (INR, no reviews block: the Reviews app hands the page back).
fn product_graph(l: &Loaded, description: Option<&str>, policies: &Policies, origin: &str, store_name: &str) -> String {
    let p = &l.input.product;
    let url = format!("{origin}/products/{}", p.handle);
    let seller = obj(&[("@type", js("Organization")), ("@id", js(&format!("{origin}/#organization"))), ("name", js(store_name))]);
    let many = p.variants.len() > 1;
    let until = price_valid_until(chrono::Utc::now());
    let priced: Vec<usize> = (0..p.variants.len()).filter(|i| p.variants[*i].price_paise.is_some()).collect();
    let mut offer_urls = Vec::new();
    let offers: Vec<String> = priced
        .iter()
        .map(|&i| {
            let v = &p.variants[i];
            let ld = &l.ld[i];
            let price = v.price_paise.unwrap();
            let offer_url = if many { format!("{url}?variant={}", match crate::pages::data::drops::numeric_id(&v.id) { Json::String(t) => t, other => other.to_string() }) } else { url.clone() };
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
            pairs.push(("availability", js(if v.available > 0 { "https://schema.org/InStock" } else { "https://schema.org/OutOfStock" })));
            pairs.push(("itemCondition", js("https://schema.org/NewCondition")));
            pairs.push(("priceValidUntil", js(&until)));
            pairs.push(("seller", seller.clone()));
            if let Some(s) = shipping_ld(&policies.shipping, price) {
                pairs.push(("shippingDetails", s));
            }
            pairs.push(("hasMerchantReturnPolicy", return_ld(policies.returns)));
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
    if !p.images.is_empty() {
        node.push(("image", format!("[{}]", p.images.iter().map(|i| js(&i.url)).collect::<Vec<_>>().join(","))));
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
                if let Some(s) = ld.sku.as_deref().filter(|s| !s.is_empty()) {
                    pairs.push(("sku".into(), js(s)));
                }
                if let Some(g) = gtin(ld.barcode.as_deref()) {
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
    // `offers: undefined` is left out by JSON.stringify.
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
                ("offers", format!("[{}]", offers.join(","))),
            ]),
        ));
    }
    if let Some((value, count)) = l.rating.filter(|r| r.1 > 0) {
        node.push((
            "aggregateRating",
            obj(&[("@type", js("AggregateRating")), ("ratingValue", num(value)), ("reviewCount", count.to_string()), ("bestRating", "5".into()), ("worstRating", "1".into())]),
        ));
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

/// `productSeo`.
pub async fn product_seo(tx: &Tx<'_>, store: Uuid, origin: &str, store_name: &str, l: &Loaded) -> Result<ProductSeo, AnyErr> {
    let policies = offer_policies(tx, store).await?;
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
        .take(4)
        .map(|i| (share_image_url(i), i.alt.clone().filter(|a| !a.is_empty()).unwrap_or_else(|| p.title.clone())))
        .collect();
    let tag = |name: &str, content: &str| format!("<meta name=\"{}\" content=\"{}\">", esc(name), esc(content));
    let mut extra = format!("<style>{HEAD_CSS}</style><link rel=\"alternate\" type=\"text/markdown\" href=\"{}\">", esc(&format!("{origin}{canonical}.md")));
    if let Some(pr) = price {
        extra.push_str(&tag("product:price:amount", &amount(pr)));
        extra.push_str(&tag("product:price:currency", "INR"));
        extra.push_str(&tag("og:price:amount", &amount(pr)));
        extra.push_str(&tag("og:price:currency", "INR"));
        extra.push_str(&tag("product:availability", if first.is_some_and(|v| v.purchasable) { "in stock" } else { "out of stock" }));
    }
    let json_ld = product_graph(l, ld_description.as_deref().or(description.as_deref()), &policies, origin, store_name);
    let seo_title = l.seo_title.as_deref().filter(|t| !t.is_empty()).unwrap_or(&p.title);
    Ok(ProductSeo { title: format!("{seo_title} | {store_name}"), description, canonical, json_ld, images, extra_head: extra })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snippets_and_dates() {
        let t = "Specification\nMaterial: Stainless steel\nThis pad glides smoothly across every surface you own.";
        assert_eq!(seo_prose(t), "This pad glides smoothly across every surface you own.");
        assert_eq!(seo_snippet("Weight: 58 g\nSize: XL"), "Weight: 58 g Size: XL");
        let d = chrono::DateTime::parse_from_rfc3339("2028-02-29T10:00:00Z").unwrap().with_timezone(&chrono::Utc);
        assert_eq!(price_valid_until(d), "2029-03-01");
        assert_eq!(gtin(Some("0123 4567")), Some("01234567".into()));
        assert_eq!(gtin(Some("ABC12345")), None);
        assert_eq!(amount(249950), "2499.50");
    }
}
