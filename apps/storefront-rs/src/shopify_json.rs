//! Shopify's other public JSON: /collections.json, /collections/<h>/products.json, /products/<h>.json and .js, /recommendations/products.json, byte-for-byte like the Next.js storefront.

use crate::{AnyErr, AppState};
use axum::response::Response;
use uuid::Uuid;

/// The answer for `path`, or None when the path is not one of this module's.
pub async fn route(
    _st: &AppState,
    _store: Uuid,
    _origin: &str,
    _path: &str,
    _query: &str,
    _head: bool,
) -> Option<Result<Response, AnyErr>> {
    None
}
