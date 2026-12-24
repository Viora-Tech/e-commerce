#![allow(dead_code)]
//! Our Liquid engine for imported Shopify themes, built to give the same HTML as the
//! TypeScript engine (`packages/core/src/theme-import/engine.ts`, LiquidJS 10.30).
//!
//! # Decision: our own parser/renderer, not the `liquid` crate (24 Dec 2026)
//!
//! What has to match is LiquidJS as `createThemeEngine` configures it (lax filters and
//! variables, `ownPropertyOnly`, Ruby truthiness), not Shopify's Ruby Liquid. Checked
//! `liquid` 0.26 (cobalt-org, "liquid-rust") on the same inputs:
//!
//! - `{{ nope }}` and `{{ 'x' | append: nope }}` are **render errors** ("Unknown variable");
//!   LiquidJS prints ''. Themes read missing settings all the time, so every section would fail.
//! - An unknown filter is a **parse error**; LiquidJS passes the value through. A theme using one
//!   filter we lack would fail whole.
//! - `{% liquid %}` does not parse; Shopify themes (Dawn, Horizon, Glide) use it everywhere.
//! - Numbers print in Rust's style; LiquidJS prints JavaScript's (`String(n)`: `1e+21`, `1e-7`,
//!   `3.3333333333333335`), and keeps JavaScript's comparisons, `contains`, `slice` on
//!   UTF-16 units, `truncatewords`' off-by-one, `cycle` grouping, `case` running every match.
//! - Its extension model (`ParseTag`/`Renderable`, `ObjectView` for lazy objects) is heavier than
//!   we need, and every quirk above would be a fork of it anyway.
//!
//! So this module is a port of LiquidJS's own tokenizer, expression evaluator, tags and filters
//! (~4k lines), checked case by case against the real TS engine (`tools/liquid_parity`).
//! JavaScript semantics live in `value.rs` (number printing, `String()`, `Number()`, `==`, `<`).
//!
//! # Layout and extension points
//!
//! - `Engine::bare()`: standard Liquid. `Engine::theme(snippets)`: `createThemeEngine`
//!   (standard + our overrides + structural Shopify tags + stubs for what is not ported).
//! - Filters: `filters/<group>.rs`, `engine.register_filter(name, |ctx, input, args| ..)`.
//!   `Args::js(i)` gives an argument as LiquidJS passes it, `Args::named("k")` / `positional()`
//!   like `splitArgs`.
//! - Tags: `tags/<group>.rs`, `engine.register_tag(name, |token, rest, parser| ..)` returning a
//!   `Box<dyn TagNode>`; block tags read their body with `parser.parse_until`.
//! - Lazy objects (products, images, colours): implement `value::Drop`.
//! - Per-request data (locale, money format, nonce, hooks): `runtime::ThemeRuntime`, passed to
//!   `Engine::render_with`, read with `ctx.runtime::<ThemeRuntime>()`.
//! - Snippets: `engine::PartialSource` (a theme's `snippets/*.liquid`).
//! - Not ported yet: `liquid/TODO.md`. Stubs record hits in `Rendered::stub_hits`.

pub mod context;
pub mod drops;
pub mod engine;
pub mod error;
pub mod expr;
pub mod filters;
pub mod fragment;
pub mod json;
pub mod lexer;
pub mod runtime;
pub mod srcset;
pub mod tags;
pub mod theme;
pub mod value;

#[cfg(test)]
mod parity;
#[cfg(test)]
mod tests;

#[allow(unused_imports)]
pub use engine::{Engine, PartialSource, Rendered, Template};
#[allow(unused_imports)]
pub use error::{Error, ErrorKind};
#[allow(unused_imports)]
pub use value::{Obj, Value};
