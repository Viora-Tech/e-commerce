# Plain product buy box (MainProduct), Next and Rust writer (24 Dec 2026)

Nothing changes on the live shop. Product pages go down the plain HTML path only when the
storefront runs with `STOREFRONT_PLAIN_MORE=1` (off everywhere) and the store has Storefront speed
(`plainHtml`) on. `wantsRust` and live routing are untouched.

## What was built

- **Next writer** `apps/storefront/src/lib/plain-html/main-product/`:
  - `html.ts`: `mainProductHtml`, the whole buy box as one string, with the same elements and
    classes as the React `ProductView` render. It draws the breadcrumbs, gallery and lightbox,
    title, stars or review invite, price with compare-at, saving and −N%, UPI offer note and its
    panel, variant picker with swatches, stock bar, buy buttons (normal, sold out, no price yet),
    dispatch line, spec grid, trust badges with the WhatsApp cell, accordions (metafield, spec
    rows, spec sheet) and policy panels. It leaves out React's `<!-- -->` text separators,
    Tailwind classes and the hover lens. Parts that follow the picked variant sit in
    `<div class="wc-part">` boxes (`display: contents`). Each variant's differing parts ride
    along as JSON (`data-wc-product`).
  - `load.ts`: data, plus a skip reason (`x-plain-skip-reason: main-product:<why>`) for anything
    the writer does not draw yet. Reasons: `reviews`, `emi`, `notify`, `cart-offers` (these apps
    installed), `breaks` (a Quantity breaks deal for the product), `emi-hint`, `preorder`,
    `launch`, `video`, `stacked`, `description`, `share`, `whatsapp`, `assurance`,
    `delivery-estimate`, `market` (not a rupee market), `handle`.
  - `settings.ts`: the section settings as the writer reads them (imported defaults, sanitised
    rich copy).
  - `page.ts`: the product head (title, description, canonical, up to 4 share pictures, Shopify's
    price meta tags, the Markdown alternate link) and `productGraph` JSON-LD with offer policies.
  - `css.ts` + `styles.generated.ts`: the blocks stylesheets the box uses (breadcrumbs, gallery,
    price, quantity, offer modal, stock bar, product section; 49 KB, 7.5 KB gzipped). They go in
    the head before the theme's sheets, so the theme still wins a tie as it does on React's page.
  - `island.ts`: one inline script that handles variant picking (swaps parts, marks the picker,
    reorders the gallery, sets `?variant=`), the gallery arrows, thumbs and lightbox, the offer
    panel, the quantity stepper, Add to cart and Buy it now. Add to cart posts the theme's own
    `/cart/add.js` (the Liquid shim sends it to our cart, then to `/cart` or the drawer) and shows
    a refusal under the buttons. Buy it now posts the new theme action `buy-now`.
- **New theme action** `theme-actions/buy-now` (`app/-s/[storeId]/theme-actions/[action]/route.ts`):
  takes `{ id, quantity }` and calls `openBuyNow`, which returns `{ href }` or a 422 with
  `description`.
- `render.ts` / `route.ts`: `product` joins `MORE_KINDS`. On product pages the first
  `MainProduct` in the template is drawn by the writer, the theme's product stylesheets are linked
  as on React's page, and the Quantity breaks / EMI embeds are left to the box.
  `route.test.ts` covers the new paths.
- `packages/blocks`: `iconSvg` and `ICON_NAMES` (icon.tsx), and `@commerce/blocks/plain-product`,
  which re-exports the pure helpers. None of them is a `'use client'` module.
- **Rust** `apps/storefront-rs/src/pages/render/main_product/`: `html.rs` is the same writer
  (gallery order, picker rules, spec cells, rows and sheet, money, wa.me link, safe links, icons
  from `generated/main-product-icons.json`). The Rust page still hands product pages back.
- `tools/page_parity/gen_main_product.ts` writes `generated/main-product-cases.json` (15 cases),
  the icons, the section defaults, `richtext-cases.json` (17 sanitiser cases for the next step),
  the stylesheet, and the island and head-style text the Rust page will include.

## Checks

- `cargo test main_product`: 15 of 15 writer cases byte-equal, plus the helper tests.
- `vitest route.test.ts`: 14 passed. Storefront typecheck (TS 7) is clean, and so is
  `biome check` on the changed files.
- Local Waimers copy, `wlmouse-chunhua-gaming-mouse-pad`: plain and React screenshots look the
  same. One 6 px gap under the stars came from the theme's `title + price` rule, which the
  `wc-part` box broke; a scoped rule fixes it. In the browser, picking Blue swapped the stock bar
  ("Only 2 left"), the gallery order and the URL. Add to cart went to `/cart`; Buy it now opened
  `/checkout/now`.
- Page weight for that product: plain 262 KB (54 KB gzipped), 26 external scripts (all the
  theme's). React: 224 KB (48 KB gzipped), 51 external scripts, plus the 941 KB Next CSS file.

## Differences from the React page

- No hover lens on the gallery (the lightbox works).
- After Add to cart the page does what the theme's own forms do through the shim: it opens the
  drawer if the theme has one, else it goes to `/cart`. React's button shows "Added" in place.
- The UPI offer panel and the lightbox use the native `<dialog>`; React uses its own dialog.
- `<!-- -->` separators and Tailwind utility classes are gone, so the bytes differ from React even
  where the page looks the same. The plain output is the reference for Rust.

## Left (see `apps/storefront-rs/docs/pages-progress.md`)

Rust loader, settings with an HTML sanitiser, product head and JSON-LD, and the `render/mod.rs`
hook with whole.py product cases. After that, Quantity breaks cards, the EMI box with Buy with
EMI, and the reviews block inside the box.
