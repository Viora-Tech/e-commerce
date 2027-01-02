//! The theme's country and language selector and the "Shopping from …?" banner, under
//! `/rs/actions/theme/<name>`, while `STOREFRONT_RS_ACTIONS` names `theme`
//! (`apps/storefront/src/lib/storefront-rs/theme.ts` asks; Next keeps its own code as the
//! fallback):
//!
//! - `POST theme/localization`: `{% form 'localization' %}` (`localizationAction` in
//!   `lib/market-switch.ts` → `switchMarket` / `pickMarket` / `rootOf` / `savedChoice` in
//!   `lib/markets.ts`): the `wc_market` cookie when a choice is saved, and a 303 back to the same
//!   page in that market and language.
//! - `GET theme/market-suggestion?path=<page>`: `marketSuggestionAction` → `marketSuggestion`
//!   (`lib/market-suggestion.ts`, `isBotUserAgent` in `@commerce/core/marketing`):
//!   `{ suggestion }`, `cache-control: private, no-store`.
//!
//! Nothing is written to the database. Hands back (`501` + `x-rs-fallback`) when it cannot be
//! sure to read like Next: a body `formData()` reads differently, a `wc_market` cookie sent twice
//! or percent-encoded other than `:` (Next decodes cookies), country or language text outside
//! ASCII (JavaScript's case rules), or `?country=` outside production (Next's test stand-in).

use super::theme_forms::{form_data, get};
use super::{fallback, Ctx};
use crate::market::Route;
use crate::AnyErr;
use axum::body::Body;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use regex::Regex;
use serde_json::{json, Value};
use std::sync::OnceLock;
use url::Url;
use uuid::Uuid;

/// `MARKET_COOKIE` / `MARKET_COOKIE_MAX_AGE` (`lib/markets.ts`).
const MARKET_COOKIE: &str = "wc_market";
const MARKET_COOKIE_MAX_AGE: i64 = 60 * 60 * 24 * 365;

/// `fallbackMarket()`: a store with no market rows is India in rupees (id '', here nil).
fn fallback_market() -> Route {
    Route {
        id: Uuid::nil(),
        is_primary: true,
        enabled: true,
        locale: "en".into(),
        locales: vec![],
        subfolder: None,
        hostname: None,
        countries: vec!["IN".into()],
    }
}

fn languages_of(m: &Route) -> Vec<&str> {
    std::iter::once(m.locale.as_str()).chain(m.locales.iter().map(String::as_str)).collect()
}

fn place_of(subfolder: &str) -> &str {
    subfolder.rsplit('-').next().unwrap_or(subfolder)
}

/// `SEGMENT`: `/^[a-z]{2}(?:-[a-z]{2})?$/`.
fn is_segment(s: &str) -> bool {
    let b = s.as_bytes();
    let two = |x: &[u8]| x.len() == 2 && x.iter().all(|c| c.is_ascii_lowercase());
    match b.len() {
        2 => two(b),
        5 => two(&b[..2]) && b[2] == b'-' && two(&b[3..]),
        _ => false,
    }
}

/// `parseSaved`: `/^([A-Z]{2})(?::([a-z]{2}))?$/` → `(country, locale)`.
fn parse_saved(cookie: Option<&str>) -> Option<(&str, Option<&str>)> {
    let c = cookie?;
    let b = c.as_bytes();
    let up = |x: &[u8]| x.len() == 2 && x.iter().all(|c| c.is_ascii_uppercase());
    let low = |x: &[u8]| x.len() == 2 && x.iter().all(|c| c.is_ascii_lowercase());
    match b.len() {
        2 if up(b) => Some((c, None)),
        5 if up(&b[..2]) && b[2] == b':' && low(&b[3..]) => Some((&c[..2], Some(&c[3..]))),
        _ => None,
    }
}

/// `savedChoice`.
fn saved_choice(market: &Route, country: &str, locale: &str) -> String {
    if locale == market.locale {
        country.to_string()
    } else {
        format!("{country}:{locale}")
    }
}

