//! Koomerce storefront step 1 spike: robots.txt, sitemap.xml (+ Shopify child sitemaps) and
//! /products.json for one store, byte-for-byte like the Next.js storefront.
//! axum + tokio-postgres (deadpool), every query inside a transaction that first runs
//! `select set_config('app.store_id', $1, true)` as the `app` role, exactly like withStore.
mod actions;
mod gaps;
#[path = "actions/webhooks_pay/mod.rs"]
mod webhooks_pay;
mod couriers;
mod feeds;
mod jinja;
mod liquid;
mod llms;
mod market;
mod net_guard;
mod pages;
mod platform;
mod products;
mod rich;
mod seo;
mod shopify_json;
mod theme_convert;

use axum::{
    body::Body,
    extract::{ConnectInfo, Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::Response,
    Router,
};
use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use platform::forward::{self, Check};
use platform::rate_limit::{self, Limiter, TrustedProxy};
use platform::store_changes::{self, Event};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_postgres::NoTls;
use uuid::Uuid;

pub type AnyErr = Box<dyn std::error::Error + Send + Sync>;

pub struct AppState {
    pub pool: Pool,
    hosts: Mutex<HashMap<String, (Option<Uuid>, Instant)>>,
    locks: Mutex<HashMap<Uuid, (seo::Lock, Instant)>>,
    pub cache_ttl: Option<Duration>,
    /// `/products.json` bodies by store, market catalog, limit and page.
    pub json_cache: Mutex<HashMap<(Uuid, Option<Uuid>, i64, i64), (Arc<bytes::Bytes>, Instant)>>,
    /// Each store's markets and their catalogs, per store version (`market`).
    pub markets: Mutex<market::Known>,
    /// Bumped on every change of a store (`storefront_cache` NOTIFY): a cache keyed by
    /// `store_version` never serves data from before the change.
    versions: Mutex<HashMap<Uuid, u64>>,
    epoch: std::sync::atomic::AtomicU64,
    /// The NOTIFY listener is connected. While it is not, caches are emptied on every request,
    /// so a missed change never serves old data (Next caches nothing then either).
    listening: AtomicBool,
    secret: String,
    allow_unsigned: bool,
    trusted_proxy: TrustedProxy,
    limiter: Limiter,
    /// Whether row-level security holds the database login (`platform::rls`); store requests
    /// are handed back to Next while it does not.
    rls: platform::rls::Guard,
}

const HOST_TTL: Duration = Duration::from_secs(60);
const LOCK_TTL: Duration = Duration::from_secs(10);
/// Longest a cached body lives with no change seen: a safety net, like Next's `CACHE_TTL_MS`.
const SAFETY_TTL: Duration = Duration::from_secs(60 * 60);

/// apps/storefront/src/lib/store-resolver.ts parseHostHeader: plain DNS name + optional port.
fn parse_host(host: &str) -> Option<(String, String)> {
    let h = host.trim().to_ascii_lowercase();
    let (name, port) = match h.rsplit_once(':') {
        Some((n, p)) => {
            if p.is_empty() || p.len() > 5 || !p.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            (n.to_string(), p.to_string())
        }
        None => (h.clone(), String::new()),
    };
    if name.is_empty() || name.len() > 253 {
        return None;
    }
    for label in name.split('.') {
        let b = label.as_bytes();
        if b.is_empty()
            || !b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
            || b[0] == b'-'
            || b[b.len() - 1] == b'-'
        {
            return None;
        }
    }
    Some((name, port))
}

/// lib/seo.ts requestOrigin + store-resolver originFromHost.
fn request_origin(headers: &HeaderMap) -> String {
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("localhost");
    let dev = host.starts_with("localhost") || host.contains(".localhost");
    let Some((name, port)) = parse_host(host) else { return "http://localhost".into() };
    let fwd = headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok());
    let proto = match fwd {
        Some(p) => {
            if p == "http" {
                "http"
            } else {
                "https"
            }
        }
        None => {
            if dev {
                "http"
            } else {
                "https"
            }
        }
    };
    let port = if port.is_empty() { String::new() } else { format!(":{port}") };
    format!("{proto}://{name}{port}")
}

