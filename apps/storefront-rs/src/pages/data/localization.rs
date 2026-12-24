//! The page's market and language: core theme-import/localization.ts (`liquidLocalization`,
//! `liquidCurrencySymbol`, routes) and apps/storefront lib/liquid-market.ts (`liquidMarketFor`,
//! the market from the proxy's `x-market-*` headers). Names come from names.rs, made from
//! Bun's ICU by tools/data_parity/gen_names.ts.
use super::collate::locale_cmp;
use super::names::{CURRENCY_NAMES, LANGUAGES, MONEY, REGIONS};
use serde_json::{json, Map, Value};

#[derive(Clone, Debug)]
pub struct LiquidMarket {
    pub id: String,
    pub handle: String,
    pub locale: String,
    pub languages: Vec<(String, String)>,
    pub country: String,
    pub countries: Vec<String>,
    pub currencies: Vec<(String, String)>,
    pub prefix: String,
}

impl Default for LiquidMarket {
    /// `DEFAULT_LIQUID_MARKET`.
    fn default() -> Self {
        LiquidMarket {
            id: String::new(),
            handle: "india".into(),
            locale: "en".into(),
            languages: vec![("en".into(), "/".into())],
            country: "IN".into(),
            countries: vec!["IN".into()],
            currencies: vec![],
            prefix: String::new(),
        }
    }
}

/// `liquidMarketFor`: None for a store selling in one country and one language.
pub fn market_from_headers(get: impl Fn(&str) -> Option<String>) -> Option<LiquidMarket> {
    let id = get("x-market-id").filter(|s| !s.is_empty())?;
    let countries: Vec<String> = get("x-market-countries").unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(String::from).collect();
    let languages: Vec<(String, String)> = get("x-market-languages")
        .unwrap_or_default()
        .split(',')
        .filter_map(|p| {
            let at = p.find('=')?;
            (at > 0).then(|| (p[..at].to_string(), p[at + 1..].to_string()))
        })
        .collect();
    if countries.len() <= 1 && languages.len() <= 1 {
        return None;
    }
    let locale = get("x-market-locale").or_else(|| languages.first().map(|l| l.0.clone())).unwrap_or_else(|| "en".into());
    let country = get("x-market-country").or_else(|| countries.first().cloned()).unwrap_or_default();
    let prefix = get("x-market-prefix").unwrap_or_default();
    let mut currencies: Vec<(String, String)> = vec![];
    for pair in get("x-market-country-currencies").unwrap_or_default().split(',') {
        let p: Vec<&str> = pair.split(':').collect();
        if p.len() == 2 && !p[0].is_empty() && !p[1].is_empty() {
            currencies.retain(|(c, _)| c != p[0]);
            currencies.push((p[0].into(), p[1].into()));
        }
    }
    Some(LiquidMarket { id, handle: String::new(), locale, languages, country, countries, currencies, prefix })
}

/// `liquidCurrencySymbol`.
pub fn currency_symbol(code: &str) -> String {
    MONEY.iter().find(|m| m.code == code).map(|m| m.liquid_symbol.to_string()).unwrap_or_else(|| code.to_string())
}

/// `moneyFormatOf`.
pub fn money_format_of(code: &str) -> Option<String> {
    MONEY.iter().find(|m| m.code == code).map(|m| m.money_format.to_string())
}

fn region_name(code: &str) -> String {
    REGIONS.iter().find(|r| r.0 == code).map(|r| r.1.to_string()).unwrap_or_else(|| code.to_string())
}

fn language_names(code: &str) -> (String, String) {
    LANGUAGES
        .iter()
        .find(|l| l.0 == code)
        .map(|l| (l.1.to_string(), l.2.to_string()))
        .unwrap_or_else(|| (code.to_string(), code.to_string()))
}

fn currency_json(code: &str) -> Value {
    let name = CURRENCY_NAMES.iter().find(|c| c.0 == code).map(|c| c.1).unwrap_or(code);
    json!({ "iso_code": code, "symbol": currency_symbol(code), "name": name })
}

pub const ROUTES: [(&str, &str); 18] = [
    ("root_url", "/"),
    ("account_url", "/account"),
    ("account_login_url", "/account/login"),
    ("account_logout_url", "/account/logout"),
    ("account_register_url", "/account/login"),
    ("account_addresses_url", "/account/addresses"),
    ("account_recover_url", "/account/login"),
    ("storefront_login_url", "/account/login"),
    ("collections_url", "/collections"),
    ("all_products_collection_url", "/collections/all"),
    ("search_url", "/search"),
    ("predictive_search_url", "/search/suggest"),
    ("cart_url", "/cart"),
    ("cart_add_url", "/cart/add"),
    ("cart_change_url", "/cart/change"),
    ("cart_clear_url", "/cart/clear"),
    ("cart_update_url", "/cart/update"),
    ("product_recommendations_url", "/recommendations/products"),
];

pub struct Localization {
    pub routes: Value,
    pub locale: Value,
    pub published_locales: Value,
    pub localization: Value,
}

/// `liquidLocalization`.
pub fn liquid_localization(m: &LiquidMarket, store_currency: &str) -> Localization {
    let own = m.languages.first().map(|l| l.0.clone()).unwrap_or_else(|| m.locale.clone());
    let languages: Vec<Value> = m
        .languages
        .iter()
        .map(|(code, root)| {
            let (name, endonym) = language_names(code);
            json!({ "iso_code": code, "name": name, "endonym_name": endonym, "primary": *code == own, "root_url": root })
        })
        .collect();
    let language = languages.iter().find(|l| l["iso_code"] == m.locale.as_str()).cloned().unwrap_or_else(|| {
        let (name, endonym) = language_names(&m.locale);
        json!({ "iso_code": m.locale, "name": name, "endonym_name": endonym, "primary": true,
                "root_url": if m.prefix.is_empty() { "/" } else { m.prefix.as_str() } })
    });
    let mut codes: Vec<String> = vec![];
    for c in m.countries.iter().chain(std::iter::once(&m.country)) {
        if !codes.contains(c) {
            codes.push(c.clone());
        }
    }
    let mut countries: Vec<(String, Value)> = codes
        .iter()
        .map(|code| {
            let name = region_name(code);
            let cur = m.currencies.iter().find(|(c, _)| c == code).map(|(_, v)| v.as_str()).unwrap_or(store_currency);
            (name.clone(), json!({ "iso_code": code, "name": name, "currency": currency_json(cur), "unit_system": "metric" }))
        })
        .collect();
    countries.sort_by(|a, b| locale_cmp(&a.0, &b.0));
    let countries: Vec<Value> = countries.into_iter().map(|c| c.1).collect();
    let country = countries.iter().find(|c| c["iso_code"] == m.country.as_str()).cloned();
    let mut routes = Map::new();
    for (k, url) in ROUTES {
        let v = if m.prefix.is_empty() { url.to_string() } else if url == "/" { m.prefix.clone() } else { format!("{}{url}", m.prefix) };
        routes.insert(k.into(), json!(v));
    }
    let mut loc = Map::new();
    loc.insert("language".into(), language.clone());
    if let Some(c) = country {
        loc.insert("country".into(), c);
    }
    loc.insert("market".into(), json!({ "id": m.id, "handle": m.handle }));
    loc.insert("available_languages".into(), json!(languages));
    loc.insert("available_countries".into(), json!(countries));
    Localization { routes: Value::Object(routes), locale: language, published_locales: json!(languages), localization: Value::Object(loc) }
}