/// `MarketRoot`: another host (None: this one) and the path prefix there.
#[derive(Debug, PartialEq)]
struct Root {
    hostname: Option<String>,
    prefix: String,
}

/// `rootOf(market, locale, home, primaryHostname)`.
fn root_of(market: &Route, locale: &str, home: &Route, primary_hostname: Option<&str>) -> Root {
    let own = locale == market.locale;
    let lang = if own { String::new() } else { format!("/{locale}") };
    if market.id == home.id {
        return Root { hostname: None, prefix: lang };
    }
    // JavaScript truthiness: an empty hostname or subfolder is none.
    if let Some(h) = market.hostname.as_deref().filter(|h| !h.is_empty()) {
        return Root { hostname: Some(h.to_string()), prefix: lang };
    }
    let elsewhere = if home.is_primary { None } else { primary_hostname.filter(|h| !h.is_empty()).map(str::to_string) };
    if market.is_primary {
        return Root { hostname: elsewhere, prefix: lang };
    }
    let Some(sub) = market.subfolder.as_deref().filter(|s| !s.is_empty()) else { return Root { hostname: elsewhere, prefix: String::new() } };
    let prefix = if own { format!("/{sub}") } else { format!("/{locale}-{}", place_of(sub)) };
    Root { hostname: elsewhere, prefix }
}

/// `MarketPick`, what the selector and the banner read.
#[derive(Debug)]
struct Pick {
    market: Route,
    locale: String,
    country: String,
    pathname: String,
}

fn live_of(markets: &[Route]) -> Vec<&Route> {
    markets.iter().filter(|m| m.enabled || m.is_primary).collect()
}

/// `domainMarket`: the market whose own domain this is (never the primary).
fn domain_market<'a>(live: &[&'a Route], hostname: &str) -> Option<&'a Route> {
    let host = hostname.to_ascii_lowercase();
    live.iter().copied().find(|m| !m.is_primary && m.hostname.as_deref() == Some(host.as_str()))
}

/// `pickMarket` (market, language, country and the routed path).
fn pick_market(markets: &[Route], hostname: &str, pathname: &str, cookie: Option<&str>) -> Pick {
    let live = live_of(markets);
    let primary = live.iter().copied().find(|m| m.is_primary).cloned().unwrap_or_else(fallback_market);
    let by_domain = domain_market(&live, hostname).cloned();
    let home = by_domain.clone().unwrap_or_else(|| primary.clone());
    let saved = parse_saved(cookie);
    let finish = |market: &Route, locale: &str, path: String| Pick {
        country: match saved {
            Some((c, _)) if market.countries.iter().any(|x| x == c) => c.to_string(),
            _ => market.countries.first().cloned().unwrap_or_default(),
        },
        market: market.clone(),
        locale: locale.to_string(),
        pathname: path,
    };
    let mut parts = pathname.splitn(3, '/');
    let _ = parts.next();
    let first = parts.next().unwrap_or("");
    let rest = parts.next().unwrap_or("");
    let seg = first.to_ascii_lowercase();
    // `fromSegment`.
    let named: Option<(&Route, String)> = if !is_segment(&seg) {
        None
    } else if let Some(exact) = live.iter().copied().find(|m| m.subfolder.as_deref() == Some(seg.as_str())) {
        let lang = &seg[..2];
        let named = seg.contains('-') && languages_of(exact).contains(&lang);
        Some((exact, if named { lang.to_string() } else { exact.locale.clone() }))
    } else if let Some((lang, place)) = seg.split_once('-') {
        live.iter()
            .copied()
            .find(|m| m.subfolder.as_deref().is_some_and(|s| place_of(s) == place) && languages_of(m).contains(&lang))
            .map(|m| (m, lang.to_string()))
    } else if home.locales.iter().any(|l| *l == seg) {
        Some((&home, seg.clone()))
    } else {
        None
    };
    if let Some((m, locale)) = named {
        return finish(m, &locale, format!("/{rest}"));
    }
    if let Some(m) = &by_domain {
        return finish(m, &m.locale, pathname.to_string());
    }
    // `marketForCountry(live, saved.country)`.
    if let Some((country, locale)) = saved {
        if let Some(chosen) = live.iter().copied().find(|m| m.countries.iter().any(|c| c == country)) {
            let l = match locale {
                Some(l) if languages_of(chosen).contains(&l) => l.to_string(),
                _ => chosen.locale.clone(),
            };
            return finish(chosen, &l, pathname.to_string());
        }
    }
    finish(&primary, &primary.locale, pathname.to_string())
}

