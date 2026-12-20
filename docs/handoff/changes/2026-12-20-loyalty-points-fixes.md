# Loyalty points: nine fixes around refunds, cancels, referrals and merges

Branch `dev`. Migration `0314_loyalty_earn_terms` (one new nullable column, `loyalty_entry.earn_terms`).

## What changed

- **The earning rule is fixed on the order** (`loyalty/earn-terms.ts`): rate, shipping, GST and
  excluded tags are saved on the entry at delivery. Older entries work their rate out from the saved
  points and the order's money at that time, and then keep it. What an order earns on is now in
  `loyalty/order-base.ts`; refunds of a second or late payment no longer cost points.
- **Referrals**: the friend's own first order no longer makes them an "existing customer". When that
  order comes back in full after the reward, the referrer's points are taken back (never below what
  they hold) or an unused code is switched off (`undoOrderReferral`).
- **Refund events**: a refund made on the gateway's dashboard writes `refund.created`, like one made
  here. A pending refund that goes through writes the new `refund.settled`, once. Only Loyalty hooks
  it: the shopper message, credit note and commission already ran when the refund was made.
- **GST**: sending back a second payment makes no credit note or refund voucher (`saleRefund`).
- **Delivered before paid** earns once paid; the return window runs from the delivery
  (`loyalty/order-events.ts`).
- **Points spent come back as points** with their own expiry, also in a customer merge. The date staff
  pick on a cancel or refund is for other store credit only.
- **Reward code of a cancelled order** opens again (`loyalty/redemption-use.ts`), so the shopper can
  use it or staff can return the points, never both. The sweep opens older ones.
- **Change customer** moves waiting points (`loyalty/move-entries.ts`).
- **Customer merge** with the same once-only points on both sides keeps one set: what is left of the
  second set is taken off, with a line in the points history.

## Tests

- New: `loyalty/order-terms`, `loyalty/redemption-use`, `loyalty/move-entries`,
  `customers/points-return`, `payments/refund-events` (all in `packages/core/src`). Added to:
  `loyalty/v2-referrals`, `plugin-gst-invoices/test/issue`.

## Left to do / for the owner to check

- Run migration 0314 on the local database.
- A merge still leaves the merged customer's tier, referral code, referrals and reward codes on the
  closed record.
- "Restore order" does not count the order's discount codes again. If staff returned the points of its
  reward code before restoring it, the order keeps the discount.
- An order paid in part at checkout and delivered before its balance is paid earns on its status at
  delivery only; `order.balance_paid` is not an app event.
