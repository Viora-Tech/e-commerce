# Abandoned checkouts after an order: re-check (22 Dec)

Re-checked the 17 Dec live report (checkouts FF8313 / #2607 and F8561C / #2606 listed on
Abandoned checkouts with a reminder logged after the order).

## Already fixed

The main bug was fixed on 18 Dec in `7a29ca4f6` (note `2026-12-18-abandoned-reminder-after-order.md`)
and is on `main` (released). In short: the shopper ordered from a second cart, the first cart stayed
`open`, the sweep enrolled it and the run's exit check only counted orders after the run started.
`boughtElsewhere` / `abandonedRecovered` now hide such carts from the list, skip them in both
sweeps, count an order after a reminder as recovered, a suppressed send no longer sets
"Reminder sent", and the Recover card shows automation sends too. Its database tests had not been
run on 18 Dec; they were run today and pass.

## Left gap fixed today

The run's exit check (`conversionFor` in `marketing/growth-engine.ts` and the legacy
`marketing/automations.ts`) matched the order by customer or email only. A guest who left only a
phone (the WhatsApp nudge) and ordered from another cart after the run started was never seen as
converted, so the WhatsApp reminder could still go out after the order. It now also matches
`order.phone = run.phone` (order and run phones are plain text; only `customer.phone` is encrypted).

## Tests

- New: `growth-engine.test.ts` "converts a phone-only run when that phone orders from another
  cart" (failed first, passes).
- `cd packages/core && TEST_WORKERS=1 bunx vitest run --maxWorkers=1 src/marketing/growth-engine.test.ts src/marketing/automations.test.ts src/cart/abandoned.test.ts src/automations/actions/outbound.test.ts`: 36 passed.
- Typecheck `@commerce/core`: only the existing `market-currency-payment.test.ts` errors. Biome clean.
