//! Markets on the Rust server: which market a request is in, and the catalog its listings are
//! limited to, like the Next storefront (`lib/markets.ts` `pickMarket`, `lib/market-catalog.ts`
//! `requestCatalogId`, `@commerce/core` `storeMarketCatalogs`).
//!
//! What a market changes in the files Rust answers is only the catalog: when the market's active
//! catalog sells chosen products, every transaction sets `app.catalog_id` (`SET_STORE`) and the
//! listings drop what it leaves out (`soldInRequestCatalog`). Prices, currency and URLs in these
//! files stay the same in every market, as in Next.
//!
//! - Signed forward: Next's proxy already picked the market; its id comes in `x-market-id`
//!   (absent while the store has no market rows) and the path comes without the prefix.
//! - Unsigned local runs (`RS_ALLOW_UNSIGNED=1`): picked here from the same inputs as Next's
//!   proxy: a path prefix (`/jp/products.json`), a market's own domain, the `wc_market` cookie.
use crate::{AnyErr, AppState};
use axum::http::{header, HeaderMap};
use deadpool_postgres::Pool;
use std::collections::HashMap;
use std::sync::Arc;
use uuid::Uuid;

/// `MARKET_HEADERS.id`: the market's id the proxy sets.
pub const MARKET_ID_HEADER: &str = "x-market-id";
/// `MARKET_COOKIE`: the shopper's saved country (and language): `AE`, `AE:ar`.
const MARKET_COOKIE: &str = "wc_market";

tokio::task_local! {
    /// The catalog id this request's transactions set as `app.catalog_id` ('' for none).
    static CATALOG: String;
}

/// What `SET_STORE` sets as `app.catalog_id`: the request's chosen-products catalog, else ''
/// (read as unset by `nullif(current_setting('app.catalog_id', true), '')`).
pub fn catalog_setting() -> String {
    CATALOG.try_with(|c| c.clone()).unwrap_or_default()
}

/// Runs `fut` with `catalog` as the request's catalog.
pub async fn with_catalog<F: std::future::Future>(catalog: Option<Uuid>, fut: F) -> F::Output {
    CATALOG.scope(catalog.map(|c| c.to_string()).unwrap_or_default(), fut).await
}

/// `StoreMarketRoute` (`store_markets()`), what picking needs.
#[derive(Debug, Clone, PartialEq)]
pub struct Route {
    pub id: Uuid,
    pub is_primary: bool,
    pub enabled: bool,
    pub locale: String,
    pub locales: Vec<String>,
    pub subfolder: Option<String>,
    pub hostname: Option<String>,
    pub countries: Vec<String>,
}

impl Route {
    fn speaks(&self, lang: &str) -> bool {
        self.locale == lang || self.locales.iter().any(|l| l == lang)
    }
}

/// `placeOf`: `en-us` → `us`.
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

/// `SAVED`: `/^([A-Z]{2})(?::([a-z]{2}))?$/`, the country part.
fn saved_country(cookie: &str) -> Option<&str> {
    let b = cookie.as_bytes();
    let up = |x: &[u8]| x.len() == 2 && x.iter().all(|c| c.is_ascii_uppercase());
    let ok = match b.len() {
        2 => up(b),
        5 => up(&b[..2]) && b[2] == b':' && b[3..].iter().all(|c| c.is_ascii_lowercase()),
        _ => false,
    };
    ok.then(|| &cookie[..2])
}

/// The request's market (None: the primary market, or a store without market rows) and the
/// path the storefront routes (the prefix taken off), as `pickMarket` decides them.
pub fn pick<'a>(markets: &'a [Route], hostname: &str, pathname: &str, cookie: Option<&str>) -> (Option<&'a Route>, String) {
    let live: Vec<&Route> = markets.iter().filter(|m| m.enabled || m.is_primary).collect();
    let primary = live.iter().copied().find(|m| m.is_primary);
    let host = hostname.to_ascii_lowercase();
    let by_domain = live.iter().copied().find(|m| !m.is_primary && m.hostname.as_deref() == Some(host.as_str()));
    let home = by_domain.or(primary);
    // `fromSegment` on the first path segment.
    let mut parts = pathname.splitn(3, '/');
    let _ = parts.next();
    let first = parts.next().unwrap_or("");
    let rest = parts.next();
    let seg = first.to_ascii_lowercase();
    let named = if is_segment(&seg) {
        if let Some(exact) = live.iter().copied().find(|m| m.subfolder.as_deref() == Some(seg.as_str())) {
            Some(exact)
        } else if let Some((lang, place)) = seg.split_once('-') {
            live.iter()
                .copied()
                .find(|m| m.subfolder.as_deref().is_some_and(|s| place_of(s) == place) && m.speaks(lang))
        } else {
            // `/hi`: another language of this host's own market.
            home.filter(|h| h.locales.iter().any(|l| *l == seg))
        }
    } else {
        None
    };
    if let Some(m) = named {
        return (Some(m), format!("/{}", rest.unwrap_or("")));
    }
    if let Some(m) = by_domain {
        return (Some(m), pathname.to_string());
    }
    // `marketForCountry` with the saved country.
    if let Some(country) = cookie.and_then(saved_country) {
        if let Some(m) = live.iter().copied().find(|m| m.countries.iter().any(|c| c == country)) {
            return (Some(m), pathname.to_string());
        }
    }
    (primary, pathname.to_string())
}

