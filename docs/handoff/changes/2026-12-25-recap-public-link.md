# Year recap: one public link, `/recap`

**What changed**
- New store page `/recap` (`apps/storefront/src/app/-s/[storeId]/recap/page.tsx`): a link the shop can post anywhere.
  A signed-out shopper is sent to the usual sign-in (code) and comes back; a signed-in shopper is redirected to their
  own private recap link (`/recap/<token>`), signed now with the same end date as the sent links.
- No orders in the recap year: a short note, "Visit the shop", and "Use another account" (signs out, back to sign-in).
- App off: "This recap has ended". App not installed: 404.
- No thank-you code is made from `/recap`; codes still go out with the message only.
- `recap` added to `STORE_ROUTE_SEGMENTS` (`lib/routing.ts`).

**Files**: `lib/recap-view.ts` (`recapStartFor`), `lib/account-actions.ts` (`recapOtherAccountAction`),
`data/recap.ts` + `data/hi/recap.ts` (`start` copy).

**Checks**: storefront type check clean, routing test 107/107, Biome clean, lint:shadcn 0 errors.
Not yet opened in a browser.
