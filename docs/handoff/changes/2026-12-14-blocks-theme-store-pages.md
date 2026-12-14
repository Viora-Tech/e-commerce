# Blocks theme: card blocks, store pages and content sections

Follows `2026-12-13-blocks-theme-footer.md`. Owner's ask: "create more sections or components for
e-commerce, complete all the things". Everything is groups plus small blocks on the Blocks tokens,
editable in Layers, Shopify Horizon's way. Commits on `dev` (nothing saved or published in the
Blocks theme; all test edits undone):

| Commit | What |
| --- | --- |
| 236ef8533 | Product card as a tree of card blocks |
| c061a14d6 | Product page ("Product information") as groups and blocks |
| f82343aa3 | Blocks themes open the product template as Blocks; live product preview |
| a0e9a968d | Collection page as groups and blocks |
| 1ddff9393 | Cart page as groups and blocks |
| cec4e3548 | Search page, Predictive search, picker groups, preview wait |
| 585bbac5b | Content and marketing sections |

## 1. Product card (`sections/blocks-theme-card.tsx`, `-card-tree.ts`, `components/blocks-theme/blocks-card-*`)

- Product card is a container (picture shape Square/Portrait/Landscape/Tall, corners Theme/Square/
  Round, details Below/Over picture) whose blocks read its product from a client context
  (`blocks-card-scope.ts`): Card image (second picture on hover, zoom, or scrub with the pointer),
  Card title (the card's link, stretched over the card; brand optional), Card price (sale +
  compare at, shared `Price`), Card rating (hidden without reviews), Card badge (Sale or sold out /
  Sale / Sold out / New after N days / Custom; on the picture or in line), Card swatches (colour
  option values as dots, named colours painted, others a letter), Quick add (existing
  `useStoreActions().addToCart`; "Choose options" for multi-variant). Text, Group, Heading, Button,
  Badge, Icon, Divider are allowed too. Outside a card the card blocks draw nothing (a hint in the
  editor).
- Product grid holds one Product card and repeats its tree per product (`BlocksCardProvider` per
  cell). A grid or lone card saved with the fixed card (`showBadge` / `showVendor` keys) is moved
  to the tree in `resolveData` with stable ids (`<gridId>-card-image` …), so saved pages draw the
  same and the editor saves the tree with the page.
- `CardProduct` gained optional `createdAt` and `swatches`; the storefront card loaders
  (`catalog.ts`, `collections.ts`, new `card-swatches.ts`) fill them. The admin editor's loader
  does not, so swatches and New badges show only on the store and in previews.