/// The `wc_market` cookie's value, if the request carries one.
fn cookie_value<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';')).find_map(|kv| {
        let (k, v) = kv.trim().split_once('=')?;
        (k.trim() == name).then(|| v.trim())
    })
}

/// Every market of the store (`store_markets`, SECURITY DEFINER like Next's proxy reads it).
pub(crate) async fn load_routes(pool: &Pool, store: Uuid) -> Result<Vec<Route>, AnyErr> {
    let c = pool.get().await?;
    let st = c
        .prepare_cached(
            "select id, is_primary, enabled, locale, locales, subfolder, hostname, countries from store_markets($1)",
        )
        .await?;
    let rows = c.query(&st, &[&store]).await?;
    Ok(rows
        .iter()
        .map(|r| Route {
            id: r.get(0),
            is_primary: r.get(1),
            enabled: r.get(2),
            locale: r.get(3),
            locales: r.get::<_, Option<Vec<String>>>(4).unwrap_or_default(),
            subfolder: r.get(5),
            hostname: r.get(6),
            countries: r.get::<_, Option<Vec<String>>>(7).unwrap_or_default(),
        })
        .collect())
}

/// `storeMarketCatalogs` reduced to `requestCatalogId`: market id → its active catalog's id when
/// that catalog sells chosen products only.
async fn load_catalogs(pool: &Pool, store: Uuid) -> Result<HashMap<Uuid, Uuid>, AnyErr> {
    let mut c = pool.get().await?;
    let tx = c.transaction().await?;
    let sid = store.to_string();
    tx.query("select set_config('app.store_id', $1, true)", &[&sid]).await?;
    let rows = tx
        .query(
            "select m.id, c.id from market m inner join catalog c on c.id = m.catalog_id \
             where c.status = 'active' and c.scope = 'chosen'",
            &[],
        )
        .await?;
    tx.commit().await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1))).collect())
}

/// What a store's markets are, kept per store version.
#[derive(Default)]
pub struct Known {
    routes: HashMap<Uuid, (u64, Arc<Vec<Route>>)>,
    catalogs: HashMap<Uuid, (u64, Arc<HashMap<Uuid, Uuid>>)>,
}

impl Known {
    pub fn forget(&mut self, store: Uuid) {
        self.routes.remove(&store);
        self.catalogs.remove(&store);
    }
    pub fn clear(&mut self) {
        self.routes.clear();
        self.catalogs.clear();
    }
}

async fn routes(st: &AppState, store: Uuid) -> Result<Arc<Vec<Route>>, AnyErr> {
    let version = st.store_version(store);
    if st.caching() {
        if let Some((v, r)) = st.markets.lock().unwrap().routes.get(&store) {
            if *v == version {
                return Ok(r.clone());
            }
        }
    }
    let r = Arc::new(load_routes(&st.pool, store).await?);
    if st.caching() {
        st.markets.lock().unwrap().routes.insert(store, (version, r.clone()));
    }
    Ok(r)
}

async fn catalogs(st: &AppState, store: Uuid) -> Result<Arc<HashMap<Uuid, Uuid>>, AnyErr> {
    let version = st.store_version(store);
    if st.caching() {
        if let Some((v, r)) = st.markets.lock().unwrap().catalogs.get(&store) {
            if *v == version {
                return Ok(r.clone());
            }
        }
    }
    let r = Arc::new(load_catalogs(&st.pool, store).await?);
    if st.caching() {
        st.markets.lock().unwrap().catalogs.insert(store, (version, r.clone()));
    }
    Ok(r)
}

