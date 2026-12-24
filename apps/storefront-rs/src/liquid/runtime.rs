//! Per-request data the Shopify filters and tags read: the Rust side of `LiquidRuntime` +
//! `LiquidHooks` (`_rt` in `engine.ts` / `filter-values.ts`). Pass it to
//! `Engine::render_with(.., Some(Arc::new(runtime)))`; filters read it with
//! `ctx.runtime::<ThemeRuntime>()`.
//!
//! Only `nonce` is used so far (by the structural tags). The helpers porting the Shopify filters
//! fill in the rest; keep field names close to the TypeScript ones.

use super::value::Value;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone, Default)]
pub struct ThemeRuntime {
    /// Script nonce for the storefront's CSP; blank in the editor canvas.
    pub nonce: String,
    /// The theme's storefront locale (`locales/<lang>.json`), for `t`.
    pub locale: Value,
    /// ISO currency code (`money_with_currency`).
    pub currency: String,
    /// Shopify `money_format` (e.g. `₹{{amount_no_decimals}}`); `None` formats like `@commerce/money`.
    pub money_format: Option<String>,
    /// `asset_url` file → URL (versioned by checksum).
    pub asset_urls: HashMap<String, String>,
    /// Text assets for `inline_asset_content`.
    pub asset_texts: HashMap<String, Arc<str>>,
    /// The merchant's old Shopify host, for `file_url` images not copied.
    pub shopify_host: Option<String>,
    /// `?form_posted=<type>` on the request (`form.posted_successfully?`).
    pub posted_form: Option<String>,
    /// False when the Forms app is not installed: the contact form shows a notice.
    pub forms_available: Option<bool>,
}
