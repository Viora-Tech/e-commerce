# Pre-order lines no longer keep the sold-out batch's cost

**Bug:** a pre-order sold with no stock copied the variant's old weighted-average cost as a
final cost (`cost_estimated` false, no purchase order). "Update the cost on orders already
sold" and first-cost fills never touched it, so profit kept the old batch's cost forever
(live: Lofree Hyzen #2646, #2639, #2610 on ₹16,596; Wooting PO #16/#44 on 7 Dec).

**Fix (Next and Rust):**
- Placing an order (checkout `place-order-create.ts`, draft orders `drafts.ts` /
  `kit_writes_money22.rs`): a pre-order line's cost is saved as an estimate.
- Receiving or costing a purchase order (`sale-cost-backfill.ts` / `fill_missing_sale_cost`)
  and "Update the cost on orders already sold" (`past-order-costs.ts` /
  `po_update_past_costs`) now also refresh unshipped pre-order lines still on that estimate
  (`unshippedPreorderEstimate` / `PREORDER_ESTIMATE`). A cost typed on the product does not.
- Rust checkout never places pre-orders (hands them to Next), so it needs no change.

**Past orders** keep their saved cost; use "Use this cost on sold orders" on the new
purchase order for them.

Checks: `cargo test --bin api-rs` 370 passed; core type check clean for the changed files.
