# Ship together: join an order's parcels into one

Owner, 20 Dec, live order #2593: a mouse and two pre-order items sat in two parcels, so when all had
arrived they needed two labels and two courier charges.

- Order page, parcels card: **Ship together** (`ship-together-button.tsx`) with a confirm dialog that
  lists the items. Shown only when `orders.get` gives `partShipping.shipTogether`.
- `joinFulfillmentOrders` (`packages/core/src/order/parcel-join.ts`), called by
  `shipments.joinParcels` (permission `orders.fulfil`). The button and the action use the same rules
  (`parcel-join-rules.ts`). The order row is locked first, as a booking does.
- **Refused:** different location or GSTIN, different courier saved at checkout, a label, anything
  packed, a hold by staff or an automation, a pending stock transfer, an issued GST invoice, units
  not on the shelf, imported or cancelled orders.
- The first parcel stays and becomes open. Emptied parcels are cancelled with no lines and are left
  out of `orderParcelsView`; this also hides the ones an order edit emptied.
- Money shares: none when the joined parcel is the whole order (the order's totals apply), else the
  sum, so COD stays right. Queued GST invoices become one, rebuilt by `rebuildOrderDrafts`.
- No stock moves, no customer message, a timeline note. No migration.
- Left out: joining parcels with different couriers (for example insured Surface for a glass pad and
  Air for a mouse).
