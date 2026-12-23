# Courier refusals on the order timeline; RapidShyp "AWB allocation failed" wording

**Why:** #2627 and #2628 were skipped in a bulk booking with "AWB allocation failed for all
shipments" for Amazon Shipping Surface while the RapidShyp wallet held ₹420. Our message told
staff to recharge the wallet first, which was wrong, and the courier's answer was not saved
anywhere staff could open later.

**What changed**
- `packages/shipping-rapidshyp/src/wallet.ts`: "AWB allocation failed" now reads "RapidShyp could
  not get a tracking number from this courier. Book it with another courier, or ask RapidShyp
  why." The wallet is named only as one possible cause (it was the cause for #2580).
- `refusalNote` (`packages/api/src/services/shipping.service.ts`): a courier refusal in words for
  the timeline: our message, the courier's own answer and its HTTP status.
- Bulk booking (`shipments-workspace.service.ts`) writes that note on the order in the same
  transaction (the batch commits).
- Create shipment (`orders.bookShipment`) rolls back on a refusal, so the store procedure got an
  `afterRollback` hook (`packages/api/src/procedures/store.ts`): work queued there runs in its
  own transaction after the failed one is over. The route writes the note through it.

**Tests:** `packages/api/test/refusal-note.test.ts` (new), RapidShyp package tests, bulk-book
partial and courier-pick tests.
