# Rust account order page draws the returns list

**What changed**

- `apps/storefront-rs/src/pages/render/account/order.rs`: an order with a shopper's return
  (kind `return`) no longer hands back `account-order:returns-list`. Rust loads the returns
  (`return_views`, as core `returnsWithLines`: newest first, each with the order lines it sends
  back, label `R-<number>`) and `ReturnsCard` draws the list: label and item count, status pill,
  items, the outcome line (refund, store credit, replacement, pickup, reason) and
  `ReturnTimeline` (as core `returnTimeline`). RTO rows stay hidden. As in Next, a return so far
  always shows the card; beside the help column it only lists.
- Parity: `tools/page_parity/gen_account_order.tsx` gained three cases (plain list with every
  status, list beside the help column, just sent). The React side now uses the real
  `returnTimeline`, copied out of core by `account_order_stubs/setup.sh`.
  `account_order_cases.json` regenerated (only additions); all 14 cases match byte for byte.

**Still hands back**: exchanges and warranty requests, Cancel / Change address, reviews,
balance due, more than five tracking events.

**Checked**: all storefront-rs tests pass (442); local server on a database copy drew order #56
(a store-credit return) in Rust with the right amount and dates.

**Live**: nothing changes until `account-order` is added to `STOREFRONT_RS_PAGES` (owner's call).
