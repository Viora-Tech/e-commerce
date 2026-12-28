# Rust Blocks renderer, phase 3: the product page (28 Dec 2026)

Branch work in wt-spa; not committed. Rust (`apps/storefront-rs`) now draws whole product pages on
a Blocks theme inside an imported shell ("Waimers native v2").

## What changed
- `render/mod.rs`: Blocks pages allow `Kind::Product`. The buy box data (`main_product::load`) is
  loaded for a Blocks product page too (settings the plain writer refuses are off; the Blocks
  blocks read their own props). Blocks drawing moved after the buy box load; `Chrome::load_product`
  loads what the lower blocks need. The plain buy box markup is not written for Blocks.
- `render/document.rs`: on a Blocks page the plain buy box scripts (ISLAND, breaks, EMI, reviews)
  are left out (the Blocks scripts replace them); the share title of a Blocks product page is the
  title without ` | <store>`.
- `blocks/mod.rs`: `Page.product`; `document_parts` takes the optional listing and product and
  adds the product scripts; the header's client data carries the store's money format.
- `blocks/header_script.rs`: prices use the store's money format (`formatStoreMoney`: Shopify
  `{{amount…}}` tags, else ₹ en-IN with decimals only when not whole).
- `blocks/chrome.rs`: `product` / `below` data.
- New: `blocks/product.rs`, `product_parts.rs`, `product_script.rs`, `product_tests.rs`;
  `blocks/product_below.rs`, `product_below_data.rs`, `product_below_parts.rs`,
  `product_below_tabs.rs`, `product_below_script.rs`, `product_below_tests.rs`; fixtures
  `testdata/product_buy_*.html`, `testdata/product_below_*.html`.
- Visibility only: `main_product/html.rs` (`format_presentment`, `format_market_minor`,
  `compare_at_minor` → `pub(crate)`), `own/richtext.rs` (`node` → `pub(crate)`).
- `tools/page_parity/own_pages.py`: `--product` cases with per-case setup and teardown; the
  JSON-LD comparison ignores the request clock in `availabilityStarts`.

## Checks
- `cargo test pages::render`: 107 passed.
- `own_pages.py --blocks --whole --product --waimers-embeds`: 8/8 equal, 2/2 hand-backs; the
  collection run still 12/12 equal, 2/2 hand-backs. The one shell node that differs is the empty
  Liquid `specs` section: React adds a per-request `data-liquid-slot` id.
- Headless Chrome (document from Rust, assets from Next, temporary `new-nav-1` menu): variant
  change (price ₹3,499 → ₹3,999, picture, `?variant=`), quantity 1 → 2, add to cart (header count
  0 → 2, also after reload from Rust), thumbnail, lightbox open/Escape, desktop menu (8 links,
  Shop opens, a link goes to a Rust collection page), phone menu drawer (9 links).

## Hands back (`blocks:<Type>:<prop>`)
Buy box: `BlocksBuyButtons:quantity-breaks` (a deal on the product), `KitProductEmi:emi-cards`
(EMI app with providers), `BlocksProductGallery:unlit|stacked`, `BlocksVariantPicker:<look>` other
than soft, `BlocksBuyButtons:compact`, `BlocksProductPrice:market-no-compare`,
`BlocksStockNote:threshold`, `KitProductFolds:richtext`, `KitProductUpi:richtext`. Lower blocks:
`KitSizeGuide:sizes`, `KitSizeTable:rows`, `KitProductReviews:reviews` (Reviews app), the `:market`
reasons, `KitAddOns:preorder|media|all|collection-sort|rules`, `BlocksProductGrid:<source>` other
than closest and `:setting`, `KitProductWriteUp:text-runs`. Notify-me and cart-offer apps hand back
from the load as before.

## Open
- Quantity breaks tier cards and EMI cards in the Blocks buy box (the plain writers were never
  checked against React's server render).
- After Add to cart React's page may show its own drawer or "Added" link; Rust updates the count
  and fires `commerce:cart-added` only.
- layout.rs `trail()` has no product branch (a trail outside BlocksMainProduct writes nothing).
