# Plain product buy box: EMI & offers widget + Buy with EMI sheet (Next + Rust), branch rust-move

Part 2 of the buy-box apps job (Rust move). Only on `rust-move`; nothing reaches the live shop
(plain HTML stays behind `STOREFRONT_PLAIN_MORE=1` and the store's `delivery.plainHtml`; Rust is off).

## What changed

- **Next plain path** (`apps/storefront/src/lib/plain-html/main-product/`):
  - `emi-draw.ts`: the widget and the sheet as one plain JS string (`emCards`, `emSheet`, ported
    from `@commerce/blocks` `emi-offer-cards` / `emi-sheet` / `emi-row` / `emi-mark`). The server
    runs it for each variant's price (inside the price part, so variant swaps carry it) and the
    island redraws the sheet with the same text.
  - `emi.ts`: `plainEmiOf` (data from the app's config, or the hand-back reason), the data script,
    `EMI_CSS` (the blocks' `component-emi.css`, minified into `emi-styles.generated.ts`) and the
    island (open from the banner or card line, slide-out close, backdrop and Escape, plan picks,
    Buy with EMI → `/checkout/start?pay=…` as React does).
  - `island.ts`: `box.wcEmi` (sold-out block, and a buy that goes through the quantity break when
    one is picked); `breaks.ts`: `wcBreak.buyWith(pay)`.
  - `load.ts`: loads `storeEmiOffers`, follows the theme embed (`emiPlacement`) and
    `emiConfigWhere(…, 'productPage')`; `render.ts` / `page.ts` draw it.
  - `theme-actions/[action]/route.ts`: `buy-now` and `break-buy-now` pass `pay` on.
  - Fix: the old built-in EMI hint now hands back when the embed puts EMI under the price (what
    React shows), not on the section's `showEmiHint` prop.
- **Rust** (`apps/storefront-rs/src/pages/render/main_product/emi.rs`): the settings read (strict:
  anything Zod might refuse hands back `main-product:rust-emi-settings`), provider readiness,
  embed placement with the old template hint carried over, Velocity / Cashfree plans, the cards and
  the data script, byte-equal. `load.rs` `Payments` keeps `providers` and adjustment values.
- Hand-backs on both sides: `main-product:emi-network` (Snapmint or Razorpay ready: Next reads their
  real plan URLs), `main-product:emi-staff` (Velocity on Sandbox keys), `main-product:emi-offers`
  (the app's Offers card).
- `tools/page_parity/whole.py`: 4 EMI cases (made-up provider fields on the LOCAL store, restored
  after each case).

## Checks

- `whole.py --products`: 14/14 whole documents equal; content pages 38/38; "restored exactly".
- `cargo test main_product`: 12 pass (2 new). TS typecheck clean, biome clean on the changed files.
- Browser (local): sheet opens with Velocity + Cashfree sections, a plan pick redraws the footer,
  Buy posts `break-buy-now` with `pay`.

## Left

- Snapmint / Razorpay: make their plan URLs overridable so a fake server can answer, then port.
  Waimers uses both, so its pages still hand back for EMI.
