# Inbound shipments list text, and "Also update the cost on orders already sold" (4 Dec 2026)

Owner approved (a) and (c) on 4 Dec. Committed on `dev`, not pushed.

## Visible changes, in plain words

**(a) Stock → Inbound shipments list**

1. A long Reference, Bill of Entry or Port no longer runs into the next column: it stops at the
   column edge with "…", and the full text shows when you hover it. Bill of Entry and Port get a
   fixed width (10rem) like Reference (12rem).
2. Empty Reference, Bill of Entry, Port and Arrived cells show "—" instead of the word "None"
   (English and Hindi).
3. Stock → Purchase orders list: an empty Expected cell also shows "—" instead of "None"; the
   order name, supplier and destination (already cut with "…") now show the full text on hover.

The "None" came from the list copy (`inboundShipmentsContent.none` in `data/purchasing.ts` and
`purchaseOrdersContent.none` in `data/inventory.ts`, plus their Hindi twins), so it is fixed there.
Suppliers and stock lists keep their own "None" (not asked).

**(c) "Also update the cost on orders already sold"**

4. A checkbox, off by default, labelled **Also update the cost on orders already sold** with the
   hint "Sold orders keep the cost they had when sold unless you tick this.", in:
   - the purchase order **Receive items** dialog,
   - the inbound shipment **Mark as delivered** dialog (single shipment; the list's bulk action
     has no box),
   - the purchase order **Cost summary** card (for the next Save; only on a sent, not finished
     order),
   - the **Add / Edit charge** dialog and the **Remove charge** confirm, on orders and shipments,
   - the uploaded bill **Review → Apply** dialog footer.
5. After saving with the box ticked, a second toast: "Updated cost on N sold order lines" (or "No
   sold order lines needed a new cost"; on failure "Saved, but the cost on sold orders could not
   be updated").
6. Merchant guide: Stock → Purchase orders, new section "Update the cost on orders already sold".

## How it works

- Core: `packages/core/src/inventory/past-order-costs.ts` — `updatePastOrderCosts(tx, storeId,
  { purchaseOrderId } | { inboundShipmentId })` locks the costing group (`lockCostingGroup`), takes
  each variant's landed unit cost from the group's purchase order lines (statuses ordered,
  partially received, received, closed; unit-weighted when a variant is on several lines,
  received units first) and sets `order_line.cost_at_sale_paise` + `cost_estimated = true` on
  sold lines of that variant where the cost is null or estimated and differs. Excludes draft,
  cancelled, `payment_status = 'refunded'` and test orders and gift card lines. No stock, level or
  adjustment writes. Same rules as the hand refills of 4 Dec (scratchpad `bankfx/bf`, `so`).
- Fixed 5 Dec (migration 0288): the first version moved every estimated line of the variant,
  so shipment B's cost overwrote mice already costed from shipment A, and hand refills too. Now
  `order_line.cost_purchase_order_id` (new nullable uuid, no FK) records which purchase order gave
  the line its cost. The box only changes orders with no cost yet, or ones this purchase order
  (or its inbound shipment group) already costed; orders costed by another purchase order or by
  hand never change. Rule: `cost_at_sale_paise IS NULL OR (cost_estimated AND
  cost_purchase_order_id IN group.orderIds)`; the refill sets the column to the variant's PO in
  the group (the PO asked for when it holds the variant, else the lowest id; any group member
  matches later). A first cost from receiving or from recosting a PO (`fillMissingSaleCost` with
  the PO id) also records it; a first cost typed on the product, the one-off backfill and old
  4 Dec SQL refills leave it null, so the box never touches them. Draft placement clears it.
- API: `purchaseOrders.updatePastOrderCosts` (INVENTORY_WRITE), returns `{ lines }`. The admin
  calls it after the save/receive/charge/apply call succeeds (separate request, so the save is
  never undone by it). MCP action docs regenerated (also picked up a missing
  `payments.saveIntlBank` line).
- Admin: `components/landed-cost/past-orders-field.tsx` (the box), `past-order-costs.ts` (call +
  toast), copy `pastOrderCostsContent` in `data/purchasing.ts` + Hindi.

## Tests

- `packages/core/src/inventory/past-order-costs.test.ts` (4 tests, run, pass): weighting; only
  null/estimated lines change; snapshot, cancelled, refunded, test, other variant untouched;
  stock and adjustments unchanged; a later charge on the same order moves the refilled line;
  idempotent; draft order and other store untouched.
- `packages/api/test/purchasing.test.ts` new case (run, pass): route returns `{ lines: 0 }` and
  refuses another store's order.

## Owner to check on localhost

Inbound shipments list with a long reference/port; Receive items with the box ticked on an order
whose products sold earlier with no cost; Profit for those orders.
