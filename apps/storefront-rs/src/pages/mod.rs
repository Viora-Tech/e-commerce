//! Storefront pages for stores on an imported Shopify (Liquid) theme.
//! `data`: the page values a Liquid render reads, from Postgres (see its module docs).
//! `routes`: which paths are pages; `render`: the whole page document (plain-html/render.ts).
pub mod data;
pub mod render;
pub mod routes;
