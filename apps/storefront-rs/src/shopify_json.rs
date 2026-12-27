//! Shopify's other public JSON: /collections.json, /collections/<h>.json,
//! /collections/<h>/products.json, /products/<h>.json, .js and .md,
//! /recommendations/products(.json), byte-for-byte like the Next.js storefront
//! (lib/shopify-json/*, lib/recommendations-*.ts). Every market: the request's catalog
//! (`app.catalog_id`, `crate::market`) applies; prices stay in rupees as in Next.
pub mod load;
mod markdown;
mod recommend;
mod shape;

use crate::products::feed_paging;
use crate::{in_store, AnyErr, AppState};
use axum::{body::Body, http::StatusCode, response::Response};
use serde::Serialize;
use uuid::Uuid;

/// data/shopify-json.ts SHOPIFY_JSON.cacheControl.
const CACHE_CONTROL: &str = "public, max-age=300, s-maxage=600, stale-while-revalidate=3600";
const JSON_UTF8: &str = "application/json; charset=utf-8";
const MARKDOWN: &str = "text/markdown; charset=utf-8";
/// lib/recommendations-route.ts CACHE.
const RECS_CACHE: &str = "public, max-age=60, stale-while-revalidate=300";

/// shopifyJsonResponse's 200: the body with the shared public headers.
fn ok(body: String, ctype: &'static str) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header("content-type", ctype)
        .header("cache-control", CACHE_CONTROL)
        .header("x-robots-tag", "noindex")
        .body(Body::from(body))
        .unwrap()
}

