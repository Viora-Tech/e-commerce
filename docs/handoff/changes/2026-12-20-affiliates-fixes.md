# Affiliates: payouts, returned parcels, hand-added affiliates and codes

On `dev`, no migration. All in `packages/plugin-affiliates` unless named.

- **Clawbacks** (`payouts.ts`): only a commission in a payout marked paid owes anything. Cancelling a
  payout clears its clawbacks and scales the TDS to the smaller commission. Mark paid leaves a
  reversed commission reversed; its clawback is taken once.
- **Returned parcels** (`losses.ts`, new): refunds and RTO parcels are counted together, each once.
  One parcel back takes its units' share of the goods; the whole order back reverses it. A parcel
  re-shipped (button or new label) does not count.
- **Hand-added affiliates** (`link-account.ts`, new): linked to the customer only at the moment an
  email is proven: email code, sign-in link, or Google/Facebook/Apple with a verified email
  (storefront `lib/affiliate-link.ts`). `customer.email` is not proof: staff and checkout type it.
  A shopper already signed in some other way sees a confirm-email step on the portal's signup page,
  and gets no "Share and earn" invite.
- **Codes** (`coupon.ts`, new): the program's code switch now stops and restores existing codes. Off
  keeps the discount row (disabled) and clears `affiliate.couponCode`.
- **Replaced codes** (`codes.ts`, `couponCodeWas`): an order credits the affiliate whose code it
  used if the code was live when the order was placed.
- **Unpaid deliveries** (`commissions.ts`, `earnsNow`): a non-COD order earns once paid. Paid after
  delivery: the hold starts from the delivery time when the order has one, else from the payment.
- **Blocked phone**: saving payout details keeps the hold.

Left undone:

- COD orders use the rates of the delivery day: the rates at order time are not stored anywhere.
  Fixing it needs a decision (record the commission as pending when the COD order is placed, or
  store a snapshot of the rates).
- Shipments booked without a parcel (older ones) list everything packed as returned, so an RTO on
  one still reverses the whole commission.
- Clawbacks already deducted from past payouts for money never paid are not corrected.

Later the same day: sending back a second or late payment (`payment.refund_needed`) no longer
lowers the affiliate's commission, since the sale still stands (`losses.ts`).