/// `url.search`: '' for no query or an empty one.
fn search_of(u: &Url) -> String {
    match u.query() {
        Some(q) if !q.is_empty() => format!("?{q}"),
        _ => String::new(),
    }
}

/// WHATWG `url.host`.
fn host_of(u: &Url) -> String {
    let h = u.host_str().unwrap_or("");
    match u.port() {
        Some(p) => format!("{h}:{p}"),
        None => h.to_string(),
    }
}

/// `sameSitePath`: a path on this site with its query, else `/`.
fn same_site_path(value: &str) -> String {
    let base = Url::parse("https://store.invalid/").unwrap();
    match base.join(value) {
        Ok(u) if host_of(&u) == "store.invalid" => format!("{}{}", u.path(), search_of(&u)),
        _ => "/".into(),
    }
}

/// `switchMarket`: where to go, and the `wc_market` value to save.
fn switch_market(
    markets: &[Route],
    hostname: &str,
    primary_hostname: Option<&str>,
    return_to: &str,
    cookie: Option<&str>,
    country: &str,
    language: &str,
) -> (String, Option<String>) {
    let back = same_site_path(return_to);
    let (path, query) = match back.find('?') {
        Some(q) => (&back[..q], &back[q..]),
        None => (back.as_str(), ""),
    };
    let here = pick_market(markets, hostname, path, cookie);
    let live = live_of(markets);
    let country = super::zodish::js_trim(country).to_ascii_uppercase();
    let market = live.iter().copied().find(|m| m.countries.iter().any(|c| *c == country)).cloned().unwrap_or_else(|| here.market.clone());
    let same = market.id == here.market.id;
    let lang = super::zodish::js_trim(language).to_ascii_lowercase();
    let locale = if languages_of(&market).contains(&lang.as_str()) {
        lang
    } else if same {
        here.locale.clone()
    } else {
        market.locale.clone()
    };
    let chosen = if market.countries.iter().any(|c| *c == country) {
        country
    } else if same {
        here.country.clone()
    } else {
        market.countries.first().cloned().unwrap_or_default()
    };
    let primary = live.iter().copied().find(|m| m.is_primary).cloned().unwrap_or_else(fallback_market);
    let home = domain_market(&live, hostname).cloned().unwrap_or(primary);
    let root = root_of(&market, &locale, &home, primary_hostname);
    let rest = if !root.prefix.is_empty() && here.pathname == "/" { "" } else { here.pathname.as_str() };
    let origin = root.hostname.as_ref().map(|h| format!("https://{h}")).unwrap_or_default();
    let location = format!("{origin}{}{rest}{query}", root.prefix);
    let saved = (!chosen.is_empty()).then(|| saved_choice(&market, &chosen, &locale));
    (location, saved)
}

/// The `wc_market` cookie as Next's `cookies().get(...).value` reads it: `Err` where Rust is not
/// sure (sent twice, or percent-encoded beyond the `:` Next's own `set` writes as `%3A`).
fn market_cookie(headers: &HeaderMap) -> Result<Option<String>, &'static str> {
    let mut found: Option<String> = None;
    for kv in headers.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';')) {
        let Some((k, v)) = kv.trim().split_once('=') else { continue };
        if k != MARKET_COOKIE {
            continue;
        }
        if found.is_some() {
            return Err("theme:market-cookie");
        }
        let v = v.replace("%3A", ":").replace("%3a", ":");
        if v.contains('%') || v.starts_with('"') {
            return Err("theme:market-cookie");
        }
        found = Some(v);
    }
    Ok(found)
}

/// `hostnameFromHeader(req.headers.get('host')) ?? ''`.
fn hostname(headers: &HeaderMap) -> String {
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
    crate::parse_host(host).map(|(h, _)| h).unwrap_or_default()
}

