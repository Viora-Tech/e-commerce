# The product page shows what is really available, pre-orders included

Owner, 20 Dec: with 5 pre-orders the stock never read -5, and after an inbound shipment was marked
delivered it read the full received count, so they took the pre-orders off by hand.

**The stock engine was right** (a pre-order adds to `reserved`, available = on hand - reserved;
receiving fills it). Proven by `packages/core/src/inventory/preorder-receiving.test.ts`. The product
form was wrong: its "Available" field held the on-hand count.

- Product, variants table and variant page: Available is on hand minus what orders hold, below zero
  while pre-orders wait. Under it, when orders hold units: "On hand 10 · 5 held by orders"
  (`stock-held-note.tsx`). Header, banner, group rows and totals count the same way. "These variants
  still have stock" still asks about units on hand.
- Saving sends `stockDelta` (the change from what the page loaded), not a total. Units sold while the
  page was open stay sold, and an untouched or emptied field writes nothing. `onHand` on
  `products.save` still works as a total: imports, a new variant's first count, the merchant app.
- A variant made from other items cannot be edited in the table (its count follows its items).
- Receiving: `receivePurchaseOrder` and `receiveInboundShipment` also return `promised`. The toast
  reads "Shipment delivered: 10 received, 5 already promised to orders, 5 left to sell", and the
  Mark as delivered dialog says there is no need to lower the stock by hand.
- Bulk edit's column was "Stock · place"; it edits on hand, so it now says "On hand · place".
- `products.updateVariant` (API and MCP): its description says `onHand` is on hand, and an oversold
  count can rise towards zero without jumping to it. Duplicating an oversold product starts at 0.
- Left alone: the product CSV's "Variant Inventory Qty" is on hand, so an export can be imported
  again. Ask AI and the MCP stock tools already count on hand minus held.

**To check with the owner:** products they lowered by hand after a delivery are now too low.
`scripts/queries/stock-lowered-after-receiving.sql` (read only) lists likely cases. It ran on the
local database only, never on the live one.

No migration.
