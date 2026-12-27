//! Imported Shopify themes on top of the Liquid engine: the stored theme's files (`bundle`,
//! `store`), its schemas (`schema`), app blocks and embeds (`app_blocks`), and the section,
//! theme-block and layout renders (`render`). Port of `packages/core/src/theme-import/`
//! `bundle.ts`, `bundle-store.ts`, `schema.ts`, `app-block*.ts`, `imported-app-embeds.ts`,
//! `render.ts` + `renderUntilComplete`/budget/trace (`passes`), `settings-values.ts` (`render` for
//! plain types, `settings` for resource drops) and `fields.ts` (placement, section ids).

pub mod app_blocks;
pub mod bundle;
pub mod lazy_data;
pub mod passes;
pub mod render;
pub mod schema;
pub mod settings;
pub mod store;
pub mod theme_cards;

#[cfg(test)]
mod parity_structural;
#[cfg(test)]
mod parity_real;
#[cfg(test)]
mod page_tests;