/// `storeMarkets(db(), storeId).catch(() => [])` and `resolveHost(db(), hostname)?.primaryHostname`.
async fn markets_and_primary(ctx: &Ctx, hostname: &str) -> Result<(Vec<Route>, Option<String>), AnyErr> {
    let markets = match crate::market::load_routes(&ctx.st.pool, ctx.store).await {
        Ok(m) => m,
        Err(_) => vec![],
    };
    let mut primary = None;
    if !hostname.is_empty() {
        let c = ctx.st.pool.get().await?;
        let st = c.prepare_cached("select store_id, primary_hostname from resolve_host($1)").await?;
        let rows = c.query(&st, &[&hostname.to_ascii_lowercase()]).await?;
        if let Some(r) = rows.first() {
            let store: Option<Uuid> = r.get(0);
            if store.is_some() {
                primary = r.get::<_, Option<String>>(1);
            }
        }
    }
    Ok((markets, primary))
}

/// `pageOf(form, req)`: the form's own `return_to`, else the referer when it is this site.
fn page_of(form: Option<&[(String, String)]>, headers: &HeaderMap) -> String {
    if let Some(own) = form.and_then(|f| get(f, "return_to")).filter(|v| !v.is_empty()) {
        return own.to_string();
    }
    let Some(referer) = headers.get(header::REFERER).and_then(|v| v.to_str().ok()) else { return "/".into() };
    match Url::parse(referer) {
        Ok(from) if Some(host_of(&from).as_str()) == headers.get(header::HOST).and_then(|v| v.to_str().ok()) => {
            format!("{}{}", from.path(), search_of(&from))
        }
        _ => "/".into(),
    }
}

/// `POST theme/localization`.
pub(super) async fn localization(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let ctype = ctx.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    let form = match form_data(ctype, body) {
        Ok(f) => f,
        Err(why) => return Ok(fallback(why)),
    };
    let field = |name: &str| form.as_deref().and_then(|f| get(f, name)).unwrap_or("").to_string();
    let (country, language) = (field("country_code"), field("language_code"));
    if !country.is_ascii() || !language.is_ascii() {
        return Ok(fallback("theme:market-text"));
    }
    let cookie = match market_cookie(&ctx.headers) {
        Ok(c) => c,
        Err(why) => return Ok(fallback(why)),
    };
    let host = hostname(&ctx.headers);
    let (markets, primary) = markets_and_primary(ctx, &host).await?;
    let return_to = page_of(form.as_deref(), &ctx.headers);
    let (location, saved) = switch_market(&markets, &host, primary.as_deref(), &return_to, cookie.as_deref(), &country, &language);
    let mut res = Response::builder().status(StatusCode::SEE_OTHER).header(header::LOCATION, location.as_str()).body(Body::empty())?;
    if let Some(saved) = saved {
        let proto = ctx.headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok());
        let secure = proto == Some("https") || std::env::var("NODE_ENV").as_deref() == Ok("production");
        res.headers_mut().append(header::SET_COOKIE, HeaderValue::from_str(&market_set_cookie(&saved, secure))?);
    }
    Ok(res)
}

/// `jar.set(MARKET_COOKIE, saved, { httpOnly, sameSite: 'lax', secure, path: '/', maxAge })`;
/// the value is `encodeURIComponent`ed as Next writes it (`AE%3Aar`).
fn market_set_cookie(saved: &str, secure: bool) -> String {
    format!(
        "{MARKET_COOKIE}={}; Path=/; Max-Age={MARKET_COOKIE_MAX_AGE}; HttpOnly;{} SameSite=Lax",
        super::theme_forms::encode_uri_component(saved),
        if secure { " Secure;" } else { "" }
    )
}

// ---------- market suggestion ----------

