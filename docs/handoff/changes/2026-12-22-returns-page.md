# 2026-12-22 · Public "Return or claim" page (`/returns`)

Figma: file YmMNC5JOimqg61sI0eFI5a, page 1414:163 (mobile 1418:172, desktop 1420:163).

## What shoppers get

- `/returns` on every store, no account needed. Steps: find the order (number + the phone or
  email on it) → a 6-digit code emailed to the order's email → pick items → Refund / Exchange /
  Warranty with reason (or problem, or the size to swap to), photos and the unboxing video →
  review (item price, refund fee, what comes back, free pickup) → request sent with its steps.
- A signed-in shopper who owns the order skips the code: step 1 sends them to
  `/returns?order=N`, and that link opens straight on "Pick the items".
- Only options each item allows are offered: the store's return window, exchange and warranty
  states, plus core's per-item rules (`lineAftercareRules`), one request per order and the
  unboxing-video rule. Exchange and warranty work on one item at a time; refund takes several.
- Drawn in the checkout/account look (`AccountFrame`, `--ck-*`): step rail and "Need help?" on
  desktop, six bars and a sticky button on phones. Desktop shows the Summary card beside step 4
  from 80rem (`xl`) up.

## How the code works

- The code is the shop's own sign-in code (`requestLoginCode` + `deliverLoginCode`, same email);
  `verifyLoginCode` checks it and the session it makes is revoked at once, so it opens the order,
  not an account. Dev servers print it and `/api/dev/otp` reads it back, as with sign-in.
- Cookies (`lib/returns-access.ts`, `lib/returns-session.ts`): `wc_rp` (10 min, which order the
  code went to) and `wc_ra` (30 min, the order this browser may act on). Signed HMAC tokens per
  store (`signOrderToken`), httpOnly, SameSite lax.
- Rate limits: lookups 10/min per IP, codes 5 per 10 min per order (plus core's 30 s resend and 5
  wrong tries), code checks 40 per 10 min per IP, requests share the account forms' allowance.
- Shared logic: `lib/aftercare-submit.ts` (`sendReturnRequest`, `sendExchangeRequest`,
  `sendWarrantyClaim`) and `lib/aftercare-owner.ts` (`ownedOrder`, rate limits) now back both the
  account actions (`return-actions.ts`, `aftercare-actions.ts`, same redirects as before) and the
  new `lib/returns-actions.ts`. Uploads: `claimFileGate` accepts the `wc_ra` cookie; the page posts
  small files to `/returns/files`.
- `returns` added to `STORE_ROUTE_SEGMENTS`. Not in `edge-cache.ts` SHARED_PAGES, so never cached.
- Footer: "Return or claim" quick link in the Blocks footer defaults
  (`blocks-footer-styles.ts`).

## Left / owner checks

- Zero Drift footer (`packages/blocks/src/data/zero-drift/footer.ts`): not changed. Its help
  cards are capped at 3 in the editor and the row is 3 wide; a 4th card needs the cap and the
  grid changed. Live shops keep their saved footer anyway: add the link in Customize.
- Email link to `/returns` comes later (packages/notifications untouched).
- The refund fee on the review step mirrors core's `refundFeeFor`; staff still set the real
  refund.
- Owner tests by hand: guest flow with a real order email, signed-in skip, a video upload over
  9 MB (goes straight to storage), and the one-per-order rule.

## Checks run

- `vitest`: `returns-access`, `returns-choices`, `returns-actions`, `routing` tests pass.
- Storefront `tsc` (TS 7) clean; biome clean on the changed files; `lint:shadcn` 0 errors;
  `lint:components` no findings in the new files.
