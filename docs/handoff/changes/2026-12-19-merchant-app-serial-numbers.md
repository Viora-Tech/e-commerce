# Serial numbers, step 3: the phone app

Design: Figma nodes 1376:9385, 9475, 9565 and 9655. The rules are the server's (`serials.*`, see
`2026-12-19-serial-numbers-api.md`); the app only asks and keeps scans until they are saved.

- **Store tab › Serial numbers** (`/serials`, needs `inventory.read`): search by serial, order or
  customer, look up with the camera (`/serial-find`), receive a purchase order, and the products
  with units that have no serial yet.
- **Scan into stock**: `/purchase-orders` › `/purchase-order/[id]` › `/receive/[id]?line=`. The app
  had no receiving, so this is the smallest one: only products with serial numbers are received here.
  The member types how many units came in; the count is never taken from the scans.
- **Scan stock you already have**: `/serial-add/[id]` (a variant id). The stock count does not change.
- **Pack**: a "Serial numbers" card on Create shipment opens `/pack/[id]?parcel=`. The picked serials
  go out with `orders.createShipment`. Booking without them is always possible, with a warning.
- **One unit**: `/serial/[id]`. "Start a replacement" opens the order: the app cannot start a claim yet.

Good to know:

- Scans live in memory (`lib/kept.ts`): they outlive a screen and a lost connection, not a closed app.
- Receiving twice would count the stock twice. After a lost answer `use-receive.ts` reads the
  purchase order again and only offers to send once more when its count did not move.
- `scanKey` repeats `serialKey` of `@commerce/core/serials` without `\p{C}`, which the phone's engine
  may not know. `test/serials.test.ts` compares the two.
- The serial scanner does not read EAN and UPC barcodes: every box of a product has the same one.
- `purchaseOrders.get` lines must carry `trackSerials` (added with the admin screens).
- Not in the app yet: choosing which unit came back when a return is received (`mustPick`).
