//! The merchant facts in a store's structured data, byte for byte as Next writes them
//! (apps/storefront/src/lib/seo-merchant.ts, core/seo/offer-policies.ts): the return policy
//! ("Returns shown to Google", else the online requests switch), shipping per offer and
//! store-wide, the sale (strikethrough) price, the store's address, the thin-title fallback and
//! `<html lang>`. JSON is written by hand in the TypeScript key order.
//!
//! Google's rules (read 24 Dec 2026): merchant listings, return policy and shipping policy
//! pages under https://developers.google.com/search/docs/appearance/structured-data/.

use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::Value as Json;
use uuid::Uuid;

pub(crate) fn js(v: &str) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into())
}

/// JSON object from (key, raw JSON) pairs, in order.
pub(crate) fn obj(pairs: &[(&str, String)]) -> String {
    let body: Vec<String> = pairs.iter().map(|(k, v)| format!("{}:{v}", js(k))).collect();
    format!("{{{}}}", body.join(","))
}

/// `paiseToAmount`: `(paise / 100).toFixed(2)`.
pub(crate) fn amount(paise: i64) -> String {
    crate::liquid::filters::shopify_money::js_to_fixed(paise as f64 / 100.0, 2)
}

/// `GoogleReturns` (core/returns/policy.ts): (accepts, window, refund, method, fees).
#[derive(Clone, Debug, PartialEq)]
pub struct GoogleReturns {
    pub accepts: bool,
    pub window_days: i64,
    pub refund_type: Option<&'static str>,
    pub return_method: Option<&'static str>,
    pub return_fees: Option<&'static str>,
}

/// India shipping facts: rates, delivery days and the store's handling days.
#[derive(Clone, Debug, PartialEq)]
pub struct Shipping {
    pub from: Option<i64>,
    pub free_above: Option<i64>,
    pub min_days: i64,
    pub max_days: i64,
    /// Settings › Shipping's handling days; None keeps 0–1.
    pub handling: Option<(i64, i64)>,
}

/// `OfferPolicies`.
#[derive(Clone, Debug, PartialEq)]
pub struct Policies {
    /// (requests switch on, its window).
    pub returns: (bool, i64),
    pub google: Option<GoogleReturns>,
    /// None when no zone reaches India.
    pub shipping: Option<Shipping>,
}

