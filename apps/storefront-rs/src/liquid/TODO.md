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
| Translations | `t`, `translate` | `filters.ts:66`, `:70`; `filter-values.ts:88` `translate` |
| Assets and files | `asset_url`, `asset_img_url`, `inline_asset_content`, `file_url`, `file_img_url`, `global_asset_url`, `shopify_asset_url` | `filters.ts:72`–`103`; `filter-values.ts:359` `importedFileKey`; `imported-files.ts` |
| HTML tags | `stylesheet_tag`, `script_tag`, `preload_tag` | `filters.ts:105`–`115` (nonce from runtime) |
| Images | `image_url`, `img_url`, `product_img_url`, `collection_img_url`, `article_img_url`, `image_tag`, `img_tag`, `placeholder_svg_tag` | `filters.ts:122`–`130`; `filter-values.ts:164` `imageUrl`, `:193` `legacyImageUrl`, `:214` `imageTag`, `:249` `placeholderSvg`; `drops.ts:382` `ImageDrop` |
| Media | `video_tag`, `external_video_url`, `external_video_tag`, `media_tag`, `model_viewer_tag` | `filters.ts:375`–`397`; `filter-values.ts:321` `videoTag`; `drops.ts:436` `VideoDrop` |
| Money | `money`, `money_with_currency`, `money_without_currency`, `money_without_trailing_zeros` | `filters.ts:132`–`142`; `filter-values.ts:102` `money` (`formatWithMoneyFormat`) |
| Forms and commerce | `default_errors`, `structured_data`, `payment_button`, `payment_terms`, `login_button`, `metafield_tag`, `metafield_text`, `customer_login_link`, `customer_logout_link`, `customer_register_link`, `payment_type_svg_tag`, `payment_type_img_url` | `filters.ts:162`–`185`; `filter-values.ts:305` `paymentIcon` |
| Strings and links | `handle`, `handleize`, `camelize`, `pluralize`, `highlight`, `url_param_escape`, `url_escape`, `weight_with_unit`, `unit_price_with_measurement`, `link_to`, `url_for_type`, `url_for_vendor`, `link_to_type`, `link_to_vendor`, `link_to_tag`, `within`, `sort_by`, `time_tag`, `format_address` | `filters.ts:187`–`254`; `drops.ts:366` `handleize` |
| Fonts | `font_face`, `font_url`, `font_modify` | `filters.ts:270`–`278`; `drops.ts:525` `FontDrop` (records used fonts in runtime) |
| Colours | `color_to_rgb`, `color_to_hex`, `color_to_hsl`, `color_lighten`, `color_darken`, `color_saturate`, `color_desaturate`, `color_brightness`, `color_extract`, `color_modify`, `color_mix`, `color_contrast`, `color_difference`, `brightness_difference` | `filters.ts:305`–`373`; `filter-values.ts:256`–`303`; `drops.ts:475` `ColorDrop`, `:511` `ColorSchemeDrop` |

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
  (marks a page uncacheable). Rust `date` does not report clock reads yet.
- **`layout`**: parsed as a no-op (TS `NoopTag`, `engine.ts:390`); the layout wrapper is applied by
  the page renderer in TS, same plan for Rust.

## Already done in the foundation

`schema`, `doc` (skipped), `layout` (no-op), `style`, `stylesheet`, `javascript`,
`commerce_script_nonce`, the Shopify `assign` rule (`assign-tag.ts`), and our overrides of
`default`, `concat`, `reject`, `json`, `date` (`filters.ts:54`, `:91`, `:94`, `:146`, `:401`).
