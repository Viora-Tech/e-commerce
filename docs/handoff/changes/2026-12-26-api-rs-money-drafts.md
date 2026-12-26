# api-rs money round 16: refund options, Cancel order, return refunds (unswept)

Branch rust-move. Written in bulk; `cargo check` only (no exe built, no sweep run: the main
agent builds and sweeps). The harness section is `PW_ONLY=money16`.

## What moved to Rust

New files `apps/api-rs/src/procs/kit_writes_money16.rs` and `kit_routes_money16.rs`:

- **`orders.refundOptions`:** how much is left to refund, whether it can go back to the original
  payment, and through which gateways (`refundOptions`). A read: no activity row (TS lists it in
  NOT_A_CHANGE).
- **`orders.cancel`:** the whole `cancelOrderByStaff`:
  - the refusals (not cancellable, needs a refund decision on bulk cancel, payment in another
    store, cancellation charge rules, original route not possible);
  - `cancelOrder`: the order archived when the store archives cancelled orders, each live parcel
    giving back its unpacked units at its location (restock on: committed drops; off: on hand and
    committed drop, logged as `other`, through a bundle's recipe), held store credit released,
    coupon uses uncounted, gift card and store credit money back on the same balances,
    `order.cancel_notice` or `order.cancelled`, `recompute`;
  - `refundOrderAmount`: what is left, less the charge, back by the chosen route (Razorpay,
    Cashfree, Snapmint, Velocity, Decentro, recorded by hand, store credit), `refund.created` each;
  - the timeline note, word for word.
- **`returns.refund`** and **`returns.storeCredit`:** `refundReturn` / `storeCreditReturn` with
  `payBack`, the store credit cap (`returnValue`), the return row and `return.refunded`.

## Money safety

- A gateway refund cannot be undone. Every case that would hand back to TS is checked before the
  first gateway call: a gateway without a Rust adapter, a store credit holder TS would create from
  the order's email or phone, a return holding exchange stock, a refund note cut through a UTF-16
  pair.
- After the first gateway call `seal` turns any hand-back into a plain 500. The transaction rolls
  back as it does in TS when a later step throws, and TS never runs the same refund again.

## Hands back to TS

- cancel: an imported order (TS takes it over first), an order with no parcels yet (TS plans
  them), a parcel with no location, "Also cancel courier label" (`cancelShipmentId`), store credit
  without `SETTINGS_SECRET`, a missing or approval-held `orders.refund` grant.
- Any refund through a gateway with no Rust adapter.
- Store credit whose holder would be a new customer.
- A return holding exchange stock.

## Not ported this round (still TS, unrouted)

- `orders.edit`, `orders.editPreview`: `editOrder` / `previewOrderEdit` (edit-plan, edit-rules,
  edit-settle, edit-stock, ~1,300 lines with GST and parcel planning).
- `orders.fulfil`, `orders.replacement`, `returns.exchange` (draft creation), `returns.reship`
  and the courier booking itself (`createShipmentForOrder`, with the after-rollback hook that
  cancels a courier booking if the transaction rolls back). No booking is ported, so no
  after-rollback hook was needed yet.
- The draft engine: `quoteDraftShipping`, `checkDraftDiscount`, `draftMarket`, `reserveDraft`,
  `convertDraft`, `takeOverCheckoutDraft`.

## Duplicated code (fold later)

`refund_payment` is `orders_refund`'s core from kit_writes_money.rs made callable;
`refund_presentment`, `slice16` and `ensure_parcels` copy private helpers of kit_writes_money.rs
and kit_writes_wave_o3.rs. The zod input programs `zod/in_m16_*.json` were written by hand from
the routers' schemas (same nodes `tools/zod.ts` writes); regenerate them with `tools/zod_input.ts`
when a module path is handy.

## Harness

`PW_ONLY=money16` (needs the TS Razorpay adapter with `RAZORPAY_BASE_URL`, as money14). Store
payments are set to COD + Razorpay on the fakes for the section and put back afterwards. Every
case also compares store credit and gift card balances, the stock rows of the two variants, and
the requests each side sent its Razorpay fake.