/// shopifyJsonResponse's 404: `Response.json({ errors: 'Not Found' })`, still cacheable.
fn not_found() -> Response {
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header("content-type", "application/json")
        .header("cache-control", CACHE_CONTROL)
        .body(Body::from(r#"{"errors":"Not Found"}"#))
        .unwrap()
}

/// `Response.json(value, { status, headers })`.
fn plain_json(status: StatusCode, body: String, cache: Option<&'static str>) -> Response {
    let mut b = Response::builder().status(status).header("content-type", "application/json");
    if let Some(c) = cache {
        b = b.header("cache-control", c);
    }
    b.body(Body::from(body)).unwrap()
}

fn json_or_404<T: Serialize>(v: Option<T>) -> Result<Response, AnyErr> {
    Ok(match v {
        Some(v) => ok(serde_json::to_string(&v)?, JSON_UTF8),
        None => not_found(),
    })
}

/// JS decodeURIComponent: None for a malformed escape or bytes that are not UTF-8.
fn decode_uri_component(raw: &str) -> Option<String> {
    let b = raw.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = raw.get(i + 1..i + 3)?;
            if !hex.bytes().all(|c| c.is_ascii_hexdigit()) {
                return None;
            }
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// paths.ts decodedHandle: decoded, 1 to 255 UTF-16 units, else None.
fn decoded_handle(raw: &str) -> Option<String> {
    let h = decode_uri_component(raw)?;
    let n: usize = h.chars().map(char::len_utf16).sum();
    (n > 0 && n <= 255).then_some(h)
}

#[derive(Clone, Copy)]
enum Route<'a> {
    Collections,
    Collection(&'a str),
    CollectionProducts(&'a str),
    Product(&'a str, &'a str),
    Recommendations { json: bool },
}

fn match_path(path: &str) -> Option<Route<'_>> {
    match path {
        "/collections.json" => return Some(Route::Collections),
        "/recommendations/products.json" => return Some(Route::Recommendations { json: true }),
        "/recommendations/products" => return Some(Route::Recommendations { json: false }),
        _ => {}
    }
    if let Some(rest) = path.strip_prefix("/products/") {
        // PRODUCT_FILE = /^\/products\/([^/]+)\.(json|js|md)$/
        if rest.contains('/') {
            return None;
        }
        let (seg, ext) = rest.rsplit_once('.')?;
        if seg.is_empty() || !matches!(ext, "json" | "js" | "md") {
            return None;
        }
        return Some(Route::Product(seg, ext));
    }
    if let Some(rest) = path.strip_prefix("/collections/") {
        if let Some(seg) = rest.strip_suffix("/products.json") {
            if !seg.is_empty() && !seg.contains('/') {
                return Some(Route::CollectionProducts(seg));
            }
            return None;
        }
        // COLLECTION_FILE = /^\/collections\/([^/]+)\.json$/
        if let Some(seg) = rest.strip_suffix(".json") {
            if !seg.is_empty() && !seg.contains('/') {
                return Some(Route::Collection(seg));
            }
        }
    }
    None
}

/// The answer for `path`, or None when the path is not one of this module's.
pub async fn route(
    st: &AppState,
    store: Uuid,
    origin: &str,
    path: &str,
    query: &str,
    _head: bool,
) -> Option<Result<Response, AnyErr>> {
    let r = match_path(path)?;
    // A handle that is not valid percent-encoding never reaches the route in Next: its router
    // answers 400 with its own error page. Leave those to Next.
    if let Route::Collection(raw) | Route::CollectionProducts(raw) | Route::Product(raw, _) = r {
        decode_uri_component(raw)?;
    }
    // `/recommendations/products?section_id=…` renders the theme's Liquid section: Next's job.
    if let Route::Recommendations { json: false } = r {
        let p = recommend::params(query);
        if !p.product_id.is_empty() && !p.section_id.is_empty() {
            return None;
        }
    }
    Some(answer(st, store, origin, r, query).await)
}

async fn answer(st: &AppState, store: Uuid, origin: &str, r: Route<'_>, query: &str) -> Result<Response, AnyErr> {
    let pool = &st.pool;
    match r {
        Route::Collections => {
            #[derive(Serialize)]
            struct Out {
                collections: Vec<shape::CollectionOut>,
            }
            let list = in_store!(pool, store, |tx| load::feed_collections(&tx).await)?;
            json_or_404(Some(Out { collections: list.iter().map(shape::collection_json).collect() }))
        }
        Route::Collection(raw) => {
            #[derive(Serialize)]
            struct Out {
                collection: shape::CollectionOut,
            }
            let Some(handle) = decoded_handle(raw) else { return Ok(not_found()) };
            let list = in_store!(pool, store, |tx| load::feed_collections(&tx).await)?;
            json_or_404(list.iter().find(|c| c.handle == handle).map(|c| Out { collection: shape::collection_json(c) }))
        }
        Route::CollectionProducts(raw) => {
            #[derive(Serialize)]
            struct Out {
                products: Vec<shape::ListProduct>,
            }
            let (limit, page) = feed_paging(query);
            let Some(handle) = decoded_handle(raw) else { return Ok(not_found()) };
            let found =
                in_store!(pool, store, |tx| load::feed_collection_products(&tx, &handle, limit, page).await)?;
            json_or_404(found.map(|list| Out { products: list.iter().map(shape::list_product).collect() }))
        }
        Route::Product(raw, ext) => {
            let Some(handle) = decoded_handle(raw) else { return Ok(not_found()) };
            let found = in_store!(pool, store, |tx| load::feed_product(&tx, &handle).await)?;
            let Some(l) = found else { return Ok(not_found()) };
            match ext {
                "json" => {
                    #[derive(Serialize)]
                    struct Out {
                        product: shape::ProductDetail,
                    }
                    json_or_404(Some(Out { product: shape::product_detail(&l) }))
                }
                "js" => json_or_404(Some(shape::shopify_product_json(&l))),
                _ => Ok(ok(markdown::product_markdown(&l, origin), MARKDOWN)),
            }
        }
        Route::Recommendations { .. } => {
            let p = recommend::params(query);
            if p.product_id.is_empty() {
                return Ok(plain_json(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    r#"{"status":422,"message":"Invalid parameter error","description":"product_id is required"}"#.into(),
                    None,
                ));
            }
            let found = in_store!(pool, store, |tx| recommend::recommended(&tx, &p).await)?;
            let Some(list) = found else {
                return Ok(plain_json(
                    StatusCode::NOT_FOUND,
                    r#"{"status":404,"message":"Product not found","description":"No product with that id"}"#.into(),
                    None,
                ));
            };
            #[derive(Serialize)]
            struct Out {
                intent: &'static str,
                products: Vec<shape::AjaxProduct>,
            }
            let out = Out {
                intent: if p.complementary { "complementary" } else { "related" },
                products: list.iter().map(shape::shopify_product_json).collect(),
            };
            Ok(plain_json(StatusCode::OK, serde_json::to_string(&out)?, Some(RECS_CACHE)))
        }
    }
}
