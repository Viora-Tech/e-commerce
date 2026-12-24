//! Imported Shopify themes on top of the Liquid engine: the stored theme's files (`bundle`,
//! `store`), its schemas (`schema`), app blocks and embeds (`app_blocks`), and the section,
//! theme-block and layout renders (`render`). Port of `packages/core/src/theme-import/`
//! `bundle.ts`, `bundle-store.ts`, `schema.ts`, `app-block*.ts`, `imported-app-embeds.ts`,
//! `render.ts`, `settings-values.ts` (plain types) and `fields.ts` (placement, section ids).

pub mod app_blocks;
pub mod bundle;
pub mod render;
pub mod schema;
pub mod store;

#[cfg(test)]
mod parity_structural;
