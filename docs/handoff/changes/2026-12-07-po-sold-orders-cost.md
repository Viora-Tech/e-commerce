# Purchase order: Save after ticking, and "Use this cost on sold orders" (7 Dec 2026)

Live case: Waimers' Wooting 60HE V2 was bought twice, PO #16 (sold out) and PO #44 (December,
ordered). Pre-orders #2401, #2445, #2483 and #2534 sold while the variant cost was PO #16's
landed cost, so their lines hold that cost (estimated, no purchase order linked). They really ship
from PO #44, and nothing in the admin could move them. Owner approved both changes below.

## Save after ticking "Also update the cost on orders already sold"

On an ordered, partly received, received or closed purchase order there is no header Save
button, and the Save bar only opened when the form changed, so ticking the box alone gave nothing
to press. `purchase-order-form.tsx`: the Save bar now opens when the form changed **or** the box
is ticked. When only the box is ticked, Save skips the purchase order save (no "Saved" toast) and
runs `updatePastOrderCosts` as before ("Updated cost on N sold order lines"). Discard unticks the
box. The Receive dialog's own box is unchanged (it already had its Receive button).

`updatePastOrderCosts` keeps its 5 Dec rule (only lines with no cost or lines this costing group
costed before), so it still never moves the Wooting lines from PO #16. That is what the picker is
for.

## "Use this cost on sold orders"

- Where: the purchase order page, More actions (…) menu, last item after a rule (Print,
  Download, Email to supplier, Duplicate, then this). Shown for ordered, partially received,
  received and closed orders; not for drafts or cancelled orders (the menu is hidden there).
- Dialog (`components/purchase-orders/sold-orders-cost-dialog.tsx`, same list layout as the
  shipment's "Browse purchase orders" dialog): the sold order lines of this order's products,
  newest first, up to 500. Each row: checkbox, order number (link, opens in a new tab), product ·
  variant (× qty), "Placed <date>", fulfilment status, cost now with its source ("₹19,822.81 ·
  PO #16", "Estimated", "At sale", or "No cost") and "New cost ₹…". Lines already costed by this
  order (or its shipment) are ticked, disabled and say "Already from this order"; lines whose
  product has no landed cost on this order yet are disabled with a reason. Nothing is ticked at
  first. Confirm: "Use PO #N cost on X lines"; toast "Updated cost on X sold order lines".
- Sold means: not draft, cancelled, test or fully refunded; gift card lines left out (same as
  `updatePastOrderCosts`).
- Core: `packages/core/src/inventory/sold-order-costs.ts`
  - `soldLinesForPurchaseOrder(tx, storeId, purchaseOrderId)` → `{ purchaseOrderNumber, lines,
    capped }`.
  - `applyCostToSoldLines(tx, storeId, { purchaseOrderId, lineIds })`: locks the costing group,
    works out the landed unit cost per variant with `landedCostByVariant` over the group (same as
    `updatePastOrderCosts`), and sets `cost_at_sale_paise`, `cost_estimated = true` and
    `cost_purchase_order_id = this order` on the chosen lines only. Refuses (`SOLD_LINE_NOT_ALLOWED`)
    unless every line is a sold line in this store of one of this order's products with a landed
    cost; refuses a draft or cancelled order (`PO_NOT_COSTED`). Because the lines are linked,
    later charge edits plus the box move them again. No stock change, no timeline note.
  - `COSTED_STATUSES` is now exported from `past-order-costs.ts`.
- API: `purchaseOrders.soldLines` (inventory read) and `purchaseOrders.applyCostToSoldLines`
  (inventory write) in `packages/api/src/routers/inventory.ts`; MCP action docs regenerated.
- Copy: `soldOrdersCostContent` in `apps/admin/src/data/purchasing.ts` and Hindi in
  `data/hi/purchasing.ts`.
- No migration.

## Tests

`packages/core/src/inventory/past-order-costs.test.ts`, new "Use this cost on sold orders" block:
list excludes cancelled, refunded, test and other products' lines and shows the cost source; apply
moves only the chosen line and a later `updatePastOrderCosts` after a charge moves it again;
refuses other products, other stores, cancelled orders and draft purchase orders.

## Owner check on localhost

PO #44 → More actions → Use this cost on sold orders → tick #2401, #2445, #2483, #2534 → confirm.
PO #44 has no charges yet, so the new cost is its price only; when charges are added later, tick
"Also update the cost on orders already sold" and Save to move them to the full landed cost.
