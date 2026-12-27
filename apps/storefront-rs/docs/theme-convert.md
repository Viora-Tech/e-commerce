# Shopify theme → one-file sections (theme convert)

Owner decision 25 Dec: an uploaded Shopify theme runs at once on our Rust Liquid engine. In the
background each section is converted to the one-file layout (`docs/theme-format.md`, rendered by
MiniJinja, `src/jinja`). A section switches only when both engines print **byte-equal HTML on the
store's real data**. The Liquid file stays as the backup.

Code: `src/theme_convert/`. It reuses our Liquid lexer (`liquid::lexer`) and expressions
(`liquid::expr`); there is no second Liquid parser.

| File | What it does |
|---|---|
| `tree.rs` | Liquid tokens → a small tree (blocks with their branches, `{% liquid %}` lines, raw/comment text kept) |
| `ws.rs` | Whitespace: picks `-` / `+` / no marker per tag so MiniJinja's `trim_blocks` + `lstrip_blocks` print exactly the text Liquid printed |
| `body.rs` | The body converter (tags, outputs, filters, escaping, scope checks) → MiniJinja text or reason codes |
| `schema.rs` | `{% schema %}` → front matter |
| `convert.rs` | Every section and snippet of a theme; which parts a section uses; snippet leaks; `size`/`first`/`last` |
| `check.rs` | Both renders of one case, variations, first difference |
| `pagectx.rs` | A real page's globals, runtime and data, as `pages/render/mod.rs` builds them |
| `run.rs` | The CLI and report |

## CLI

```
storefront-rs convert-theme <store-id> <theme-id> [--out <dir>] [--only <section>]
```

Reads `DATABASE_URL` (default `postgres://app:app@localhost:5432/commerce`). Every query runs in a
`begin read only` transaction, so it cannot write. Converted files and `report.json` go to
`--out` (default `%TEMP%/koomerce-theme-convert/<theme>`), never to the theme. Differing
outputs are saved to `<out>/diffs/<section>.{liquid,jinja}.html` with the converted file.

## Mapping

