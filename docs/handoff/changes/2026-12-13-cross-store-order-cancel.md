# Cancel and delete an order whose rows sit in another store (Claw #2573, 13 Dec 2026)

## The bug on live

Claw Gears #2573 (`01a26021-def8-7341-a8c3-025efd9b3246`) could not be cancelled. `orders.cancel`
with Refund: Later returned a bare 500, even after #1870 (156f2fe5d, migration 0296).

## The real exception

```
duplicate key value violates unique constraint "fulfillment_order_position"
  at createFulfillmentOrders (fulfillment-orders.ts)
  at ensureFulfillmentOrders
  at cancelOrder (status.ts)
  at cancelOrderByStaff
```

The 10 Dec webhook bug (`2026-12-12-store-scope-order-number.md`) ran `convertCheckoutDraft`
inside Waimers' transaction, so it wrote the order's **parcel** (`fulfillment_order` and its
lines) with Waimers' `store_id`. It also wrote the payment, the `order.paid` event, the GST queue
draft, the note and the notification there. 156f2fe5d only handled the payment.

On Cancel, `cancelOrder` → `releaseFulfillmentOrders` → `ensureFulfillmentOrders` ran in Claw
under RLS. It could not see the parcel, so it took the order for one "placed before parcels
existed" and wrote a new parcel at position 1. `(order_id, position)` is unique, and a unique
index ignores RLS, so the insert failed with Postgres 23505. That error is not a
`CommerceError`, so it came back as INTERNAL_SERVER_ERROR. The refund guard from 156f2fe5d
runs earlier and still works.

Delete order would also have failed. `purgeOrderRows` deletes only the store's own rows. The
Waimers payment, parcel and GST draft still point at the order, and a foreign key check ignores
RLS, so the final `delete from "order"` would have failed with 23503 (another 500).

## Fix

Migration **0298_order_rows_elsewhere** adds three SECURITY DEFINER functions. Each one:

- acts only on rows that reference one order id;
- runs only when that order belongs to `p_store_id`;
- runs only when `p_store_id` is the transaction's own `app.store_id`.

Otherwise it returns nothing, or raises.

- `order_rows_elsewhere(store, order)`: names the kinds of the order's rows that sit in another
  store (payment, fulfillment_order, invoice_draft, invoice_numbered, outbox_event, …). It
  returns names only, never the rows.
- `adopt_order_parcels(store, order)`: moves the order's parcels from another store into the
  order's store, but only parcels that ship from one of the order's store's locations. Live:
  routing on the RLS-bypassing login found Claw's stock at Claw's location. It returns how many
  parcels are still elsewhere.
- `purge_order_rows_elsewhere(store, order)`: Delete order only, and only for a cancelled,
  archived or test order. It deletes the order's payment, refunds, parcels, shipments,
  unnumbered GST drafts, discount uses, notes, notifications and outbox events in another store.
  First it clears links to them (invoice and shipment parcel ids, gift card ledger links). It
  refuses when an order line, a return or a numbered GST document of the order is elsewhere.

Code:

- `ensureFulfillmentOrders` (`order/fulfillment-orders.ts`): when it sees no parcel, it adopts
  parcels first. If any parcel is still elsewhere, it writes none, so it never makes a second
  set. Cancel then releases the adopted parcel's held stock like any order's.
- `deleteOrder` (`order/delete-order.ts`): lists the rows elsewhere. It refuses with
  `ORDER_ROWS_OTHER_STORE` ("This order has … saved under another of your stores, so it can't be
  deleted here. Archive it instead.") when items, a return or a numbered GST document are
  there. Otherwise it purges them, then its own rows, then the order.
- Helpers `orderRowsElsewhere`, `adoptOrderParcels`, `purgeOrderRowsElsewhere` are in
  `order/store-scope.ts`.
- A refund on such an order is still refused with BAD_REQUEST "This order's payment belongs to
  another store; choose Refund: Later" (156f2fe5d, unchanged).

Limits:

- A parcel at another store's location stays where it is, and its held stock is not released.
  This is not expected on live; adjust stock by hand if it happens.
- The Waimers payment row of #2573 is deleted with the order. Waimers' own order #2579 is not
  touched.

## Tests

`packages/api/test/order-cross-store-cancel.test.ts` (7 tests) calls the real `orders.cancel`
and `orders.deleteOrder` on the `app` login:

- all rows in Claw;
- rows in Waimers with the parcel at a Claw location (live): adopted, cancelled, stock released;
- rows in Waimers with the parcel at a Waimers location: left alone, no duplicate;
- a refund refused with BAD_REQUEST;
- a numbered GST document elsewhere blocks Delete;
- the functions do nothing for a store that is not the transaction's;
- Waimers' own order is untouched.

Before the fix, the cancel tests failed with the 23505 above.

## On live after release (worker applies 0298 on start)

1. Claw Gears admin → Orders → #2573 → More actions → **Cancel order**. Pick a reason, leave
   **Restock items** on, untick **Send the customer an email**, and under **Refund payment**
   choose **Later**. Then confirm.
2. Same page → More actions → **Delete order**. Type `2573` and confirm.
