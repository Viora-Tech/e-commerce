//! Our own themes' one-file sections (`docs/theme-format.md`), drawn by MiniJinja. Owner decision
//! 25 Dec 2026: this is the main theme engine for Koomerce themes; the Liquid engine
//! (`crate::liquid`) stays for uploaded Shopify themes until their sections are converted, and as
//! the fallback. Guide: `apps/storefront-rs/docs/jinja-engine.md`.
//!
//! - `front_matter`, `section_file`: the file format (a port of `packages/theme-format`, checked
//!   by the shared fixtures in `packages/theme-format/test/fixtures/cases.json`).
//! - `theme`: a theme's `.section` / `.part` / locale files, one MiniJinja environment per theme
//!   version, kept in a small LRU (like `engine_for`).
//! - `env`: the environment's rules (escaping like Liquid, trimmed tag lines, fuel and recursion
//!   limits, `include "x" with y`) and the filter bridge to the Liquid filters' Rust code.
//! - `values`: the page data the Liquid path has (drops included, still lazy) as MiniJinja values.
//! - `render`: one section on a page: settings typed, blocks, wrapper, scoped CSS.
//! - `shopify`: `shopify_form`, `script_nonce()` + script nonces, Liquid's `split` (converted
//!   Shopify sections).
//! - `store`: our own themes' files from the database (`theme_file`, marker `config/theme.json`).

pub mod env;
pub mod front_matter;
pub mod render;
pub mod section_file;
pub mod shopify;
pub mod store;
pub mod theme;
pub mod values;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod sample_tests;
