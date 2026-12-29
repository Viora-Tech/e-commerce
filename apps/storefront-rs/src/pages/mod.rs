//! Storefront pages for stores on an imported Shopify (Liquid) theme.
//! `data`: the page values a Liquid render reads, from Postgres (see its module docs).
//! `routes`: which paths are pages; `render`: the whole page document (plain-html/render.ts).
pub mod data;
/// A Rust-drawn Blocks page's tabs and slides drawn later (`?_later=`).
pub mod later_piece;
pub mod render;
pub mod routes;
/// The app embeds drawn into a plain page (`render/`), kept beside `render` (its `mod.rs` lists
/// only the page pipeline).
#[path = "render/reviews_tab.rs"]
pub mod reviews_tab;
