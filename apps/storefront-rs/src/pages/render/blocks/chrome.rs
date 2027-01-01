//! What the blocks around every page (the header and footer groups) read from the store, loaded
//! once per page before drawing (Next's `chromeLoaders`, `loadBrand`, `appBlockContext`).
//! `header::Data` and `footer::Data` hold what only their blocks need.

use crate::pages::data::db::Tx;
use crate::AnyErr;
use axum::http::HeaderMap;
use serde_json::Value as Json;

#[derive(Default)]
pub struct Base {
    /// `store.name`.
    pub store_name: String,
    /// The page's origin (`http://localhost:3100`) and path (`/collections/glasspads`).
    pub origin: String,
    pub path: String,
    /// The request's raw query string, without `?`.
    pub query: String,
    /// `appBlockContext.cartCount`: the cookie cart's item count.
    pub cart_count: i64,
    /// The drawn theme's settings (`theme.settings`: brand, social, darkMode, appEmbeds, ...).
    pub theme: Json,
    /// `store.preferences` and the parsed `store.apps`.
    pub prefs: Json,
    pub apps: Json,
    /// The request's headers (market headers, cookies).
    pub headers: HeaderMap,
    /// This year (the copyright line), in the store's time.
    pub year: i32,
}

#[derive(Default)]
pub struct Chrome {
    pub base: Base,
    pub header: super::header::Data,
    pub footer: super::footer::Data,
    /// A product page's extra data (`product::load`, `product_below::load`).
    pub product: super::product::Data,
    pub below: super::product_below::Data,
}

impl Chrome {
    /// `footer`: the footer group's top-level items (its signup popups' products are looked up).
    pub async fn load(tx: &Tx<'_>, base: Base, footer: &[Json]) -> Result<Chrome, AnyErr> {
        let header = super::header::load(tx, &base).await?;
        let footer = super::footer::load_for(tx, &base, footer).await?;
        Ok(Chrome { base, header, footer, product: Default::default(), below: Default::default() })
    }
}

impl Chrome {
    /// A product page: what its blocks read beyond the buy box data.
    /// `shopper`: the signed-in customer, for the Reviews block's write state.
    pub async fn load_product(
        &mut self,
        tx: &Tx<'_>,
        product: &crate::pages::render::main_product::load::Loaded,
        template: &[Json],
        shopper: Option<&crate::pages::render::main_product::reviews_widget::Shopper<'_>>,
    ) -> Result<(), AnyErr> {
        self.product = super::product::load(tx, &self.base, product, template).await?;
        self.below = super::product_below::load(tx, &self.base, product, template, shopper).await?;
        Ok(())
    }
}
