# storefront-rs: last Blocks theme hand-backs on home, Hall of fame and product page (30 Dec)

Branch `storefront-rs-home-blocks` (from `origin/dev` bfb1c846a). Not pushed or merged. Nothing
changes for shoppers until `STOREFRONT_RS_PAGES` sends these pages to Rust.

## What was really left

The brief listed about 31 home block types (carousel, slides, panels, posts, reviews, countdown,
stock chips, KitProduct ...). That list was old: the 29 Dec `rs-home`, `rs-home2` and `rs-home3`
work already ported all of them, byte-equal. To get the true list, a new ignored test
(`blocks/scan_tests.rs`) draws every top-level section of the "Waimers native v2" templates (read
from the local database) and prints what still hands back. Before this branch it showed one
real gap on the theme's own templates: the Hall of fame page's numbered product grid
(`blocks:BlocksProductGrid:setting`). Top-level `LiquidSection`s (guide quiz, software, tracking,
wishlist, product spec groups) are not gaps: the route draws them with the Liquid engine. Every
other line is data a loader brings in the real route (`not-loaded`, `own-product`) or the
header/footer data the test does not load.

## Ported (each byte-equal with React's server HTML)

- **Product grid settings** (`card.rs` `product_grid_with`, `product_below_parts.rs`): `numbered`
  ("No. 01" plaques), `rowGap`, `evenRows`, read the way the block passes them (`rowGap ||
  undefined`, `=== true`); `wideColumns` is ignored, as React does. The Hall of fame page now
  draws in Rust. 16 cases (`gen_blocks_grid.tsx`, `grid_tests.rs`), all equal.
- **Inside a kit Product block** (`product_kit.rs`): `KitProductStock` (stock bar), `KitProductTrust`
  (tiles), `KitProductFolds` (written rows), `KitProductEmi` and `KitProductUpi` (draw nothing:
  the block's scope has no `selling`), `KitProductSpecs` off a product page (nothing: it reads the
  page's fields). The stock bar and tiles follow the picked variant (kit script parts 6 and 7).
- **Trust tiles and folds with no product** (`product.rs`, `product_parts.rs` `trust_alone`,
  `folds_alone`): off a product page they draw what React draws (no dispatch promise, written rows).
- **Share on the product page** (`product.rs`, `product_script.rs`): the same links as inside a
  Product block; the product page script gives them the address and runs Copy link.
- **Product picture and link on the product page**: inside the page's section they draw for the
  page's product, and the picture follows the picked variant (product script part 9); outside a
  product scope they draw nothing, as React.
- **Image block phone picture and priority** (`home.rs` Picture port): phone `<source>`s under
  48rem and `fetchPriority="high"`.

New React cases in `home_cases.json` (regenerated from the local templates; every old case came
out the same): `kp-stock-*`, `kp-trust-*`, `trust-alone*`, `folds-alone*`, `image-phone*`,
`image-priority*`. Home cases: 210 of 212 equal, 2 handed back on purpose (below).

## Still handed back

- `BlocksImage:priority-preload`: a "load first" image drawn as a bare `<img>` (no copies, no phone
  picture). React also hoists a preload `<link>` into the head, which Rust's head does not write.
- `carousel-later-products` test case: a test grid with no card (unchanged).
- Product page looks with their own page script: the unlit gallery, the stacked gallery, pickers
  other than soft, buy buttons without `full`; `KitProductFolds` / `KitProductTrust` / spec sheet
  inside a Product block that sits on a product page; `KitProductTrail` inside a Product block.
- `KitSocialPost` with an unknown network (React's `Icon` throws there), and the odd-setting skips
  (`KitColumns:gap` not a number, `KitTimeline:text`, rich text the sanitiser empties).
- Data waits from before: `blocks:market-currency`, the cart's EMI line, the Delivery estimate.

## Checks

- `cargo test --bin storefront-rs`: 331 passed, 6 ignored (the scan test is one of the ignored).
- Scripts checked with `node --check` only.
- Not checked: no browser click-through of the new script parts (stock bar, tiles, picture swap,
  share links on the product page); no whole-page run against a running Next; the product page
  share/picture/link HTML is proven equal to the Product block's (which React's cases prove), not
  by a React case of the product page itself.

## Run the scan

    BLOCKS_TEMPLATES=<dir with <template>.json files> cargo test --bin storefront-rs scan_templates -- --ignored --nocapture
