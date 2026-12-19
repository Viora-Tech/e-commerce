# Newsletter form saves the interests shoppers tick (18 Dec 2026)

The Zero Drift newsletter section shows interest chips (`interest` checkboxes, each with a
merchant-set tag such as `restock-mice`), but the storefront action only read the email, so the
choices were thrown away everywhere, the live shop included.

## What changed

- `newsletter_signup.interests` (`text[]`, default empty), migration
  `0308_newsletter_interests.sql` (journal `when` 1798920000000, after 0307). Needed because the
  signup is double opt-in: nothing is written on the customer until the confirm link is opened,
  so the ticked interests have to wait on the pending signup.
- `requestNewsletterSignup(tx, storeId, email, now, interests)` (core `customers/newsletter.ts`)
  cleans and stores them; signing up again replaces them on the pending row.
- `confirmNewsletterSignup` adds `newsletter` plus one `interest:<tag>` tag per interest to the
  customer, appending only tags the customer lacks (order kept). Tag history is noted as before.
- `cleanNewsletterInterests`: lower case, trimmed, letters/digits/spaces/`_`/`-`, max 40
  characters, max 8, deduplicated; anything else is dropped. The `interest:` prefix is on
  purpose: the form is public, and discounts can be limited by customer tag, so a tampered form
  must never be able to give its own customer a tag like `vip`.
- Storefront `subscribeAction` passes `form.getAll('interest')`.
- Admin: nothing new. The tags show on the customer's Tags card and work in the segment Tag
  filter.
- Merchant guide: Customers, "Newsletter signups and their interests".

## Tests

- `packages/core/src/customers/newsletter.test.ts` (3 new cases): pending row keeps cleaned
  interests and the customer is untouched until confirm; existing tags kept; new customer gets
  both tags; tampered values dropped and capped. 8/8 pass.
- Typecheck: `@commerce/db` clean; `@commerce/core` only the existing
  `market-currency-payment.test.ts` error (not from this change).

## For the owner

- Release needs the worker to run migration 0308 (adds one column, nothing else).
- Waimers' section tags are `restock-mice`, `restock-keyboards`, `restock-glasspads`,
  `restock-cloth-pads`, so customers get `interest:restock-mice` and so on.
- Signups confirmed before this release have no interest tags (the choices were never kept).
