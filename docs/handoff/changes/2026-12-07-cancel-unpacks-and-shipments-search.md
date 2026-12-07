# Cancel shipment always unpacks; Shipments search in its own row

**7 December 2026, on `dev`.** Two owner decisions, two commits. No migration.

## 1. Cancelling a shipment always unpacks the items

Owner: after a shipment is cancelled its items must go back to **Unfulfilled** every time. There is
no "keep packed" cancel any more. Order #2477 was cancelled the old way and its line still shows
Fulfilled.

- `packages/core/src/shipping/shipment-cancel.ts`: the `keepPacked` option is gone. A new private
  `unpackCancelled` does what the old default did: unpack the parcel (`unpackFulfillmentOrder`,
  back to Unfulfilled and in stock), recompute the order, and take "Same box as #A" orders out of
  the box (`releaseSharedOrders`).
  - `cancelShipment` ("Cancel shipment", courier asked) always calls it.
  - `markShipmentCancelled` ("Already cancelled on the courier's app") now calls it too. Before,
    it left the items packed.
  - Timeline note for both: "... Its items are back in Unfulfilled and in stock."
- Not changed: `returnShipmentToBooked` (Cancel pickup, label stays live) and
  `returnShipmentToSender` (after pickup, RTO). Neither cancels the label at the store.
- `rebookableParcels` stays. A new cancel no longer needs it (the units are unpacked, so a new
  booking finds them anyway). It is still used for a lost parcel sent again (`reshipLostShipment`
  keeps it packed) and for labels cancelled before today with the items left packed. There is no
  separate "Book again" button in admin.
- API: `orders.cancelShipment` no longer takes `keepPacked`; `cancelStoreShipment` lost its last
  argument. The cancel dialog (`shipment-cancel-dialog.tsx`) calls it with just the shipment id.
- Copy: `shipmentCancelContent` in `apps/admin/src/data/shipments.ts` (help lines and toasts for
  Cancel shipment and Already cancelled) plus the Hindi overlay. The MCP action doc line for
  `orders.markShipmentCancelled` is updated by hand (the generated file has other changes waiting
  from other work; run `bun scripts/gen-mcp-action-docs.ts` before a release).
- Tests: `packages/core/src/shipping/pickup-leave.test.ts`, where the "stay packed" test is now
  "goes back to Unfulfilled", and there is a new test for "Already cancelled on the courier's app".
  **Not run yet**: Docker and Postgres were off on 7 Dec. Run
  `cd packages/core && bunx vitest run src/shipping/pickup-leave.test.ts src/shipping/shipments.test.ts`
  on dev. The core and api typechecks pass. The only core error is an old one in
  `market-currency-payment.test.ts`.

**Order #2477 (and any other order cancelled the old way)** is not fixed by this code. Its parcel is
still packed. Use "Mark as unfulfilled" on its Fulfilled card, or fix it in the database.

## 2. Shipments list: the search has its own row

The status tabs (To book → … → RTO) pushed the search ("Search and filter shipments") to the far
right of the same row, and the owner could not find it.

- `ResourceTable` has a new `tabs` prop. The toolbar draws the tabs in a row of their own above
  the normal toolbar row. The search row is then the same as on Orders: search icon at the left,
  filling the row, then Filter, Sort and Columns.
- `shipments-workspace.tsx` and its loading skeleton pass the pill tabs as `tabs` (they used
  `views` before). The tabs themselves work as before.
- Note: on Orders the search is borderless too (`toolbar.tsx`). It only looks like a box because
  it fills the row after the small View select. Shipments now matches that. A border on every
  list's search would be a separate change.
