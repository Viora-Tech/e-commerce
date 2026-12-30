# Rust storefront writes shop orders (behind STOREFRONT_RS_PLACE)

30 Dec 2026. Branch `worktree-agent-a71ff75010823c57b`, from dev f798075c8. Off by default.

## What changed

- **Rust write path** `POST /rs/actions/checkout/place`
  (`apps/storefront-rs/src/actions/checkout/place_write.rs`). It runs placeOrder's steps and
  writes their rows in ONE read committed transaction with `app.store_id` set (`WTx::begin`, like
  `withStore`). It commits only when the order is placed. The maths is place_plan.rs's
  (`place_facts`), run on the same transaction. Nothing is forked: the plan now also hands back the
  routed parcels, the per-parcel money and tax, the order tax and origin, the zone rate, the
  discount and the contact (`Facts`).
- **What Rust writes:**
  - the cart row lock and the re-price (`repriceCartLines` + `priceDealExtras` with the checkout's
    code and contact);
  - locks on the stock rows, then holds per parcel line;
  - `inventory.low` / `inventory.out` when stock crosses a threshold;
  - for a draft, the hold given straight back (as TS);
  - the ad click kept (`orderAdClick`);
  - the customer, with the encrypted phone and blind index, and the address;
  - `customer.updated` and the marketing consent (event + `customer.subscribed`);
  - the order or draft number from `store_counter`;
  - the order row, `order.placed` and `order.transfer_requested`;
  - the lines and the courier-request note;
  - the parcels and their lines;
  - the discount uses (claimed under the discount row lock; a draft only notes them);
  - the payment attempt 1 (`<order id>:1`, `attempt_<key>`, created);
  - `recomputeOrderStatuses`, and the cart marked converted.
- **Rust hands back (501, nothing written):**
  - a cart already converted (the repeat submit: TS replays the same order);
  - every place-plan hand-back: gift cards, store credit, abroad, pre-order or gift card lines,
    delivery app, COD/RTO app, buyer GSTIN, other currency, segments;
  - pre-order campaign lines;
  - an open draft written again or closed;
  - stock made from other items (bundles);
  - an ad click time that is not an ISO time;
  - no `SETTINGS_SECRET`;
  - any Rust error before the commit.
- **Core:**
  - `placeOrderAndPay` is split. Its after-commit part is now `payPlacedOrder`, which starts the
    gateway attempt.
  - New `findPlacedForCart`: the cart's order, read under the cart lock with a lock timeout.
  - `checkCheckoutPincode` is exported.
- **Next** (`apps/storefront/src/lib/storefront-rs/place-write.ts`, the rule in `place-rule.ts`):
  - `checkoutAction` calls `placeOrderMaybeRust`.
  - With the switch off, it calls `placeOrderAndPay` exactly as before.
  - With it on, Next runs the PIN code / state check first (the India Post file is Node-only),
    then asks Rust.
- New copy `checkingOrder` in `data/checkout-errors.ts`.

## The backup rule (place-rule.ts)

- `200 {placed}`: Rust committed. Next starts the gateway (`payPlacedOrder`) and never places
  again.
- `200 {refused}`, 501, 403, 404, or a refused connection: Rust wrote nothing. Next places the
  order itself (TS refuses a refused cart with its own error).
- A timeout, a network error after sending, a 500/502/503/504, or an answer that is not
  understood: Rust may have committed. Next never places. It reads the cart's order under the
  cart's lock (`findPlacedForCart`, 10 s lock timeout). If it finds the order, Next uses it and
  starts its gateway attempt. If not, the shopper sees "We could not confirm your order just now…"
  and taps Pay again; a second Pay finds the converted cart and gets the same order.
- Each answer is logged to `rust_handback` (service storefront-rs, path `place`, reason
  `placed` / `refused:<code>` / `handback:<why>` / `unknown:<why>`).

## After the commit (still TS, as before)

- `payPlacedOrder`: `startPaymentAttempt` / `startPaymentWithFallback` (Razorpay, Snapmint,
  Cashfree… order creation).
- In `checkoutAction`:
  - keys-refused handling;
  - clearing the cart and buy-now cookies;
  - `rememberCheckoutAddress`;
  - `afterOrderPlaced`;
  - `nudgeOutbox`;
  - the redirect.
- Emails and WhatsApp messages go out from the outbox events Rust wrote.

## Tests

- Rust unit tests: 313 pass. New ones cover the blind index (a fixed vector computed with node
  crypto), the encrypted phone read back by the secrets reader, ad-click parsing and the
  7-day window, stock crossings and the shipping snapshot.
- Backup rule: `apps/storefront/src/lib/storefront-rs/place-rule.test.ts`, 14 tests, using fake
  fetch and fake dependencies.
- Write parity: `apps/storefront-rs/tools/actions_parity/place-write.parity.test.ts`.
  - It uses two identical stores: TS on A, the real backup rule on B. After every case it compares
    every row in 16 tables.
  - Cases: COD, resubmit, prepaid draft, draft again, COD after own draft, transfer, split parcels,
    one line split, out of stock, low stock, gift card, store credit, pre-order, consent, answer
    lost after commit, COD fee + zone, prepaid order, code on cart, typed code, one-use code, used
    up code, quantity breaks, double tap.
  - `real-host-guard.ts` fails the run if any non-loopback host is contacted.
  - Run on 30 Dec after rebasing on dev 84892854c: 23 cases, 15 placed by Rust, 4 refused,
    5 handed back, 3,125 rows compared, 0 differences. Command:
    `RS_BIN=<debug storefront-rs> TEST_WORKERS=1 bunx --no-env-file vitest run --maxWorkers=1 --config apps/storefront-rs/tools/actions_parity/vitest.config.mts place-write`.
  - What the first run found, fixed:
    - **Order line order (real bug).** Rust made line ids with `NEW_ID` (random bits below the
      millisecond), so two lines written in the same millisecond could sort in either order;
      account orders, the parcel view and replacements list lines by id. Rust now makes the
      order's line ids in line order (`ordered_new_ids`: one millisecond, the position in
      `rand_a`), like TS's monotonic `newId()`.
    - Test only: payment refs from the shared `FakePaymentProvider` counter are blanked; the
      "out of stock" cart gets its line straight in the table (addToCart refuses a sold-out
      item); the quantity breaks case installs the app first; "draft written again" and "COD
      after own draft" are refused as duplicate checkouts by TS on dev now, and by Rust the same
      way (a refusal still goes to TS on B).
- Also run: core place-order / checkout draft / store credit / attempts / pre-order tests
  (12 files, 150 pass), `place-rule.test.ts` (14 pass), Rust unit tests (315 pass), storefront
  and core type check (only error: `market-currency-payment.test.ts`, not touched here).

## Checked risks

- An "unknown" answer whose order was placed by another request (a double tap where the second
  call to Rust times out) runs `afterOrderPlaced` and `payPlacedOrder` a second time. Both are
  safe twice: automation enrolment is `on conflict do nothing`, conversions only move active
  runs, the referral cookie is taken once, and the attempt's claim lets one caller start the
  gateway.
- `checkingOrder` is English only, like every other message in `data/checkout-errors.ts` (that
  file has no Hindi overlay).

## Turning it on

Set `STOREFRONT_RS_PLACE=1` (needs `STOREFRONT_RS_URL`). This env change restarts the storefront.
When the switch is on, the shadow plan (`STOREFRONT_RS_PLACE_SHADOW`) is not asked. No migration.
