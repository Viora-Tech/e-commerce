# The one-file section engine (MiniJinja)

Since 25 Dec 2026 the main theme language for Koomerce themes is the one-file section format
(`docs/theme-format.md`): one `.section` file per section, settings written at the top in plain
words, the HTML below it, its own CSS at the bottom. This folder's `src/jinja/` draws those files
with [MiniJinja](https://docs.rs/minijinja/3.1.0) inside the Rust storefront. Our Liquid engine
(`src/liquid/`) stays for uploaded Shopify themes until the converter (`src/theme_convert/`) has
turned their sections into `.section` files, and as the fallback.

## Where a theme comes from

- A theme's files live in `theme_file` like every other theme (no new table, no migration).
- A theme is a one-file theme when it has `config/theme.json` with `{"format": "section"}` or any
  `sections/*.section` file. Parts are `parts/<name>.part`, words are `locales/<lang>.json`
  (`*.default.json` first, then `en.json`), the shared stylesheet is `assets/theme.css`.
- Templates (`theme_template`) are the same as for Liquid themes: content items of type
  `LiquidSection` with `props.sectionType` = the file name without `.section`.

## Files

| File | What it does |
| --- | --- |
| `src/jinja/front_matter.rs` | Reads the settings block. A line-for-line port of `packages/theme-format/src/front-matter.ts`, same errors, same columns. |
| `src/jinja/section_file.rs` | Splits a file into settings / HTML / CSS and scopes the CSS under `.s-<file>`. Port of `section-file.ts` and `scope-css.ts`. |
| `src/jinja/env.rs` | The MiniJinja environment: syntax, escaping like Liquid, every Liquid filter by its own name, `t()`, the `blank` / `empty` / `nil` tests, fuel and recursion limits. |
| `src/jinja/values.rs` | Our Liquid values (products, collections, images, lazy drops) shown to MiniJinja without copying. |
| `src/jinja/theme.rs` | One compiled environment per theme version, kept in a small LRU (8 themes). |
| `src/jinja/store.rs` | Loads a one-file theme that has no Liquid layout from `theme_file` (LRU of 6). |
| `src/jinja/render.rs` | Draws one section for the page: its values, the wrapper, the page-head CSS. |
| `themes/sample/` | The sample theme: the spec's examples plus the editor-bench sections in the one-file format. |
| `themes/bench/` | The editor-bench theme in both forms (`.liquid` and `.section`), for the byte-equal and speed tests. |
| `tools/jinja_page/run.py` | Puts the sample theme in the LOCAL database, fetches `/` through the real page path, checks it, removes it. |

## How a page is drawn

`src/pages/render/mod.rs` keeps doing everything it did: it loads the theme, the templates, the
page data, the head, JSON-LD, islands and the document. Three small hooks were added:

1. **Loading.** If the theme has no Liquid layout, `jinja::store::load_section_bundle` loads it as
   a one-file theme. A theme with neither is still "not a theme we can draw" (hand back).
2. **Each section.** `jinja::render::draw` is asked first. If the section's type has a
   `sections/<type>.section` file it draws it; otherwise the Liquid section is drawn exactly as
   before. So mixed pages work: some sections `.section`, the rest `.liquid`.
3. **The head.** `jinja::render::page_head_for` adds `assets/theme.css` and one `<style>` with the
   scoped CSS of the section types on this page (each type once).

Wrappers: an own theme gets `<div id="section-<id>" class="s-<type>">`. A converted Shopify theme
(it still has its Liquid layout) keeps Shopify's `<section id="shopify-section-<id>"
class="shopify-section ...">` and gets ` s-<type>` added, so theme CSS and scripts keep working.

## Values a section sees

- Every setting by its own name (`{{ heading }}`), typed by the settings block: a `product`
  setting is the product, `collection` the collection (with `.products`), `menu` the menu
  (`.links`), `image` the picture, `link` an object that prints its URL and has `.label`.
  Empty pickers are false in `{% if %}`.
- `blocks`: the visible blocks, each with its settings by name, `.id`, `.type` and `.attrs`
  (prints `data-block-id="..."` for the editor).
- `section`: `id`, `type` and `settings` (for code written the Shopify way).
- The page objects the Liquid path has: `shop`, `cart`, `customer`, `product`, `collection`,
  `collections`, `linklists` (also as `menus`), `request`, `settings`, `localization`, ... They are
  the same lazy values, so a section that never reads `collections` never loads them. Reading
  `cart` or `customer` marks the page as per shopper, exactly as in Liquid.
- **Converted sections** (the `.liquid` with its `{% schema %}` is still there): settings are
  typed by the Shopify schema through the same `section_object` the Liquid path uses, so values
  are byte for byte the ones Liquid sees.

## Filters and functions

- Every Liquid filter works by its own name and runs the same Rust code as in Liquid:
  `{{ price | money }}`, `{{ img | image_url(width=600) }}`, `{{ title | handleize }}`. Named
  arguments keep their order (`preserve_order` is on), so `image_tag(width=..., class=...)` prints
  attributes in the written order.
- Jinja's own filters keep their Jinja meaning where both exist (`default`, `join`, `length`,
  `upper`, `round`, `int`, `replace`, ...). See `JINJA_FILTERS` in `env.rs`.
- A filter name also works as a method: `{{ title.upcase() }}`, `{{ price.money() }}`.
- `image.size(600)` gives the picture's URL at that width; `list.first(4)` / `list.last(4)` the
  first / last items.
- `t("key")` (also `| t`) reads the theme's words; `t("cart.count", count=3)` fills
  `{{ count }}`. A missing key prints the key. Keys ending in `_html` are not escaped.
- `lines_to_br` turns new lines into `<br />` after escaping.
- Tests: `x is blank` (nil, false, empty or only spaces), `x is empty` (empty text, list or map),
  `x is nil`.
- Output is escaped like Liquid's `escape` (`&#34;` and `&#39;`, never `&#x2f;`). Money filters,
  `json`, `richtext` / `html` settings and `t("..._html")` are not escaped again. URL filters
  are escaped like any text (`&` becomes `&amp;`, which browsers read the same), so no `| safe`
  is needed anywhere in normal code.

## Limits and errors

- Fuel 5,000,000 steps per section, recursion depth 64, the page's 6 s time budget and output cap
  as for Liquid. A runaway loop stops in well under a second.
- A section with a broken template, or that fails while drawing, prints
  `<!-- section <type> could not render: sections/<type>.section:<line>: <message> -->` and the
  rest of the page is drawn. Lines are lines of the whole file (settings block included).
- Problems in the settings block are listed per file (`SectionTheme::problems`); the section is
  still drawn with the settings that are fine.

## Cache

`theme::theme_for` keeps one compiled environment per (theme id, version); the version is the
theme's `updated_at` plus a hash of the file checksums, so a publish (new files) builds a new one
on the next request. `theme::invalidate(theme_id)` drops a theme at once (for a publish hook).

## Tests and numbers (25 Dec)

- `cargo test jinja::` — 3 parity tests read `packages/theme-format/test/fixtures/cases.json`
  (made by the TS parser: `bun test/fixtures/generate.ts`) and check the Rust port gives the same
  result for every case. 21 more tests cover filters, objects, parts, errors, fuel, the head,
  wrappers, converted sections and the sample theme.
- `bench_page_is_byte_equal_to_liquid`: the editor-bench page (6 sections, 12 product cards)
  drawn by both engines prints the same bytes section by section.
- Speed, same page, same data, release build (`cargo test --release jinja::sample_tests::bench_against_liquid -- --ignored --nocapture`):
  see the handoff note `docs/handoff/changes/2026-12-25-jinja-engine.md` for the latest numbers.
- `python tools/jinja_page/run.py --rust http://127.0.0.1:<port>`: the sample theme through the
  real page path on local data (server started with `RS_PAGES_FORCE=1 RS_ALLOW_UNSIGNED=1`).
