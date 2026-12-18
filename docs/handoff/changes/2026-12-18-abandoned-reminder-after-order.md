# Abandoned checkout reminders after the shopper already ordered (18 Dec)

Seen on live 17 Dec: checkouts FF8313 (order #2607) and F8561C (order #2606) stayed on
Orders > Abandoned checkouts and got "Reminder sent" about an hour after the shopper had
already ordered; the Recover card said Email "Not sent" and WhatsApp "Not sent".

## Root cause

- The shopper ordered from a different cart (another market domain such as eu.waimers.in, another
  tab, the UPI flow). Only the cart an order is placed from becomes `converted`; the first cart
  stayed `open`.
- The Growth sweep (`growthSweep`, legacy `enrolDue`) enrols any open cart quiet for 60 minutes.
  The run's exit check (`conversionFor`) only counts orders placed after the run started, so an
  order placed between "cart went quiet" and "run started" was never seen and the step sent.
- The Recover card reads only `notification` rows (the page's own "Send reminder"); automation
  sends are in `marketing_message`, so it showed "Not sent" next to a real send.
- A send stopped by the suppression list still ran the step's after-send write and set
  `cart.recovery_sent_at` ("Reminder sent") although nothing went out.

## Changes

- `packages/core/src/cart/abandoned.ts`: `boughtElsewhere` (same store, same customer, email or
  phone; real order, not draft, cancelled, test or imported; from another cart; placed on or after
  the cart went quiet, within 7 days, before any reminder) and `abandonedRecovered` (converted
  cart, or an order placed after the reminder). The list, stats and tabs use them;
  `cartsAwaitingRecovery` skips such carts. Read-side only: no migration, no backfill, and the
  shopper's other cart is not closed. #2606 / #2607 drop off the list once released.
- `packages/core/src/marketing/growth-engine.ts`, `automations.ts`: both abandoned sweeps skip
  `boughtElsewhere` carts.
- `packages/core/src/automations/actions/outbound.ts`: a suppressed send returns a skipped result
  and no longer sets `recovery_sent_at`.
- `packages/api/src/services/abandoned-detail.service.ts`: the Recover card also lists automation
  sends (`marketing_message` via the engine or legacy run's cart, sent or failed only), and
  "Recovered" uses `abandonedRecovered`.

## Tests

- New `packages/core/src/automations/actions/outbound.test.ts` (pure): failed first, passes.
- New DB tests in `packages/core/src/cart/abandoned.test.ts` ("the shopper ordered from another
  cart") and `packages/core/src/marketing/growth-engine.test.ts`: written but **not run**
  (Docker / Postgres was off on 18 Dec). Run on dev:
  `cd packages/core && bunx vitest run src/cart/abandoned.test.ts src/marketing/growth-engine.test.ts --maxWorkers=1`.
- Typecheck: `@commerce/core` (only the existing `market-currency-payment.test.ts` errors) and
  `@commerce/api` clean.
