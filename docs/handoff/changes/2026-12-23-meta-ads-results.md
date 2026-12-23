# Meta ads results (23 Dec 2026)

New tab **Sales channels › Facebook (Meta) › Ads results** (`/sales-channels/social/meta/ads`),
with Campaigns and Campaign detail pages. Figma: Sales channels page, section 1428:25330.

## What it does

- Reads the shop's Meta ad account with `ads_read` only (GET insights at ad level per day,
  campaigns). Never writes to Meta.
- Sale from an ad = an order placed within 7 days of an ad click (our own `attribution.adClick`;
  no view-through). COD counts once delivered/paid, "pending" until then. Refunds subtracted;
  cancelled and RTO orders never count.
- Spend shown with 18% GST (×1.18); the pre-GST amount is a small note. Return per ₹1 and cost
  per order use the GST-inclusive spend.
- Budget hints from the last 7 days, only with ≥ 3 orders: Raise ≥ ₹3 per ₹1, Lower < ₹1.5,
  Keep between, else "Not enough data". Hints only, link to Ads Manager.
- "Meta counted N purchases, we found M real orders" beside our numbers.
- Matching: link tags `utm_campaign` / `utm_term` / `utm_content` matched to campaign / ad set /
  ad by id first, then by name. Best: `utm_campaign={{campaign.id}}&utm_term={{adset.id}}&utm_content={{ad.id}}`.

## Code

- DB: migration **0325_meta_ads_results** (`meta_ads_account`, `meta_ads_insight`,
  `meta_ads_campaign`, store RLS, `stores_with_meta_ads()` for the worker). Additive.
- Core: `packages/core/src/meta-ads/` (math, attribution, graph, connect, sync, orders, report).
- API: `metaAds` router (state/report/campaign: ANALYTICS_READ; connect/pickAccount/disconnect:
  ONLINE_STORE_WRITE; syncNow).
- Worker: daily `meta-ads-sweep` scheduler + on-demand `metaAds` job on the channel sync queue.
  First sync reads 90 days, later syncs the last 7 (Meta revises recent days).
- OAuth reuses `/api/channels/meta/callback` with an `ads.`-prefixed signed state; token stored
  encrypted like channel connections.
- Admin: `components/sales-channels/meta-ads/`, copy in `data/meta-ads.ts` + Hindi overlay.

## Turning it on (owner)

1. Meta app: add `ads_read` (works in development mode for app roles straight away).
2. Env on the server: `META_ADS_READ=on` (needs `META_APP_ID` / `META_APP_SECRET`, already set).
   Optional `META_ADS_LOGIN_CONFIG_ID` (Login for Business config with `ads_read`) and
   `META_ADS_REVIEW_ASKED=YYYY-MM-DD` (shows the "Waiting for Meta review" date while
   `META_ADS_READ` is off).
3. Ads results tab → Allow in Facebook → pick the ad account.
4. App Review for other shops: `docs/meta-app-review/ads-read.md` (prepared, not submitted).

## Notes

- Currency assumed INR (ad account currency is stored and shown on the picker).
- The design's "How we count" copy was updated to the owner's 23 Dec rules (COD once delivered,
  spend with GST, refunds off, cancelled/RTO left out).
