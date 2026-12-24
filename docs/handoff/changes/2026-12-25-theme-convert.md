# Theme convert: Shopify sections → one-file sections, checked byte for byte (25 Dec)

Branch `rust-move` only. Nothing reaches the live shop: no deploy, no routing change, no theme
writes. Full write-up: `apps/storefront-rs/docs/theme-convert.md`.

## What changed

- `apps/storefront-rs/src/theme_convert/` (new): converter (reuses the Liquid lexer/AST), front
  matter writer, whitespace solver, byte-equal check through the engine's own page path
  (`jinja::render::section_pass`), CLI `storefront-rs convert-theme <store> <theme> [--out dir]`.
- `src/main.rs`: `mod theme_convert;` and the `convert-theme` dispatch.
- `src/liquid/expr.rs`: `Expression.postfix` is now `pub` (read-only use; no behaviour change).

## Results (local DB, read-only)

Glide (imported), Waimers native v2, Live copy: **87 / 112 sections (77.7%)** converted on each,
every compared case byte-equal (1,326 cases on Glide). Top reasons the rest stay Liquid: paginate
(7), `| escape | replace` (5), escape of HTML (2), assign with escape (2), snippet reads a
caller's `collection` (2), dynamic render name (2), content_for (2).

## For the engine (src/jinja)

The check adds these in `theme_convert/jenv.rs` until the engine has them:
1. print `true`/`false`, and nothing for nil through `| safe` (today `True` / `None`);
2. Liquid-style `split` (drops trailing empty items; `"" | split` is empty);
3. `shopify_form(kind, object, attrs...)` for `{% call(form) %}`;
4. CSP nonce after `<script` in converted files.
Also: converted front matter uses Shopify setting types the parser does not know yet
(`color_scheme`, `url`, `font_picker`, `product_list`, `inline_richtext`); rendering is fine
(settings typed from the `.liquid` schema), only the loader reports them.
Note: `converted_locals` uses `section_object` without `dynamic_settings` (the Liquid path
resolves dynamic sources); no difference showed on Waimers, but it is a gap.

## Left

- Wire the worker job (design in the doc), write `.section`/`.part` rows only after the check.
- Paginate and `| escape | replace` would add ~12 more Glide sections.