/// One of `options` (a schema enum), or Err for any other value; absent and null are Ok(None).
fn pick(v: Option<&Json>, options: &[&'static str]) -> Result<Option<&'static str>, ()> {
    match v {
        None | Some(Json::Null) => Ok(None),
        Some(Json::String(s)) => options.iter().find(|o| **o == s.as_str()).map(|o| Some(*o)).ok_or(()),
        Some(_) => Err(()),
    }
}

/// A whole number in range, its default when absent; Err for anything else.
fn int(v: Option<&Json>, lo: f64, hi: f64, default: i64) -> Result<i64, ()> {
    match v {
        None => Ok(default),
        Some(j) => match j.as_f64() {
            Some(n) if n.fract() == 0.0 && (lo..=hi).contains(&n) => Ok(n as i64),
            _ => Err(()),
        },
    }
}

/// `GoogleReturnsSchema` over `returns.shownToGoogle`; null, absent or invalid: None.
pub fn parse_google(v: Option<&Json>) -> Option<GoogleReturns> {
    let o = v?.as_object()?;
    let accepts = match o.get("accepts") {
        None => true,
        Some(Json::Bool(b)) => *b,
        Some(_) => return None,
    };
    Some(GoogleReturns {
        accepts,
        window_days: int(o.get("windowDays"), 1.0, 365.0, 7).ok()?,
        refund_type: pick(o.get("refundType"), &["full", "store_credit", "exchange"]).ok()?,
        return_method: pick(o.get("returnMethod"), &["mail", "in_store", "kiosk"]).ok()?,
        return_fees: pick(o.get("returnFees"), &["free", "customer"]).ok()?,
    })
}

/// `handlingRange`: both days set (0–30), smaller first; else None.
pub fn handling_range(policy: Option<&Json>) -> Option<(i64, i64)> {
    let day = |k: &str| match policy.and_then(|p| p.get(k)) {
        None | Some(Json::Null) => None,
        Some(j) => j.as_f64().filter(|n| n.fract() == 0.0 && (0.0..=30.0).contains(n)).map(|n| n as i64),
    };
    let (a, b) = (day("handlingMinDays")?, day("handlingMaxDays")?);
    Some((a.min(b), a.max(b)))
}

/// `productOfferPolicies`: returns and India shipping, read once per page.
pub async fn offer_policies(tx: &Tx<'_>, store: Uuid) -> Result<Policies, AnyErr> {
    let s = tx.query("select returns, shipping from store where id = $1", &[&store]).await?;
    let returns: Option<Json> = s.first().and_then(|r| r.get(0));
    let shipping: Option<Json> = s.first().and_then(|r| r.get(1));
    // `parseReturnPolicy`: the fields read here (a value of the wrong type falls back).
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
    let google = parse_google(r.get("shownToGoogle"));
    let int_in = |v: Option<&Json>, d: i64| match v.and_then(Json::as_f64) {
        Some(w) if w.fract() == 0.0 && (1.0..=30.0).contains(&w) => w as i64,
        _ => d,
    };
    let policy = shipping.as_ref().and_then(|s| s.get("policy"));
    let (dmin, dmax) = (int_in(policy.and_then(|p| p.get("defaultMinTransitDays")), 3), int_in(policy.and_then(|p| p.get("defaultMaxTransitDays")), 6));
    let rows = tx
        .query(
            "select z.country_codes, r.condition, r.price_paise, r.free_above_paise, r.min_transit_days, r.max_transit_days \
             from shipping_rate r inner join shipping_zone z on z.id = r.zone_id where 'IN' = any(z.country_codes)",
            &[],
        )
        .await?;
    // Only zones that reach India (the TS reads every rate and filters the same way).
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
        Some(Shipping { from: flat.iter().min().copied(), free_above: free.iter().min().copied(), min_days: min, max_days: max, handling: handling_range(policy) })
    };
    Ok(Policies { returns: (enabled, window), google, shipping })
}

fn not_permitted() -> String {
    obj(&[("@type", js("MerchantReturnPolicy")), ("applicableCountry", js("IN")), ("returnPolicyCategory", js("https://schema.org/MerchantReturnNotPermitted"))])
}

/// `returnPolicyLd`.
pub fn return_ld(p: &Policies) -> String {
    let finite = |days: i64| -> Vec<(&str, String)> {
        vec![
            ("@type", js("MerchantReturnPolicy")),
            ("applicableCountry", js("IN")),
            ("returnPolicyCategory", js("https://schema.org/MerchantReturnFiniteReturnWindow")),
            ("merchantReturnDays", days.to_string()),
        ]
    };
    let Some(g) = &p.google else {
        if !p.returns.0 {
            return not_permitted();
        }
        let mut pairs = finite(p.returns.1);
        pairs.push(("returnMethod", js("https://schema.org/ReturnByMail")));
        return obj(&pairs);
    };
    if !g.accepts {
        return not_permitted();
    }
    let mut pairs = finite(g.window_days);
    if let Some(m) = g.return_method {
        let url = match m {
            "mail" => "https://schema.org/ReturnByMail",
            "in_store" => "https://schema.org/ReturnInStore",
            _ => "https://schema.org/ReturnAtKiosk",
        };
        pairs.push(("returnMethod", js(url)));
    }
    if let Some(f) = g.return_fees {
        pairs.push(("returnFees", js(if f == "free" { "https://schema.org/FreeReturn" } else { "https://schema.org/ReturnFeesCustomerResponsibility" })));
    }
    if let Some(r) = g.refund_type {
        let url = match r {
            "full" => "https://schema.org/FullRefund",
            "store_credit" => "https://schema.org/StoreCreditRefund",
            _ => "https://schema.org/ExchangeRefund",
        };
        pairs.push(("refundType", js(url)));
    }
    obj(&pairs)
}

fn days(a: i64, b: i64) -> String {
    obj(&[("@type", js("QuantitativeValue")), ("minValue", a.to_string()), ("maxValue", b.to_string()), ("unitCode", js("DAY"))])
}

fn handling_of(s: &Shipping) -> (i64, i64) {
    s.handling.unwrap_or((0, 1))
}

fn money(paise: i64) -> String {
    obj(&[("@type", js("MonetaryAmount")), ("value", js(&amount(paise))), ("currency", js("INR"))])
}

fn india() -> String {
    obj(&[("@type", js("DefinedRegion")), ("addressCountry", js("IN"))])
}

/// `shippingLd` (INR).
pub fn shipping_ld(s: &Option<Shipping>, price: i64) -> Option<String> {
    let free = match s {
        None => true,
        Some(x) => x.free_above.is_some_and(|a| price >= a),
    };
    let rate = if free { Some(0) } else { s.as_ref().and_then(|x| x.from) }?;
    let mut pairs = vec![("@type", js("OfferShippingDetails")), ("shippingRate", money(rate)), ("shippingDestination", india())];
    if let Some(x) = s {
        let (h0, h1) = handling_of(x);
        pairs.push(("deliveryTime", obj(&[("@type", js("ShippingDeliveryTime")), ("handlingTime", days(h0, h1)), ("transitTime", days(x.min_days, x.max_days))])));
    }
    Some(obj(&pairs))
}

/// `strikethroughLd`: the `priceSpecification` pair when the MRP is above the price.
pub fn strikethrough(price: i64, mrp: Option<i64>) -> Option<String> {
    let m = mrp.filter(|m| *m > price)?;
    Some(obj(&[
        ("@type", js("UnitPriceSpecification")),
        ("priceType", js("https://schema.org/StrikethroughPrice")),
        ("price", js(&amount(m))),
        ("priceCurrency", js("INR")),
    ]))
}

/// `shippingServiceLd` (INR).
pub fn shipping_service_ld(s: &Option<Shipping>) -> Option<String> {
    let Some(x) = s else {
        let cond = obj(&[("@type", js("ShippingConditions")), ("shippingDestination", india()), ("shippingRate", money(0))]);
        return Some(obj(&[("@type", js("ShippingService")), ("shippingConditions", format!("[{cond}]"))]));
    };
    let transit = obj(&[("@type", js("ServicePeriod")), ("duration", days(x.min_days, x.max_days))]);
    let mut conds = Vec::new();
    if let Some(from) = x.from {
        conds.push(obj(&[("@type", js("ShippingConditions")), ("shippingDestination", india()), ("shippingRate", money(from)), ("transitTime", transit.clone())]));
    }
    if let Some(above) = x.free_above {
        conds.push(obj(&[
            ("@type", js("ShippingConditions")),
            ("shippingDestination", india()),
            ("orderValue", obj(&[("@type", js("MonetaryAmount")), ("minValue", js(&amount(above))), ("currency", js("INR"))])),
            ("shippingRate", money(0)),
            ("transitTime", transit.clone()),
        ]));
    }
    if conds.is_empty() {
        return None;
    }
    let (h0, h1) = handling_of(x);
    Some(obj(&[
        ("@type", js("ShippingService")),
        ("handlingTime", obj(&[("@type", js("ServicePeriod")), ("duration", days(h0, h1))])),
        ("shippingConditions", format!("[{}]", conds.join(","))),
    ]))
}

/// `StoreAddressSchema.safeParse(address ?? {})` then `postalAddressLd`; None when invalid or
/// without a street or city.
pub fn postal_address_ld(raw: Option<&Json>) -> Option<String> {
    let empty = serde_json::Map::new();
    let o = match raw {
        None | Some(Json::Null) => &empty,
        Some(Json::Object(o)) => o,
        Some(_) => return None,
    };
    // zod: `.trim().max(n)`, max in UTF-16 units; a wrong type fails the whole parse.
    let text = |k: &str, max: usize| -> Result<String, ()> {
        match o.get(k) {
            None => Ok(String::new()),
            Some(Json::String(s)) => {
                let t = s.trim().to_string();
                if t.encode_utf16().count() <= max {
                    Ok(t)
                } else {
                    Err(())
                }
            }
            Some(_) => Err(()),
        }
    };
    let line1 = text("line1", 200).ok()?;
    let line2 = text("line2", 200).ok()?;
    let city = text("city", 100).ok()?;
    let state = text("state", 100).ok()?;
    let pincode = text("pincode", usize::MAX).ok()?;
    let pin_ok = pincode.is_empty() || (pincode.len() == 6 && pincode.bytes().all(|b| b.is_ascii_digit()) && !pincode.starts_with('0'));
    if !pin_ok {
        return None;
    }
    let country = match o.get("country") {
        None => "IN".to_string(),
        Some(_) => text("country", 2).ok()?,
    };
    if !matches!(o.get("showInEmails"), None | Some(Json::Bool(_))) {
        return None;
    }
    if line1.is_empty() && city.is_empty() {
        return None;
    }
    let street: Vec<&str> = [line1.as_str(), line2.as_str()].into_iter().filter(|s| !s.is_empty()).collect();
    let mut pairs = vec![("@type", js("PostalAddress"))];
    if !street.is_empty() {
        pairs.push(("streetAddress", js(&street.join(", "))));
    }
    if !city.is_empty() {
        pairs.push(("addressLocality", js(&city)));
    }
    if !state.is_empty() {
        pairs.push(("addressRegion", js(&state)));
    }
    if !pincode.is_empty() {
        pairs.push(("postalCode", js(&pincode)));
    }
    pairs.push(("addressCountry", js(if country.is_empty() { "IN" } else { &country })));
    Some(obj(&pairs))
}

/// What the home page's store markup reads besides the theme: address and rupee policies.
pub struct StoreFacts {
    pub address: Option<String>,
    pub policies: Option<Policies>,
}

/// `homeIdentity`'s database part.
pub async fn store_facts(tx: &Tx<'_>, store: Uuid) -> Result<StoreFacts, AnyErr> {
    let rows = tx.query("select address, currency from store where id = $1", &[&store]).await?;
    let address: Option<Json> = rows.first().and_then(|r| r.get(0));
    let currency: Option<String> = rows.first().and_then(|r| r.get(1));
    let policies = if currency.as_deref().unwrap_or("INR") == "INR" { Some(offer_policies(tx, store).await?) } else { None };
    Ok(StoreFacts { address: postal_address_ld(address.as_ref()), policies })
}

/// `THIN_TITLE`.
const THIN_TITLE: usize = 30;

/// `productTitle`: the SEO title, else the product's; a thin one gets its collection or brand.
pub fn product_title(seo_title: Option<&str>, title: &str, vendor: Option<&str>, collection: Option<&str>, store_name: &str) -> String {
    if let Some(t) = seo_title.filter(|t| !t.is_empty()) {
        return t.to_string();
    }
    if title.chars().count() >= THIN_TITLE {
        return title.to_string();
    }
    let lower = title.to_lowercase();
    let store = store_name.to_lowercase();
    let extra = [collection, vendor].into_iter().flatten().find(|x| !x.is_empty() && !lower.contains(&x.to_lowercase()) && x.to_lowercase() != store);
    match extra {
        Some(x) => format!("{title} – {x}"),
        None => title.to_string(),
    }
}

/// `parsePage` (core/catalog/browse-params.ts): `parseInt` of `?page`, 1–1000, else 1.
pub fn parse_page(raw: Option<&str>) -> i64 {
    let t = raw.unwrap_or("").trim_start();
    let (sign, rest) = match t.as_bytes().first() {
        Some(b'-') => (-1, &t[1..]),
        Some(b'+') => (1, &t[1..]),
        _ => (1, t),
    };
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    match digits.parse::<i64>() {
        Ok(n) if sign * n > 0 => n.min(1000),
        Err(_) if !digits.is_empty() => 1000,
        _ => 1,
    }
}

/// `pagedTitle`: a collection's page 2 and on say so.
pub fn paged_title(title: &str, page: i64) -> String {
    if page > 1 {
        format!("{title} – Page {page}")
    } else {
        title.to_string()
    }
}

/// `htmlLang`: the language with the market's country when it sells to one country.
pub fn html_lang(locale: &str, own_countries: Option<&str>) -> String {
    let list: Vec<&str> = own_countries.unwrap_or("IN").split(',').filter(|c| !c.is_empty()).collect();
    match list.as_slice() {
        [only] if !locale.contains('-') && only.len() == 2 && only.bytes().all(|b| b.is_ascii_uppercase()) => format!("{locale}-{only}"),
        _ => locale.to_string(),
    }
}

/// `themeHtmlLang`: a theme's own `lang` unless it is only the bare language.
pub fn theme_html_lang(theme_lang: Option<&str>, locale: &str, own_countries: Option<&str>) -> String {
    match theme_lang {
        Some(t) if !t.is_empty() && t != locale => t.to_string(),
        _ => html_lang(locale, own_countries),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ship() -> Shipping {
        Shipping { from: Some(9900), free_above: Some(99900), min_days: 4, max_days: 7, handling: None }
    }

    #[test]
    fn returns_follow_the_saved_policy_else_the_switch() {
        let off = Policies { returns: (false, 7), google: None, shipping: None };
        assert_eq!(return_ld(&off), r#"{"@type":"MerchantReturnPolicy","applicableCountry":"IN","returnPolicyCategory":"https://schema.org/MerchantReturnNotPermitted"}"#);
        let google = parse_google(Some(&json!({ "windowDays": 7, "refundType": "store_credit" })));
        let saved = Policies { google, ..off.clone() };
        assert_eq!(
            return_ld(&saved),
            r#"{"@type":"MerchantReturnPolicy","applicableCountry":"IN","returnPolicyCategory":"https://schema.org/MerchantReturnFiniteReturnWindow","merchantReturnDays":7,"refundType":"https://schema.org/StoreCreditRefund"}"#
        );
        let all = parse_google(Some(&json!({ "windowDays": 10, "refundType": "full", "returnMethod": "mail", "returnFees": "free" }))).unwrap();
        assert_eq!(all.return_fees, Some("free"));
        let ld = return_ld(&Policies { google: Some(all), ..off.clone() });
        assert!(ld.ends_with(r#""merchantReturnDays":10,"returnMethod":"https://schema.org/ReturnByMail","returnFees":"https://schema.org/FreeReturn","refundType":"https://schema.org/FullRefund"}"#));
        assert_eq!(parse_google(Some(&json!({ "refundType": "cash" }))), None);
        assert_eq!(parse_google(Some(&Json::Null)), None);
        let none = Policies { google: parse_google(Some(&json!({ "accepts": false }))), ..off };
        assert!(return_ld(&none).contains("MerchantReturnNotPermitted"));
    }

    #[test]
    fn handling_days_and_sale_price() {
        assert_eq!(handling_range(Some(&json!({ "handlingMinDays": 3, "handlingMaxDays": 2 }))), Some((2, 3)));
        assert_eq!(handling_range(Some(&json!({ "handlingMinDays": 3, "handlingMaxDays": null }))), None);
        let d = shipping_ld(&Some(ship()), 1000).unwrap();
        assert!(d.contains(r#""handlingTime":{"@type":"QuantitativeValue","minValue":0,"maxValue":1,"unitCode":"DAY"}"#));
        let d = shipping_ld(&Some(Shipping { handling: Some((2, 3)), ..ship() }), 1000).unwrap();
        assert!(d.contains(r#""handlingTime":{"@type":"QuantitativeValue","minValue":2,"maxValue":3,"unitCode":"DAY"}"#));
        assert_eq!(
            strikethrough(1149900, Some(1249900)).unwrap(),
            r#"{"@type":"UnitPriceSpecification","priceType":"https://schema.org/StrikethroughPrice","price":"12499.00","priceCurrency":"INR"}"#
        );
        assert_eq!(strikethrough(1149900, Some(1149900)), None);
        assert_eq!(strikethrough(1149900, None), None);
    }

    #[test]
    fn store_wide_shipping_and_address() {
        let s = shipping_service_ld(&Some(ship())).unwrap();
        assert_eq!(
            s,
            r#"{"@type":"ShippingService","handlingTime":{"@type":"ServicePeriod","duration":{"@type":"QuantitativeValue","minValue":0,"maxValue":1,"unitCode":"DAY"}},"shippingConditions":[{"@type":"ShippingConditions","shippingDestination":{"@type":"DefinedRegion","addressCountry":"IN"},"shippingRate":{"@type":"MonetaryAmount","value":"99.00","currency":"INR"},"transitTime":{"@type":"ServicePeriod","duration":{"@type":"QuantitativeValue","minValue":4,"maxValue":7,"unitCode":"DAY"}}},{"@type":"ShippingConditions","shippingDestination":{"@type":"DefinedRegion","addressCountry":"IN"},"orderValue":{"@type":"MonetaryAmount","minValue":"999.00","currency":"INR"},"shippingRate":{"@type":"MonetaryAmount","value":"0.00","currency":"INR"},"transitTime":{"@type":"ServicePeriod","duration":{"@type":"QuantitativeValue","minValue":4,"maxValue":7,"unitCode":"DAY"}}}]}"#
        );
        assert_eq!(shipping_service_ld(&Some(Shipping { from: None, free_above: None, ..ship() })), None);
        let a = json!({ "line1": " 12 Market Road ", "city": "New Delhi", "state": "Delhi", "pincode": "110001", "country": "IN" });
        assert_eq!(
            postal_address_ld(Some(&a)).unwrap(),
            r#"{"@type":"PostalAddress","streetAddress":"12 Market Road","addressLocality":"New Delhi","addressRegion":"Delhi","postalCode":"110001","addressCountry":"IN"}"#
        );
        assert_eq!(postal_address_ld(Some(&json!({ "city": "X", "pincode": "012345" }))), None);
        assert_eq!(postal_address_ld(None), None);
    }

    #[test]
    fn titles_and_language() {
        assert_eq!(product_title(None, "ARIA", Some("Dysphoria"), Some("Glass pads"), "Waimers"), "ARIA – Glass pads");
        assert_eq!(product_title(Some("Mine"), "ARIA", None, None, "Waimers"), "Mine");
        assert_eq!(product_title(None, "Dysphoria ARIA", Some("Dysphoria"), Some("Dysphoria"), "W"), "Dysphoria ARIA");
        assert_eq!(product_title(None, "Pad", Some("Waimers"), None, "Waimers"), "Pad");
        assert_eq!(parse_page(Some("2")), 2);
        assert_eq!(parse_page(Some("3abc")), 3);
        assert_eq!(parse_page(Some("0")), 1);
        assert_eq!(parse_page(Some("-2")), 1);
        assert_eq!(parse_page(Some("5000")), 1000);
        assert_eq!(parse_page(None), 1);
        assert_eq!(paged_title("Glass pads", 2), "Glass pads – Page 2");
        assert_eq!(paged_title("Glass pads", 1), "Glass pads");
        assert_eq!(html_lang("en", Some("IN")), "en-IN");
        assert_eq!(html_lang("en", None), "en-IN");
        assert_eq!(html_lang("en", Some("AE,SA")), "en");
        assert_eq!(theme_html_lang(Some("fr"), "en", Some("IN")), "fr");
        assert_eq!(theme_html_lang(Some("en"), "en", Some("IN")), "en-IN");
    }
}
