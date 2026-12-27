//! Page data for stores on an imported Shopify (Liquid) theme: the exact values a Liquid page
//! render receives, as packages/core/src/theme-import builds them for Next
//! (`storeLiquidData` + `createPageContext`), read from Postgres in Rust.
//!
//! # Layout
//!
//! - `db`: one read-only, store-scoped transaction (`withStore`), catalog GUC for a market.
//! - `model`: the plain data (`LiquidProductData`, ...), money in hundredths of the page currency.
//! - `pricing`: market pricing (`storeMarketPricing`, `presentmentCents`, catalog fixed prices).
//! - `products`: `loadProducts`, `productsByHandles`, collection members, the collection list.
//! - `listing`: collection and search listings (`browseProducts`, filters, sort, paging, the
//!   built-in SQL search with typo fixes, synonyms, boosts and pins) and `collection.filters`.
//! - `source`: shop, policies, menus, pages, blogs, Files images, extra fields, content entries.
//! - `cart`: the cart from the cookie, re-priced in memory like `getCart` (plain lines, pre-order
//!   campaigns, Quantity breaks gifts and add-ons), never written.
//! - `customer`: the signed-in shopper (`customer`, their orders) from the session cookie.
//! - `related`: product recommendations (`recommendations`, `/recommendations/products`).
//! - `cache`: [`DataCache`](cache::DataCache), the lazy reads ([`LazyData`]) with batched fills.
//! - `reviews`: the Reviews app's rating fields and `shop.metafields.judgeme`.
//! - `drops`, `settings`, `localization`, `context`: the Liquid values (drops) as JSON, theme
//!   settings, market/language, and the page's globals ([`context::build`]).
//! - `names` (generated), `collate`: ICU names and `localeCompare` order, to match Bun.
//!
//! # Lazy access, for the Liquid engine
//!
//! A theme reads much more than a page shows (every menu, any product by handle). The engine
//! asks [`LazyData`] while it renders. Each method answers from what is loaded; on a miss it
//! returns `None` *and notes the load*. After a render pass the engine checks
//! [`LazyData::missing`]; if true it awaits [`DataCache::fill`](cache::DataCache::fill) (one
//! batched query per kind: all wanted products in one `productsByHandles`, ...) and renders
//! again. This is what `LiquidDataCache` does for liquidjs; a page settles in 2–4 passes. A
//! `None` after a pass with nothing missing is a real "not found" (Liquid `nil`).
//!
//! Values come back as `Arc`s so a product shown in five sections is one allocation.
//!
//! # Parity JSON
//!
//! tools/data_parity compares these values with the TypeScript ones as JSON. Both sides print:
//! each drop's public fields and getters; an image without `preview_image` (itself); a product's
//! `collections` as handles; a collection's `products` as handles, except the page's own
//! `collection` (full products); `linklists`, `blogs`, `pages` as an object of every handle in
//! the store (null when that one is not published); `metaobjects` per definition type
//! `{values, values_count}` (each entry `{system, fields}`); `customer` as its plain object with
//! `orders` read; `recommendations.products` as full products; a field as `{namespace, key, type, list,
//! value, printed}` with products and collections inside a value by handle; `all_products` as `"<lazy>"`; `shop.metafields` as `{judgeme}`;
//! dates as ISO strings with milliseconds; non-finite numbers as null; undefined keys left out.
//! The diff ignores key order and compares numbers as f64.

#![allow(dead_code)]

pub mod cache;
pub mod cart;
pub mod collate;
pub mod context;
pub mod customer;
pub mod db;
pub mod drops;
pub mod listing;
pub mod localization;
pub mod model;
pub mod names;
pub mod pricing;
pub mod products;
pub mod related;
pub mod reviews;
pub mod settings;
pub mod source;

use model::*;
use std::sync::Arc;
use uuid::Uuid;

pub type AnyErr = Box<dyn std::error::Error + Send + Sync>;

/// What a render may read lazily. `None` means "not found" once [`missing`](Self::missing) is
/// false; before that it may mean "not loaded yet" (the read was noted for the next fill).
pub trait LazyData: Send + Sync {
    /// A product by handle (market catalog applied: one not sold here is `None`).
    fn product(&self, handle: &str) -> Option<Arc<ProductData>>;
    /// An active collection by handle, or `all`.
    fn collection(&self, handle: &str) -> Option<Arc<CollectionData>>;
    /// A collection's first 50 product handles in its own order (`all`: A to Z).
    fn collection_product_handles(&self, handle: &str) -> Option<Arc<Vec<String>>>;
    /// One page of a collection (`Some(id)`) or search (`None`) listing for the request's params.
    fn listing(&self, collection: Option<&str>, query: &listing::Query) -> Option<Arc<BrowseData>>;
    fn menu(&self, handle: &str) -> Option<Arc<MenuData>>;
    fn blog(&self, handle: &str) -> Option<Arc<BlogData>>;
    fn page(&self, handle: &str) -> Option<Arc<PageData>>;
    /// A Files-library image by URL (its size and sized copies).
    fn image(&self, url: &str) -> Option<Arc<ImageData>>;
    /// A product's or collection's extra fields (`owner`: `product` | `collection`).
    fn metafields(&self, owner: &str, id: Uuid) -> Option<Arc<Vec<MetafieldData>>>;
    fn metaobject(&self, id: Uuid) -> Option<Arc<MetaobjectData>>;
    /// Every entry of a content type (first 250).
    fn metaobject_type(&self, kind: &str) -> Option<Vec<Arc<MetaobjectData>>>;
    /// `shop.metafields.judgeme`: the Reviews app's Judge.me data; `None` without the app.
    fn judgeme(&self) -> Option<Arc<serde_json::Value>> {
        None
    }
    /// Some read since the last fill missed.
    fn missing(&self) -> bool;
}
