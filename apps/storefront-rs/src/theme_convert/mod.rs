//! Shopify theme → the one-file layout (`docs/theme-format.md`), section by section.
//!
//! A merchant's uploaded Shopify theme runs at once on our Liquid engine. In the background each
//! section and snippet is converted to a `.section` / `.part` file rendered by MiniJinja, and a
//! section only switches when both engines print byte-equal HTML on the store's real data
//! (`check.rs`). The Liquid file stays as the backup. Design and results:
//! `apps/storefront-rs/docs/theme-convert.md`.

pub mod body;
pub mod jenv;
pub mod schema;
pub mod tree;
pub mod ws;
pub mod check;
pub mod convert;
pub mod pagectx;
pub mod run;
