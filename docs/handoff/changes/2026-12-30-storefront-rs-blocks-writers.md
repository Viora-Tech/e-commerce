# storefront-rs: a Rust writer for every Blocks theme block (30 Dec)

Branch `worktree-agent-af3a6640500041fe4` (from `origin/dev` 4fccf7fc6). Nothing changes for
shoppers until `STOREFRONT_RS_PAGES` sends these pages to Rust; a page whose blocks Rust cannot
draw is still handed back to Next whole.

Before: of the 157 types in the Blocks theme pack (`blocksThemeWithPages` + `blocksKitSections`),
32 had no Rust writer, so any page using one went to Next. Now all 157 have one.

- `blocks/sections.rs` (+ `sections_script.js`): BlocksAnnouncementBar, BlocksHero,
  BlocksFeaturedProducts, BlocksCollectionList, BlocksImageWithText, BlocksFeatures,
  BlocksNewsletter, BlocksSlideshow, BlocksLogoList, BlocksTestimonials, BlocksFaq,
  BlocksRichText, BlocksVideo, BlocksMultirow, BlocksRelatedProducts, BlocksRecentlyViewed,
  BlocksSaleBanner, BlocksContactForm, KitVideo, KitPopup, KitSticky. Defaults are React's own
  `defaultProps` (`generated/blocks-defaults.json`, written by the generator). The script
  (dismiss, pop-up triggers, sticky bar, in-view video) is added only when the page has one.
- `blocks/more.rs` (+ `more_script.js`): BlocksMorePosts, BlocksPostGrid, BlocksMainNotFound,
  BlocksPredictiveSearch (suggestions from `/api/search/suggest` in the browser),
  BlocksProductDescription (Read more). Cart blocks (BlocksCartLines, CartNote, CartSummary,
  CheckoutButton, FreeShipping) and BlocksDeliveryEstimate draw nothing off their pages (as
  React); on the cart page / product page they still hand back.
- Data (`blocks/home_data.rs`): BlocksCollectionCard's collection (chosen handle, else the Nth of
  `listCollections`), drawn in `content_kit.rs` (below / overlay); BlocksProductGrid off a
  product page: related/recommended/closest = the store's first products, `recent` from the
  `recently_viewed` cookie (`parseRecentlyViewed`), `picked` handles in order; BlocksPostGrid's
  posts (`recentVisibleArticles` of the open post's blog without the post, as `toCardArticle`).
  `Content` gains `product_page` and `recent`.

Not ported (still Next): cart blocks on a cart page with lines (route hands back before any
block), the Delivery estimate on the product page (no Rust delivery checker), recently viewed on
the product page. The general (non-Blocks) Puck sections are out of scope.

Checks: `tools/page_parity/gen_blocks_sections.tsx` renders 167 cases with React's
`renderToString` over the real `createBlocksConfig`; `sections_tests.rs` draws each in Rust:
167 byte-equal, 0 handed back (React's `useId` ids and its no-server form action are normalised).
`cargo test --bin storefront-rs` 310 passed (5 ignored). Not checked against a running server.
