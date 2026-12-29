# Rust placeOrder in shadow + Next asks Rust for ways to pay and the discount line (29 Dec 2026)

Branch `rs-place` (from `origin/dev`, with `rs-parity` merged in for the Quantity breaks parts of
the discount line). Plan items 2 and 3 in `apps/storefront-rs/docs/actions-plan.md`. Everything
is **off** until a flag is set. Rust writes nothing here.

## What changed

1. **Checkout page asks Rust first** (`apps/storefront/src/lib/storefront-rs/checkout.ts`,
   `app/-s/[storeId]/checkout/page.tsx`): when `STOREFRONT_RS_ACTIONS` names `checkout` (with
   `STOREFRONT_RS_URL`), the page asks `POST /rs/actions/checkout/methods` `{currency}` and
   `POST /rs/actions/checkout/discount` `{contact}`. If Rust is off, slow, failing or answers
   `501` + `x-rs-fallback`, Next's own `storeCheckoutMethods` / `cartDiscountView` run as before.
2. **Place plan** (`apps/storefront-rs/src/actions/checkout/place_plan.rs`,
   `POST /rs/actions/checkout/place-plan`): placeOrder's steps as a pure plan. It reads one
   `repeatable read read only` snapshot (`WTx::begin_snapshot`) and always rolls back. The answer
   is the order row, lines, parcels, the draft decision (hold minutes, which draft is written
   again, which draft COD closes), the payment attempt, the outbox event types and the system
   notes TS would write. A refusal is `{refused: {code, detail}}` with TS's own error code.
3. **Shadow in Next** (`lib/storefront-rs/place-shadow.ts`, `place-compare.ts`, wired in
   `lib/cart-actions.ts`): only with `STOREFRONT_RS_PLACE_SHADOW=1` (and `STOREFRONT_RS_URL`).
   The plan is asked **just before** `placeOrderAndPay`, without waiting. Asked afterwards it
   would see the cart converted and the stock already held. After a placed, not-replayed order,
   `after()` waits for the plan (4 s timeout), reads what TS wrote by order id and logs to
   `rust_handback` (service `storefront-rs`): `place-plan` = `same` / `differs` / the hand-back
   reason, plus one row `place-plan:<field>` with `ts=... rs=...` for each field that differs.
   Every failure is caught. The order never waits on the shadow.
4. **Parity test** `apps/storefront-rs/tools/actions_parity/place.parity.test.ts`: plan first,
   then core `placeOrder` with `FakePaymentProvider`s, compared with the same
   `comparePlacePlan`. `no-real-couriers.setup.ts` stays in `setupFiles`. Zone rates only, no
   gateway or courier call.

## placeOrder steps the plan covers (whole)

lockCartOrReplay (as a hand-back when the cart is already converted), checkCheckoutPincode,
loadCart (lines, cost at sale, GST rate / HSN, launch, hidden, price not set, not sold in the
market), enforceMarket, enforceLaunch, resolveDiscount (code on the cart or typed), resolveShipping
(zone rates, picked rate, free-shipping codes), enforceCheckoutRules (cart limit, hidden methods,
contact checks, note, business name, minimum order, COD blocked PIN / over limit, draft decision,
duplicates, hourly unpaid cap), reserveStock (routing across locations, out of stock, cannot ship
to state; drafts hold none), createOrder (totals, payment fee / discount, GST per order or per
parcel with each location's GSTIN and composition, shipping rate id, tags, outbox, notes, lines),
checkShownTotal, recordPaymentAttempt (amount, tries on a reused draft).

**Handed back (501), not planned:** gift cards / store credit spent (redeemCards,
spendStoreCredit), address abroad, gift card or pre-order lines, the delivery options app with a
delivery choice, buyer GSTIN, cod-rto installed (assessRisk), a market in another currency, no
shipping location, discount segments.

**Not compared yet:** keepAdClick, the customer row, order number, discount usage rows, stock
crossing events, `order.paid` for zero totals, markCartConverted (assumed). TS re-prices stale
cart lines before placing and the plan does not; the plan's email check is simpler than zod's;
`parseCheckoutSettings`' "anything invalid → defaults" is not copied; there is no state-vs-PIN
directory check.

## Parity

40 steps, 23 orders compared field by field (788 fields, 23 parcels, 3 drafts), 14 refusals with
the same code, 3 expected hand-backs, **0 mismatches**. The cart-limit step placed on both
sides, so the limit itself is not exercised yet.

Run: `RS_BIN=<debug storefront-rs> TEST_WORKERS=1 bunx --no-env-file vitest run --maxWorkers=1
--config apps/storefront-rs/tools/actions_parity/vitest.config.mts place`.

## Turning it on

- Ways to pay + discount line: add `checkout` to `STOREFRONT_RS_ACTIONS` (storefront restart).
- Shadow: `STOREFRONT_RS_PLACE_SHADOW=1`. Read the result with
  `select path, reason, hits from rust_handback where service = 'storefront-rs' and path like 'place-plan%' order by day desc, hits desc`.
  The Rust server also needs this branch deployed (the route is new).
