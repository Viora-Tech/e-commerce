# Rust Blocks renderer: reviews, Orbit, Unbox, own-product cards, later pieces (29 Dec)

Branch `rs-home2` (from `origin/dev`, with `rs-home` merged in). Not pushed or merged.

## What changed

- Reviews app blocks (`render/blocks/kit_reviews.rs`, data in `kit_reviews_data.rs`): KitRating
  (small, big, huge sizes), KitReviewCards (grid, row, and the wall), KitReviewers,
  KitReviewPhotos (the browser frame) and KitReviewWrite (button + product picker dialog). The
  data follows React's server loader: the store's rating and count from approved reviews on live
  products, and the cards from `storeWidgetReviews` (featured first, then newest; name or
  "Customer"; photos at 1280 with their srcset).
- Their browser parts (`render/blocks/reviews_script.js`, added by `home_script.rs` when one of
  these blocks is on the page): the wall's moving copies once near, the photo browser's slideshow,
  the score count-up, and the write-a-review dialog with its product search
  (`/search/suggest.json`, results go to `?write_review=1#reviews`). Structural selectors only, so
  the HTML stays byte-equal.
- KitOrbit, KitOrbitItem (products picked as React's resolveData picks them, `kit_products_data.rs`),
  KitUnbox, KitUnboxBox (`render/blocks/kit_orbit.rs`), with the unbox play script
  (`unbox_script.js`, minified from `unbox-play.ts`).
- BlocksProductGrid from a collection on home and plain pages (`content.grids`), and its `row` and
  `carousel` layouts (`card::product_line`).
- BlocksProductCard with its own product (`productHandle`): loaded in `home_data.rs`, drawn with
  that product; one not found draws nothing (as React).
- KitProduct: one whose product is not found draws nothing. KitProductPicture and KitProductLink
  outside a product draw nothing.
- Later pieces (`apps/storefront-rs/src/pages/later_piece.rs`): React asks Next's server action
  `loadLaterBlocksAction`. A page Rust drew asks its own address again with `?_later=<ids>` and
  Rust answers `{ id: html }` (same template, market and data; blocks drawn without later loading
  of their own, as `renderLaterBlocks`; at most 40 ids; `private, no-store`). Only for a page that
  came through `STOREFRONT_RS_PAGES` (`x-rs-page: 1`). Otherwise a later place still hands back
  (`blocks:later-piece`). The same URL is forwarded by the proxy's page rule, so **no
  `proxy.ts` change** was needed. The page script fills each group's places when it nears the
  screen or is touched, with "This part did not load." and Try again on failure.
- Card pictures write `srcSet` (React's spelling) instead of `srcset`.

## Proof

- `tools/page_parity/gen_blocks_home.tsx` (run in wt-spa): 166 cases, 165 byte-equal, 1 handed
  back (`carousel-later-products`: a test grid with no card). Every "Waimers native v2" home and
  About section is equal. The test also draws the cases that hand back `later-piece` in Rust-pieces
  mode and checks they are the same HTML. `home-piece-*` cases check a later piece's HTML.
- `cargo test --bin storefront-rs`: 303 passed, 5 ignored.

## Still Next's / not done

- **The home page still hands back on live**: its 7 KitProduct blocks name real products
  (`blocks:KitProduct:product`). A found product needs the product page scope inside the block
  (title, price, gallery, variant picker, buy buttons, share, each with its own script, several on
  one page). Not ported. The test cases give KitProduct `resolved: null`, so the "equal" home
  sections prove the rest of each section, not the product blocks.
- BlocksProductShare and Stock count inside a product: not ported (they only appear inside
  KitProduct).
- page.about should now be fully Rust; not checked against a running server (no dev servers in
  this job).
- Scripts of blocks inside a later piece (for example a carousel inside a later tab) are not
  started after the piece is put in.
- A `?_later=` request that Rust hands back is answered by Next's React page (HTML); the page
  script then shows the failure state.
- `?_later=` requests are counted by the proxy's `noteVisit` like page views (cache warming only).
