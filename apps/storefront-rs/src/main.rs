//! Koomerce storefront step 1 spike: robots.txt, sitemap.xml (+ Shopify child sitemaps) and
//! /products.json for one store, byte-for-byte like the Next.js storefront.
//! axum + tokio-postgres (deadpool), every query inside a transaction that first runs
//! `select set_config('app.store_id', $1, true)` as the `app` role, exactly like withStore.
mod feeds;
mod llms;
mod products;
mod rich;
mod seo;
mod shopify_json;

use axum::{
    body::Body,
    extract::{Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::Response,
    Router,
};
use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use std::collections::HashMap;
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
    pub json_cache: Mutex<HashMap<(Uuid, i64, i64), (Arc<bytes::Bytes>, Instant)>>,
}

const HOST_TTL: Duration = Duration::from_secs(60);
const LOCK_TTL: Duration = Duration::from_secs(10);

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

async fn dispatch(State(st): State<Arc<AppState>>, req: Request) -> Response {
    let headers = req.headers().clone();
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let query = req.uri().query().unwrap_or("").to_string();
    let head = method == Method::HEAD;
    if method != Method::GET && !head {
        return text(StatusCode::METHOD_NOT_ALLOWED, "text/plain", String::new());
    }
    // Run the work in its own task: a client that hangs up must never leave a pooled
    // connection inside an open transaction.
    let st2 = st.clone();
    let work = tokio::spawn(async move {
        let store = match st2.store_for(&headers).await {
            Ok(Some(s)) => s,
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
        let part = match path.as_str() {
            "/sitemap_products_1.xml" => Some(Some(seo::Part::Products)),
            "/sitemap_collections_1.xml" => Some(Some(seo::Part::Collections)),
            "/sitemap_pages_1.xml" => Some(Some(seo::Part::Pages)),
            "/sitemap_blogs_1.xml" => Some(Some(seo::Part::Blogs)),
            "/sitemap.xml" => Some(None),
            _ => None,
        };
        if path == "/robots.txt" {
            return seo::robots(&st2, store, &origin).await;
        }
        if let Some(part) = part {
            return seo::sitemap(&st2, store, &origin, part).await;
        }
        if path == "/products.json" {
            return products::products_json(&st2, store, &query, head).await;
        }
        if let Some(r) = shopify_json::route(&st2, store, &origin, &path, &query, head).await {
            return r;
        }
        if let Some(r) = llms::route(&st2, store, &origin, &path, &query, head).await {
            return r;
        }
        if let Some(r) = feeds::route(&st2, store, &origin, &path, &query, head).await {
            return r;
        }
        // Anything else is not ours: in the real slot Next answers it.
        Ok(text(StatusCode::NOT_FOUND, "text/plain", "Not found".into()))
    });
    let mut res = match work.await {
        Ok(Ok(r)) => r,
        Ok(Err(e)) => error_response(e),
        Err(e) => error_response(Box::new(e)),
    };
    res.headers_mut().insert("x-storefront-render", HeaderValue::from_static("rust"));
    if head {
        *res.body_mut() = Body::empty();
    }
    res
}

#[tokio::main]
async fn main() {
    // The runtime role (NOBYPASSRLS) from docker/postgres/init.sql, so row-level security applies.
    let url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://app:app@localhost:5432/commerce".into());
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(4600);
    let size: usize = std::env::var("POOL").ok().and_then(|p| p.parse().ok()).unwrap_or(10);
    let cfg: tokio_postgres::Config = url.parse().expect("DATABASE_URL");
    let mgr = Manager::from_config(cfg, NoTls, ManagerConfig { recycling_method: RecyclingMethod::Fast });
    let pool = Pool::builder(mgr).max_size(size).build().unwrap();
    let state = Arc::new(AppState {
        pool,
        hosts: Mutex::new(HashMap::new()),
        locks: Mutex::new(HashMap::new()),
        cache_ttl: std::env::var("CACHE_SECS").ok().and_then(|s| s.parse().ok()).map(Duration::from_secs),
        json_cache: Mutex::new(HashMap::new()),
    });
    let app = Router::new().fallback(dispatch).with_state(state);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await.unwrap();
    println!("storefront-rs listening on {port} pid {}", std::process::id());
    axum::serve(listener, app).await.unwrap();
}
