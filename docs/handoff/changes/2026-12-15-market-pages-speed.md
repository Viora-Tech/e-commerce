# Market sites: first view from warm caches (15 Dec 2026)

## Where the second went (measured on the live store, from Delhi)

Each market has its own domain. Home page, a new query string per request so Cloudflare misses:

| Site | Origin time, our cache cold | Origin time, our cache warm |
| --- | --- | --- |
| ae | 773 ms | 139-142 ms |
| nz | 1,068 ms | 142-149 ms |
| kr | 675 ms | 137-141 ms |
| www | 320 ms | 153 ms |

So 0.5 to 0.9 s of a first view is our own render cache being empty, not the network or Cloudflare.
Every store write (a stock change too) empties it for all markets, and Cloudflare is purged five
seconds later. The warmer only redid the store's eight last viewed pages, nearly all on www.

Inside one cold home render (the imported theme's real sections, local copy of the data): 425 ms,
of which loading products about 235 ms, other reads about 60 ms, Liquid about 130 ms. Each market
domain loaded all of it again, because the data cache was keyed by host and currency.

## What changed

1. **Markets share theme data** (`apps/storefront/src/lib/liquid-data-cache.ts`). Products are kept
   once per catalog, in rupees, and priced for the page's market on the way out
   (`pricedForMarket`, core). Rendered sections and layouts are still kept per host, market,
   currency and catalog, as before. Local: 425 ms to 110 ms for each market after the first, same
   HTML (27 of 28 sections byte for byte; the 28th shuffles its products on every render). It also
   closes a gap: two subfolder markets with the same currency and rate but different catalog fixed
   prices used to share priced products.
2. **Market pages are warmed** (`lib/market-warm.ts`, `lib/cache-warm.ts`): rules and limits in
   developer docs "Storefront performance", Warming. Production only.
3. **The warmer's first page is now kept.** Right after a change a render is not cached until the
   store's next scheduled change is known, so the first page warmed was drawn and thrown away. The
   warmer waits for that lookup; the worker's warm-up after a deploy loads home twice.

Cache lifetimes are unchanged, at the edge and in the process. A longer `s-maxage` was not taken:
launches and discount dates pass without a write, so nothing purges Cloudflare for them.

## Still slow

- First view in the minutes between a store change and the market pass (at most one pass in five
  minutes), and the first view of a product or collection page on a market site nobody opened
  lately. Both are faster than before because the products are shared.
- Cloudflare still misses on each location's first visit: the origin then answers in about 0.15 s.

## Returning shoppers (`wc_vid`, `wc_consent`, `wc_market`): not shared, not safe yet

The page is not the same for them. From the render path:

- **`wc_consent`**: the saved answer is drawn into the page (`[storeId]/layout.tsx` `consent.initial`,
  `shimConsentOf`). A shared copy has none and asks `/api/consent-region`, which answers only the
  region. A shopper who said no, in a region where we do not ask, would be tracked; one who said yes
  in Europe would be asked again on every page and not be counted.
- **`wc_vid`**: decides the A/B rollout theme (`lib/rollout-ab.ts`) and GrowthBook variations
  (`lib/experiments.ts`) while drawing. A shared copy always shows the control and records no exposure.
- **`wc_market`**: on www it picks or redirects to the market; on a market's own domain it still
  picks the country of a market with several.

What it would take, in this order:

1. The shim and `use-consent-state.ts` read the saved answer from the `wc_consent` cookie in the
   browser (scripts can read it; the plain HTML island already does) before any tag, beacon or banner.
2. A store with a running rollout or GrowthBook connected must not be shared. Cloudflare decides
   before the origin, so the visitor must carry a marker cookie (say `wc_ab`) whenever one runs, and
   starting a test must purge the store.
3. `edge-cache.ts`: treat `wc_vid` and `wc_consent` as neutral only when 1 and 2 hold. `wc_market`
   stays personal.
4. Only then the Cloudflare rule "Store pages": replace `and not http.cookie contains "wc_"` with
   one line per personal cookie (`wc_cart`, `wc_customer`, `wc_market`, `wc_access`,
   `wc_theme_preview`, `wc_ab`, `wc_chat`, `wc_checkout`, `wc_buy_now`, `wc_staff_as`, `wc_ov`,
   `wc_plain`, `wc_hono`, and every other `wc_` name in `apps/storefront/src`), for example:

   ```text
   and not http.cookie contains "wc_cart"
   and not http.cookie contains "wc_customer"
   and not http.cookie contains "wc_market"
   ```

   This turns "unknown cookie: private" into "unknown cookie: shared", so it needs a test that fails
   when a new `wc_` cookie is in neither list. Changing the rule before 1 to 3 is wrong today.

## Cloudflare: nothing is required

Optional: Caching, Tiered Cache, Smart Tiered Caching on the zone that serves the shops, if it is
off. A miss in one city is then filled from Cloudflare's upper tier instead of our server.

## Checks

Not measured: the live sites after this change (not deployed). After the release look for
`storefront market pages warmed` in the storefront log, then open a market site once. Expected
about 0.2 s from Delhi instead of 0.7 to 1.1 s.
