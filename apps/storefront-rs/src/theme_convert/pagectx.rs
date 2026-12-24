//! A real page's render context for the check, built like `pages/render/mod.rs` `render_in`
//! (same data sources, globals and runtime) but with no request: no cart, no signed-in shopper,
//! the store's own market and a fixed nonce, so both engines see exactly the same page.

use crate::liquid::drops::globals::{resource_globals, PageResource};
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::theme::bundle::ThemeBundle;
use crate::liquid::theme::lazy_data::{json_value, LazySettingData};
use crate::liquid::theme::render::{PageRender, SettingValues};
use crate::liquid::theme::settings::{theme_settings_value, DataSettingValues};
use crate::liquid::value::{Obj, Value};
use crate::pages::data::cache::DataCache;
use crate::pages::data::db::Tx;
use crate::pages::data::products::collection_list;
use crate::pages::data::{cart, customer, source, LazyData};
use crate::pages::render::globals::{page_globals, Loaded, PageAbout};
use crate::pages::routes::Kind;
use crate::AnyErr;
use std::collections::HashMap;
use std::sync::Arc;

pub const NONCE: &str = "convertcheck";
const PAYMENT_TYPES: [&str; 5] = ["upi", "visa", "master", "rupay", "american_express"];

/// One page: its globals, runtime and setting data. `page()` makes a fresh `PageRender` (each
/// render gets the full page time budget).
pub struct PageCx {
    pub path: String,
    pub bundle: Arc<ThemeBundle>,
    pub cache: Arc<DataCache>,
    pub globals: Obj,
    pub runtime: Arc<ThemeRuntime>,
    pub values: Arc<dyn SettingValues>,
}

impl PageCx {
    pub fn page(&self) -> Arc<PageRender> {
        let mut p = PageRender::new(
            self.bundle.clone(),
            self.globals.clone(),
            Some(self.runtime.clone() as Arc<dyn std::any::Any + Send + Sync>),
            self.values.clone(),
        );
        p.reviews_ready = true;
        Arc::new(p)
    }
}

fn template_name(kind: &Kind) -> &'static str {
    kind.liquid_template()
}

/// The page at `path`, or None when its resource is hidden or missing.
pub async fn page_cx(tx: &Tx<'_>, bundle: &Arc<ThemeBundle>, kind: &Kind, path: &str, origin: &str, forms: bool) -> Result<Option<PageCx>, AnyErr> {
    let currency = "INR".to_string();
    let money_format = source::money_format(tx).await?;
    let host = origin.trim_start_matches("https://").trim_start_matches("http://");
    let (shop, cart_data, collections, shopper) = tokio::try_join!(
        source::shop(tx, host, origin, &currency),
        cart::cart(tx, None, None),
        collection_list(tx),
        customer::load(tx, None, None, None),
    )?;
    let cache = Arc::new(DataCache::new(collections, None));
    let set = Arc::new(LazySettingData::new(cache.clone() as Arc<dyn LazyData>));
    let values: Arc<dyn SettingValues> = Arc::new(DataSettingValues::new(set.clone()));
    let fill = crate::liquid::theme::lazy_data::CacheFill { cache: &cache, tx };
    let schema: Vec<Value> = match &bundle.settings_schema {
        Value::Array(a) => a.as_ref().clone(),
        _ => vec![],
    };
    let setting_values: Obj = match &bundle.settings {
        Value::Object(o) => o.as_ref().clone(),
        _ => Obj::new(),
    };
    let mut settings = Value::Null;
    for _ in 0..8 {
        settings = theme_settings_value(&schema, &setting_values, &*values);
        if !LazyData::missing(&*cache) {
            break;
        }
        cache.fill(tx).await?;
    }
    let template = template_name(kind);
    let drop_globals = resource_globals(&PageResource { template, path, listing: None }, cache.clone() as Arc<dyn LazyData>, cache.collection_list.clone(), &fill).await;
    let own_key = match kind {
        Kind::Product(_) => Some("product"),
        Kind::Collection(_) => Some("collection"),
        Kind::Page(_) => Some("page"),
        Kind::Blog(_) => Some("blog"),
        Kind::Article(..) => Some("article"),
        _ => None,
    };
    if own_key.is_some_and(|k| !drop_globals.contains_key(k)) {
        return Ok(None);
    }
    let theme_id = bundle.theme_id.clone();
    let payment: Vec<String> = PAYMENT_TYPES.iter().map(|s| s.to_string()).collect();
    let about = PageAbout { template, path, host, origin, theme_id: &theme_id, market: None, payment_types: &payment };
    let customer_value = json_value(&customer::drop(shopper.as_ref()));
    let loaded = Loaded { shop: &shop, cart: &cart_data, currency: &currency, money_format: money_format.as_deref(), settings, customer: customer_value };
    let globals = page_globals(&about, &loaded, &drop_globals);
    let asset_texts: HashMap<String, Arc<str>> = bundle.assets.keys().filter_map(|f| bundle.asset_text(f).map(|t| (f.clone(), t))).collect();
    let runtime = ThemeRuntime {
        nonce: NONCE.into(),
        locale: bundle.locale.clone(),
        currency: currency.clone(),
        money_format: money_format.clone(),
        asset_base: format!("/theme-assets/{theme_id}"),
        asset_sums: bundle.assets.clone(),
        asset_url_fn: None,
        asset_texts,
        shopify_host: None,
        imported_files: None,
        posted_form: None,
        forms_available: Some(forms),
    };
    Ok(Some(PageCx { path: path.to_string(), bundle: bundle.clone(), cache, globals, runtime: Arc::new(runtime), values }))
}
