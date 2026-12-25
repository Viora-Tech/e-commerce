# Every section converts; faster filter calls (25 Dec 2026, rust-move)

## Conversion: 112 / 112 on all three local themes

| Theme | Sections | Parts | Cases compared |
|---|---|---|---|
| Glide (imported) | 112 / 112 | 61 / 61 | 1,681, all byte-equal |
| Waimers native v2 | 112 / 112 | 71 / 71 | 1,658, all byte-equal |
| Live copy (Zero Drift) | 112 / 112 | 71 / 71 | 1,681, all byte-equal |

These were the last 6 sections:

- `{% render block %}` (apps, product-reviews, reviews) → `{{ shopify_app_block(block) }}`,
  printed by the same `app_block_html` that the Liquid render hook calls.
- `{% content_for 'blocks' %}` (custom-section, product-tabs) → `{{ shopify_content_for(...) }}`.
  The Liquid tag itself runs on the page's hooks with the section's own object, so theme blocks
  (still Liquid files) draw as before. New: `PageRender::render_liquid_fragment`.
- footer: a `render`ed snippet's bare `size` gets `size=shopify_globals_size()`, the page
  globals' key count that Liquid reads there. No theme edit.

## Speed changes (same bytes)

- Each section render keeps one Liquid context for all of its borrowed filter calls. Before, a
  new context was built on every call.
- Filters and `t()` find the render through a thread-local, not a variable lookup.
- Blocks of converted sections are read on demand. Before, a map was built for every block.
- Methods on Liquid objects (`image.size(600)`, `.first(8)`) are answered without MiniJinja
  first building an "unknown method" error.
- List items in a `for` loop are read by position directly.

## Speed result: target not met

On the editor-bench warm page, release build, the machine was busy and the numbers swing:

- The converted path (bench page) runs at about 0.75–0.8× Liquid.
- The own-theme path runs at about 1.0×.

This round's changes moved neither path measurably. The gap is spread over every operation:

| Operation ×12 (quiet run) | Liquid | MiniJinja |
|---|---|---|
| empty loop | 3.5 µs | 5.0 µs |
| 5 property reads | 7.3 µs | 9.5 µs |
| `image.size` | 10.0 µs | 12.0 µs |
| `money` | 8.5 µs | 9.6 µs |
| `t` | 5.1 µs | 6.1 µs |

There is no single hot spot left. The cost is MiniJinja's own interpreter plus wrapping Liquid
values on every read. Reaching parity would need deeper work: Liquid values the VM reads
without wrapping, or caching wrapped children.

## Checks

- `cargo test --release -- jinja theme_convert liquid::`: 92 passed, including the new
  `app_blocks_and_content_for` and the editor-bench byte-equal test.
- The 3-theme conversion check above: a read-only run against the local DB.
