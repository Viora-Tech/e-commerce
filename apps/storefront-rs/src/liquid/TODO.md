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

| Group | Filters | TS source |
|---|---|---|
| Images | `image_url`, `img_url`, `product_img_url`, `collection_img_url`, `article_img_url`, `image_tag`, `img_tag`, `placeholder_svg_tag` | `filters.ts:122`–`130`; `filter-values.ts:164` `imageUrl`, `:193` `legacyImageUrl`, `:214` `imageTag`, `:249` `placeholderSvg`; `drops.ts:382` `ImageDrop` |
| Media | `video_tag`, `external_video_url`, `external_video_tag`, `media_tag`, `model_viewer_tag` | `filters.ts:375`–`397`; `filter-values.ts:321` `videoTag`; `drops.ts:436` `VideoDrop` |

## Shopify tags (`tags/stubs.rs`, list `SHOPIFY_TAGS`)

| Tag | Stub does | TS source |
|---|---|---|
| `form` … `endform` | renders the body, no `<form>` wrapper, no `form` object | `engine.ts:166` `FormTag` (form types, `posted_form`, `forms_available` in runtime) |
| `paginate` … `endpaginate` | renders the body, no `paginate` object, no slicing | `engine.ts:235` `PaginateTag` |
| `section` | nothing | `engine.ts:270` `SectionTag` (renders `sections/<name>.liquid` with its settings) |
| `sections` | nothing | `engine.ts:284` `SectionsTag` (section groups) |
| `content_for` | nothing | `engine.ts:324` `ContentForTag`, `BLOCK_SCOPE` at `:301` (theme blocks) |

## Other pieces

- **App blocks inside `render`**: `engine.ts:517` registers `AppBlockRenderTag`
  (`app-block-render-tag.ts:6`, `app-blocks.ts`). Rust hook: `Engine::render_value_hook`, called by
  `tags/partials.rs` when the file name is an expression. Not wired.
- **Snippets from theme files**: `engine::PartialSource` is implemented for `HashMap`; a theme
  source reading `snippets/*.liquid` from the stored theme (TS: `createThemeEngine(snippets)` fed by
  `render.ts`/`data.ts`) is not written.
- **Drops**: TS passes lazy objects (`drops.ts`, `resource-drops.ts`, `customer-drops.ts`,
  `custom-drops.ts`: product, collection, image, video, colour, font, customer, metafields). Rust
  has the `value::Drop` trait; none of these are ported. Page data must build them.
- **`honestSrcsets`** post-pass on the outer render: `engine.ts:486`, `srcset.ts:54`. Belongs to
  the Rust section renderer, not the engine.
- **Section render pipeline**: `render.ts` `renderLiquidSection`, section/blocks objects, budgets
  (`renderBounded` `engine.ts:461`, `newRenderBudget` `:454`). Rust has the per-render limits only.
- **Clock and customer reads**: `filter-values.ts:48` `noteClockRead`, `render.ts` `onCustomer`
  (marks a page uncacheable). `date` sets `Rendered::clock_read` for `'now'`/`'today'`;
  customer reads are not reported yet.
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

`schema`, `doc` (skipped), `layout` (no-op), `style`, `stylesheet`, `javascript`,
`commerce_script_nonce`, the Shopify `assign` rule (`assign-tag.ts`), and our overrides of
`default`, `concat`, `reject`, `json`, `date` (`filters.ts:54`, `:91`, `:94`, `:146`, `:401`).
