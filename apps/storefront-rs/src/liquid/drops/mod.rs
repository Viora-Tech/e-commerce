//! Lazy objects themes read (Shopify's "drops"), ported from
//! `packages/core/src/theme-import/drops.ts`, `resource-drops.ts` and `custom-drops.ts`. Each
//! implements `value::Drop`.
//!
//! Resource drops (`product`, `collection`, `content`, `metafields`, `globals`) read the page's
//! `pages::data::LazyData` when a template reads them; `globals::LiquidDrops` is the
//! `ResourceDrops` the page uses, `globals::resource_globals` the drop-made page globals.

pub mod collection;
pub mod color;
pub mod common;
pub mod content;
pub mod font;
pub mod globals;
pub mod image;
pub mod metafields;
pub mod product;
