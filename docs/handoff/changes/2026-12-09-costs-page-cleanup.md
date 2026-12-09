# Settings › Costs for profit: one "Payment gateway fees" section

Committed straight to `dev`. No migration, no settings change.

## What changed (owner-approved, 9 Dec 2026)

- The two fee rows ("Fees by how the customer paid" and "Fees by gateway") are one row,
  **Payment gateway fees**: one card per gateway. The old flat rate per gateway is the last line
  of its card, "Any other way to pay" (Razorpay UPI QR's flat rate sits on Razorpay's card as
  "Any other way to pay, Razorpay UPI QR"). A gateway with no method table (Decentro, PayU,
  Stripe) gets a card with one line, "All payments". Snapmint's card keeps its one "All Snapmint
  payments" line; its flat line only shows while a flat rate is still saved.
- Compact table: one line per way to pay (name, % input). The "Fixed (₹)" column is hidden until
  "+ Add a fixed fee" on that card, or shows by itself when the card has a fixed fee saved.
- Each line shows "Real avg last 30 days: 1.63%" when payments in the last 30 days carry a fee
  the gateway reported: fee before GST ÷ amount. A ✓ when it is within 0.1 percentage point of
  the typed rate, else a muted warning colour. Nothing when there are no such payments.
- Gateways switched off are hidden; "Show other gateways" reveals them (gateways set up once
  in Settings › Payments, or with rates still saved), with an "Off" badge.
- Delivery estimate, Messages per shipment and Cash on delivery are unchanged.

## Data

- Same keys in `store.apps.settings.core.profit`: `gatewayMethodFees` (card tables),
  `gatewayFees` (the "Any other way to pay" lines), `methodFees` passed through untouched.
  Profit's fallback order is unchanged (real fee → gateway card → `methodFees` → `gatewayFees`).
- A switched-off gateway's table is only written when it was saved before or edited, so opening
  "Show other gateways" and saving writes nothing new.
- `profitCosts.get` (`profitCostsView`) now also returns `otherGateways` and `realFees`.
  `realFees` comes from `realFeeAverages` (`packages/core/src/order/profit-fee-averages.ts`):
  one grouped query over the store's captured/refunded payments from the last 30 days with a
  `fee_paise`, by provider and `method_detail`, mapped to card rows in TypeScript
  (`feeAverageKey`, same mapping as `gatewayMethodRate`). A fee saved without its GST split has
  18% GST taken out. Same permission as before (`SETTINGS_READ`).

## Files

- `apps/admin/src/components/settings/costs/`: `costs-settings.tsx` (page, split from 444 lines),
  `costs-form.ts` (pure form helpers, cards, save), `gateway-fees-panel.tsx`,
  `gateway-fee-card.tsx` (rewritten), `fee-table-row.tsx` (new compact line),
  `cost-amount-card.tsx` (delivery and message inputs).
- Copy: `apps/admin/src/data/profit-costs.ts` + `data/hi/profit-costs.ts`.
- Core: `packages/core/src/order/profit-fee-averages.ts`, `profit-service.ts`.

## Tests

- `packages/core/src/order/profit-service.test.ts`: "real fee averages" (row mapping, 30-day
  window, GST taken out when not split, other store sees nothing, switched-off gateways listed).