impl AppState {
    /// The store's cache version: changes whenever the store does. Key caches with it.
    pub fn store_version(&self, store: Uuid) -> u64 {
        let own = self.versions.lock().unwrap().get(&store).copied().unwrap_or(0);
        (self.epoch.load(Ordering::Relaxed) << 32).wrapping_add(own)
    }

    /// Whether the change listener is live; when false, do not keep anything across requests.
    pub fn caching(&self) -> bool {
        self.listening.load(Ordering::Relaxed)
    }

    /// A write to one of the store's rendered tables committed: drop what we keep for it.
    fn store_changed(&self, store: Uuid) {
        *self.versions.lock().unwrap().entry(store).or_insert(0) += 1;
        self.json_cache.lock().unwrap().retain(|k, _| k.0 != store);
        self.locks.lock().unwrap().remove(&store);
        self.markets.lock().unwrap().forget(store);
        // Domains are store rows too: a host may now point elsewhere.
        self.hosts.lock().unwrap().clear();
    }

    /// Changes may have been missed (listener down or reconnecting): drop everything.
    fn forget_all(&self) {
        self.epoch.fetch_add(1, Ordering::Relaxed);
        self.json_cache.lock().unwrap().clear();
        self.locks.lock().unwrap().clear();
        self.markets.lock().unwrap().clear();
        self.hosts.lock().unwrap().clear();
    }

    /// Host -> store through the SECURITY DEFINER `resolve_host`, cached a minute.
    async fn store_for(&self, headers: &HeaderMap) -> Result<Option<Uuid>, AnyErr> {
        let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
        let Some((hostname, _)) = parse_host(host) else { return Ok(None) };
        if let Some((id, at)) = self.hosts.lock().unwrap().get(&hostname) {
            if at.elapsed() < HOST_TTL {
                return Ok(*id);
            }
        }
        let c = self.pool.get().await?;
        let st = c.prepare_cached("select store_id from resolve_host($1)").await?;
        let rows = c.query(&st, &[&hostname]).await?;
        let id: Option<Uuid> = rows.first().map(|r| r.get(0));
        self.hosts.lock().unwrap().insert(hostname, (id, Instant::now()));
        Ok(id)
    }

    pub async fn lock_for(&self, store: Uuid) -> Result<seo::Lock, AnyErr> {
        if let Some((l, at)) = self.locks.lock().unwrap().get(&store) {
            if at.elapsed() < LOCK_TTL {
                return Ok(*l);
            }
        }
        let l = seo::load_lock(&self.pool, store).await?;
        self.locks.lock().unwrap().insert(store, (l, Instant::now()));
        Ok(l)
    }
}

pub fn text(status: StatusCode, ctype: &'static str, body: String) -> Response {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, ctype)
        .body(Body::from(body))
        .unwrap()
}

fn error_response(e: AnyErr) -> Response {
    eprintln!("error: {e}");
    text(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "Internal error".into())
}

/// Every request: the request log line around `handle`.
async fn dispatch(State(st): State<Arc<AppState>>, req: Request) -> Response {
    let started = Instant::now();
    let method = req.method().to_string();
    let path = req.uri().path().to_string();
    let (mut res, store) = handle(st, req).await;
    // On every answer, also 403/429/healthz: Next's forward route checks it.
    res.headers_mut().insert("x-storefront-render", HeaderValue::from_static("rust"));
    println!(
        "{}",
        platform::log_line(&method, &path, res.status().as_u16(), started.elapsed().as_secs_f64() * 1000.0, store.as_ref())
    );
    res
}

