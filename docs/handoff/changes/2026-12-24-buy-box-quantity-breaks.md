# Plain product buy box: Quantity breaks cards (Next + Rust), branch rust-move

Part 1 of the buy-box apps job (Rust move). Only on `rust-move`; nothing reaches the live shop
(plain HTML stays behind `STOREFRONT_PLAIN_MORE=1` and the store's `delivery.plainHtml`; Rust is off).

## What changed

- **Next plain path** (`apps/storefront/src/lib/plain-html/main-product/`):
  - `breaks-draw.ts`: the tier cards' renderer as one plain JS string (`qbDraw`). The server runs
    it (`new Function`) for the first paint and the island runs the same text after every change,
    so first paint and redraw can never drift. Prices use `qbTierAmount`, checked against
    `tierAmount` from `@commerce/money` by `breaks.test.ts` (3,000 random cases).
  - `breaks.ts`: data shape, `breakStyle` (card colours), hand-written CSS for the cards, and the
    island (tier / per-item variant / gift / add-on picking, relabels "Add N to cart · total",
    adds through `/theme-actions/break-add` and `/theme-actions/break-buy-now`).
  - `load.ts`: a live deal draws cards (was: hand back `main-product:breaks`); a deal in a running
    A/B test hands back `main-product:breaks-ab`.
  - `island.ts`: sends `wc:variant` on a variant pick; Add / Buy now go through the cards when
    they are active.
  - `app/-s/[storeId]/theme-actions/[action]/route.ts`: `break-add`, `break-buy-now` (call the
    existing `addBreakAction` / `buyBreakNowAction`, same as React).
- **Rust** (`apps/storefront-rs/src/pages/render/main_product/breaks.rs`): the same loader
  (`productDeals` + `liveDeal` + `dealExtrasView` + embed look + `drawerThemeFromLiquid` colours),
  the first state of `qbDraw` and the island JSON in Next's key order. Prices come from
  `actions::discounts::tier_amount` (the cart's own sum); add-on prices from
  `pages::data::cart::addon_unit_price`. Unsure cases hand back: `main-product:rust-breaks-colours`,
  `main-product:rust-breaks-drawer-colours`, `main-product:rust-breaks-tiers`.
- `tools/page_parity/whole.py`: 4 new product cases with a live deal (tiers + gift + add-ons;
  amount savings, colours, 12 variants; all products with the embed off; picker off). The deal
  is written to the LOCAL DB and removed after each case. Also fixed: restoring a visit table
  that was empty before (`not in (null)` deleted nothing).

## Checked

- Prices on the cards = what the cart charges (local, via `break-add` then the cart):
  Single ₹3,999; Pair ₹7,198 (cart saving ₹800); Pack of 3 ₹10,000 (cart saving ₹1,997) + free
  gift ₹0 + add-on ₹1,599.
- Island in the browser: tier switch, per-item colour pickers, gift colour, add-on tick, button
  label "Add 3 to cart · ₹11,599", add goes to /cart.
- Parity (`whole.py`, local DB): products 10/10 equal (6 old + 4 deal cases), content pages 38/38.
- Rust unit tests (`cargo test main_product`): 10 pass. TS: typecheck clean, `breaks.test.ts` passes, biome clean.
