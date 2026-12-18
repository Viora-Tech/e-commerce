# Google purchase event on the thank-you page (18 Dec 2026)

The thank-you page sent a Purchase only through the Pixels app (Meta). It now also sends a gtag
`purchase` to the store's Google tags.

## What changed

- `apps/storefront/src/components/analytics/google-purchase.tsx` (new): waits up to 60 s for
  `window.gtag`, then `gtag('event','purchase', …)` once per order (localStorage
  `wc_gpurchase:<orderId>`; Google also dedupes by `transaction_id`). `window.gtag` exists only
  when `TrackingTags` loaded a Google tag the consent allows (GA4 after analytics yes, Ads `AW-`
  after marketing yes), so consent gating is the existing one.
- `apps/storefront/src/lib/google-purchase.ts` (new): params: `transaction_id` = order number
  (as shown, e.g. `2441`), `value` rupees, `currency` INR, `items[]` = `{item_id: variant id,
  quantity, price}`. The variant id is exactly the `offerId` the Google sales channel sends
  (`google-merchant.ts` → `offerId: item.id`, `ChannelItem.id` = variant id), so Merchant Center
  can match. Lines without a variant are left out.
- Thank-you page: rendered under the same rule as the Meta Purchase (not test orders, drafts or
  `noSale`).
- Merchant guide: Social media and Google → "Sales on Google".

## Not done

- No Google Ads conversion label setting exists (only the `AW-…` tag id in Online Store →
  Preferences → tracking `googleAds`), so no `send_to: 'AW-…/label'` conversion is sent. Ads can
  import the GA4 `purchase` key event instead. Adding a label field is a follow-up if wanted.
- Stores using only Tag Manager (GTM, no GA4/Ads id) get no event from this (no dataLayer
  `ecommerce` push).

## Tests

`bunx vitest run src/lib/google-purchase.test.ts` in apps/storefront (2 tests). Storefront
typecheck clean for the files.

## Owner steps after release

1. Online Store → Preferences: GA4 id (`G-…`) and/or Google Ads id (`AW-…`) must be set (that
   is where Google tag ids are entered).
2. GA4: Admin → Events → mark `purchase` as a key event (usually already on).
3. Merchant Center: Settings → Conversion sources → Add → Google Analytics → link the same GA4
   property (this is what turns on sale tracking for the products).
4. Google Ads (optional): Goals → Conversions → Import → Google Analytics 4 → `purchase`.