/// A store request handed back to Next because RLS does not hold the login: `404` +
/// `x-plain-skip-reason` for pages and files, `501` + `x-rs-fallback` for shopper actions.
fn rls_handback(status: StatusCode, header_name: &'static str) -> Response {
    let mut r = text(status, "text/plain", "Not found".into());
    r.headers_mut().insert(header_name, HeaderValue::from_static(platform::rls::REASON));
    r
}

fn too_many(retry_after: u64) -> Response {
    Response::builder()
        .status(StatusCode::TOO_MANY_REQUESTS)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::RETRY_AFTER, retry_after.to_string())
        .body(Body::from(rate_limit::TOO_MANY))
        .unwrap()
}

async fn handle(st: Arc<AppState>, req: Request) -> (Response, Option<Uuid>) {
    let peer = req.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip());
    let mut headers = req.headers().clone();
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let query = req.uri().query().unwrap_or("").to_string();
    let head = method == Method::HEAD;
    // Payment gateway webhooks (`webhooks_pay`): their own answers, like the worker's.
    if webhooks_pay::is_payment_webhook(&path) {
        return webhooks_pay::handle(st, req).await;
    }
    // Shopper actions (cart writes): their own trust check and methods (`actions`).
    if actions::is_action(&path) {
        if !st.rls.ok(&st.pool).await {
            return (rls_handback(StatusCode::NOT_IMPLEMENTED, "x-rs-fallback"), None);
        }
        return actions::handle(st, req).await;
    }
    if method != Method::GET && !head {
        return (text(StatusCode::METHOD_NOT_ALLOWED, "text/plain", String::new()), None);
    }
    // The container's health check: no host, no signature.
    if path == "/healthz" {
        let res = if platform::db_ok(&st.pool).await {
            text(StatusCode::OK, "text/plain", "ok".into())
        } else {
            text(StatusCode::SERVICE_UNAVAILABLE, "text/plain", "db down".into())
        };
        return (res, None);
    }
    // A login row-level security does not hold would draw other stores' rows (`platform::rls`).
    if !st.rls.ok(&st.pool).await {
        return (rls_handback(StatusCode::NOT_FOUND, "x-plain-skip-reason"), None);
    }
    // Only Next's signed forward is trusted (lib/hono-island scheme); its store and host win.
    let (forwarded, peer) = match forward::check(&st.secret, st.allow_unsigned, &mut headers) {
        Check::Forwarded(f) => (Some(f.store), None),
        Check::Direct => (None, peer),
        Check::Refused => return (text(StatusCode::FORBIDDEN, "text/plain", "Forbidden".into()), None),
    };
    // Shopify JSON: 120 a minute per IP, like `shopifyJsonResponse`.
    if rate_limit::is_shopify_json_path(&path) {
        let ip = rate_limit::client_ip(&headers, st.trusted_proxy, peer);
        if let Err(secs) = st.limiter.hit(&format!("ratelimit:shopify-json:ip:{ip}"), platform::now_ms()) {
            return (too_many(secs), forwarded);
        }
    }
    if !st.caching() {
        st.forget_all();
    }
    let gap_path = path.clone();
    let store_seen = Arc::new(Mutex::new(forwarded));
    let seen = store_seen.clone();
    // Run the work in its own task: a client that hangs up must never leave a pooled
    // connection inside an open transaction.
    let st2 = st.clone();
    let work = tokio::spawn(async move {
        let resolved = match forwarded {
            Some(s) => Ok(Some(s)),
            None => st2.store_for(&headers).await,
        };
        let store = match resolved {
            Ok(Some(s)) => {
                *seen.lock().unwrap() = Some(s);
                s
            }
            Ok(None) => {
                let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
                let name = parse_host(host).map(|h| h.0);
                return Ok(text(
                    StatusCode::NOT_FOUND,
                    "text/plain",
                    format!("No store is configured for {}.", name.as_deref().unwrap_or("this host")),
                ));
            }
            Err(e) => return Err(e),
        };
        let origin = request_origin(&headers);
        // The market (Next's `x-market-id`, or picked from prefix, domain and cookie when
        // unsigned) decides the catalog every transaction of this request sets.
        let (market, path) = market::resolve(&st2, store, &headers, &path, forwarded.is_some()).await?;
        let catalog = market::catalog_for(&st2, store, market).await?;
        let page = Page { headers: headers.clone(), market, catalog };
        market::with_catalog(catalog, route(st2, store, origin, path, query, head, page)).await
    });
    let mut res = match work.await {
        Ok(Ok(r)) => r,
        Ok(Err(e)) => error_response(e),
        Err(e) => error_response(Box::new(e)),
    };
    // Hand-back log (`gaps`): a page or action Next has to answer, counted per kind of path.
    let handed = res.headers().get("x-plain-skip-reason").or_else(|| res.headers().get("x-rs-fallback"));
    if let Some(why) = handed.and_then(|v| v.to_str().ok()) {
        gaps::record(&gaps::path_kind(&gap_path), why);
    }
    res.headers_mut().insert("x-storefront-render", HeaderValue::from_static("rust"));
    if head {
        *res.body_mut() = Body::empty();
    }
    let store = *store_seen.lock().unwrap();
    (res, store)
}

