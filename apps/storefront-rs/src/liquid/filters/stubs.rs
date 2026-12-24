//! Shopify filters not ported yet. Each passes its input through (what LiquidJS does with an
//! unknown filter) and records a stub hit, so the parity report can tell "not ported" from
//! "wrong". Porting one: write it in its own file under `filters/`, register it in
//! `Engine::theme` after `stubs::register` (or drop its name here), and move its line in
//! `liquid/TODO.md` to done. Source of truth: `packages/core/src/theme-import/filters.ts`
//! (helpers in `filter-values.ts`, objects in `drops.ts`).

use crate::liquid::engine::Engine;

/// Every Shopify filter `registerShopifyFilters` adds that standard Liquid lacks.
pub const SHOPIFY_FILTERS: &[&str] = &[
    // images and media
    "image_url", "img_url", "product_img_url", "collection_img_url", "article_img_url", "image_tag", "img_tag",
    "placeholder_svg_tag", "video_tag", "external_video_url", "external_video_tag", "media_tag", "model_viewer_tag",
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
