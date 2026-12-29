# Rust draws the Blocks theme's collection page (phase 1, 28 Dec, nothing live)

The live shop's theme is a native Blocks theme (a Puck tree of groups and blocks). Until now the
Rust page renderer handed every page of such a theme back with `not-imported`. Now
`apps/storefront-rs/src/pages/render/blocks/` walks the tree the way `renderBlock`
(`packages/blocks/src/slots.tsx`) does: it fills in each block's `defaultProps`, leaves out
hidden blocks, puts the `leafBox` box around leaf blocks and applies `_showOn`. Any block type
it cannot draw sends the page back with `blocks:<Type>`, and Next keeps drawing it.

- Detection: the theme's own packs hold `blocks` (`isBlocksTheme`). This check runs before the
  imported-theme path, because a Blocks theme converted from Shopify still carries the Liquid
  files.
- Ported, with the same HTML as React:
  - Layout: `BlocksGroup` (surface, glow, show on, link, phone padding and gap), `BlocksMainCollection` (the section frame), `KitColumns`, `KitProductTrail`, `BlocksHeading`, `BlocksText`, `BlocksButton`, `BlocksGrid`, `BlocksEmptyState`.
  - Product card: `BlocksProductCard`, `BlocksCardImage`, `BlocksCardBadge`, `BlocksCardWishlist`, `BlocksCardTitle`, `BlocksCardRating`, `BlocksCardPrice`, `BlocksCardQuickAdd`, `BlocksCardSwatches`, plus the card data (`card_data.rs` ports `listCardProducts`, including `picturesWanted`: the cards are loaded again when the Card image shows more pictures).
  - Listing: `BlocksCollectionBanner`, `BlocksProductCount`, `BlocksSortSelect`, `BlocksFacetFilters` (sidebar, bar, drawer), `BlocksActiveFilters`, `BlocksResultsGrid`, `BlocksPagination`. Their data comes from `browse.rs` `load`, which ports `loadCollectionView` + `blocksBrowseView` and reuses the plain collection page's listing code.
- Interactive parts: React puts no hooks in this markup. A small plain script (`browse::script`)
  binds by `data-slot`: filter ticks and Apply go to the clean address, the drawer opens with
  `showModal`, the sort select and menu work. Its syntax has been checked; it has not been tried
  in a browser.
- Still handed back: the header and footer blocks (`BlocksHeader`, `BlocksFooter`, `KitSection`,
  `MobileDock`, `SignupPopup`, `CookieBanner` and everything inside them), so **no live page is
  drawn by Rust yet**. Also handed back:
  - every page kind other than collection (`blocks:page:<kind>`);
  - `BlocksCollectionCard`;
  - group colour schemes, section custom CSS or background pictures;
  - a banner description or image;
  - swatch filters;
  - a card with its own product;
  - a template with no stored row;
  - markets with their own prices;
  - `?view=`.
- App embeds: with the Quantity breaks or EMI embed on, the page is still handed back
  (`app-embed`) before the Blocks path runs. On Blocks themes these embeds are React too.
- Document: phase 1 writes only a bare document around the drawn groups. The theme's head,
  tokens and stylesheet come with the header/footer work.
- Check: `python apps/storefront-rs/tools/page_parity/own_pages.py --blocks --out <dir>`. Run it
  with Next on 3100 and Rust on 4620 started with `RS_PAGES_FORCE=1 RS_ALLOW_UNSIGNED=1`. For
  the run, the script makes "Waimers native v2" the live theme in the local database, then puts
  every row back exactly. Result: **12/12 main sections equal**, byte for byte as well as in the
  canonical form (4 collections, `all`, pages 2 and 3, sort, in stock, price range, filters
  leaving nothing, filter + sort + page). 2/2 hand-backs as expected (past the last page, `?view=`).
  Unit tests: `cargo test pages::render::blocks`, 28 pass.
