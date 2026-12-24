# editor-bench: Liquid vs MiniJinja, same page, timed

A tiny theme editor (24 Dec 2026, branch `rust-move`) for one decision: should our own themes be
written in **Liquid** (what imported Shopify themes use, rendered by our Rust engine in
`apps/storefront-rs/src/liquid`) or in **MiniJinja** (a Jinja template engine for Rust)?

It is a measuring tool, not the real editor. Nothing here is used by the shop.

## Run it

```sh
cd apps/editor-bench
cargo run --release              # editor on http://localhost:4700  (/liquid and /jinja)
cargo run --release -- bench     # the results table (1000 renders per test; `bench 3000` for more)
cargo run --release -- check     # every setting varied, both outputs compared byte for byte
cargo run --release -- html      # writes page.liquid.html and page.jinja.html and diffs them
```

On the owner's PC: `cargo build --release -j 2` with `CARGO_TARGET_DIR` outside the repo. The
binary needs no database: the 12 products and 6 collections are a JSON fixture
(`data/fixture.json`) exported read-only from the local DB (Waimers store).

## The editor

- Tabs **Liquid** / **MiniJinja** at the top (or open `/liquid` or `/jinja`). Switching keeps your
  changes: both modes edit the same page.
- Left: the sections (click to select, ↑ ↓ to reorder, ● to hide), then the selected section's
  settings (text, number, colour, select, tick box, plus its blocks), then "Section code" with the
  file as written in that language.
- Centre: the live preview. A setting change sends the page to the server, which re-renders only
  that section and swaps it in the preview (what a real editor does). Reorder and hide re-render
  the whole page.
- Top bar after every change: **server render** time of the chosen engine, **round trip**
  (browser → server → browser), **HTML** size, the **other engine's** time for the same change,
  and **✓ outputs match** when both engines gave byte-equal HTML.
- **Benchmark**: runs the table below on the server and shows it.

The UI is plain HTML + vanilla JS (`static/`), the same for both modes, so it costs the same.

## What is measured

| Test | What it means |
|---|---|
| setup | A new engine with its helpers and the shared data; nothing parsed yet |
| cold | setup + parse every template + render the whole page (a cache miss) |
| warm | Templates already parsed; render the whole page (a normal page view) |
| one section | Templates already parsed; render only the product grid (12 cards), what the editor does on one setting change |
| memory kept | Heap a ready engine holds (templates parsed, snippets cached) |
| peak while rendering | Highest extra heap during 50 warm page renders |
| allocations | Heap allocations per warm page render |

Times are the median of N runs (p95 in brackets) after uncounted warm-up runs, release build,
one thread. Memory comes from a counting allocator (`src/alloc.rs`) that costs both the same.

## Results on this PC (24 Dec 2026)

Windows 11, release build, `bench 2000`, run three times while other build jobs were running on
the PC (so p95 is noisy; the medians were steady within about 10 %). The middle run:

| Test | Liquid (our Rust engine) | MiniJinja 3.1 | MiniJinja is |
|---|---|---|---|
| setup (engine + data) | 93.7 µs | 27.5 µs | 3.4× faster |
| cold (setup + parse + render page) | 1,041 µs | 296 µs | 3.5× faster |
| warm (render whole page) | 459 µs | 144 µs | 3.2× faster |
| one section (product grid) | 244 µs | 85 µs | 2.9× faster |
| warm pages per second, 1 core | ~2,200 | ~6,900 | |
| memory kept by a ready engine | 117 KB | 109 KB | about the same |
| peak extra memory while rendering | 37 KB | 37 KB | same |
| allocations per page render | 3,645 | 783 | 4.7× fewer |
| page HTML | 12.4 KB | 12.4 KB | byte-equal |

All three runs: warm 2.9–3.2×, one section 2.75–2.9×, cold 3.5–3.9× in MiniJinja's favour.
`check`: 122 of 122 setting variations give byte-equal HTML.

