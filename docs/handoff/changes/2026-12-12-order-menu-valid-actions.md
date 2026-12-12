# Order menus show only valid actions (12 Dec 2026)

Owner's rule: an order's action menus offer only what is valid for that order right now, never
two options where one would be refused.

## Changed

- **Cancel shipment is red** (destructive) on the order page's More actions and the Orders list
  row ⋯. It stays in the Ship group (`danger: true` in `apps/admin/src/lib/order-action-menu.ts`).
- **Mark as unfulfilled is hidden while a courier label is live**, matching the API
  (`undoPacked` refuses with `live_shipment`, "Cancel the shipment first"):
  - order page More actions: `orderUndos({ liveLabel })`, live = the page's `liveShipment`
    (label link present, `cancelBlock` not cancelled/settled);
  - Orders list row ⋯: `rowLabelHoldsItems` (latest booking has a label and is not
    cancelled/rto, the API's ENDED set);
  - Fulfilled card's per-line ⋯ › Mark as unfulfilled: hidden for a one-parcel order under a
    live label. Part-shipped orders keep it (the API checks the line's own parcel).
  - The other refusal reasons were already hidden up front: `delivered` (fulfilment reads
    Delivered) and `not_packed` (nothing packed).
- **New "Print label"** (`printLabel`, Printer icon, Hindi "लेबल प्रिंट करें") in the Ship group
  of the order page's More actions, only while a courier label is live. It opens
  `order.shipment.labelUrl` in a new tab, the same link as the shipment card's Print label
  (the API's `shipmentLabelUrl`: the admin's `/api/shipments/:id/label` route for keyed and
  on-demand couriers such as RapidShyp, which fetches the label with the shipment's providerRef
  server-side).

## Not done

- Row ⋯ Print label: the list row has no shipment id or label link (only `labelLive`,
  `deliveryStatus`, `deliveryProvider`), so it is not offered there. Adding it needs one more
  `latestShipment('s.id')` column in `order-list-page.service.ts`.

## Tests

- `apps/admin/src/lib/order-next-move.test.ts`: `orderUndos` with `liveLabel`, `rowLabelHoldsItems`.
- `apps/admin/src/lib/order-action-menu.test.ts` (new): Cancel shipment red in Ship, Print label
  placement and link.
