# Returning shoppers get cached pages more often (24 Dec 2026)

No migration. On `dev`, not released.

## What was wrong

Two cookies kept almost every returning Waimers shopper off Cloudflare's cached pages (0.04 s)
and on fresh server renders (0.4 to 1.4 s):

- `wc_consent`, the cookie banner's answer: the server drew the banner and tags from it.
- `recently_viewed`: every product view saved it, even on themes (like Waimers' imported Liquid
  theme) that never draw the server's "Recently viewed" row.

## What changed

- **Consent.** A page a shared cache may keep is now always drawn without the saved answer
  (`storedConsentOf` in `lib/consent-cookie.ts`). The proxy sets `x-consent-pending` on every
  shared page (before: only for stores asking by region), so the region is learned in the
  browser too. The browser reads `wc_consent` itself: `hooks/use-consent-state.ts` (React
  layout), the plain page's island (already did), and the Liquid shim's
  `window.__commerceConsentRegion(ask, saved)` now takes the saved answer, so
  `Shopify.customerPrivacy.analyticsProcessingAllowed()` answers a saved "no" correctly. The hook
  now tells the shim even when the theme has no cookie-banner section. `wc_consent` moved from
  `EDGE_BYPASS_COOKIES` to `NEUTRAL_COOKIES`.
- **Recently viewed.** The product page saves the cookie only when the shopper's theme has a
  Recently viewed section, a Blocks "Recently viewed" section or a Blocks Product grid set to
  "Recently viewed" (`lib/recently-viewed-shown.ts`, cached per store version). Otherwise
  `RecordView` deletes an old cookie. `recently_viewed` stays in the bypass list for themes that
  do draw it.
- Four newer cookies were never sorted (the `edge-cache.test.ts` check failed): `wc_cart_refused`,
  `wc_ra`, `wc_rp` are now neutral; `wc_gad_click` is a localStorage key.
- Docs: developer docs "Performance" cache rule.

## Owner step in Cloudflare (AFTER the release with this commit is live)

Cloudflare dashboard → zone **koomerce.app** → Caching → Cache Rules → **Store pages** → Edit →
delete this one line and save:

```text
and not http.cookie contains "wc_consent="
```

Doing it before the release would serve one shopper's banner state to others.

## Check after release

- On www.waimers.in, accept the cookie banner, open a product page twice: the second load's
  `cf-cache-status` is `HIT`, and the banner does not come back.
- Say "no" to analytics on a fresh browser: the Meta pixel does not load on later pages.
- A store whose theme has a Recently viewed row still shows it.
