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
    /// Where `asset_url` points (`options.assetBase`, e.g. `/cdn/theme/<id>`), no trailing slash.
    pub asset_base: String,
    /// Asset file → checksum, added as `?v=` (`bundle.assets`).
    pub asset_sums: HashMap<String, String>,
    /// Replaces the `asset_url` rule above when set (the parity harness's fixed `/assets/<file>`).
    pub asset_url_fn: Option<Arc<dyn Fn(&str) -> String + Send + Sync>>,
    /// Text assets for `inline_asset_content`.
    pub asset_texts: HashMap<String, Arc<str>>,
    /// The merchant's old Shopify host, for `file_url` images not copied.
    pub shopify_host: Option<String>,
    /// Shopify file names the importer copied, keyed by `importedFileKey`, → our URL (`file_url`).
    pub imported_files: Option<HashMap<String, String>>,
    /// `?form_posted=<type>` on the request (`form.posted_successfully?`).
    pub posted_form: Option<String>,
    /// False when the Forms app is not installed: the contact form shows a notice.
    pub forms_available: Option<bool>,
}

impl ThemeRuntime {
    /// `assetUrl(file)` in page-context.ts: leading slashes dropped, each path part
    /// percent-encoded, `?v=<checksum>` when the theme has one.
    pub fn asset_url(&self, file: &str) -> String {
        if let Some(f) = &self.asset_url_fn {
            return f(file);
        }
        let clean = file.trim_start_matches('/');
        let path: Vec<String> = clean.split('/').map(super::filters::url::encode_uri_component).collect();
        let v = match self.asset_sums.get(clean) {
            Some(sum) if !sum.is_empty() => format!("?v={sum}"),
            _ => String::new(),
        };
        format!("{}/{}{v}", self.asset_base, path.join("/"))
    }
}
