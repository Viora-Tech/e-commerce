# Full placed date in the order header, and "Add tracking" (7 Dec 2026)

Two changes the owner approved on the admin order page.

## Placed date

The order header now reads `Placed 1 Dec 2026, 3:05 am · 6 days ago · Payment: Razorpay`
instead of `Placed 6 days ago` with the date only in a tooltip. It uses `fmt.dateTime` (store
time zone, the member's 12/24-hour clock) and `fmt.ago`. Copy: `orderDetailContent.placed(date,
ago)` in `data/order-detail.ts` and `data/hi/order-detail.ts`. Nothing else in the header moved.

## Add tracking

A parcel packed with Ship › "Shipped yourself" / Mark as fulfilled and no tracking number had no
shipment row, so adding the number later meant Mark as unfulfilled and fulfil again (re-dated
the shipment, re-sent messages). Live example: #2529.

- Core: `packages/core/src/shipping/add-tracking.ts`.
  - `untrackedParcels(tx, orderId)`: packed, not-cancelled parcels with no live (not cancelled)
    shipment of their own, no order-wide shipment (`fulfillment_order_id` null) and no
    "Same box as #A" ride. Empty for drafts, cancelled and delivered orders.
  - `addTrackingToParcel(ctx, input, author)`: inserts the shipment (provider = connected
    courier app, else the typed courier name, else `manual`; `carrier` = typed name; status
    `created`; tracking link; packing snapshot as fulfil takes it), linked to the parcel. No
    change to line or parcel quantities, stock or `order.fulfilled_at`. Refuses a parcel that is
    not packed or already has a shipment (`AddTrackingRefused`), another order's AWB
    (`assertWaybillFree` → `TrackingNumberOnAnotherOrder`, the shared-parcel rule) and another
    live shipment of the same order with that AWB. This order's own cancelled row under the same
    AWB comes back as `created`. Writes the timeline note "Tracking added: <courier>, AWB <n>."
    and runs `recomputeOrderStatuses` (with `notifyCustomer: false`).
  - Notify on: shopper already got `order_shipped` → `shipment.tracking_updated`
    (`shipping_update`, the new number). Never got it → an `automation.order_update` outbox row
    with `notificationTemplate: 'order_shipped'`, which only queues that one email/WhatsApp.
    `order.fulfilled` is deliberately not written again: it would re-run apps (GST invoice),
    automations and pixels.
- API: `orders.addTracking` (in `routers/order-undo.ts`, mounted on `orders`; `orders.ts` is
  over the size cap). Same courier → connected-app lookup and error mapping as `orders.fulfil`.
  `orders.get` gains `untrackedParcels` (`services/order.service.ts`). MCP action docs
  regenerated.
- Admin: `AddTrackingDialog` (`components/orders/add-tracking-dialog.tsx`, reuses
  `TrackingFields` + a Notify customer switch; tracking number required). Offered in More actions
  › Ship right after "Mark as unfulfilled" (`addTracking` in `lib/order-action-menu.ts`, icon
  `MapPinLineIcon`) and in each Fulfilled card row's ⋯ with the same label and icon
  (`orderActionIcon`). Targets the order's first untracked parcel. Copy in `data/add-tracking.ts`
  + Hindi; menu label in `data/order-actions-menu.ts` + Hindi.
- Nav counts: `orders.addTracking` added to `COUNT_CHANGING_CALLS`. It does not change Orders
  To ship for a plain "Shipped yourself" order, but a packed order whose only earlier label was
  cancelled reads To ship (`labelsAllCancelled`) until a live shipment exists, and a courier
  app's own counts can include the new `created` shipment.
- No migration.
- Tests: `packages/core/src/shipping/add-tracking.test.ts` (adds a shipment with quantities and
  fulfilled date unchanged; queues the shipped message; refuses a live shipment, nothing packed,
  another order's AWB; brings back the order's own cancelled AWB).
