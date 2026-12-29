# Rust checkout: the steps before placing the order (29 Dec 2026)

Branch `rs-checkout` (from `origin/dev`). Plan item 2 in `apps/storefront-rs/docs/actions-plan.md`.
Everything stays **off**: the routes sit under `/rs/actions/...`, which answer only when
`STOREFRONT_RS_ACTIONS` is set, and Next does not call the two new routes yet. Nothing here
writes orders, stock or payments.

## What changed

1. **Live courier calls inside the delivery quote** (`src/actions/checkout/live.rs`):
   `gatherProviderAnswers` / `askProvider` from core `shipping/delivery-options/quotes.ts` and
   `health.ts`. A fresh cached answer (under 6 h) is used as is. A breaker that is open (3 failures
   in 60 s keep it open for 300 s) gives "Skipped since ...: failing". Otherwise the courier is
   asked, with 800 ms to answer, or 3,000 ms when nothing is cached. If time runs out, a stale
   answer or a failed answer with `lateKey` stands in, and the late answer is still written to the
   cache when it arrives. Every call writes the health list (LPUSH / LTRIM 50 / 1 day), the hourly
   counters and the failure count and breaker. The answer is cached as `{at, answer}` for 7 days.
   The 10 domestic adapters (Delhivery, Shiprocket, RapidShyp, Shipway, Blue Dart, DTDC,
   Xpressbees, Ekart, Shadowfax, and the demo courier) are copied from api-rs's ports
   (`apps/api-rs/src/procs/courier_*.rs` → `src/couriers/`). Only their imports changed. The
   environment variable that points them at the fake courier server is now
   `STOREFRONT_RS_COURIER_FAKE`. The tests never call a real courier.
2. **Carts split by location and by product rules** (`src/actions/checkout/split.rs`):
   `previewCartParcels` routing (`routeOrder`: buyer's state first, fewest locations, transfers,
   pre-order on hold, the location's GSTIN state), then `cartDeliveryParcels` (pickup PIN, value
   share, keep one parcel) and `quoteParcelDeliveries`. A parcel whose products' rules share no
   courier is split with `ruleGroups` / `ruleSplitter` and asked again. The answer and the
   snapshot carry `parcelDates` and `parcels`. Asking again with a quote id reads a split snapshot
   back.
3. **Ways to pay** (`src/actions/checkout/methods.rs`, `pay_settings.rs`):
   `POST /rs/actions/checkout/methods` `{currency?}` → `storeCheckoutMethods`. It covers the
   installed gateways, opening the saved secrets, each factory's `validateConfig`, switched-off
   gateways, the manual rows, `providersForBuyer`, `hiddenGateways` during the cool-down,
   `methodsForGateway` routing, adjustments, test mode, Velocity's order limits and
   `methodsAbroad`. It uses the full `parsePaymentSettings` schema, copied from api-rs.
4. **Discount line** (`src/actions/checkout/discount_view.rs`):
   `POST /rs/actions/checkout/discount` `{contact?: {email, phone}}` → `cartDiscountView`. It
   resolves once with the signed-in shopper and the contact, then again for the signed-in shopper
   alone when the code was refused for that contact. It returns `codeRejected`, the label, code,
   amount and free shipping. `Rule` now carries `code`, and `store_credit.rs` has
   `session_shopper` (customer id + email).

## What still hands back to Next (501 + `x-rs-fallback`) and why

- Delivery quote:
  - an active courier Rust does not know, or saved settings that do not make an adapter;
  - an adapter answer the port cannot read (rate calls only read, so Next simply asks again);
  - no location that ships online orders and no default location (TS creates one, which is a
    write);
  - a snapshot parcel that is not variant ids;
  - a delivery date that is not a calendar date.
- Ways to pay:
  - a Razorpay OAuth token due for renewal (TS calls Razorpay and saves the token);
  - an unhealthy gateway whose key re-check is due (TS claims the re-check and calls the gateway);
  - a stored key that no secret opens;
  - a staff-only sandbox (Velocity on test keys) while the `wc_staff_as` marker cookie is set.
- Discount line: the Quantity breaks app (a tiered discount, or an open free-gift pick). The
  chips, nudges and gift reminders are not ported, so stores with quantity-break deals running
  (Waimers) always get this answer from Next for now.

## Proof

- `cargo test` (storefront-rs): see the agent report for the numbers. The new unit tests cover
  the courier answer shapes and port errors, routing and parcel composition, en-IN delivery
  ranges, payment-method resolution (routing, rows, abroad, hidden, staff-only, token refresh)
  and the gift check.
- Parity (TS vs Rust): `tools/actions_parity/delivery-live.parity.test.ts` is new. It covers live
  answers, failures, the breaker, stale answers, split by location, pre-order on hold and split
  by rule. Both sides use the api-rs courier fakes served from node (`courier-fake-node.ts`; the
  TS side goes through `courier_fetch_shim.ts`). `delivery-quote.parity.test.ts` was updated: its
  old hand-back steps are gone. **Neither has been run.** The worktree has no node_modules, and
  `bun install` was not allowed. Run it from a checkout with node_modules:

  ```
  RS_BIN=<target>/debug/storefront-rs.exe TEST_WORKERS=1 bunx --no-env-file vitest run --maxWorkers=1 \
    --config apps/storefront-rs/tools/actions_parity/vitest.config.mts delivery-live delivery-quote
  ```

  The fixtures in `delivery-live` (courier settings shapes, location columns such as
  `courier_pickup`) were written from the schema and the api-rs harness. Expect a first round of
  fixture fixes.
- There is no parity test yet for `checkout/methods` or `checkout/discount`.

## Next

Run the parity above and fix what differs. Add parity for methods and discount. Port the
Quantity breaks parts of the discount line. Have Next call the two new routes behind the same
flag. Then placeOrder (plan item 3).