/// What a storefront page needs beyond the path: the request's headers (cookies, nonce,
/// consent region) and its market.
struct Page {
    headers: HeaderMap,
    market: Option<Uuid>,
    catalog: Option<Uuid>,
}

/// The answer for one store path (the market prefix already off).
async fn route(st: Arc<AppState>, store: Uuid, origin: String, path: String, query: String, head: bool, page: Page) -> Result<Response, AnyErr> {
    let part = match path.as_str() {
        "/sitemap_products_1.xml" => Some(Some(seo::Part::Products)),
        "/sitemap_collections_1.xml" => Some(Some(seo::Part::Collections)),
        "/sitemap_pages_1.xml" => Some(Some(seo::Part::Pages)),
        "/sitemap_blogs_1.xml" => Some(Some(seo::Part::Blogs)),
        "/sitemap.xml" => Some(None),
        _ => None,
    };
    if path == "/robots.txt" {
        return seo::robots(&st, store, &origin).await;
    }
    if let Some(part) = part {
        return seo::sitemap(&st, store, &origin, part).await;
    }
    if path == "/products.json" {
        return products::products_json(&st, store, &query, head).await;
    }
    if let Some(r) = shopify_json::route(&st, store, &origin, &path, &query, head).await {
        return r;
    }
    if let Some(r) = llms::route(&st, store, &origin, &path, &query, head).await {
        return r;
    }
    if let Some(r) = feeds::route(&st, store, &origin, &path, &query, head).await {
        return r;
    }
    // Pages of an imported Liquid theme with Storefront speed on (`pages::render`).
    let req = pages::render::PageRequest {
        store,
        origin: &origin,
        path: &path,
        query: &query,
        headers: &page.headers,
        market: page.market,
        catalog: page.catalog,
    };
    if let Some(r) = pages::render::route(&st, &req).await {
        return r;
    }
    // Anything else is not ours: in the real slot Next answers it.
    Ok(text(StatusCode::NOT_FOUND, "text/plain", "Not found".into()))
}

