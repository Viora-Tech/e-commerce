# Market checkout hides the theme header (1 Dec 2026)

**What changed:** `isCheckoutPath` (`apps/storefront/src/lib/checkout-path.ts`) now ignores a
leading market folder, so `/us/checkout`, `/en-us/checkout/pay/7` etc. count as checkout pages.

**Why:** the owner saw the theme's announcement bar, header and footer above the checkout in the
US market. The server checks `x-pathname` (the proxy strips the market folder), but
`StoreChrome` checks the browser's path, which keeps `/us`, so it never hid the theme there.

**Check:** open checkout in a subfolder market; only the checkout's own frame shows.
Tests: `lib/checkout-path.test.ts`.
