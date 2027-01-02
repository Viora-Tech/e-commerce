# storefront-rs: Lexical body copy drawn in Rust (2 Jan 2027)

Branch `agent-lexical` (from `origin/dev` 2e3f02c95).

## Why

Product pages handed back to Next with `skip:blocks:KitProductFolds:richtext` or
`skip:blocks:KitProductUpi:richtext` when a Folds row or the UPI sheet held copy saved by the
retired Lexical field (JSON). React turns it into HTML with `lexicalToHtml`
(`packages/blocks/src/lexical-html.ts`) and then the richtext allow-list; Rust did not have that.

## What changed

- New `apps/storefront-rs/src/pages/render/main_product/lexical.rs`: `asLexical` (string and
  object) and `lexicalToHtml`, byte for byte: B/I/U/S nesting, ToInt32 on `format`, escaping of
  `& < > "` (not `'`), headings h2-h4, quotes, lists, links through `sanitizeHref` (target
  `_blank` adds the rel), rules, code / table rows / collapsible titles as plain text, images
  through `sanitizeImageSrc` with `Math.round` sizes, YouTube as a link, unknown nodes keep their
  children. Where the TS throws (a `null` node, `children` that is not an array) it returns
  `Err`; where `JSON.parse` would read a string that serde_json refuses (lone surrogates,
  numbers past f64, very deep nesting) it answers Unsure. Both hand back.
- `main_product/sanitize.rs`: `richtext_html` converts Lexical JSON strings and runs the result
  through the existing sanitiser (`lexical_html`). Every caller gains it: Folds, UPI, product
  reviews text, `BlocksText`, timeline, product fields and main product settings (all use
  `richtextNode` / `richtextHtml` on the React side).
- `blocks/product_parts.rs`: `rich_node` also takes a Lexical document saved as an object.
- `own/richtext.rs`: `sanitize_href` and `sanitize_image_src` are `pub(crate)` for reuse.
- Still handed back: HTML the sanitiser here is unsure of (unchanged), and Lexical the TS would
  throw on.

## Checks

- `tools/page_parity/gen_lexical_html.ts` runs the real `asLexical` / `lexicalToHtml` /
  `richtextHtml` on 228 inputs (every node type, all format bits and odd formats, escaping,
  unicode, links safe and unsafe, images and sizes, YouTube ids, tables, code, collapsibles,
  malformed trees, JSON strings valid and not) into `generated/lexical-html-cases.json`.
  `lexical_html_matches_ts`: all byte-equal (208 Lexical documents; `richtextHtml` on the value
  and on documents saved as JSON strings), none unsure.
- `tools/page_parity/gen_blocks_lexical.tsx` renders `KitProductFolds` and `KitProductUpi` in a
  Main product section through `renderBlock` over the real blocks config (the `looks` fixture's
  product, UPI discount on): 43 cases (10 Lexical bodies as string and as object per block, plus
  pretty JSON, no help link, two Lexical rows) in `blocks/testdata/product_lexical_cases.json`.
  `lexical_cases_match_react`: 43 of 43 byte-equal, none handed back.
- Full `cargo test`: 582 passed, 0 failed, 6 ignored.

## After release

Product pages whose only hand-back was Lexical copy in Folds or UPI draw in Rust; check the
`x-rust-fallback` header on such a page.
