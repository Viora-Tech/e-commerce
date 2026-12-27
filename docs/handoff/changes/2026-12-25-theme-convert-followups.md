# Theme convert follow-ups (25 Dec 2026, rust-move)

What changed:

- **Jobs are added now.** `queueThemeConvert` (packages/core `src/theme/convert-job.ts`) puts a
  `theme.convert` job on `{themes}-convert` after a Shopify theme import and after Edit code
  Publish / Publish all. `jobId = themeId`, 10-minute delay, our own themes skipped, Redis errors
  swallowed. Admin wiring: `themeConvertQueue` (packages/queue), `themeConvert` in the API
  context and `apps/admin/src/lib/api.ts`. Nothing consumes it until `theme-convert` is in
  worker-rs `RUST_WORKER_JOBS` and the worker has the storefront-rs binary.
- **Storefront drops compiled sections on publish.** `main.rs` store-changes listener calls
  `jinja::theme::invalidate_store` on hard changes and `invalidate_all` on reconnect
  (`jinja/theme.rs`; `jinja/store.rs` notes which store a theme belongs to).
- **Hot filters.** Bridged Liquid filters are looked up once when the environment is built (not
  by name on every call); `html_escape` (Liquid `escape`) runs in place without the bridge; safe
  filters skip one value conversion. Same bytes (tests compare both paths).
- **3 more sections convert**: `blank`/`empty` used as a value prints as `""`; a block setting
  called `type` reads `block.settings["type"]`. Glide, Waimers native v2 and the Live copy: 106/112
  each (was 103), every part, all cases byte-equal. Left: 3 app-block renders, 2 `content_for`,
  footer (theme bug, see `apps/storefront-rs/docs/theme-convert.md`).
- theme-format tests read `docs/theme-format.md` with CRLF turned into LF (a Windows checkout
  has CRLF and the examples were not found).

Speed (release build, this machine, 25 Dec):

- `hot_filters_bench` (new, `--ignored`): `money` + `escape` per item, old path 2.11 µs, new path
  1.64 µs (1.28× faster), same bytes.
- `bench_against_liquid` (editor-bench page): warm page Liquid 174 to 206 µs, MiniJinja 241 to
  268 µs (×0.72 to ×0.77); one section ×0.59 to ×0.65. **MiniJinja is now slower than Liquid on
  this page** (it was ~1.45× faster in the 25 Dec jinja-engine note). This change only removes
  work from the filter path, so the slowdown came earlier: likely the round-2 engine items
  (values printed through Liquid's `stringify`, `nonce_scripts`, the `globals` object) and a
  faster Liquid engine since. Not proven: an A/B build was blocked because another helper's
  unfinished `main_product/emi.rs` (missing `emi_plans.rs`) stopped the crate compiling. Next step:
  profile the warm page and A/B commit 4cc9a4387 against e00da72ca.

Checks: core `convert-job.test.ts` 3 passed; theme-format vitest 21 passed; storefront-rs
`cargo test -- jinja theme_convert liquid::` 91 passed (incl. editor-bench byte-equal and the new
`html_escape_matches_liquid_escape`); conversion run on the three local themes (read only).
