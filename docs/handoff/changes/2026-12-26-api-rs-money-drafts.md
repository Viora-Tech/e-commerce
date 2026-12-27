# api-rs money rounds 16-18: refunds, Cancel order, drafts, packing, exchange, routing (unswept)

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

## Round 17 (same day, `PW_ONLY=money17`)

New file `kit_writes_money17.rs`, routed in `kit_routes_money16.rs`:

- **`orders.draftMarket`:** the market, pricing, unsold lines and selling countries.
  - TS logs this read as a change (#1952), so Rust writes the same activity row.
- **`orders.takeOverCheckoutDraft`:** the whole take-over:
  - the refusals: not found, not a checkout, paid, in progress, shopper paid, split tender;
  - open tries cancelled and marked;
  - discount uses deleted, with counted ones given back;
  - the fee or discount folded the way `foldPaymentAdjustment` does it;
  - both timeline lines.
  - It hands back when a try has a checkout session, because TS asks the gateway (`fetchStatus`).
- **`orders.reserveDraft`:** a draft with no shelf stock to route (no catalogue lines, or gift cards only).
  - Any old hold is given back first.
  - It hands back for lines `routeAndReserve` would route, a date in the past (TS 500), and date strings with more than milliseconds.
- **`orders.fulfil`:** packing by hand through `kit_writes_orders7::fulfil_lines`.
  - `orders.fulfilAll` was split so both procedures share it; fulfilAll itself is unchanged.
  - It hands back `sameBoxAs`, `providerId` and upper-case line ids.
- **`returns.exchange`:** a free staff draft made by `kit_writes_orders8::create_draft`.
  - Its lines are the same items, the size asked for, or the lines given.
  - The return is then resolved as an exchange.
  - The also-needed `drafts.write` is checked.
- **`returns.reship`:** only the refusals (unknown return, no courier switched on, not an RTO, not received).
  - The re-ship books a courier, so it hands back.

## Still TS

- `orders.edit`, `orders.editPreview`: `editOrder` / `previewOrderEdit` (edit-plan, edit-rules,
  edit-settle, edit-stock, ~1,300 lines with GST and parcel planning).
- The draft engine: `quoteDraftShipping`, `checkDraftDiscount` and `convertDraft`.
  - They depend on the shipping-rate engine with live courier quotes, the discount engine, and `routeAndReserve`. None of these is in api-rs yet.
- The courier booking itself (`createShipmentForOrder`).
  - When the courier refuses, TS writes a timeline line, and for "no tracking number" a 24-hour mark. It does this after the booking's transaction has rolled back (`context.afterRollback`).
  - api-rs has no write after a rolled-back call: `Ctx` holds no pool, and main.rs drops the transaction on any error.
  - So every booking, including the re-ship, goes to TS whole.
  - Porting it needs the pool and an after-rollback list on `Ctx` first.
- `orders.replacement` (the read view). The replacement writes were already ported in kit_writes_orders5.

## Duplicated code (fold later)

`refund_payment` is `orders_refund`'s core from kit_writes_money.rs made callable;
`refund_presentment`, `slice16` and `ensure_parcels` copy private helpers of kit_writes_money.rs
and kit_writes_wave_o3.rs. The zod programs `zod/in_m16_*.json` and `in_m17_*.json` come from
`tools/zod_input.ts`, run from the confirm worktree on E: with confirm-sweep.sh's NODE_PATH.
The regenerated `in_m16_*` matched the hand-written ones. `in_m17_fulfil.json` takes
`trackingNumber` and `trackingUrl` from `in_ord7_fulfil_all.json`, because the generator can't
express the refine and the url format; Rust checks them in code.

## Harness

`PW_ONLY=money16` (needs the TS Razorpay adapter with `RAZORPAY_BASE_URL`, as money14). Store
payments are set to COD + Razorpay on the fakes for the section and put back afterwards. Every
case also compares store credit and gift card balances, the stock rows of the two variants, and
the requests each side sent its Razorpay fake.

`PW_ONLY=money17` doesn't need any fakes. It writes its own drafts, payments, parcels, an address
and returns. Every case also compares:
- the stock rows;
- the section's orders (draft hold, source, discount, total, adjustment);
- their payment rows and shipments;
- the discount's use count.

For the reship cases, `store.shipping` is set to `{}` and put back afterwards.

## Round 18 (`PW_ONLY=money18`)

- `sf_discounts.rs` is a copy of storefront-rs `actions/discounts.rs`. The changes: imports through `sf_shim.rs` (a `WTx` over the api-rs transaction, plus `deal_arm_b`), `IndexMap` replaced by an ordered Vec (api-rs has no indexmap crate), and `context_for` made public.
- `orders.checkDraftDiscount` is `checkDraftDiscountCode` (`checkCodeOn` + `applyDiscount`). It is a read with no activity row.
  - Hands back: custom items, lines without a variant, codes limited to customer segments.
- Stock routing is `routeOrder` and `routeAndReserve` inside `watchStockCrossings`, reusing orders4's `family` / `sellable` / `write_crossings`. `orders.reserveDraft` now holds routed stock.
  - Hands back: bundles, products with a pre-order switch or campaign, no fulfilling location, and refusals (CannotShipToState / OutOfStock are unmapped in TS, so TS answers 500).
- `orders.convertDraft` answers its refusals:
  - 404 for an unknown draft;
  - 409 "already placed";
  - 400 when there are no lines or no shipping address.
  - Placing the order and a checkout draft hand back.
- Not done this round: `quoteDraftShipping`, placing a draft, `orders.edit`/`editPreview`, `orders.replacement` (read), `billing.*`.
- The section sets LOC to fulfil online orders and restores it afterwards. Routing expectations become "fallback" when V1/V2 is a bundle or may be on pre-order.

## Round 19 (`PW_ONLY=money19`)

New `kit_writes_money19.rs` and `sf_zone.rs`:
- `orders.replacement`: the Replacement card, with the profit (only with `analytics.read`) and the GST facts (only with the GST invoices app). It writes TS's activity row, because the catalogue misses it as a read.
- `orders.editPreview`: whole.
- `orders.edit`: the refusals only (not editable, plan refusals, "paying online right now"). Saving hands back.
- `orders.quoteDraftShipping`: the storefront's zone engine, copied as `sf_zone.rs`. It hands back custom items, a missing default profile, and courier-priced rates abroad.
- Not done: placing a draft, saving an edit, `billing.*`.
- The section writes its own orders, lines, a replacement link and payments. Every case also compares those orders' totals and labels, their lines and their payments.

## Round 20 (`PW_ONLY=money20`)

New `kit_writes_money20.rs`:
- The GST engine copied from tax/gst.ts, tax/parcel-gst.ts and tax/origin.ts (`taxParcels`).
- `orders.convertDraft` now places a staff draft: discount use counted (409 when out of uses), old hold given back, stock routed and held, each parcel's GST and money, parcels written, cost at sale, order number, payment due date, the pending payment for the method (none when the total is 0: method `store_credit`), recompute, `return.exchanged` for an exchange draft, `order.placed`.
- Hands back: abroad, store credit applied, saved delivery routes, a variant's own pre-order setting, a line without a variant, `OutOfStock`, routing's own hand-backs.
- `orders.edit` saving still hands back whole (line/stock/parcel/GST changes, `settleEditMoney` with gateway refunds and pay-link emails).
- The section writes its own drafts (DL, KA, abroad, gift card only, store credit, out of stock, nothing to pay, a reserved number). Every case compares orders (number, statuses, method, tax, origin, due date), lines (cost at sale), payments, parcels with their lines, stock, the discount's use count and uses, and outbox rows.

## Round 21 (`PW_ONLY=money21`)

New `kit_writes_money21.rs`; `orders.edit` now saves in Rust after money19's refusals:
- Lines: remove (restock or not), change quantity or price, add catalogue items and custom items. Stock follows: released or written off where the parcel held it, added units routed and held (new parcel once the others are packed; a held order's new parcel is held too). Empty parcels are cancelled, fully packed ones fulfilled.
- GST worked out again per parcel with money20's engine; a packed parcel the edit did not reprice keeps its money and GST.
- Money: unpaid orders move the open COD/manual payment to the new total. Paid orders open a balance for more owed, or keep / refund by hand / refund to an offline original (refund rows and `refund.created`).
- The timeline note, `order.edited`, the activity row, the order row back with the settlement.
- Hands back before any write: "Email the payment link" with more owed, and a refund to a gateway payment. Hands back inside the transaction: no parcels yet, routing hand-backs, out of stock, held parcels with different holds, stored GST Rust cannot copy exactly.
- The section writes its own orders (COD, manual, paid by hand, paid COD with an open balance, paid by Razorpay, shipped with a packed parcel, held, a line on a return), with a parcel each at LOC. Every case compares orders, lines, payments, refunds, parcels with their lines, stock, adjustments, notes and outbox rows. LOC fulfils online orders for the section and is put back after.

## Round 22 (`PW_ONLY=money22`)

New `kit_writes_money22.rs`; the draft and edit cases rounds 18-21 handed back:
- A shopper's checkout draft converts in Rust (hold given back, routed again, code counted, number, `order.placed` unless paid online at checkout).
- Abroad drafts (COD refused, market checks, export IGST / LUT), store credit applied (balance locked, payment captured), saved delivery routes (parcel ids stamped back), lines without a variant, a variant's own pre-order setting, pre-orders on hold and over their limit, bundles through their components, out of stock worded per line, non-ASCII emails with a code.
- `orders.edit`: the pay-link request (note, `balance_requested_at`, `order.balance_requested`) and refunds to the original gateway payment via money16 (sealed: no hand-back after the gateway is asked).
- Still hands back: courier-priced draft rates abroad (TS keeps live quotes in process memory), no online location, odd pre-order formats, unusual country codes, U+0085/U+FEFF emails, gateways without an adapter.
- The section writes its own drafts and orders; Razorpay fakes for the gateway refund case. Every case compares orders, lines (pre-order fields), payments, refunds, parcels with lines, stock, store credit, discount uses, notes and outbox. Not built or swept.

