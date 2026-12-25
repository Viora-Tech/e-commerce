# Plain product buy box: pre-orders (Next + Rust), branch rust-move

Step 5 of the buy-box apps job (Rust move), pre-order part. Only on `rust-move`; nothing reaches
the live shop.

## What changed

- **Pre-order outside a campaign** (`main-product:preorder` hand-back removed on both sides).
  The loader passes the product's pre-order words (label, ship date in India time, note with
  `{ship_date}` / `{ship_month}` filled in, deposit split, the store's non-refundable days) from
  the first variant that sells on pre-order, and per variant its "Allow pre-order" switch and the
  room left under the limit. The writer draws them as `ProductBuyButtons` does: ship date and
  deposit lines above the buttons, the pre-order label on a primary button with the quantity
  (capped at stock plus room) and no Buy it now, the note or "Available for pre-order" and the
  updates link below; the title badge and the pre-order returns line follow the variant (they sit
  in `wc-part` boxes only when pre-order is on, so other pages keep their bytes); dispatch line,
  breaks cards and dispatch badges stand down. Structured data says `PreOrder` with
  `availabilityStarts`. The island gives the theme's sticky bar (`[data-sticky-atc-label]`) the
  pre-order label on a pre-order variant and puts its own back on another.
  - Next: `plain-html/main-product/{html,island,load,types}.ts`, `plain-html/render.ts`.
  - Rust: `main_product/{html,load,mod}.rs`, `product_ld.rs`, `render/mod.rs`.
- **Still handed back, both sides**: a product in a pre-order campaign
  (`main-product:preorder-campaign`: campaign badge, pre-order price and colours, Tailwind classes
  the plain page lacks), and a pre-order note on a page whose theme sections hold their own
  `/cart/add` form (`main-product:preorder-liquid-note`, React's `LiquidPreorderNote`).
- `gen_main_product.ts`: 3 pre-order cases (Rust test `matches_next`, 20 cases now).
- `whole.py`: 7 pre-order cases (product columns, variant overrides, `store.preorder`, one
  campaign); the snapshot holds those columns and the restore puts them back. `norm` drops the
  seconds of `availabilityStarts`, which "ships in N days" counts from each request's own clock.

## Checks

- `whole.py --products`: 29/29 plain cases equal (34 cases), pages 38/38, "restored exactly";
  carts 43 / 59 unchanged.
- Box markup compared with React's own render on the same data: same elements, words and order
  (only the known plain differences: no Tailwind stepper class, `data-wc-*` hooks).
- `cargo test main_product`: 15 pass (new `preorder_reads`, note and date tests). TS typecheck and
  biome clean.
- Browser: a pre-order variant from `?variant=` shows "Reserve yours", ship date, deposit, cap 2,
  sticky bar relabelled; switching to an in-stock variant puts "Add to cart" back; no console
  errors.