| Liquid | One-file section (MiniJinja) |
|---|---|
| `section.settings.x` | `x` (or `section.settings.x` when a variable `x` hides it) |
| `block.settings.x`, `block.shopify_attributes` | `block.x`, `block.attrs` |
| `section.blocks` | `blocks` |
| `assign x = section.settings.x` | left out (`x` already is the setting) |
| `assign`, `capture` | `set`, `set … endset` |
| a variable set inside a loop and read after it | `{% set vars = namespace() %}` … `{% set vars.x = … %}` … `vars.x` |
| `if` / `elsif` / `unless` / `case`/`when` | `if` / `elif` / `if not (…)` / `if … elif …` |
| `== blank`, `!= empty`, `== nil` | `is blank`, `is not empty`, `is nil` |
| `a contains b` | `b in a` |
| `for x in list limit: 2 offset: 1 reversed` | `for x in list[1:][:2] \| reverse` |
| `forloop.index/index0/first/last/length/rindex/rindex0` | `loop.index/index0/first/last/length/revindex/revindex0` |
| `(1..n)` | `range(1, n + 1)` |
| `render 'card', product: p` | `{% with product=p %}{% include "card" %}{% endwith %}` |
| a snippet reading a caller variable not passed to it | that name passed as `undefined` (what Liquid's `render` shows it); a page global the caller has a variable for (`product`, `collection`, …) is passed as `product=globals.product` (the page's value) |
| `render 'x' for list as item` | `{% for item in list %}…include…{% endfor %}` |
| `{% form 'product', product, id: f %}` | `{% call(form) shopify_form("product", product, id=f) %}…{% endcall %}` |
| `{% paginate list by 12 %}` | `{% with paginate = shopify_paginate(list, 12) %}…{% endwith %}` (a size that is not a number counts as 12, as in the Liquid engine) |
| `{% style %}` / `{% stylesheet %}` / `{% javascript %}` | literal `<style data-shopify>` / `<style>` / `<script>` |
| `{% comment %}`, `{% doc %}`, `{% # %}` | `{# … #}` |
| `{% raw %}` | `{% raw %}` |
| `x \| default: y` | `(x or y)` for text; `(x if x is number or x else y)` when x may be 0 |
| `x \| escape` at the end | dropped (autoescape prints the same bytes) |
| `x \| escape` anywhere else, of HTML, or in an `assign` | `x \| html_escape` (Liquid's escape; the result prints as it is, `replace` keeps its `<em>`) |
| text printed raw by Liquid | `\| safe` (not needed after HTML filters: money, image_tag, json, …) |
| `'key' \| t` | `t("key")` |
| `x \| slice: 1, 2`, `x \| map: 'k'`, `x \| sort: 'k'`, `x \| join` | `x[1:3]`, `x \| map(attribute="k")`, `x \| sort(attribute="k", case_sensitive=true)`, `x \| join(" ")` |
| other Liquid filters | same name (the engine bridges them to our Liquid filters; named arguments keep their order) |

Setting ids never change. Front matter: types (`image_picker` → `image`, `link_list` → `menu`,
`radio` → `select`, the rest as Shopify names them), defaults, English labels (from the theme's
`*.default.schema.json` for `t:` labels; left out when they equal the auto label), info,
placeholders, select options with labels, range min/max/step/unit, blocks with `max`/`label`,
presets with settings. Header/paragraph rows become `# --` / `# note:` comments; anything else
goes in a `# shopify: {…}` comment, so nothing is lost.

### Stays Liquid, with a reason code

`tag:<other>` (tablerow, increment, cycle, section, …; `content_for` outside a section),
`render-dynamic-name` (a snippet name from a variable, other than a bare `{% render block %}`),
`part-reads-caller-variable:<part>:<name>` (through Liquid `include`),
`reads-scope-property` / `part-reads-scope-property` (a bare `size`/`first`/`last`: LiquidJS reads
it from the scope object; a `render`ed snippet's bare `size` converts, see below), `block-setting-name` (no longer used: a block setting called `type`
or `id` is read as `block.settings["type"]`),
`forloop.<other>`, `for-offset-continue`, `default-with-options`, `unknown-filter:<x>`,
`filter-clash:<x>` (a MiniJinja built-in with another meaning), `set-escapes-scope` (should not
happen any more: `namespace()` handles it), `part:<name>:<reason>` (a part it uses stays Liquid),
`output-differs` (the check found a difference), `no-evidence` (Liquid failed in every case).

## The check

For each section that converted without a reason:

1. **Pages**: every template + suffix the section is placed in, with up to 3 real pages each
   (products, collections, pages, blogs, articles by `template_suffix`), the home page, header and
   footer groups on home and the first product page, and sections placed nowhere on home with
   their defaults. Up to 12 saved placements.
2. **Variations** on the first placement (up to 40): each select option, each checkbox both ways,
   texts `""`, `"   "` and `A & B <x> "q" 'a' / 七殺\nline2`, range ends, and no blocks.
3. **Renders**: Liquid through `PageRender::render_section_result` (the page path's), MiniJinja
   through `jinja::render::section_pass` (the engine's page path for a `.section` next to the
   `.liquid`: Shopify-typed settings, blocks with `attrs`) with the converted parts and section in
   one `SectionTheme`. Same globals, runtime (fixed nonce), data loop. A fresh page per render.
4. **Compare** byte for byte. A Liquid error skips that case. A section that reads the clock gets
   Liquid rendered again after MiniJinja and either copy may match. The first difference is saved
   with 60/80 characters of context from both sides.

## Coverage (25 Dec, local DB, read-only)

All three Shopify-style themes in the local DB are Waimers themes (Glide family):

| Theme | Sections converted | Parts converted | Cases compared |
|---|---|---|---|
| Glide (imported) — live theme | **112 / 112 (100%)** | 61 / 61 | 1,681, all byte-equal |
| Waimers native v2 | 112 / 112 (100%) | 71 / 71 | 1,658, all byte-equal |
| Live copy (Zero Drift) | 112 / 112 (100%) | 71 / 71 | 1,681, all byte-equal |

A whole theme takes about 4 seconds (debug build). The first run was 87 / 112; `paginate`,
`escape` anywhere (`html_escape`), snippets reading page globals (`globals.x`) and the engine
items below won back 16 sections; `blank`/`empty` used as a value (printed as `""`) and block
settings called `type` won back 3 more (25 Dec); the last 6 converted the same evening:

- `{% render block %}` (apps, product-reviews, reviews) → `{{ shopify_app_block(block) }}`: the
  app block's slot, printed by the same `app_block_html` the Liquid render hook calls (nothing for
  a block that is not an app block).
- `{% content_for 'blocks' %}` / `'block', id: …` (custom-section, product-tabs) →
  `{{ shopify_content_for("blocks", [[name, value], ...]) }}`: the Liquid tag itself runs on the
  page's hooks with the section's own object (`__koomerce_section`), so theme blocks, which stay
  Liquid files, draw exactly as on the Liquid path (`PageRender::render_liquid_fragment`).
- footer: it renders `social-links` without `size`, and the snippet's `size | default: 20` reads
  the page globals' key count in Liquid (`Context::lookup_root`). The converted include passes
  `size=shopify_globals_size()`, the same number. The theme is not changed.

Every converted file's front matter now parses with no problems: the format accepts Shopify's
setting types (`color_scheme`, `url`, `font_picker`, `product_list`, `inline_richtext`, …, see
`docs/theme-format.md`), and `@app` blocks are kept as a `# shopify: {"type":"@app"}` note.

## What the engine has for converted files (`src/jinja/shopify.rs`)

The check runs on the real engine, nothing added on the side:

1. Values print as Liquid prints them: `true`/`false`, nothing for nil (also through `| safe`).
2. `split` like Liquid: trailing empty items dropped, `"" | split(",")` is empty.
3. `shopify_form(kind, object, attrs…)` called with `{% call(form) %}`, like Liquid's `{% form %}`.
4. The CSP nonce after every `<script` of a `.section` / `.part` (`script_nonce()`), written when
   the theme is built, as `nonce_theme_scripts` does for Liquid.
5. `shopify_paginate`, `html_escape`, `replace` with Liquid's meaning (plain-text arguments, safe
   text stays safe), and `globals.x` (the page's value of a global).
6. Converted sections read `{{ closest.product }}` settings like the Liquid path
   (`PageRender::section_object_filled`).

## The background job (built; not switched on)

```
storefront-rs convert-theme <store-id> <theme-id> --write              # the job
storefront-rs convert-theme <store-id> <theme-id> --rollback <section> # one section back to Liquid
worker-rs theme-convert <store-id> <theme-id>                          # the same, through worker-rs
```

`src/theme_convert/job.rs`:

1. **Read**, in one read-only store transaction: the theme's version (`theme_import.updated_at`),
   the sections rolled back before, and the conversion + check above.
2. **Write**, in one transaction: lock the `theme_import` row. If the version moved (the merchant
   saved or re-imported meanwhile) nothing is written; the next job runs on the new files. Else
   upsert `sections/<kind>.section` for every section that passed and `parts/<name>.part` for the
   parts they use, as `theme_file` rows of the same theme. The `.liquid` files stay.
3. **Report**: `config/koomerce-convert.json` in the theme: the full report, the files the job
   wrote with their checksums, rolled-back sections, files kept because someone edited them.
4. `theme_import.updated_at` moves when anything changed, so the storefront reloads the theme and
   draws those sections with the section engine (`jinja::render::draw` takes over as soon as a
   `.section` row exists).

Rules: a file the job wrote that someone edited since (checksum not the one in the report) is
never overwritten or deleted. A converted section that no longer passes loses its `.section` row,
so its Liquid file draws again. **Rollback** deletes one section's `.section` row and remembers
it in the report; later runs leave that section on Liquid.

**worker-rs** (`apps/worker-rs/src/jobs/theme_convert.rs`): queue `{themes}-convert`, job
`theme.convert`, data `{ storeId, themeId }`, one theme at a time, 10-minute timeout. It runs the
storefront-rs command above (`STOREFRONT_RS_BIN`) because the converter renders with
storefront-rs's engines. Consumed only when `theme-convert` is in `RUST_WORKER_JOBS`.

Tested on a copy of the local database (created and dropped for the test; the real one was only
read): `CONVERT_JOB_TEST_DB=postgres://app:app@localhost:5432/<copy with _test in its name>
cargo test --bin storefront-rs job_on_test_copy`. Glide: 156 files written (103 sections, 53
parts), a second run writes nothing, a plan from an old version writes nothing, an edited file is
kept, a section that stops passing is removed, a rolled-back section stays Liquid. The worker-rs
command did the same on the Live copy theme.

**Who adds jobs**: `queueThemeConvert` (packages/core `theme/convert-job.ts`) after a Shopify
theme import (`themes.import`) and after Edit code Publish (`themeCode.publish`, `publishAll`):
`jobId = themeId`, 10-minute delay (a burst of publishes runs once), our own themes skipped,
never fails the request. The admin's queue is `themeConvertQueue` (packages/queue).

**Storefront reload**: the store-changes listener (`main.rs`) drops a store's compiled sections at
once on a hard change (`jinja::theme::invalidate_store`; a theme publish or the job's version bump
is one), and all of them when the listener reconnects. Versions already kept pages right; this
frees the memory immediately.

**Hot filters**: bridged Liquid filters are looked up once when the environment is built;
`html_escape` runs in place. `jinja::shopify::tests::hot_filters_bench` (release, `--ignored`):
`money` + `escape` 2.11 → 1.64 µs per item. The editor-bench page is slower in MiniJinja than in
Liquid on 25 Dec because the Liquid engine got 2.2× faster; see
`docs/handoff/changes/2026-12-25-minijinja-speed.md` for the A/B, where the time goes and the fixes.

**Not done yet** (each needs the owner):

- The worker image must carry the `storefront-rs` binary (or the job must move into a process
  that has both); no Dockerfile was changed.
- The editor does not read `config/koomerce-convert.json` yet (a "converted / kept and why" list
  per section, with a Roll back button calling `--rollback`).
