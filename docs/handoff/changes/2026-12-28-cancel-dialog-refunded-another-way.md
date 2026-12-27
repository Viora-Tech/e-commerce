# Cancel order: "Already refunded another way" and a clearer dialog (#1974)

Branch `fix/cancel-dialog-refunded-another-way` from `origin/dev`. No migration.

**What changed** (owner-approved, 27 Dec 2026: exactly these four)
- **Refunded another way**: Cancel order always offers "Already refunded another way" (it used to
  show "Mark as refunded by hand" only when the gateway could not refund). Picked, it shows How you
  refunded (UPI, bank transfer, cash, other) and an optional reference. The cancel sends
  `refund: 'manual'` with new inputs `refundMethod` and `refundReference` on `orders.cancel`
  (`packages/api/src/routers/order-edit.ts`). `cancelOrderByStaff` passes the method to
  `refundOrderAmount` (`manualMethod`), which hands it to `refundPayment` as `method`: the same
  core path as the payment card's Refund dialog, so the lock-then-recheck, refundable cap, payment
  status and `refund.created` are unchanged. No gateway call. The refund row has no reference
  column, so the reference goes on the refund's reason ("Customer changed their mind (ref 4321)"),
  shown on the payment card, and on the timeline ("₹2,000.00 marked as refunded by hand (UPI, ref
  4321)."). Method and reference are ignored with any other route.
- **Compact refund rows**: one line per choice, the label left and the amount it gives back (after
  a valid cancellation charge) right; Later shows "Nothing now".
- **Charge folds away**: `cancellation-charge-field.tsx` is a shadcn Collapsible, closed at first;
  its header shows "₹X kept" once a valid charge is set. It stays open while the charge typed is
  not valid, so the error is never hidden.
- **Result on the red button**: "Cancel and refund ₹8,075", "Cancel and give ₹8,075 store credit",
  "Cancel, refund recorded (UPI)", or "Cancel order" (`cancelConfirmLabel` in
  `apps/admin/src/lib/cancel-refund.ts`). Words in `data/order-edit.ts` with the Hindi overlay.

**Files**: `cancel-order-dialog.tsx`, new `refunded-another-way-fields.tsx`,
`cancellation-charge-field.tsx`, `lib/cancel-refund.ts`, `data/order-edit.ts`,
`data/hi/order-edit.ts`, `core/order/staff-cancel.ts`, `core/order/refund-routes.ts`,
`api/routers/order-edit.ts`; `scripts/plain-elements-baseline.json` lowered (the dialog's plain
`<label>` became the shadcn `Label`).

**Tests added**: `packages/core/src/order/edit.test.ts` (UPI + reference recorded as a manual
refund with no gateway call; method/reference ignored on another route) and
`cancel-order-dialog.test.tsx` (button words, another-way flow, folded charge).