**Reading it.** Both are fast enough for an editor: a one-setting change costs 0.1–0.25 ms on the
server, and the round trip (~3–10 ms on localhost) is mostly the browser. For the storefront the
gap matters more: MiniJinja renders this page about 3× faster on the same core, with ~4.7× fewer
allocations. Part of the Liquid cost is how our engine is built to match LiquidJS exactly
(JavaScript value rules, a clock check before every node for the render time limit, many small
string copies), so some of the gap could be won back by tuning that engine; it will not reach
MiniJinja's compiled-bytecode design without a rewrite.

## Fairness

- **Same data**: one fixture, loaded once into each engine's own value type (Liquid `Value`,
  MiniJinja `Value`). Section settings arrive as JSON and are converted on every render in both.
- **Same output**: every render in the editor and the benchmark is compared byte for byte;
  `check` varies every setting (each option, ticks flipped, number ends, text with `& < > " '`,
  `/`, `七殺`, blank, new lines) and hides each section.
- **Same filter work**: MiniJinja's `money`, `t(...)`, `image.size(...)`, `url_encode` and
  `lines_to_br` call the very same Rust functions as our Liquid filters
  (`shopify_money::money`, `translate`, `image_url`, `encode_uri_component`, `replace_newlines`).
  The difference measured is the template engine, not the helpers.
- **Same machine, release build, warm-up rounds, one thread**, run back to back.
- **Our Liquid engine unchanged**: `src/main.rs` compiles `apps/storefront-rs/src/liquid` (plus
  `pages/data` and `rich.rs`, which it needs) straight from those files with `#[path]`. Same code,
  same release profile as the storefront. Nothing in `storefront-rs` was changed.
- **MiniJinja** 3.1.0 with the `serde` feature only (no `speedups`, which would add more crates).

### Liquid features with no MiniJinja twin, and how they were matched

