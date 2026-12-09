# Pixels: why Purchase was skipped for 37 Waimers orders, and staff orders now send

Live Waimers, 30 days to 9 Dec: 73 order Purchases sent, 20 skipped `no_consent`, 17 skipped
`no_tracking` (read-only queries on `pixel_event_log` and `order.tracking`).

## What the skips were

**`no_consent` (20): shoppers who declined, honoured as they should be.**

- Up to the 27 Nov release (#1807, `644e2b845`, banner only where consent is required), the
  Zero Drift theme's banner asked every visitor, Indians included. From 6 to 26 Nov,
  `cookie_consent` recorded 1,789 "Accept" and 1,017 "Decline" answers (about 36% declined).
- 17 of the 20 orders carry `consent {analytics:false, marketing:false, version:2}`. Version 2
  can only come from a saved `wc_consent` cookie `a0m0.v2`, written by the theme banner's
  Decline button (`assets/cookie-banner.js`, `record({analytics:false, marketing:false})`).
  12 were placed before 27 Nov. The 5 after it (2521, 2527, 2531, 2550, 2567) come from shoppers
  whose Decline cookie is still saved (180 days). In an `open` region a saved no stands, which
  matches Shopify's model and the privacy rule. Not a bug.
- 3 carry `version: 0` (2478, 2482, 2494, 15 to 20 Nov): the banner asked and got no answer
  while everyone was asked. That was correct then, and cannot happen now for Indian visitors.
- No `pending` region race showed up: since 27 Nov no order has a `version: 0` consent.

**`no_tracking` (17)**

- 5 checkout orders from 10 to 12 Nov (2458, 2460, 2463, 2466, 2468) predate `fdcd2f5fc`
  (14 Nov), which made checkout record consent and browser details itself
  (`syncCartMarketingConsent`). There has been no checkout `no_tracking` since. Already fixed.
- 11 staff draft orders with no cart (2470, 2471, 2489, 2491, 2500, 2508, 2510, 2533, 2538, 2552,
  2556) and 1 hand-made order (2398). These are phone and WhatsApp orders: no browser, so no
  tracking, so they were always skipped. **This is the gap fixed here.** Since 27 Nov these were
  the only `no_tracking` skips (4 of 55 orders).
- Buy it now (2560) and staff drafts made from a cart (2505, 2543, 2553, 2570) carried tracking
  and were sent. Those paths are fine.

## The fix

An order with **no tracking** (placed without the buyer's browser) now sends its server Purchase
when the buyer counts as opted in by region, as Shopify treats a visitor outside the regions
requiring consent:

- `impliedOrderConsent` (`packages/core/src/pixels/client.ts`, pure): true only when the store's
  banner regions are `consent_required`, the buyer's country is known and not in
  `CONSENT_REQUIRED_COUNTRIES`, and the customer never said no.
- `orderImpliedConsent` (`packages/core/src/pixels/order-consent.ts`) loads those facts: the
  store's `customerPrivacy.bannerRegions`, the country of the shipping address (else billing), and
  "said no" = the customer's latest `cookie_consent` row is a no, **or** their latest other order
  with an answered banner (`version > 0`) says marketing false.
- `purchaseSkipReason` takes `impliedConsent`. It applies only when tracking is null. An order with
  tracking keeps its own banner answer, so a no stays a no, and EU, EEA, UK and CH buyers or a store
  that asks everyone still skip as `no_tracking`.
- The order job (`order-trigger.ts`) and the send job (`send.ts`) both use it. The event goes as
  `action_source: "other"` (new `MetaEventInput.actionSource`, `meta.ts`), because it has no page,
  IP or user agent for a website event. It is matched on hashed email, phone, name and address.

Checkout consent logic is unchanged.

## Past orders

Meta takes events up to 7 days old. Of the skipped orders, only staff orders 2552 (placed
5 Dec 18:58 UTC, until 12 Dec) and 2556 (7 Dec 07:22 UTC, until 14 Dec) are still in the
window once this is live. 2538 (2 Dec) runs out on 9 Dec. Nothing was re-sent. To send those
two after release, re-run the `{pixels}-order` job for their `order.placed` outbox rows. The
job re-plans a skipped (not sent) log row. Declined orders must not be re-sent.

## Tests

`packages/core`: `bunx vitest run src/pixels/client.test.ts src/pixels/engine.test.ts
src/pixels/meta.test.ts` (new cases: the implied-consent rule, skip order, a staff order sent as
`other`, and a customer's earlier no keeps it skipped (saved answer or earlier order)).
