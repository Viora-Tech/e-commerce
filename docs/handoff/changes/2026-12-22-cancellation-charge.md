# Cancel order: keep a cancellation charge (22 Dec 2026)

Owner approved on 22 Dec. Real case: a customer cancels a paid pre-order and the shop refunds
everything minus 5%. Before this, staff refunded 95% from Refund first and then cancelled with
Later.

What staff see in Cancel order, under "Refund payment":

- A box "Keep a cancellation charge" with a switch. It shows only when money goes back now (not
  Later) and something was paid.
- Switched on: Percent (starts at 5) or Amount (rupees), the same segmented control as the edit
  order's line discount, and a live line "Keep ₹X · Refund ₹Y" worked out from the order's
  refundable amount.
- A charge of zero, or the whole amount or more, shows "Enter a charge above zero and below ₹…"
  and Cancel order stays off.

How the money moves:

- The cancel call takes `cancellationCharge: { percent } | { amountPaise }`. The server works out
  the charge from what is left to refund (a percent is rounded to whole paise) and refunds the
  rest by the chosen route with `refundOrderAmount`. A client refund amount is never sent or
  trusted.
- Refused with `CANCELLATION_CHARGE_REFUSED` (nothing changes, one transaction): Refund Later,
  nothing paid, zero, negative, part of a paisa, or a charge at or above the refundable amount.
- The kept part stays on the payment, not refunded. Payment status comes out "partially refunded"
  from the existing derived status (not set by hand).
- Timeline: "Cancellation charge ₹100.00 kept, ₹1,900.00 refunded to the original payment."
- The customer's refund message (`refund_issued`) already shows the refund row's amount, so it
  says ₹Y. No new templates.
- The percent is taken of what is left after gift cards and spent store credit went back inside
  the cancel, like the refund itself. For an order part-paid with a gift card or store credit the
  dialog's preview (which uses the refund options' total) can differ a little from what the
  server keeps; the timeline has the real numbers.

GST: no invoice or credit note change for the kept charge. **The CA must confirm** how GST works
on a kept cancellation charge (whether it needs its own invoice or stays in the original one).

No migration.

Files:

- `packages/core/src/order/staff-cancel.ts`: `CancellationCharge`, `cancellationChargePaise`,
  `CancellationChargeRefused`, the timeline wording.
- `packages/api/src/routers/order-edit.ts`: `cancellationCharge` on `orders.cancel`.
- `apps/admin/src/lib/cancellation-charge.ts` (+ test): draft, preview, what is sent.
- `apps/admin/src/components/orders/cancellation-charge-field.tsx` (new) and
  `cancel-order-dialog.tsx`.
- `apps/admin/src/data/order-edit.ts`, `apps/admin/src/data/hi/order-edit.ts`: copy and Hindi.

Tests: `packages/core/src/order/edit.test.ts` ("keep a cancellation charge": 5% to the original
gateway, rounding, amount by hand, nine refused charges, Later and unpaid refused).
