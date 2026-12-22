# Velocity pay later (BNPL) app

New payment app built from Velocity's "BNPL Integration — Checkout Partner API Documentation" V4
(PDF from the owner, 22 Dec 2026). Same shape as Snapmint: its own way to pay at checkout, the
shopper finishes on Velocity's page and comes back. Off until a store installs and connects it;
`tested` is not set, so the admin shows the "Untested" badge. No migration.

## How it works

1. Checkout asks Velocity's Check Eligibility (5 s limit, fails open) while the shopper types; a
   clear "ineligible" greys the row out with a reason, like Snapmint. Velocity gave no order
   limits, so there is no amount block.
2. Pay: our server calls Create Order (`POST /merchant/api/orders`, Basic auth
   `API key:API secret` + `X-Merchant-ID`) with the amount in rupees, the shopper, the lines and
   the plan (`emi_type`). `velocity_order_id` becomes the attempt's reference.
3. The shopper goes to `checkout(.staging)velocity.in/payments?order_id&state&redirect_uri&api_key&merchant_id`
   and comes back to `/checkout/return/velocity?state=…`. The `state` is Velocity's order id plus
   our own HMAC (Velocity signs nothing on that return). The sessions API decides: paid opens the
   order page; not paid goes back to checkout to choose again (same as Snapmint), and "Choose
   another payment method" works for Velocity orders too.
4. Webhooks `payments.success` / `payments.failed` at `/webhooks/payments/velocity/<store id>`,
   checked with HMAC SHA-256 of the raw body in `X-Velocity-Signature` (constant time).
5. Status check (late or lost webhook, unpaid expiry): Get Order Sessions; a `completed` session is
   paid, the latest `failed`/`expired` one is failed, anything else is still pending.
6. Refunds from the order page: `POST /merchant/api/orders/<velocity id>/initiate-refund`,
   `full` when it gives back the whole payment in one go, else `partial`. Recorded as `pending`
   (Velocity documents no refund status call or refund webhook).

## Files

- `packages/payments-velocity/` (client, signatures, status mapping, eligibility, plugin, tests).
- Registered in `commerce.config.ts`, root `package.json`, `bun.lock` (hand-added workspace
  entries, see below), `apps/storefront/next.config.ts`.
- Core: `payments/emi.ts` `LENDER_PROVIDER_IDS` / `isLenderProvider` (Snapmint and Velocity), used
  by `pay-another-way.ts` and the storefront; `modes.ts` adds Velocity to the Live/Test gateways.
- Core money path (small, both tested): `applyPaymentStatus` now keeps a gateway reference
  already recorded when an event finds the attempt by its key (`payments/placeholder-ref.ts`);
  `RefundContext.whole` tells a gateway a refund returns the whole payment.
- Storefront: checkout row, panel text, eligibility for any number of lenders
  (`use-lender-visibility.ts`), blocked-row text per lender, "pay another way" picks the lender
  from the order's latest attempt and never moves to the other lender.
- Admin: `/apps/velocity` Overview and Connect in the shared app frame
  (`components/apps/velocity/`), copy `data/velocity.ts` + Hindi, Payments catalogue entry.

## What the owner enters (Apps → Velocity → Connect)

- Sandbox or Live.
- Merchant ID, API key, API secret: from Velocity.
- Webhook secret: make up a long random value, type it here, and send the same value to Velocity
  privately (they asked for it during onboarding).
- Plan shown to shoppers: Pay in 3 (default), 4 or 6.
- Email Velocity the payment updates URL shown on the Connect page:
  `https://<worker host>/webhooks/payments/velocity/<store id>`.
- Optional: an extra charge or discount for Velocity on the same page.

## Before release

- `bun.lock` was edited by hand (no `bun install` was allowed). Run `bun install` once locally and
  check `bun.lock` does not change, or the Docker builds (`--frozen-lockfile`) fail. The local
  `node_modules` links for the new package were made by hand the same way.
- Check the eligibility call, return and webhook in Velocity's staging before turning it on live.

## Questions for Velocity (the PDF leaves these open)

1. Check Eligibility is documented as GET with a JSON body, which browsers and Node cannot send.
   We POST the same body. Which method and shape do you accept?
2. In the webhook, is `data.order_id` our `order_id` (merchant order id) or your
   `velocity_order_id`? We handle both, but a success naming only your id cannot be checked
   against the amount, so we wait for the return or the status check to record it.
3. Can the webhook carry the amount paid? (Today we read it from our own order id.)
4. Is `{order_uuid}` in the sessions and refund paths your `velocity_order_id`? (The sample
   sessions answer shows `order_uuid: "ORD123"`, our id.)
5. Our `order_id` looks like `o1042_<32 hex>_1_119900` (up to about 55 letters, digits and `_`).
   Any length or character limits?
6. Line items: is `total_price` per line required to add up to the order's `total_price`? We send
   tax and discount 0 per line (prices include GST) and a "Shipping and other charges" line for the
   difference.
7. Is `api_key` on the redirect the same API key used for Basic auth?
8. Refunds: is `merchant_order_id` required, and must it equal the `order_id` we created with? Is
   there an idempotency key, a refund status API, or a refund webhook? What does `refund_uuid`
   look like?
9. Is `full` refund allowed after a partial one, and does `partial` accept the whole amount?
10. Are there order amount limits (smallest and largest), and the down payment rules?
11. Webhook retries: how many times and for how long; which status codes count as delivered?
12. Do you need our server IPs allow-listed (live server 200.141.10.214)?
13. Does `expired` mean the order can no longer be paid, and how long does an order stay open?
14. Your fee: "Pay in 3 total 3.90% (1.90% MDR + 2% subvention)": confirm per plan, and whether
    GST is on top, so the profit report can carry a rate.

## Not built

- EMI & pay later badge and offer sheet (`plugin-emi`, `emi-offers-view.ts`): Velocity has no plan
  terms API, so product pages do not show "Pay in 3 with Velocity" yet.
- App logo (`packages/core/src/apps/logos.ts`); the admin shows the generic icon.
- Profit report fee row for Velocity (needs the confirmed rate, question 14).
- Developer docs page.