/// The request's market id and the path to route. Signed: Next's `x-market-id` and the path as
/// sent. Unsigned: picked from host, prefix and cookie like Next's proxy.
pub async fn resolve(
    st: &AppState,
    store: Uuid,
    headers: &HeaderMap,
    path: &str,
    signed: bool,
) -> Result<(Option<Uuid>, String), AnyErr> {
    if signed {
        let id = headers.get(MARKET_ID_HEADER).and_then(|v| v.to_str().ok()).and_then(|v| Uuid::parse_str(v).ok());
        return Ok((id, path.to_string()));
    }
    let routes = routes(st, store).await?;
    if routes.is_empty() {
        return Ok((None, path.to_string()));
    }
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
    let hostname = host.rsplit_once(':').map(|(h, _)| h).unwrap_or(host);
    let (m, routed) = pick(&routes, hostname, path, cookie_value(headers, MARKET_COOKIE));
    Ok((m.map(|m| m.id), routed))
}

/// `requestCatalogId`: the market's active catalog when it sells chosen products, else None.
pub async fn catalog_for(st: &AppState, store: Uuid, market: Option<Uuid>) -> Result<Option<Uuid>, AnyErr> {
    let Some(market) = market else { return Ok(None) };
    Ok(catalogs(st, store).await?.get(&market).copied())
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

    fn markets() -> Vec<Route> {
        let mut ae = m(2, false, Some("ae"), None, &["AE", "SA"]);
        ae.locales = vec!["ar".into()];
        let mut india = m(1, true, None, None, &["IN"]);
        india.locales = vec!["hi".into()];
        let mut off = m(5, false, Some("tr"), None, &["TR"]);
        off.enabled = false;
        vec![india, ae, m(3, false, Some("en-us"), None, &["US"]), m(4, false, None, Some("shop.jp"), &["JP"]), off]
    }

    fn id(r: (Option<&Route>, String)) -> (u128, String) {
        (r.0.map(|m| m.id.as_u128()).unwrap_or(0), r.1)
    }

    #[test]
    fn picks_like_next() {
        let ms = markets();
        let p = |host: &str, path: &str, cookie: Option<&str>| id(pick(&ms, host, path, cookie));
        assert_eq!(p("localhost", "/products.json", None), (1, "/products.json".into()));
        assert_eq!(p("localhost", "/ae/products.json", None), (2, "/products.json".into()));
        assert_eq!(p("localhost", "/AE/products.json", None), (2, "/products.json".into()));
        assert_eq!(p("localhost", "/ae", None), (2, "/".into()));
        assert_eq!(p("localhost", "/ar-ae/collections.json", None), (2, "/collections.json".into()));
        assert_eq!(p("localhost", "/en-us/products/x.json", None), (3, "/products/x.json".into()));
        assert_eq!(p("localhost", "/fr-ae/products.json", None), (1, "/fr-ae/products.json".into()));
        assert_eq!(p("localhost", "/hi/products.json", None), (1, "/products.json".into()));
        // A disabled market's prefix names nothing.
        assert_eq!(p("localhost", "/tr/products.json", None), (1, "/tr/products.json".into()));
        assert_eq!(p("shop.jp", "/products.json", None), (4, "/products.json".into()));
        assert_eq!(p("SHOP.JP", "/ae/products.json", None), (2, "/products.json".into()));
        assert_eq!(p("localhost", "/products.json", Some("SA")), (2, "/products.json".into()));
        assert_eq!(p("localhost", "/products.json", Some("SA:ar")), (2, "/products.json".into()));
        assert_eq!(p("localhost", "/products.json", Some("TR")), (1, "/products.json".into()));
        assert_eq!(p("localhost", "/products.json", Some("sa")), (1, "/products.json".into()));
        assert_eq!(p("shop.jp", "/products.json", Some("AE")), (4, "/products.json".into()));
        // No market rows: India in rupees, never a prefix.
        assert_eq!(id(pick(&[], "localhost", "/hi/products.json", Some("AE"))), (0, "/hi/products.json".into()));
    }

    #[test]
    fn reads_the_cookie() {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, "a=1; wc_market=AE:ar; b=2".parse().unwrap());
        assert_eq!(cookie_value(&h, MARKET_COOKIE), Some("AE:ar"));
        assert_eq!(cookie_value(&HeaderMap::new(), MARKET_COOKIE), None);
    }

    #[tokio::test]
    async fn catalog_is_task_local() {
        assert_eq!(catalog_setting(), "");
        let c = Uuid::from_u128(7);
        let got = with_catalog(Some(c), async { catalog_setting() }).await;
        assert_eq!(got, c.to_string());
        assert_eq!(with_catalog(None, async { catalog_setting() }).await, "");
    }
}
