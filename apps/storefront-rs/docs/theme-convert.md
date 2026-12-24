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

`tag:content_for`, `tag:<other>` (tablerow, increment, cycle, section, …),
`render-dynamic-name`, `part-reads-caller-variable:<part>:<name>` (through Liquid `include`),
`reads-scope-property` / `part-reads-scope-property` (a bare `size`/`first`/`last`: LiquidJS reads
it from the scope object), `block-setting-name` (a block setting called `type`, `id`, …),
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
| Glide (imported) — live theme | **103 / 112 (92.0%)** | 61 / 61 | 1,573, all byte-equal |
| Waimers native v2 | 103 / 112 (92.0%) | 71 / 71 | all byte-equal |
| Live copy (Zero Drift) | 103 / 112 (92.0%) | 71 / 71 | all byte-equal |

A whole theme takes about 4 seconds (debug build). The first run was 87 / 112; `paginate`,
`escape` anywhere (`html_escape`), snippets reading page globals (`globals.x`) and the engine
items below won back 16 sections.

Why the other 9 sections stay Liquid (Glide):

| Reason | Sections |
|---|---|
| `render-dynamic-name` (apps, product-reviews, reviews: `{% render block %}` app blocks) | 3 |
| `tag:content_for` (custom-section, product-tabs) | 2 |
| `blank-or-empty-value` (drops-teaser, roadmap-timeline) | 2 |
| `part-reads-scope-property:social-links:size` (footer) | 1 |
| `block-setting-name:type` (shop-the-look) | 1 |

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

## Worker job (design; not wired)

- **Trigger**: a theme import finishes (`theme_import` row written) or a theme file is saved.
  Queue `theme.convert` with `{ store, theme, version }` (version = `theme_import.updated_at`).
- **Job**: load the bundle, `convert_theme`, then the check on the store's pages (as above). For
  each section that passes, upsert `sections/<name>.section` and the parts it uses
  (`parts/<name>.part`) as `theme_file` rows of the same theme, in one transaction, only if the
  theme's version is still the one the job started from (else drop the result; a newer job runs).
  Keep the `.liquid` file. Write the report to a `theme_convert_report` row (theme, version,
  per-section status, reasons, first diff) for the editor to show.
- **Rollback**: deleting the `.section` row puts the Liquid section back on the next render
  (the engine only takes over when the `.section` exists).
- **Re-check**: when a merchant edits a converted section's settings or blocks, the next job run
  (debounced, e.g. 10 minutes) re-checks just that section with the new saved data; a failure
  removes the `.section` row and keeps the reason.
- **Limits**: one job per theme at a time, a time budget per section (the engine's render limit),
  sample at most 3 pages per template + suffix and 40 variations per section.
