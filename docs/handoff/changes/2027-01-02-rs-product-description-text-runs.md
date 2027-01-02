# storefront-rs: product Description draws text runs (2 Jan 2027)

Branch `agent-desc` (from `origin/dev` 9e64fe4db). Follows
`2027-01-02-rs-product-writeup-text-runs.md` (commit 055127563).

## Why

Blocks product pages whose description has two plain text runs side by side answered with
`x-rust-fallback: skip:blocks:BlocksProductDescription:text-runs`. The rich text writer
(`own/richtext.rs`, `nodes_ssr`) already writes React's `<!-- -->` between such runs since the
write-up change; the Description kept its hand-back because it had no parity cases.

## What changed

- `apps/storefront-rs/src/pages/render/blocks/more.rs`: `description` no longer hands back on
  adjacent runs; it draws through `product_below_parts::rich` (`nodes_ssr`).
- `blocks/product_below_parts.rs`: `adjacent_text` removed (no callers left).
- New generator `apps/storefront-rs/tools/page_parity/gen_blocks_description.tsx`: the
  Description reads the product from the section's scope (`useProductScope`), so each case is a
  `BlocksMainProduct` whose content is only the Description, on a product page
  (`metadata.product`), in the `gen_blocks_sections.tsx` case shape. 26 cases in
  `blocks/testdata/description_cases.json`: adjacent runs, every format between runs, highlight,
  empty runs, escaping, links, linebreak/tab, lost nodes, bullet/number/check/nested lists,
  quote, code block, table, collapsible, headings, alignment, runs inside a link, Read more cut
  (short, long with clamp, long without), empty paragraphs, plain-text descriptions.
- `blocks/sections_tests.rs`: `description_with_text_runs_matches_react` (no hand-backs, all
  byte-equal).

## Checks

- All 26 cases byte-equal. Full `cargo test` in apps/storefront-rs: 579 passed, 0 failed,
  6 ignored.

## Not done

`KitProductFolds:richtext` and `KitProductUpi:richtext` have another cause: their copy is a
string that is either Lexical JSON (React converts it with `packages/blocks/src/lexical-html.ts`,
`lexicalToHtml`, not ported) or HTML the Rust sanitiser is unsure of (`sanitize::richtext_html`
returns None). They need a `lexicalToHtml` port with its own cases, not the text-run markers.

## After release

Check a Blocks product page whose description has adjacent runs: no
`x-rust-fallback: skip:blocks:BlocksProductDescription:text-runs`.
