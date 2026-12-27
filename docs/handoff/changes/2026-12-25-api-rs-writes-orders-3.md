# api-rs: writes, orders area round 3 (25 Dec, branch rust-move)

- 5 more admin writes run in Rust, off in production like the rest of api-rs, in
  `apps/api-rs/src/procs/kit_writes_orders3.rs`:
  - `serials.addWithStock` (merchant app scan): units on record, stock raised by the units
    accepted, the same request id replays the first answer.
  - `serials.makeNumbers`: our own numbers, the sticker fit check, purchase order lines, units in
    stock at the places that miss serials; the same request id gives the same numbers.
  - `shipments.splitParcel`: the rest of a parcel moves to a new one, the `order.split` outbox row
    when the customer is told.
  - `orders.returnShipmentToBooked` and `orders.markShipmentCancelled`: records only (nothing goes
    to a courier); the cancel puts the label's units back to Unfulfilled and in stock.
- Hand back to TS: refused splits, bundles' stock, upper-case ids, non-ASCII serials or prefixes.
- Still never ported: refunds, store credit, cancel with money, collect payment, booking or
  cancelling with a courier, labels, sticker PDFs, messages.
- Sweep `tools/parity_writes.ts`: new section `orders4` (fixture keys start with `o4`).
  `PW_ONLY=orders3,orders4`: 103/103 match; answers 78/78, DB diff 103/103, every table the same
  at the end; one fix round (refused shipment moves answer 412). The `orders3` fixture parcels
  moved to positions 101+ (they collided with parcels already on those orders).
- TS note: a refused `shipments.splitParcel` throws a bare `CommerceError` (500), not a 400.