#[tokio::main]
async fn main() {
    let env = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    // `storefront-rs convert-theme <store> <theme>`: Shopify theme → one-file sections, checked
    // on the store's pages; writes to a scratch folder only (src/theme_convert).
    if std::env::args().nth(1).as_deref() == Some("convert-theme") {
        let args: Vec<String> = std::env::args().skip(2).collect();
        if let Err(e) = theme_convert::run::run(&args).await {
            eprintln!("convert-theme: {e}");
            std::process::exit(1);
        }
        return;
    }
    // `storefront-rs healthcheck`: the image's HEALTHCHECK (no curl in distroless).
    if std::env::args().nth(1).as_deref() == Some("healthcheck") {
        let port: u16 = env("PORT").and_then(|p| p.parse().ok()).unwrap_or(4600);
        std::process::exit(if platform::healthcheck(port).await { 0 } else { 1 });
    }
    // The runtime role (NOBYPASSRLS) from docker/postgres/init.sql, so row-level security applies.
    let url = env("DATABASE_URL").unwrap_or_else(|| "postgres://app:app@localhost:5432/commerce".into());
    // LISTEN needs a real session: the direct URL when DATABASE_URL goes through a pooler,
    // like Next's store-changes.ts.
    let listen_url = env("DATABASE_URL_DIRECT").unwrap_or_else(|| url.clone());
    let port: u16 = env("PORT").and_then(|p| p.parse().ok()).unwrap_or(4600);
    // 127.0.0.1 for local runs; the image sets 0.0.0.0 so the storefront container reaches it.
    let bind: std::net::IpAddr = env("BIND").and_then(|b| b.parse().ok()).unwrap_or([127, 0, 0, 1].into());
    let size: usize = env("POOL").and_then(|p| p.parse().ok()).unwrap_or(10);
    let secret = env("SETTINGS_SECRET").unwrap_or_default();
    let allow_unsigned = env("RS_ALLOW_UNSIGNED").as_deref() == Some("1");
    if secret.is_empty() && !allow_unsigned {
        eprintln!("storefront-rs: SETTINGS_SECRET is not set, so every request is refused (403); set RS_ALLOW_UNSIGNED=1 for local checks");
    }
    let cfg: tokio_postgres::Config = url.parse().expect("DATABASE_URL");
    let listen_cfg: tokio_postgres::Config = listen_url.parse().expect("DATABASE_URL_DIRECT");
    let mgr = Manager::from_config(cfg, NoTls, ManagerConfig { recycling_method: RecyclingMethod::Fast });
    let pool = Pool::builder(mgr).max_size(size).build().unwrap();
    gaps::spawn_flusher(pool.clone());
    // CACHE_SECS=0 turns the body cache off; otherwise bodies live until the store changes,
    // at most an hour (or CACHE_SECS).
    let cache_ttl = match env("CACHE_SECS").and_then(|s| s.parse::<u64>().ok()) {
        Some(0) => None,
        Some(s) => Some(Duration::from_secs(s)),
        None => Some(SAFETY_TTL),
    };
    let state = Arc::new(AppState {
        pool,
        hosts: Mutex::new(HashMap::new()),
        locks: Mutex::new(HashMap::new()),
        cache_ttl,
        json_cache: Mutex::new(HashMap::new()),
        markets: Mutex::new(market::Known::default()),
        versions: Mutex::new(HashMap::new()),
        epoch: std::sync::atomic::AtomicU64::new(0),
        listening: AtomicBool::new(false),
        secret,
        allow_unsigned,
        trusted_proxy: TrustedProxy::from_env(env("TRUSTED_PROXY").as_deref()),
        limiter: Limiter::default(),
        rls: platform::rls::Guard::new(),
    });
    let st = state.clone();
    tokio::spawn(store_changes::run(listen_cfg, move |ev| match ev {
        Event::Live => {
            // Anything before now may have been missed.
            st.forget_all();
            jinja::theme::invalidate_all();
            st.listening.store(true, Ordering::Relaxed);
            eprintln!("store-changes: listening");
        }
        Event::Lost => {
            if st.listening.swap(false, Ordering::Relaxed) {
                eprintln!("store-changes: lost, caching off until it is back");
            }
            st.forget_all();
        }
        Event::Change(store, kind) => {
            eprintln!("store-changes: {store} {kind:?}");
            st.store_changed(store);
            if kind == store_changes::Kind::Hard {
                jinja::theme::invalidate_store(store);
            }
        }
    }));
    let app = Router::new().fallback(dispatch).with_state(state);
    let listener = tokio::net::TcpListener::bind((bind, port)).await.unwrap();
    println!("storefront-rs listening on {bind}:{port} pid {}", std::process::id());
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(platform::shutdown_signal())
        .await
        .unwrap();
}
