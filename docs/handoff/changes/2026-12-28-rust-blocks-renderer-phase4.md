# Rust Blocks renderer, phase 4: Quantity breaks and EMI cards (28 Dec 2026)

Work in wt-spa; not committed. The Blocks product buy box no longer hands back for a Quantity
breaks deal or for EMI with providers set up.

## What changed (apps/storefront-rs/src/pages/render/blocks/)
- `product_breaks.rs` (new): React's `QuantityBreakCards` server HTML, its client data and script
  (tier pick sets the quantity and the "Add N to cart · ₹total" label, per-item pickers, gift
  select, add-on ticks, redraw on variant change, removed for a sold-out or not-dispatched variant).
- `product_emi.rs` (new): the KitProductEmi wrapper around the plain `emi::cards`, adjusted to
  React's markup; data and the EMI sheet script.
- `product_parts.rs`: the buy section draws the cards above the buttons; EMI block parts.
- `product.rs`: KitProductEmi draws instead of handing back.
- `product_script.rs`: per-variant EMI strip; a tier add goes to `/theme-actions/break-add`
  (`{dealId, productId, lines, extras:{giftVariantId, addonVariantIds}}`), buy now to
  `/theme-actions/break-buy-now`; Buy with EMI adds `pay`.
- Tests: `product_breaks_tests.rs`, 17 `testdata/product_breaks_*.html`, `testdata/product_emi_cases.json`.
- `tools/page_parity/own_pages.py`: deal cases (live-like deals from `whole.BREAK_CASES` on the
  Blocks theme), `--emi-net` EMI cases with the local fake providers, each product case put back
  to the run's state; `useId` radio names and `url(#…)` references normalised like ids.

## Checks
- `cargo test pages::render`: 111 passed.
- `own_pages.py --blocks --whole --product --emi-net --waimers-embeds`: 16/16 equal, 1/1 hand-back
  (not found); collection run 12/12 equal, 2/2 hand-backs. Restored exactly.
- Headless Chrome, same clicks on Next's page and on Rust's (deal: 3 tiers, gift at 3, 2 add-ons):
  button "Add 2 to cart · ₹7,198" → tier 3 "₹10,000" → add-on ticked "₹11,599" on both; the carts
  got the same three lines (main item ×3 at ₹3,999, gift at ₹0, add-on at ₹1,599 with the same
  `deal_extra`). Carts deleted afterwards.

## Still Next's
- A deal with an A/B test running: `main-product:breaks-ab` (React picks the arm from the
  `discoveryVisitor` cookie under analytics consent and records the visit).
- The load's existing reasons: `main-product:rust-breaks-drawer-colours`,
  `main-product:rust-breaks-colours`, `main-product:rust-breaks-tiers`, `main-product:emi-staff`,
  `main-product:rust-emi-settings`, `main-product:emi-hint`; markets (`blocks:market`).

## Risks
- The radio group name and the EMI gradient id are fixed strings, not React's `useId` values
  (no visible effect).
- React hoists a preload link for the EMI logo into the head; Rust's head may lack it.
- After a tier add React's page shows its own added state; Rust updates the header count and fires
  `commerce:cart-added`.
- Several full buy blocks on one page would share one tier selection.
