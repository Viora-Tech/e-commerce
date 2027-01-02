# Rust checkout step 11: the Pay press decided in shadow (off)

Branch `agent-step11` (from `origin/dev` 1884d5537). Step 11 of `2027-01-01-rust-checkout.md` §3.
It is off by default and changes nothing a shopper gets. Next still places every order and starts
every payment. Rust only reads and never calls a gateway or a courier.

## What was already there

- `checkout/place-plan` (`STOREFRONT_RS_PLACE_SHADOW`, 29 Dec): placeOrder as a read-only plan.
  Next compares it field by field, but only for orders TS placed. It skips refusals and double
  submits.
- `checkout/place` (`STOREFRONT_RS_PLACE`, 30 Dec): Rust writes the order; Next starts the gateway.

Step 11 adds the part that was missing before `STOREFRONT_RS_PLACE` can be trusted: the same
**decision** for every Pay press (placed, draft, refused, double submit), with the refusal's reason
and the money, logged without personal data.

## What it does

**Rust** `POST /rs/actions/checkout/place-decision` (`apps/storefront-rs/src/actions/checkout/place_decision.rs`).
It reads one `repeatable read read only` snapshot, which is always rolled back. It answers:

| Outcome | What comes back |
|---|---|
| `replay` | The cart is already converted and has an order. That is TS's `lockCartOrReplay` (a double submit). It answers the order id, whether it is a draft, and `startsGateway` (true only while the attempt is still `created`, as `payPlacedOrder`). |
| `order` / `draft` | Built from place_plan.rs's answer: `money` (subtotal, discount, shipping, payment fee or discount, tax, CGST, SGST, IGST, total), `paymentMethod`, `draft` (`holdMinutes`, `reuse`), and `gateway` (the attempt placeOrder records: provider, amount, `offline` for COD or bank transfer). No contact fields. |
| `refused` | `{code, sub, amountPaise}`. `sub` tells the shopper's messages apart: the checkout rule (`cod_over_limit`, `contact:email,phone`, …), the duplicate kind, `total`/`payNow` for `TOTAL_WENT_UP`, or the discount engine's reason. The amount is the COD limit, the minimum order shortfall or the figure that rose. |

It hands back (501 + `x-rs-fallback`) in these cases:
- Every place-plan hand-back: gift cards, store credit, abroad, pre-order or gift card lines, the
  Delivery options app, COD & RTO app, buyer GSTIN, another currency, no shipping location,
  discount segments.
- `rewrite with another way to pay`: TS's `orderAwaitingAnotherMethod`. That is an unpaid
  checkout whose newest attempt failed or was cancelled with the "went back without paying" mark,
  or failed on the store's keys. TS writes the order again in place; Rust does not plan that.
- **New, also in place-plan: `price changed since the cart`.** TS re-prices stale cart lines first
  (`repriceCartLines`), and Rust's discount engine reads the cart rows itself. So a plain line
  that is not at its live price now hands back instead of giving a wrong plan. This closes the
  known gap written in place_plan.rs for the case where a price really changed.
  `place_write.rs` re-prices on its own transaction before it asks, so it never hits this case.
  (If a price changes between its update and its read, it hands back and Next places the order.
  That is safe.)

Pure parts of place_plan.rs were moved out into functions so they can be unit tested. The
arithmetic is the same: `discount_capped`, `shipping_after_waiver`, `order_total`,
`cod_refusal`, `shown_total_refusal` and `stale_line`.

**Next** (`apps/storefront/src/lib/storefront-rs/place-order-shadow.ts`, pure compare in
`place-order-compare.ts`, wired in `lib/cart-actions.ts`):
- With the switch on, the decision is asked **just before** `placeOrderMaybeRust`, without
  waiting. Asked after, Rust would see the cart converted.
- After TS has answered, in `after()`:
  - Placed: it reads back the order row's money and the attempt TS recorded (by `attemptId`).
  - Replayed: it takes the replayed order id.
  - Refused: it turns the thrown error into the same `{code, sub, amountPaise}` (`tsRefusalOf`).
- Then it logs rows. Every failure is swallowed. The shopper never waits on it.
- It is not asked when `STOREFRONT_RS_PLACE=1` (Rust is then the one writing).
- With the switch off, `checkoutAction` behaves byte for byte as before: the added `.catch` only
  rethrows the same error.

Also fixed: the older `place-plan` shadow logged `ts=<value> rs=<value>` for any field that
differed. That included the order's email, phone, note, business name, GSTIN, device id and the
courier-request note. Those rows now say `ts=* rs=*` (`PRIVATE_FIELDS` in `place-shadow.ts`).

