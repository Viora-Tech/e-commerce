# Rust Blocks renderer: the kit Product block with a found product (29 Dec)

Branch `rs-home3` (from `origin/dev`, which has `rs-home2`). Not pushed or merged.

## What changed

- **KitProduct with its product** (`render/blocks/product_kit.rs`): the block writes React's
  `<div data-slot="kit-product">` and its slot, and the product blocks inside read that block's
  product instead of the page's. The scope is a thread-local block id next to the product page's
  `INSIDE` flag (`product::scope`, `product::CHOSEN`); the product page writers
  (`product_parts.rs`: title, price, rating, stock note) are reused as they are.
- New looks, only inside a Product block (the product page still hands them back, its page script
  does not drive them): the plain gallery (`BlocksPdpGallery`: thumbnails or stacked, framed with
  stage arrows and the rail, the zoom dialog, every ratio), the button, swatch and dropdown pickers
  (fine or not, swatch pictures), the compact buy buttons (`BlocksPdpBuy` without `full`: every
  `addStyle`, quantity, Buy it now, sold out / coming soon / not sold here / pre-order label),
  Share (`BlocksPdpShare`, plain or not; the links get their address in the browser, as React),
  `KitProductPicture` and `KitProductLink`.
- Data: `main_product::load::load_chosen` is the product page's own load with a `chosen` switch
  (`loadProductDetail` = `getProductByHandle` without the store's pre-order note): no UPI line,
  EMI, Quantity breaks, policy panels, rating or fields (React's `KitProductScope` has none of
  them), and none of the apps the product page waits on. `home_data::resolve_products` loads each
  found Product block into `Content::chosen` (by block id) after `resolve`; it runs for the page and
  for `?_later=` pieces. A load reason Rust is unsure of hands the page back
  (`blocks:KitProduct:<why>`); a product gone since `resolve` draws nothing.
  `PlainImage` now carries `thumbhash` (the gallery's eager picture would get a blur: hands back).
- Still handed back inside a Product block: blocks that read what only the product page has
  (`KitProductUpi`, `KitProductEmi`, specs, trust, folds, trail: `blocks:KitProduct:<Type>`), the lit
  gallery, the soft picker and full buy buttons (their script is the product page's), and Sold out
  buttons with the Back in stock app installed and "show notify" on (the app's React form,
  `blocks:BlocksBuyButtons:notify`).
- Script (`product_kit_script.js`, data from `product_kit::script_body`, in `document_parts`):
  each Product block's variants with their price, picker, buttons, gallery, stock note and picture
  parts written ahead (shared string table) and swapped in on a pick (`variantFor` as React,
  `variant:changed`), the quantity stepper (capped per variant), Add to cart
  (`/theme-actions/cart-add`, Adding / Added to cart / the error line, header count,
  `commerce:cart-added`), Buy it now (add, then `/checkout`, as React without `buyNow`), the
  gallery (thumbnails, rail, stage arrows, dots, swipe, zoom), Share links and Copy link. It binds by
  event delegation on the document, so Product blocks inside a later piece work once put in; the
  data covers every Product block of the template, later ones included.
- Later pieces: the home page script (`home_script.rs`) now runs again on `commerce:piece-ready`
  and marks what it started (`data-bk-on`), so a carousel, rolling word, countdown, marquee follow,
  stars or photo viewer inside a later tab or slide starts once it is put in. The Reviews and
  Unboxing parts still run once.

## Proof

- `tools/page_parity/gen_blocks_home.tsx` now gives each home KitProduct a real `ProductDetail`
  (four fixture shapes: colours with own pictures and a sold out one, all sold out, one variant
  without pictures, a pre-order with two options) and adds 25 `kp-*` cases (6 looks × 4 shapes +
  a group). Run in wt-spa: 191 cases, **190 byte-equal, 1 handed back** (`carousel-later-products`,
  unchanged: a test grid with no card). The home page's featured carousel (7 Product blocks) and
  its later piece are now equal with found products. The templates came from the earlier
  generated cases (the same home and About sections), not a fresh read of the local database.
- `cargo test --bin storefront-rs`: 308 passed, 5 ignored (new: `product_kit_tests.rs` scope,
  hand-backs, script data; `page_scripts_start_in_later_pieces`). Both scripts pass `node --check`.
- Note: wt-spa's `packages/blocks/src` is behind dev on the price component (the lowest-price
  label, off by default); the cases do not use it.

## Not done / still Next's

- Not run against a running Next or in a browser (no dev servers in this job): the whole home page,
  the data load against the local database, and the kit script's clicks are unchecked.
- The rail's scroll arrows (React adds them after measuring when thumbnails overflow) are not drawn
  by the script; the strip still scrolls.
- The "Added to cart" label is not kept across a variant change (React keeps it).
- Reviews and Unboxing scripts inside a later piece still do not start.
