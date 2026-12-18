# Orders from Google Ads (18 Dec 2026)

Same path as the Meta ad click (`2026-12-16-meta-ad-clicks.md`), no new storage, no migration,
no Google API calls.

## What changed

- **Core `marketing/ad-click.ts`.** `AdClickTouch.channel` is `paid_social` (Meta) or
  `paid_search` (Google). `googleAdClickOf`: a Google Ads click id (`gclid`, `gbraid`, `wbraid`)
  with no other `utm_source`, or Google's paid tags (`utm_source` google/adwords/googleads/
  google_ads with a paid medium such as cpc). Unlike a bare `fbclid`, a bare `gclid` counts: only
  Google Ads adds it. `adClickOf` = Meta, else Google; `newestAdClick` uses it, so the newest Meta
  or Google click is the one kept in `attribution.adClick` (one slot, unchanged). The click id
  match and `sameAd` cover Google ids and the channel. `parseAdClickTouch` keeps `paid_search`;
  older stored clicks without a channel stay Meta.
- **Core `marketing/attribution.ts`.** `gbraid` / `wbraid` count like `gclid` (paid search). An
  untagged Google click id now records `source: google, medium: cpc` (as GA4 reads it) instead of
  the google.com referrer as source. New `isGoogleAdsTouch` (paid search from a Google source).
- **Browser keep before consent.** Like Meta's `wc_ad_click`, a Google click is kept in
  `localStorage` `wc_gad_click` (`{ id, at, landingUrl }`, 7 days, core `pixels/client.ts`
  `googleClickFrom` / `parseGoogleClick`); the visit beacon sends the newest kept landing (Meta or
  Google) after a yes to analytics and marketing; a no deletes both. Mirrored in the plain-HTML
  island (`lib/plain-html/islands.ts`). No cookie is written for Google (no gclid cookie, no gtag
  change).
- **Beacon.** `gbraid` / `wbraid` start a new session like `gclid`.
- **DB type only.** `MarketingAttribution.adClick.channel` widened in `packages/db/src/schema.ts`
  (jsonb, no migration).
- **Admin.** "Google Ads" instead of "Paid search" wherever the order's source shows: Conversion
  card Source and first session, the order sale-source rows, drafts and abandoned checkouts Source
  column (`saleChannelName` in `lib/sale-source.ts`), and the Orders list Channel column (new
  `googleAds` boolean on `orders.list` rows, `order-list-page.service.ts`). The Conversion card's
  ad click row says "Google Ads click" for a Google click (`adClickLabel`). Hindi copy added.
- **Not changed.** The Orders list Channel filter has no Google Ads option (Meta has none either);
  Google Ads orders are under Paid search. Growth reports still group by marketing channel.
- Merchant guide: Apps > Pixels, "Google Ads".

## Tests

- `packages/core/src/marketing/visit-source.test.ts` (googleAdClickOf, kept Google landing,
  newest of Meta and Google), `attribution.test.ts` (gclid/gbraid/wbraid → google / cpc,
  isGoogleAdsTouch), `apps/admin/src/lib/sale-source.test.ts` (Google Ads label, click label;
  one assertion changed from "Paid search" to "Google Ads" for google / cpc). All pass, plus
  `src/pixels/client.test.ts`, storefront `ad-click.test.ts` and `banner-modules.test.ts`.

## For the owner

- Google Ads auto-tagging must be on (default). Check on live after release: click a Google ad,
  accept cookies, order; the order should say Google Ads and show a Google Ads click.
- Orders before this release that came with only a `gclid` show source "google.com" and stay
  "Paid search".
