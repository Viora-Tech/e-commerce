# Rust Liquid engine: what is not ported yet

The engine core (tokenizer, expressions, all standard LiquidJS tags and filters) matches the
TypeScript engine on every parity case. What is left is the Shopify layer. Each stub below is
registered so templates still parse and render; a stub filter returns its input unchanged and
records `filter:<name>` in `Rendered::stub_hits`, a stub tag records `tag:<name>`. Replace a stub by
registering the real one with the same name (later `register_filter`/`register_tag` wins).

TS paths are under `packages/core/src/theme-import/`. Line numbers are as of 24 Dec 2026.

## Shopify filters (`filters/stubs.rs`, list `SHOPIFY_FILTERS`)

Runtime data they read comes from `runtime::ThemeRuntime` (`ctx.runtime::<ThemeRuntime>()`), the
Rust side of the TS `_rt` (`filter-values.ts` `LiquidRuntime`, built in `render.ts` around line 184
and 431).

All ported (24 Dec): the list is empty, kept for any future stub.

## Shopify tags: all ported (24 Dec, helper C)

`form` (`tags/form.rs`), `paginate` (`tags/paginate.rs`), `section`, `sections`, `content_for` and
the app-block `render` hook (`tags/sections.rs`, `LiquidHooks` on `Context::hooks`). Checked by the
theme corpus and by `tools/liquid_parity/structural.ts` (real TS section path, 13 cases).

## Other pieces

- **Stored themes and section renders: done** (`liquid/theme/`): `bundle.rs` (theme files, snippets
  as the `PartialSource`, engine + parsed templates per version), `store.rs` (`theme_import` +
  `theme_file` rows, drafts), `app_blocks.rs` (slots, placeholder, imported app embeds),
  `render.rs` (`PageRender`: section object/blocks, wrapper, section ids, Puck placement, static
  sections, theme blocks, app blocks, layout markers and split).
- **Page pipeline: done (24 Dec, helper E)**: `settings.rs` (`DataSettingValues`: every resource
  setting type as TS `liquidSettingValue`, over a `SettingData` with the `LazyData` contract;
  `theme_settings_value` for the global `settings`), `passes.rs` (`render_until_complete`,
  5 passes + a last one; `RenderBudget`, 6 s per page; `RenderTrace` with `keepable`/`servable`/
  `ttl`), `PageRender::render_section_complete` / `render_layout_complete`, `honest_srcsets` on
  every outermost render, page fonts as `FontDrop`s + `google_fonts_href`, `customer`/`cart` reads
  traced on the root lookup. `lazy_data.rs` plugs in the page data: `LazySettingData` over
  `LazyData`, `CacheFill` (`DataCache` + `Tx`) as `PassData`. Tests: `theme/page_tests.rs`.
  Left: `renderThemeCards` (`theme-cards.ts`) is not ported.
- **Drops**: TS passes lazy objects (`drops.ts`, `resource-drops.ts`, `customer-drops.ts`,
  `custom-drops.ts`: product, collection, image, video, colour, font, customer, metafields). Rust
  has the `value::Drop` trait; colour, font, image, video and file drops are ported
  (`drops/`); product, collection, customer and metafield drops are not. Until they are,
  `theme/lazy_data.rs` `JsonDrops` turns `pages::data::drops` parity JSON into Liquid values
  (images and videos back as drops), with two gaps: `product.collections` and
  `collection.products` are handles, and nothing is lazy. Swap in real drops through
  `ResourceDrops`. A real drop should implement `Drop::identity` (record id) so `==` matches TS.
- **Clock, customer and cart reads: done**: `Rendered`/`RenderOut` carry `clock_read`,
  `customer_read`, `cart_read`; `PageRender::trace()` sums a page (`RenderTrace::keepable`, `ttl`).
  Cart reads are marked on the root lookup (TS marks property reads): Rust caches a little less.
- **`layout`**: parsed as a no-op (TS `NoopTag`, `engine.ts:390`); the layout wrapper is applied by
  the page renderer in TS, same plan for Rust.

## Already done in the foundation

Ported 24 Dec (helper A): `t`/`translate`, the asset filters (`asset_url`, `asset_img_url`,
`inline_asset_content`, `file_url`, `file_img_url`, `global_asset_url`, `shopify_asset_url`),
`stylesheet_tag`/`script_tag`/`preload_tag` (`filters/shopify_assets.rs`), and the money filters
(`filters/shopify_money.rs`, with `formatMoney` for all 22 currencies and Shopify money formats).
They read `ThemeRuntime` (`locale`, `asset_base` + `asset_sums`, `imported_files`, `currency`,
`money_format`, `nonce`); without a runtime they fail the render like TS `runtimeOf`.

Ported 24 Dec (helper D): every colour filter and `ColorDrop`/`ColorSchemeDrop`
(`filters/shopify_color.rs`, `drops/color.rs`), `font_face`/`font_url`/`font_modify` and `FontDrop`
(`filters/shopify_font.rs`, `drops/font.rs`; fonts asked for come back in `Rendered::fonts`, the
layout loads them), and the string, link, address, form and payment-mark filters of
`filters.ts:162`-`268` (`filters/shopify_text.rs`). `Drop::to_js_string` gives `String(drop)`.

Ported 24 Dec (helper B): images and media (`filters/shopify_media.rs`): `image_url`, `img_url`
and `product_/collection_/article_img_url` (named and `WxH` sizes, `scale`), `image_tag`, `img_tag`,
`placeholder_svg_tag`, `video_tag`, `media_tag`, `external_video_url`/`_tag`, `model_viewer_tag`.
Drops in `drops/image.rs`: `ImageDrop` (sized `-w<width>.webp` copies, `url_for`, `srcset`),
`ImageUrlDrop` (what `image_url` returns), `VideoDrop`, `GenericFileDrop`; build them with
`ImageDrop::new(ImageData { .. })`. `json` prints an `ImageDrop` as its fields, like TS.
`srcset::honest_srcsets` is the TS `honestSrcsets` pass, for the section renderer to call.
Checked by the `media` corpus (`tools/liquid_parity/media-cases.ts`, real drops on both sides).

`schema`, `doc` (skipped), `layout` (no-op), `style`, `stylesheet`, `javascript`,
`commerce_script_nonce`, the Shopify `assign` rule (`assign-tag.ts`), and our overrides of
`default`, `concat`, `reject`, `json`, `date` (`filters.ts:54`, `:91`, `:94`, `:146`, `:401`).
