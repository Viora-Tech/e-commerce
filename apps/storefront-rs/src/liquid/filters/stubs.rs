//! Shopify filters not ported yet. Each passes its input through (what LiquidJS does with an
//! unknown filter) and records a stub hit, so the parity report can tell "not ported" from
//! "wrong". Porting one: write it in its own file under `filters/`, register it in
//! `Engine::theme` after `stubs::register` (or drop its name here), and move its line in
//! `liquid/TODO.md` to done. Source of truth: `packages/core/src/theme-import/filters.ts`
//! (helpers in `filter-values.ts`, objects in `drops.ts`).

use crate::liquid::engine::Engine;

/// Every Shopify filter `registerShopifyFilters` adds that standard Liquid lacks.
pub const SHOPIFY_FILTERS: &[&str] = &[
    // translations and assets
    "t", "translate", "asset_url", "asset_img_url", "inline_asset_content", "file_url", "file_img_url",
    "global_asset_url", "shopify_asset_url", "stylesheet_tag", "script_tag", "preload_tag",
    // images and media
    "image_url", "img_url", "product_img_url", "collection_img_url", "article_img_url", "image_tag", "img_tag",
    "placeholder_svg_tag", "video_tag", "external_video_url", "external_video_tag", "media_tag", "model_viewer_tag",
    // money
    "money", "money_with_currency", "money_without_currency", "money_without_trailing_zeros",
    // forms, payments, customer links, metafields
    "default_errors", "structured_data", "payment_button", "payment_terms", "login_button", "metafield_tag",
    "metafield_text", "customer_login_link", "customer_logout_link", "customer_register_link",
    "payment_type_svg_tag", "payment_type_img_url",
    // strings and URLs
    "handle", "handleize", "camelize", "pluralize", "highlight", "url_param_escape", "url_escape",
    "weight_with_unit", "unit_price_with_measurement", "link_to", "url_for_type", "url_for_vendor",
    "link_to_type", "link_to_vendor", "link_to_tag", "within", "sort_by", "time_tag", "format_address",
    // fonts and colours
    "font_face", "font_url", "font_modify", "color_to_rgb", "color_to_hex", "color_to_hsl", "color_lighten",
    "color_darken", "color_saturate", "color_desaturate", "color_brightness", "color_extract", "color_modify",
    "color_mix", "color_contrast", "color_difference", "brightness_difference",
];

pub fn register(e: &mut Engine) {
    for name in SHOPIFY_FILTERS {
        let key = format!("filter:{name}");
        e.register_filter(name, move |ctx, v, _| {
            ctx.hit_stub(&key);
            Ok(v)
        });
    }
}