- Card images use the first two product pictures (the loaders' existing `position < 2`), so scrub
  steps through two.

## 2. Product page (`sections/blocks-theme-product.tsx`, `blocks-pdp-*`, `blocks-product-provider.tsx`)

- "Product information": Media group [Product gallery] beside Details group [Product title,
  Product rating, Product price, Variant picker, Stock note, Buy buttons, Delivery estimate,
  Description, kit Accordion rows Shipping/Returns/Care, Share]; stacks on a phone. The section
  holds the picked variant, quantity and picture for every block inside (fires `variant:changed`).
- Gallery: scroll-snap row (phone swipe), dots on a phone, thumbnails on a computer, click to zoom
  (`<dialog>`), stacked two-column layout option. Variant picker: buttons, dropdown or colour
  swatches (`blocks-pdp-variant-match.ts`, tested). Buy buttons call the route's existing
  `addLineAction` and `buyNowAction` (`productActions.buyNow` is new on the product route); sold
  out / coming soon / not sold here / pre-order labels. Delivery estimate wraps the existing
  `DeliveryCheckerBlock` (`appBlockContext.deliveryChecker`). Rating reads the new
  `appBlockContext.rating` (the same figure the older buy box shows). Notify me and the EMI line are
  not in the Blocks buy box yet.

## 3 to 5. Collection, cart and search pages

- Data: the routes build plain data from their existing loaders: `metadata.browseView`
  (`apps/storefront/src/lib/blocks-browse-view.ts`, collection and search) and
  `metadata.cartView` (`blocks-cart-view.ts`, loaded only when the template draws the Blocks Cart
  page, so the live Waimers cart does no extra queries) with `cartActions.setQuantity` (the
  existing `setQuantityAction`). A section redrawn alone in the editor that reads either fetches the
  whole page (`editorSectionMetadata` `pageOnly`).
- Collection page (`blocks-theme-browse.tsx`): Collection banner, Toolbar [Product count, Sort],
  Listing [Filters (sidebar on a computer, Filter button + bottom sheet on a phone; GET form, a tick
  applies, prices on Apply), Results [Active filters, Results grid (the card tree), Empty state,
  Pagination (numbers, or a Load more button that opens the next page)]].
- Cart page (`blocks-theme-cart.tsx`): Cart title, Cart contents (shown while the cart has items)
  [Lines (Cart lines with stepper and Remove, Cart note), Summary (Free shipping bar when a threshold
  exists, Cart totals, Checkout button to `/checkout/start` with payment methods)], Empty state. The
  note uses the Cart drawer's existing localStorage key, which checkout already turns into the order
  note. No cart drawer was created or published.
- Search page (`blocks-theme-search.tsx`): Search group [Heading, Search box] then the same listing
  blocks. Predictive search is a block for header groups on the existing `/api/search/suggest`.
- Blocks themes open product, collection, cart and search as these trees
  (`core/theme/blocks-theme-pages.ts`, fixed ids) when they have no stored row, or when the row only
  holds the plain code default an editor draft wrote (`loadTemplate`; DB test in
  `templates.test.ts`). Other themes and merchant-saved templates are unchanged.

## 6. Content sections (`sections/blocks-theme-content.tsx`)

Slideshow (kit Carousel of new Slide groups), Logo list, Testimonials, FAQ, Rich text, Video,
Multirow, Related products and Recently viewed (Product grid `source`: `related` uses the page
product's collection minus itself; `recent` reads the recently-viewed cookie through a new
`loadRecentlyViewed` loader), Sale banner (kit Countdown, accent tone), Contact form (kit Form).

## Editor

- Every new type has a label, Layers glyph (Hugeicons, unique per type), Add panel description and
  colour keys. Page sections lead their picker groups; new groups "Collection page", "Cart",
  "Search" (Hindi too) open first on those templates. A group that passes 8 with its leads spills
  the rest into "More" (`pickerGroups`).
- `PACK_REPLACES` (Blocks pack) also hides RichText, Testimonials, Faq, LogoList, Video,
  RelatedProducts, RecentlyViewed, SaleCountdown.
- Add panel previews: a sample product, listing and cart (`samplePreviewMetadata`); previews wait
  2.5 s (was 0.8 s) before falling back to the sketch.
- Fixed on the way: the pre-existing glyph-uniqueness test failure (Newsletter shared "send");
  base.css's unlayered `h1-h6` and `button` rules beat Tailwind utilities, so card / page titles and
  storefront buttons mark their sizes, borders and fills `!important`.

## Not done / follow-ups

- Hosted Blocks theme previews 404 locally for some products (ATK 68 V3, Dysphoria Rynn); preview
  ATK A9 NB or another product that loads.
- Quick add, Buy buttons and cart lines were checked by markup tests and in the editor (where they
  are inert), not by adding to a real cart.
- Blocks buy box: no Notify me, EMI line, launch countdown or pre-order deposit split yet.
- Card scrub only has two pictures (the card loaders send two).
- "Load more" opens the next page rather than appending.
- The admin editor's product loader sends no swatches / createdAt.
- `sections/blocks-theme-content.tsx` (355 lines) and `blocks-theme-product.tsx` (334) are over the
  300-line soft cap.

Tests: blocks `blocks-theme-store` (+4), `blocks-theme-product` (4), `blocks-theme-browse` (5),
`blocks-theme-cart` (3), `blocks-theme-content` (3), `theme-packs` (updated); admin
`blocks-theme-defaults` (+1 page templates), `customize-section-kinds` (timeout 30 s); core
`templates.test.ts` (+1). Typecheck: blocks, ui, admin, storefront. Core typecheck fails only in
`src/payments/market-currency-payment.test.ts`, which this work did not touch.
