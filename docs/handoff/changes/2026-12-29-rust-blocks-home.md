# Rust Blocks renderer: home and About page blocks (29 Dec)

Branch `rs-home` (from `origin/dev`, with `rs-blocks` merged in). Not pushed or merged.

## What changed

- The Home page kind on a Blocks theme now goes to the Rust Blocks renderer
  (`apps/storefront-rs/src/pages/render/mod.rs`). A page with a block Rust cannot draw still
  hands back to Next (`blocks:<Type>`), so nothing changes for shoppers until every block is ported.
- New block writers (`render/blocks/home.rs`), byte-equal with React's server HTML:
  BlocksBadge, BlocksImage, BlocksSlide (panel and film looks, video), KitHeadline, KitMosaic,
  KitTile, KitBrandTile, KitPanels, KitPanel, KitCarousel (over, below, film), KitSlideNumber,
  KitTabsHeading, KitCountdown, KitSocialPost, KitPosts, KitPostCard, KitPostText, KitStockCount,
  KitPhotos. A React `Picture` port is in the same file.
- KitSection: backdrop picture with its wash, the stage look (tall picture, media tone, shade) and
  the star canvas. KitMarquee: follow-scroll (`render/blocks/kit_section.rs`).
- `resolveData` data (`render/blocks/home_data.rs`): Tile and Brand tile collection pictures
  (`collectionPicture`), brand names (`listCollections`), newest posts (`recentVisibleArticles` +
  `orderedPosts`), in-stock counts (`collectionProductCount`), merged over the saved props before
  a block is drawn (`Content::inject`). Also the template's videos play their small copy
  (`withSmallVideos`), and image settings get their sizes on home and plain pages
  (`attachImageMedia`). A video waiting for its poster from Files hands back
  (`blocks:video-poster`).
- Later loading (`metadata.loadLater` on home and plain pages): KitCarousel and KitTabs write the
  same kept places as React for slides and tabs that hold products, then hand back
  (`blocks:later-piece`), because the piece itself comes from Next's server action
  (`loadLaterBlocksAction`), not ported. Before this, KitTabs on a plain page drew every tab.
- Page script (`render/blocks/home_script.rs`): carousel arrows, dots, autoplay and film
  controls, slide number, rolling word, countdown (India time cut-off), photo viewer, marquee
  follow-scroll, star field.

## Proof

- `tools/page_parity/gen_blocks_home.tsx` draws every top-level section of the "Waimers native
  v2" home and About templates and single-block variants with React, with the props
  `resolveData` adds (mocked) and later loading on: 108 cases in
  `render/blocks/testdata/home_cases.json`.
- `cargo test --bin storefront-rs pages::`: 132 passed. `home_blocks_match_react`: 99 cases
  byte-equal, 9 handed back:
  - home hero: `BlocksProductCard:own-product`
  - tabbed products: `BlocksProductGrid:collection` (non-closest source) and `later-piece`
  - featured carousel, featured release: `KitProduct` (product detail loader not ported)
  - reviews section, About reviews: `KitRating`, `KitReviewCards`, `KitReviewers`,
    `KitReviewWrite`, `KitReviewPhotos` (Reviews app loader not ported)
  - orbit: `KitOrbit`, `KitOrbitItem`; unboxing: `KitUnbox`, `KitUnboxBox`
- Not run: whole-page parity against a running Next (no dev servers in this job). The data
  loaders in `home_data.rs` are not checked against the local database.

## Still Next's

The home page as a whole (the blocks above) and page.about (review blocks). Next steps, in order:
the Reviews app loader and its five blocks (makes page.about Rust), then KitProduct with its
product scope (KitProductPicture, KitProductLink, BlocksProductShare, KitStockCount inside a
product), the collection source of BlocksProductGrid, Orbit and Unbox, and the later-piece
endpoint.

## Note

Plain Blocks pages now also get `attachImageMedia` sizes and later loading, as React does. A
page whose eager picture has a ThumbHash blur, or whose tabs hold products, now hands back
instead of drawing a different page.
