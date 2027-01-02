# Rust account order page: "Show all updates" for long courier journeys

**What changed**

- `apps/storefront-rs/src/pages/render/account/order.rs`: an order with more than five courier
  scans no longer hands back `account-order:tracking-more`. As `TrackingEvents`, Rust draws the
  latest five and a "Show all updates (N)" button; a small page script (`order::script`, pushed
  from `render/mod.rs`) swaps the list to every scan and back ("Show less"), updating
  `aria-expanded`. `addresses::js` is now `pub(crate)` for it.
- Parity: new case `tracking-seven-scans` in `tools/page_parity/gen_account_order.tsx`;
  `account_order_cases.json` regenerated (only additions); all 15 cases match React. New test
  `show_all_updates_script`.

**Checked**: all storefront-rs tests pass (443). The toggle was clicked in Chrome on a local
page made of the rendered HTML and script: 5 → 7 rows ("Show less"), then back to 5.

**Still hands back**: exchange and warranty requests, Cancel / Change address, reviews, balance due.

**Live**: nothing changes until `account-order` is added to `STOREFRONT_RS_PAGES` (owner's call).
