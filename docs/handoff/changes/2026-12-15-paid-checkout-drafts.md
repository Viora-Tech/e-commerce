# Paid checkout drafts become orders without a webhook

**Why:** an online checkout stays a draft (#D…) until its payment is recorded, and only the gateway's
webhook or the shopper's return did that. On the live Snapmint test (15 Dec 2026) Snapmint's page
showed an error after taking the down payment and no webhook arrived, so a shopper who closed that
page would have paid with no order. `expiry.ts` asks the gateway only about placed orders.

**Now:** the worker's minute tick first asks the gateway about checkout drafts still waiting
(`packages/core/src/payments/draft-recovery.ts`, wired in `apps/worker/src/payments-expiry.ts`).
Captured tries go through `applyPaymentStatus`, the same path as a webhook, so the draft gets its
order number, stock and emails once.
- When: every 5 minutes in the first hour, hourly in the first day, then daily until the draft
  expires (7 days). At most 25 tries per store per tick.
- Every online gateway, including one switched off since (`withSwitchedOffGateways`, for asking only).
- An authorised payment, or a gateway that cannot be asked, is left for the next time.

**Not covered:** staff drafts, and webhooks for a switched-off gateway are still refused (this check
picks the payment up instead).

**Tests:** `draft-recovery.test.ts` (5), `expiry.test.ts`. No migration. Not tried against a real gateway.