## The switch

`STOREFRONT_RS_PLACE_ORDER_SHADOW=1`, plus `STOREFRONT_RS_URL`, on the storefront. It is new, off
by default and off everywhere. No environment variable was changed anywhere, and there is no
migration. The Rust server needs this branch deployed, because the route is new.

## Reading the log (owner)

```sql
select day, path, reason, hits from rust_handback
where service = 'storefront-rs' and path like 'place-order%'
order by day desc, hits desc;
```

- `same:order`, `same:draft`, `same:refused`, `same:replay`: they agree.
- `differs:<outcome>`: each difference has its own row `place-order:<field>` with
  `ts=… rs=…`. The fields are:
  - `outcome`;
  - `refusal` (`CODE|sub|amount`);
  - `money.totalPaise` and the other money fields;
  - `paymentMethod`;
  - `draft.reuse`;
  - `gateway.provider` and `gateway.amountPaise`;
  - `replay.order`.
- `raced`: TS replayed a cart that Rust still saw open. The first press had not committed when
  Rust's snapshot began, so there is nothing to compare.
- `ts-error`: TS threw something that is not a refusal.
- Any other reason is Rust's hand-back or the ask failing (`timeout`, `unreachable`, …).

Known differences that are expected:
- `CHECKOUT_RULE|state_mismatch` (the state checked against the PIN code): this needs the India
  Post file, which only Node has, so Rust cannot say it.
- A gateway fallback that changes the attempt's provider.
- A webhook or another checkout landing between Rust's read and TS's write.

## Tests

- Rust: 11 new unit tests in `place_decision.rs`, all local fakes, no DB and no network:
  - double submit: the same order, a `created` attempt started once, and asking twice gives the
    same answer;
  - split-tender rows skipped, all-card orders;
  - rewrite marks (went back unpaid, keys refused only when failed, COD never, paid never,
    expired draft never);
  - the returned-mark parser;
  - the decision carries money, draft and gateway but no contact;
  - refusal naming;
  - price changed since the cart;
  - discount + free shipping cap + UPI discount + COD fee stacking;
  - COD limit and blocked PIN (at the limit, shipping counts, 0 = none, junk settings);
  - shown total (total or pay-now rose, figures that are not whole paise);
  - GST within the state (CGST+SGST) against across states (IGST).
  - `cargo test place_`: 19 passed. Full crate: see the report.
- TS:
  - `place-order-compare.test.ts` (new): 8 tests covering the refusal mapping against the real
    core error classes, the compare and the log rows.
  - Run in the `wt-tsc` copy together with `checkout-errors.test.ts`: 12 passed.
  - `tsc --noEmit` on the storefront is clean.
  - Biome check is clean on the five files.

## Not done / next

- **Not run against a database.** There is no parity test run for `place-decision`. The plan
  under it has the DB parity test `tools/actions_parity/place.parity.test.ts`. A next step is a
  `place-decision` step in that file, covering refusals and a double submit.
- The gateway start itself: only what it would be started with (provider, amount) is compared.
  The gateway's session parameters (order ref, receipt, fallbacks chosen) stay Next's. Rust must
  not call a gateway.
- Shadow week plan, as for the other steps: switch it on on dev (storefront restart, quiet hours),
  place test orders, a COD over the limit, a refused code, a double tap, and an unpaid draft tried
  again. Read the rows daily. After one clean week on dev, do one on live. Only then does
  `STOREFRONT_RS_PLACE=1` get the owner's yes.

## Step 11b: the gateway start compared too (same switch, off)

Branch `agent-step11b` (from `origin/dev` 3859ad2a3). Same switch
`STOREFRONT_RS_PLACE_ORDER_SHADOW`, still off everywhere; no environment variable changed, no
migration. Rust still calls no gateway, reads no key and writes nothing.

### What it adds

**Rust** (`apps/storefront-rs/src/actions/checkout/gateway_start.rs`, wired in
`place_decision.rs`). For `order` / `draft`, the decision's `gateway` now also carries:
- `start`: the core request TS hands every adapter (`CreatePaymentInput`): provider, amount,
  currency, market charge, `ref` (order or draft), the attempt key's shape (`uuid:2`), which contact
  fields are given, the delivery address's fields as given or not, billing, the store origin, the
  lines (sorted), the store name, the routed methods and manual capture.
