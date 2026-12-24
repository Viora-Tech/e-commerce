# Theme convert, round 2: engine items, Shopify setting types, 103/112, the background job (25 Dec)

Branch `rust-move` only. Nothing reaches the live shop: no deploy, no routing change, the local
database was only read (the job was tested on a copy that was created and dropped).
Write-up: `apps/storefront-rs/docs/theme-convert.md`. Follows `2026-12-25-theme-convert.md`.

## What changed

- **Engine (`apps/storefront-rs/src/jinja`)**, new `shopify.rs`: values print like Liquid
  (`true`/`false`, nothing for nil, also through `safe`); Liquid `split` and `replace`;
  `html_escape` (Liquid's escape); `{% call(form) shopify_form(...) %}`; `shopify_paginate`;
  `script_nonce()` written after every `<script` of a `.section`/`.part` when a theme is built;
  `globals.x` (the page's value of a global). The convert check's stand-ins (`jenv.rs`) are gone:
  the check runs on the real engine.
- Converted sections read `{{ closest.product }}` settings like the Liquid path
  (`PageRender::section_object_filled`, used by both).
- **Section file format** (TS `packages/theme-format` + Rust, shared fixtures): accepts Shopify's
  `url`, `inline_richtext`, `html`, `color_scheme`, `font_picker`, `product_list`,
  `collection_list`, `blog`, `article`, `page`, `video_url`. Errors still suggest only our 14.
  The own editor maps them to its fields (`apps/admin/src/lib/own-editor/fields.ts`).
- **Converter**: `paginate`, `escape` anywhere, snippets reading a page global the caller
  shadows, `@app` blocks as a note.
- **Background job**: `storefront-rs convert-theme <store> <theme> --write` / `--rollback
  <section>` (`theme_convert/job.rs`); worker-rs queue job `theme-convert` on `{themes}-convert`
  (`apps/worker-rs/src/jobs/theme_convert.rs`, off unless in `RUST_WORKER_JOBS`) and
  `worker-rs theme-convert <store> <theme>`.

## Results

Glide, Waimers native v2, Live copy: **103 / 112 sections (92%)**, all parts, 1,573 cases on
Glide all byte-equal; no front matter problems. The other 9: app blocks rendered by a dynamic
name (3), `content_for` (2), `blank` or `empty` used as a value, not in a comparison (2),
a bare `size` read (1), a block setting named `type` (1).

## Left (owner)

- Add `theme.convert` jobs on theme import / save (packages/core), `jobId = themeId`, ~10 min delay.
- Put the `storefront-rs` binary in the worker image (or run the job where both live).
- Editor: show `config/koomerce-convert.json` per section with a Roll back button.