/// `BOT_USER_AGENT` (`marketing/short-links.ts`).
fn bot_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(r"(?i)(?:^|[^a-z])bot|bot(?:[^a-z]|$)|crawler|spider|crawling|preview|facebookexternalhit|facebookcatalog|whatsapp/|slack-imgproxy|embedly|vkshare|quora link|headlesschrome|lighthouse|curl/|wget/|python-requests|python-urllib|httpclient|okhttp|go-http-client|axios/|node-fetch|java/|libwww|scrapy|feedfetcher|google-read-aloud|apple-pubsub|uptime|pingdom").unwrap()
    })
}

/// `isBotUserAgent`: a bot, a link preview, a script, or no User-Agent. (Rust's `(?i)` folds
/// more than JavaScript's `/i` without `u`: the caller hands back a non-ASCII agent.)
fn is_bot(ua: Option<&str>) -> bool {
    let ua = ua.map(super::zodish::js_trim).unwrap_or("");
    ua.is_empty() || bot_re().is_match(ua)
}

/// `ISOLATED` and `isSuggestionFreePath`.
fn suggestion_free(pathname: &str) -> bool {
    let isolated = |p: &str| {
        let p = p.strip_prefix('/').unwrap_or("\u{0}");
        ["checkout", "account"].iter().any(|w| p.strip_prefix(w).is_some_and(|r| r.is_empty() || r.starts_with('/')))
    };
    isolated(pathname) || isolated(&without_market_segment(pathname))
}

/// `withoutMarketSegment`.
fn without_market_segment(pathname: &str) -> String {
    let mut parts = pathname.splitn(3, '/');
    let _ = parts.next();
    let first = parts.next().unwrap_or("");
    let rest = parts.next().unwrap_or("");
    // `first.toLowerCase()` (Unicode, as Rust's `to_lowercase`).
    if is_segment(&first.to_lowercase()) {
        format!("/{rest}")
    } else {
        pathname.to_string()
    }
}

/// `sameSitePathname`: only the path of a page on this site; anything else is home.
fn same_site_pathname(value: &str) -> String {
    if value.starts_with('/') && !value.starts_with("//") {
        let p = value.split(['?', '#']).next().unwrap_or("");
        if p.is_empty() { "/".into() } else { p.to_string() }
    } else {
        "/".into()
    }
}

/// `marketSuggestion`, with each market's currency.
fn market_suggestion(
    markets: &[(Route, String)],
    hostname: &str,
    pathname: &str,
    cookie: Option<&str>,
    visitor_country: Option<&str>,
    user_agent: Option<&str>,
) -> Value {
    let country = visitor_country.map(|c| super::zodish::js_trim(c).to_ascii_uppercase()).unwrap_or_default();
    if !(country.len() == 2 && country.bytes().all(|b| b.is_ascii_uppercase())) {
        return Value::Null;
    }
    if cookie.is_some_and(|c| !c.is_empty()) || is_bot(user_agent) || suggestion_free(pathname) {
        return Value::Null;
    }
    let live: Vec<&(Route, String)> = markets.iter().filter(|(m, _)| m.enabled || m.is_primary).collect();
    if live.len() < 2 {
        return Value::Null;
    }
    let Some((target, currency)) = live.iter().copied().find(|(m, _)| m.countries.iter().any(|c| *c == country)) else { return Value::Null };
    let routes: Vec<Route> = markets.iter().map(|(m, _)| m.clone()).collect();
    let here = pick_market(&routes, hostname, pathname, None);
    if target.id == here.market.id {
        return Value::Null;
    }
    // `here.market.currency`: the picked market is one of the store's (two live ones exist).
    let here_currency = markets.iter().find(|(m, _)| m.id == here.market.id).map(|(_, c)| c.clone()).unwrap_or_else(|| "INR".into());
    json!({
        "country": country,
        "currency": currency,
        "current": { "country": here.country, "currency": here_currency, "language": here.locale },
    })
}

/// `select id, currency from store_markets($1)`: each market's currency (`StoreMarketRoute.currency`).
async fn currencies(ctx: &Ctx) -> Result<Vec<(Uuid, String)>, AnyErr> {
    let c = ctx.st.pool.get().await?;
    let st = c.prepare_cached("select id, currency from store_markets($1)").await?;
    Ok(c.query(&st, &[&ctx.store]).await?.iter().map(|r| (r.get(0), r.get(1))).collect())
}

