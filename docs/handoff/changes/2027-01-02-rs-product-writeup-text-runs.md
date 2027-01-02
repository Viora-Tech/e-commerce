# storefront-rs: product write-up draws text runs (2 Jan 2027)

Branch `agent-textruns` (from `origin/dev` 444070c7b).

## Why

Live product pages such as /products/jinsoku-edgeless-speed-mousepad answered with
`x-rust-fallback: skip:blocks:KitProductWriteUp:text-runs`: when a description has two plain
text runs side by side, React's `renderToString` writes `<!-- -->` between them, and Rust's rich
text writer did not, so the write-up handed the page back to Next.

## What changed

- `apps/storefront-rs/src/pages/render/own/richtext.rs`: the writer now knows whether each node
  starts / ends with a bare text run (plain `text`, a `text` with only unknown format bits such as
  Lexical's highlight 128, an untyped `code-highlight`; `root` passes its children's through).
  `nodes_ssr` joins siblings the way React's server render does: `<!-- -->` between two bare runs
  that meet, empty runs and nodes that draw nothing skipped, any element resets it. The plain
  `block_html` (renderToStaticMarkup, used by policy pages and the article body) is unchanged.
- `blocks/product_below_parts.rs`: `rich` uses `nodes_ssr`; the `KitProductWriteUp:text-runs`
  hand-back is gone. `BlocksProductDescription:text-runs` still hands back (its React part reads
  the product from the section's context; no parity cases yet).

## Checks

- New generator `apps/storefront-rs/tools/page_parity/gen_blocks_write_up.tsx` renders
  `KitProductWriteUp` through `renderBlock` over the real blocks config: 23 cases in
  `blocks/testdata/product_write_up_cases.json` (adjacent runs, every format between runs,
  highlight, empty runs, escaping, links, linebreak/tab, lost nodes, lists, checklists, nested
  lists, quote, code block, table, collapsible, heading parts, bold-title rows + In the box, plain
  text description, alignment).
- `write_up_with_text_runs_matches_react`: all 23 byte-equal. Full `cargo test`: 571 passed,
  0 failed, 6 ignored.

## After release

Product pages whose only hand-back was the write-up draw in Rust. Check the live header on
/products/jinsoku-edgeless-speed-mousepad: no `x-rust-fallback`, or another reason if the page
has a second one.
