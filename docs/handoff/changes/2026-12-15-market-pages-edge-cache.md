# Market pages and Cloudflare's cache: checked, not turned on (15 Dec 2026)

Asked: a shopper whose only cookie of ours is `wc_market` should get a cached page when the URL
itself names the market (`/ae/...`, or the market's own domain). It is not safe yet, so nothing
in the storefront changed. Tests through the real proxy pin how it works today
(`apps/storefront/src/lib/edge-cache-market-proxy.test.ts`).

## Why not

1. **The page's scripts need the cookie.** An imported theme's section, add to cart and cart total
   calls go to `/theme-actions/...` without the prefix (`lib/liquid-shim.ts`), so the cookie alone
   keeps them in the market. The first view of `/ae/...` saves it with `Set-Cookie`, which is also
   why that view is never cached. Once one cookie shopper's copy is stored, Cloudflare gives it to
   new visitors without the `Set-Cookie`, and their related products and cart total come back in
   rupees on a dirham page. Leaving the `Set-Cookie` out of the first view breaks it the same way.
2. **A market with several countries draws the saved one.** `/ae` with `wc_market=SA` is drawn for
   Saudi Arabia (the country selector), so copies differ while the URL does not.
3. **The "Shopping from ...?" card** loads after the page and is never cached, but it stays quiet
   because the first view saved the market. Without that it would open on `/ae` for a visitor from
   elsewhere.
4. **Little to gain from `wc_market` alone.** Soon after the first page most shoppers also carry
   `wc_vid` or `wc_consent`, which keep pages private anyway.

Market domains have no such problem (the host decides every request) and are already cached for
visitors without cookies.

## What was fine

- `isSharedPage` sees the path without the prefix, so `/ae/products/x` counts as a product page.
- The worker purges by hostname (every active domain of the store), so prefixed pages and market
  domains are covered; `market`, `catalog` and `catalog_price` writes trigger it.
- The warmer keeps the prefix, but only the store's eight last viewed pages.

## A safe way, for later

1. The shim and our own scripts call `<prefix>/theme-actions/...`, so the URL decides there too.
2. A shareable prefixed page stops sending `Set-Cookie`; the per-visitor call after load saves the
   market instead, also when another market was saved, and keeps the card quiet.

First views of `/ae/...` (ad clicks, search) are then cacheable with the Cloudflare rule as
documented, because those visitors carry no cookie of ours.

## Cloudflare

The "Store pages" rule in developer docs "Storefront performance" has
`and not http.cookie contains "wc_"`, so a `wc_market` shopper skips the cache whatever the
storefront sends. "Deployment" and "Performance and caching" describe the live rule as skipping
the `cart`, `theme` and `recently_viewed` cookies. Check which is live: without the `wc_` line, a
shopper with a saved market can be given the cached rupee page on a plain URL today.