/// `GET theme/market-suggestion?path=…`.
pub(super) async fn market_suggestion_get(ctx: &Ctx, query: &str) -> Result<Response, AnyErr> {
    let param = |k: &str| form_urlencoded::parse(query.as_bytes()).find(|(n, _)| n == k).map(|(_, v)| v.into_owned());
    // Outside production `?country=XX` stands in for Cloudflare's country: Next's.
    if std::env::var("NODE_ENV").as_deref() != Ok("production") && param("country").is_some() {
        return Ok(fallback("theme:fake-country"));
    }
    let ua = ctx.headers.get(header::USER_AGENT).map(|v| v.to_str());
    let ua = match ua {
        None => None,
        Some(Ok(v)) if v.is_ascii() => Some(v),
        Some(_) => return Ok(fallback("theme:user-agent")),
    };
    let cookie = match market_cookie(&ctx.headers) {
        Ok(c) => c,
        Err(why) => return Ok(fallback(why)),
    };
    let host = hostname(&ctx.headers);
    let (routes, _primary) = markets_and_primary(ctx, &host).await?;
    let cur = if routes.is_empty() { vec![] } else { currencies(ctx).await.unwrap_or_default() };
    let markets: Vec<(Route, String)> = routes
        .into_iter()
        .map(|m| {
            let c = cur.iter().find(|(id, _)| *id == m.id).map(|(_, c)| c.clone()).unwrap_or_default();
            (m, c)
        })
        .collect();
    let path = same_site_pathname(&param("path").unwrap_or_else(|| "/".into()));
    let country = ctx.headers.get("x-visitor-country").and_then(|v| v.to_str().ok());
    let suggestion = market_suggestion(&markets, &host, &path, cookie.as_deref(), country, ua);
    let mut res = super::json_res(StatusCode::OK, &json!({ "suggestion": suggestion }));
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(n: u128, primary: bool, sub: Option<&str>, host: Option<&str>, countries: &[&str]) -> Route {
        Route {
            id: Uuid::from_u128(n),
            is_primary: primary,
            enabled: true,
            locale: "en".into(),
            locales: vec![],
            subfolder: sub.map(Into::into),
            hostname: host.map(Into::into),
            countries: countries.iter().map(|c| c.to_string()).collect(),
        }
    }

    /// The markets of `markets.test.ts`: India (primary, +hi), UAE (`/ae`, +ar), US (`/en-us`),
    /// Japan on its own domain, Turkey switched off.
    fn markets() -> Vec<Route> {
        let mut ae = m(2, false, Some("ae"), None, &["AE", "SA"]);
        ae.locales = vec!["ar".into()];
        let mut india = m(1, true, None, None, &["IN"]);
        india.locales = vec!["hi".into()];
        let mut off = m(5, false, Some("tr"), None, &["TR"]);
        off.enabled = false;
        vec![india, ae, m(3, false, Some("en-us"), None, &["US"]), m(4, false, None, Some("shop.jp"), &["JP"]), off]
    }

    #[test]
    fn switches_like_switch_market() {
        let ms = markets();
        let sw = |host: &str, back: &str, cookie: Option<&str>, c: &str, l: &str| switch_market(&ms, host, Some("shop.in"), back, cookie, c, l);
        // To the UAE from an Indian page: its subfolder, the same path and query.
        assert_eq!(sw("shop.in", "/products/x?v=1", None, "AE", ""), ("/ae/products/x?v=1".into(), Some("AE".into())));
        // Arabic there: the language-and-place prefix; saved with the language.
        assert_eq!(sw("shop.in", "/ae/products/x", None, "AE", "ar"), ("/ar-ae/products/x".into(), Some("AE:ar".into())));
        // Home page: the prefix alone.
        assert_eq!(sw("shop.in", "/", None, "SA", ""), ("/ae".into(), Some("SA".into())));
        // Back to India from the UAE copy.
        assert_eq!(sw("shop.in", "/ae/collections/all", None, "in", "EN"), ("/collections/all".into(), Some("IN".into())));
        // Hindi in India.
        assert_eq!(sw("shop.in", "/pages/a", None, "IN", "hi"), ("/hi/pages/a".into(), Some("IN:hi".into())));
        // A country no market sells to keeps the market; an unknown language keeps its own.
        assert_eq!(sw("shop.in", "/ae/x", None, "ZZ", "fr"), ("/ae/x".into(), Some("AE".into())));
        // Japan lives on its own domain; from there back to India goes to the primary domain.
        assert_eq!(sw("shop.in", "/x", None, "JP", ""), ("https://shop.jp/x".into(), Some("JP".into())));
        assert_eq!(sw("shop.jp", "/x", None, "IN", ""), ("https://shop.in/x".into(), Some("IN".into())));
        assert_eq!(sw("shop.jp", "/x", None, "US", ""), ("https://shop.in/en-us/x".into(), Some("US".into())));
        // A switched-off market is not offered.
        assert_eq!(sw("shop.in", "/x", None, "TR", ""), ("/x".into(), Some("IN".into())));
        // Another site's page is home.
        assert_eq!(sw("shop.in", "https://evil.test/x", None, "AE", ""), ("/ae".into(), Some("AE".into())));
        assert_eq!(sw("shop.in", "//evil.test/x", None, "AE", ""), ("/ae".into(), Some("AE".into())));
        // The saved choice picks the current market when the URL names none.
        assert_eq!(sw("shop.in", "/x", Some("SA:ar"), "", "ar"), ("/ar-ae/x".into(), Some("SA:ar".into())));
        assert_eq!(sw("shop.in", "/x", Some("SA"), "", ""), ("/ae/x".into(), Some("SA".into())));
    }

    /// `markets.test.ts`'s `switchMarket` cases, on its fixture.
    #[test]
    fn switch_market_ts_cases() {
        const PRIMARY: &str = "waimers.koomerce.app";
        let mut india = m(1, true, None, None, &["IN"]);
        india.locales = vec!["hi".into()];
        let mut gulf = m(2, false, Some("ae"), None, &["AE", "OM", "QA"]);
        gulf.locales = vec!["ar".into()];
        let mut usa = m(3, false, None, Some("waimers.com"), &["US"]);
        usa.locales = vec!["es".into()];
        let mut canada = m(4, false, Some("en-ca"), None, &["CA"]);
        canada.locales = vec!["fr".into()];
        let mut uk = m(5, false, Some("gb"), None, &["GB"]);
        uk.enabled = false;
        let europe = m(6, false, None, None, &["FR", "DE"]);
        let ms = vec![india, gulf, usa, canada, uk, europe];
        let choose = |back: &str, c: &str, l: &str, host: &str| switch_market(&ms, host, Some(PRIMARY), back, None, c, l);
        let r = |l: &str, s: &str| (l.to_string(), Some(s.to_string()));
        assert_eq!(choose("/products/pad", "OM", "", PRIMARY), r("/ae/products/pad", "OM"));
        assert_eq!(choose("/ae/products/pad", "IN", "", PRIMARY), r("/products/pad", "IN"));
        assert_eq!(choose("/", "AE", "", PRIMARY), r("/ae", "AE"));
        assert_eq!(choose("/", "US", "", PRIMARY), r("https://waimers.com/", "US"));
        assert_eq!(choose("/", "IN", "", "waimers.com"), r(&format!("https://{PRIMARY}/"), "IN"));
        assert_eq!(choose("/ae/products/pad?variant=1", "", "ar", PRIMARY), r("/ar-ae/products/pad?variant=1", "AE:ar"));
        assert_eq!(choose("/products/pad", "", "hi", PRIMARY), r("/hi/products/pad", "IN:hi"));
        assert_eq!(choose("/ar-ae/x", "", "de", PRIMARY).0, "/ar-ae/x");
        assert_eq!(choose("/ae/x", "ZZ", "", PRIMARY), r("/ae/x", "AE"));
        assert_eq!(choose("//evil.test/x", "IN", "", PRIMARY).0, "/");
        assert_eq!(choose("https://evil.test/x", "IN", "", PRIMARY).0, "/");
        assert_eq!(choose("/\\evil.test", "IN", "", PRIMARY).0, "/");
        // Europe has no subfolder or domain: reached through the choice alone.
        assert_eq!(choose("/x", "FR", "", PRIMARY), r("/x", "FR"));
    }

    #[test]
    fn no_markets_is_india() {
        let (loc, saved) = switch_market(&[], "shop.in", None, "/p?a=1", None, "AE", "hi");
        assert_eq!((loc.as_str(), saved.as_deref()), ("/p?a=1", Some("IN")));
    }

    #[test]
    fn same_site_path_like_url() {
        assert_eq!(same_site_path("/a/b?x=1#h"), "/a/b?x=1");
        assert_eq!(same_site_path("/a?"), "/a");
        assert_eq!(same_site_path("a"), "/a");
        assert_eq!(same_site_path("https://store.invalid:443/z"), "/z");
        assert_eq!(same_site_path("http://x.test/"), "/");
        assert_eq!(same_site_path("/a b"), "/a%20b");
    }

    #[test]
    fn cookie_like_next() {
        let h = |v: &str| {
            let mut h = HeaderMap::new();
            h.insert(header::COOKIE, HeaderValue::from_str(v).unwrap());
            h
        };
        assert_eq!(market_cookie(&h("a=1; wc_market=AE%3Aar")).unwrap().as_deref(), Some("AE:ar"));
        assert_eq!(market_cookie(&h("wc_market=IN")).unwrap().as_deref(), Some("IN"));
        assert_eq!(market_cookie(&HeaderMap::new()).unwrap(), None);
        assert!(market_cookie(&h("wc_market=IN; wc_market=AE")).is_err());
        assert!(market_cookie(&h("wc_market=%41E")).is_err());
        assert_eq!(market_set_cookie("AE:ar", true), "wc_market=AE%3Aar; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax");
    }

    #[test]
    fn suggests_like_market_suggestion() {
        let cur = ["INR", "AED", "USD", "JPY", "TRY"];
        let ms: Vec<(Route, String)> = markets().into_iter().zip(cur).map(|(m, c)| (m, c.to_string())).collect();
        let ua = Some("Mozilla/5.0 (Windows NT 10.0) Chrome/130");
        let s = |path: &str, cookie: Option<&str>, c: Option<&str>, ua: Option<&str>| market_suggestion(&ms, "shop.in", path, cookie, c, ua);
        assert_eq!(
            s("/products/x", None, Some("ae"), ua),
            json!({ "country": "AE", "currency": "AED", "current": { "country": "IN", "currency": "INR", "language": "en" } })
        );
        assert_eq!(s("/ae/products/x", None, Some("AE"), ua), Value::Null);
        assert_eq!(
            s("/ar-ae/x", None, Some("US"), ua),
            json!({ "country": "US", "currency": "USD", "current": { "country": "AE", "currency": "AED", "language": "ar" } })
        );
        assert_eq!(s("/x", Some("IN"), Some("AE"), ua), Value::Null);
        assert_eq!(s("/x", None, Some("AE"), Some("Googlebot/2.1")), Value::Null);
        assert_eq!(s("/x", None, Some("AE"), None), Value::Null);
        assert_eq!(s("/checkout", None, Some("AE"), ua), Value::Null);
        assert_eq!(s("/ae/account/orders", None, Some("US"), ua), Value::Null);
        assert_eq!(s("/x", None, Some("XX"), ua), Value::Null);
        assert_eq!(s("/x", None, Some("TR"), ua), Value::Null);
        assert_eq!(s("/x", None, Some("A1E"), ua), Value::Null);
        assert_eq!(market_suggestion(&ms[..1], "shop.in", "/x", None, Some("AE"), ua), Value::Null);
        assert_eq!(same_site_pathname("/a/b?x#y"), "/a/b");
        assert_eq!(same_site_pathname("//evil"), "/");
        assert_eq!(same_site_pathname("?x"), "/");
        assert!(is_bot(Some("curl/8.0")) && is_bot(Some("  ")) && !is_bot(ua));
    }
}
