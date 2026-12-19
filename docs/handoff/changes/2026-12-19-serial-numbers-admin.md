# Serial numbers, step 2: admin screens

Spec: `docs/design/serial-numbers.md`. Built on the API of step 1
(`2026-12-19-serial-numbers-api.md`). Nothing shows for a product whose switch is off.

- **Stock > Serial numbers** (`/stock/serial-numbers`, unit page `/stock/serial-numbers/<id>`):
  `app/(admin)/stock/serial-numbers`, `components/serials/`. The list state (tab, search, product,
  place, sort, page) is in the URL, read by `lib/serial-list.ts`.
- **Product page**: "Track serial numbers" in the Inventory card, part of the form state. Hidden for
  gift cards.
- **Receive items**: `components/purchase-orders/receive-dialog.tsx` draws cards with serials only
  when an outstanding line tracks them, otherwise the old table.
- **Packing**: `components/serials/use-pack-scan.ts` holds the scans for Fulfil items and Create
  shipment. Scans are checked one after another, because a scanner types faster than the answers come
  back. Missing serials warn, they never block.
- **Returns**: `claim-serial-notice.tsx` on returns, exchanges and warranty claims, and "Which serial
  came back?" in the receive dialog when `getForReturn` says `mustPick`. Both are silent when the read
  fails.
- **Start a replacement** on a unit opens `/orders/returns/new-claim` with `order`, `variant` and
  `serial` filled in.

Small API additions: sort `serial_desc` on `serials.list` and `exportRows`, and `trackSerials` on each
line of a purchase order.

Not covered: bulk booking, "Mark as fulfilled" and the Restock button have no scan field; an inbound
shipment marked delivered receives without serials (they show under Missing serials).