- `params`: what the covered gateway's own create call would carry:
  - Razorpay `orders.create`: amount, currency, receipt shape (`order-#-2`, `draft-D#`),
    `payment_capture`, the notes (keys, shapes, the basket line).
  - Cashfree `POST /orders`: order id shape (`o#_hex8_1`), rupees, which `customer_details` keys
    are sent, `payment_methods`, tags, order note, the idempotency header.
  - Snapmint `POST /api/pub/carts`: order id shape, order value, products, the two return URLs,
    which name parts, mobile, email and IP are sent, billing = shipping.
  - Velocity `POST /merchant/api/orders`: order id shape, rupees, line items with the "Shipping
    and other charges" gap line or the discount, which customer fields are sent.
  - Decentro `POST /v3/payments/upi/link`: reference id shape, rupees, purpose, expiry.
  - A request the adapter would refuse answers `{error}` with the adapter's fixed text (no
    10-digit mobile, no IP, no address, under ₹5, …).
  - Cash on delivery, bank transfer and the QR-only ways have no gateway call (`params: null`).

It reads, on the same read-only snapshot: the store's name and payment settings
(`methodsForGateway` without `supports`, `captureModeFor`), the primary domain plus
`STOREFRONT_URL` (`storefrontOriginFor`), the variants' SKUs, the cart's tracking IP, and for a
draft written again its newest attempt number. Next now sends `shopperIp` in the ask.

**Core** (`packages/core/src/payments/attempts.ts`). `claimAttempt`'s request building moved
into an exported read-only `paymentRequestFor(ctx, attempt, options)`. `claimAttempt` calls it,
then writes the market charge as before. The behaviour is the same, only the order of two
statements inside the claim transaction changed (the charge is written after the request is
built; nothing reads it in between).

**Adapters.** `buildCashfreeOrder(input, notifyUrl)` is Cashfree's create-order body and headers,
moved out of `createPayment` unchanged; the 68 Cashfree tests pass. Razorpay's index now exports
`buildReceipt` and `buildOrderNotes` (they already existed).

**Next** (`gateway-start-view.ts`, used by `place-order-shadow.ts` and `place-order-compare.ts`).
After TS has started the payment, in `after()`, the shadow rebuilds the request read only from the
attempt TS recorded (`paymentRequestFor`, in its own transaction; a failure only leaves the start
out). It then runs each covered adapter's own pure builder on it (`buildReceipt`,
`buildOrderNotes`, `buildCashfreeOrder`, `buildSnapmintCart`, `buildVelocityOrder`,
`decentroReferenceId`) and turns the result into the same view. The compare flattens both views and
logs one row per differing leaf: `place-order:start.<path>` or `place-order:params.<path>`, with
`ts=… rs=…`. This only happens when both sides have a start and name the same gateway.

### Privacy

- Name, phone, email, IP and every address field are only `*` (given) or `null`, in both views.
- `flattenView` masks those leaves again before any row is written, even if a view forgot to.
- Order ids, order and draft numbers and attempt keys are shapes.
- Nothing from a gateway's saved settings is read or compared: keys, merchant id, consumer URN,
  notify URL, display name, EMI type. Those parts of a call are left out on both sides.
- An adapter error that is not one of the fixed refusals is logged by its name only.

### Expected differences

- `start.storefrontOrigin` and Snapmint's return URLs differ when the Rust server's
  `STOREFRONT_URL` differs from Next's.
- `params.notes.basket` (Razorpay): the line order as TS reads the order lines back. Lines in the
  other views are sorted.
- A draft that is paid before `after()` reads it back now has an order number: `ref`, the receipt
  and the ids show the order shape.
- Snapmint in local development: TS uses `127.0.0.1` for a missing IP, Rust does not.
- Not compared: the browser side of a start (Razorpay/Cashfree Checkout options, prefill,
  display blocks), because it depends on saved settings. Gateway fallbacks are not compared
  either, because each is its own attempt row.

### Tests

- Rust: 12 new unit tests with fakes, no DB and no network.
  - `gateway_start.rs`: one per gateway, plus the JavaScript number and UTF-16 clip rules,
    mobiles and IPs, routing and capture read without keys, and offline ways.
  - `place_decision.rs`: the decision carries the start, masked.
  - Every gateway's view is checked against one shared fixture
    (`gateway_start_fixture.json`); Next's test checks its own views against the same file.
  - `cargo test checkout::`: 94 passed. Full crate: see the report.
- TS, run in the `wt-tsc` copy:
  - `gateway-start-view.test.ts` (new, 6 tests) and `place-order-compare.test.ts`: 14 passed.
  - `payments-cashfree`: 68 passed.
  - `tsc --noEmit` on the storefront is clean, and Biome is clean on the eight files.
- Not run: the DB-backed core tests (`payments/attempts.test.ts`, `order/place-order.test.ts`),
  which need the test database. The refactor keeps the same queries and writes.