| Liquid | MiniJinja here |
|---|---|
| `section.settings.heading` | `heading` (settings are top-level variables) |
| `{%- tag %}` whitespace dashes | `trim_blocks` + `lstrip_blocks`: a line with only a tag leaves nothing |
| `\| escape` by hand | autoescape on; the escaping writes the same characters as Liquid (`&#34;` `&#39;`), not MiniJinja's default, which also writes `/` as `&#x2f;` |
| `{% render 'product-card', product: product %}` (new scope) | `{% include "product-card" %}` (sees the loop's `product`, `loop.index`) |
| `for ... limit: n` | `products[:limit]` |
| `forloop.index` | `loop.index` |
| `\| default: shop.name` (blank counts) | `logo_text or shop.name` |
| `x != blank` (an empty string is true in Liquid) | `{% if x %}` (an empty string is false in Jinja) |
| `\| minus \| times \| divided_by \| round` | `((a - b) * 100 / a) \| round \| int` |
| `\| upcase`, `\| strip`, `\| split: ','` | `\| upper`, `\| trim`, `\| split(",")` |
| `\| newline_to_br` | `lines_to_br` (our filter: escape, then `<br />`) |
| `'key' \| t` | `t("key")` |
| `\| image_url: width: 600` | `image.size(600)` (images are objects) |
| `{% schema %}` JSON + `{% stylesheet %}` | front matter at the top + `<style>` at the bottom |

Small differences that remain: the Liquid card snippet has to start with a new line (and end
without one) to line up with the MiniJinja version; colours and select values are printed
without `| escape` in Liquid (as Shopify themes do) and escaped in MiniJinja, which only differs
if someone types HTML into a colour field.

## One section in both layouts

Liquid, Shopify layout (`themes/liquid/sections/hero.liquid`, settings in the JSON at the end):

```liquid
<section class="hero hero--{{ section.settings.height }}" style="--overlay:{{ section.settings.overlay_color }};--overlay-opacity:{{ section.settings.overlay_opacity }}%">
  {%- if section.settings.image != blank %}
  <img class="hero-img" src="{{ section.settings.image | image_url: width: 1600 | escape }}" alt="{{ section.settings.heading | escape }}" width="1600" height="900" loading="eager">
  {%- endif %}
  <div class="hero-inner hero-inner--{{ section.settings.align }}">
    {%- if section.settings.subheading != blank %}
    <p class="hero-kicker">{{ section.settings.subheading | escape }}</p>
    {%- endif %}
    <h1 class="hero-title" style="color:{{ section.settings.text_color }}">{{ section.settings.heading | escape }}</h1>
    {%- if section.settings.show_button and section.settings.button_label != blank %}
    <a class="btn" href="{{ section.settings.button_link | escape }}">{{ section.settings.button_label | escape }}</a>
    {%- endif %}
  </div>
</section>

{% stylesheet %} ... {% endstylesheet %}

{% schema %}
{
  "name": "Hero banner",
  "settings": [
    { "id": "heading", "type": "text", "label": "Heading", "default": "Glass pads, tuned for aim" },
    { "id": "height", "type": "select", "label": "Height", "default": "large", "options": [
      { "value": "small", "label": "small" }, { "value": "medium", "label": "medium" }, { "value": "large", "label": "large" } ] },
    { "id": "overlay_opacity", "type": "range", "label": "Overlay opacity %", "default": 35, "min": 0, "max": 100 },
    ... 8 more settings, one line of JSON each
  ]
}
{% endschema %}
```

MiniJinja, our one-file layout (`themes/jinja/sections/hero.section`):

```jinja
---
name: Hero banner
settings:
  heading: text = "Glass pads, tuned for aim"
  subheading: text = "New: Yuki Aim x Demon1"  # Small text above
  image: image = "https://cdn.shopify.com/s/files/1/0676/0824/8486/files/glass-hero-2.webp?v=1764025068"
  button_label: text = "Shop glass pads"
  button_link: link = "/collections/glasspads"
  show_button: checkbox = true
  height: select(small, medium, large) = large
  align: select(left, center, right) = left  # Text position
  text_color: color = "#ffffff"  # Heading colour
  overlay_color: color = "#000000"  # Overlay colour
  overlay_opacity: number(0..100) = 35  # Overlay opacity %
---
<section class="hero hero--{{ height }}" style="--overlay:{{ overlay_color }};--overlay-opacity:{{ overlay_opacity }}%">
  {% if image %}
  <img class="hero-img" src="{{ image.size(1600) }}" alt="{{ heading }}" width="1600" height="900" loading="eager">
  {% endif %}
  <div class="hero-inner hero-inner--{{ align }}">
    {% if subheading %}
    <p class="hero-kicker">{{ subheading }}</p>
    {% endif %}
    <h1 class="hero-title" style="color:{{ text_color }}">{{ heading }}</h1>
    {% if show_button and button_label %}
    <a class="btn" href="{{ button_link }}">{{ button_label }}</a>
    {% endif %}
  </div>
</section>

<style>
.hero { position: relative; display: flex; ... }
</style>
```

### The front matter

`name: <shown in the editor>`, then:

- `settings:` one line each: `id: kind = default  # label`. Kinds: `text`, `textarea`, `link`,
  `image`, `color`, `checkbox`, `number`, `number(min..max)`, `select(a, b, c)`. The label is
  optional (else it is made from the id: `show_button` → "Show button"). Strings are written in
  double quotes like JSON (`\n` for a new line).
- `blocks:` one line per block type: `type: field: kind, field: kind  # label`.
- `presets:` the blocks a new section starts with: `- type: field = value, field = value`.

The host (`src/theme.rs`) reads it, checks that the Liquid and MiniJinja copies offer the same
settings and defaults (it refuses to start if not), and passes the settings to the template as
top-level variables.

## Files

- `themes/liquid/` Shopify layout: `sections/*.liquid`, `snippets/product-card.liquid`
- `themes/jinja/` our layout: `sections/*.section`, `snippets/product-card.snippet`
- `themes/page.json` the section order; `themes/locale.json` the words for `t`
- `data/fixture.json` 12 products and 6 collections from the local DB
- `src/liq.rs`, `src/jin.rs` the two engines; `src/bench.rs` the tests; `src/server.rs` the editor
  server; `src/theme.rs` file reading and front matter; `src/alloc.rs` memory counting
- `static/` the editor page
