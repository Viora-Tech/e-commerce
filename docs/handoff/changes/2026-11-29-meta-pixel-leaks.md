# Meta pixel leaks: ad click kept until consent, Search event, first landing page, pixel settings save fix

Branch `fix/meta-pixel-leaks` (from `origin/dev`). Roadmap item #11 (owner approved 29 Nov). No migration.

## What changed

- **Ad click kept until consent (fbc).** On the first page with `fbclid` in the URL the browser
  keeps only the click id, its first-seen time and the landing page (campaign tags only, via
  `pixelPageUrl`) in `localStorage` (`wc_ad_click`) for 7 days. Nothing is sent to Meta or to us
  before a yes; a no to marketing deletes it. On a yes, `applyAdClickCookie` writes `_fbc` as
  `fb.1.<first-seen ms>.<fbclid>` before the pixels initialise, so the browser pixel and `/api/px`
  (Conversions API copies, and the cart/order tracking for the server Purchase) carry it.
  Code: `packages/core/src/pixels/client.ts` (`adClickFrom`, `parseAdClick`, `fbcOfAdClick`,
  `fbcCreatedAt`), `apps/storefront/src/lib/pixels/ad-click.ts`, `hooks/use-ad-click.ts` (in
  `consent-manager.tsx`), `pixel-events.tsx`; plain HTML pages: `lib/plain-html/islands.ts`
  (`adClick`) and `pixels-module.ts` (`applyAdClick`).
- **First landing page kept.** The beacon sends the kept ad landing page; `collectPixelEvent`
  no longer overwrites `cart.tracking.landingUrl` (first one wins), so the order's landing page
  and the server Purchase `event_source_url` are where the shopper came in.
- **Purchase on "placed".** The browser already fires Purchase on the thank-you page with
  `ord_<orderId>`, the same id as the server (`order-trigger.ts`), for pixels set to "placed".
  COD: `order.placed` at checkout; prepaid: `order.placed` when the money is recorded, and the
  thank-you page polls until the draft becomes an order, then fires. New: a browser sends a given
  order's Purchase only once (`firstPurchaseSend` in `lib/pixels/track.ts`), so reopening the
  thank-you page after Meta's 48 h dedup window does not count it again.
- **Search event.** It stopped at the migration because only the old Shopify pixel sent it; we
  never did. Added `Search` to `PIXEL_EVENTS`: the search page fires it (`PixelTrack`), browser
  `search_string` and server `custom_data.search_string` (100 characters), same event id.
- **Landing page views.** The Meta pixel loader now runs `afterInteractive` instead of
  `lazyOnload` (`tracking-tags.tsx`): its PageView used to wait for the page's load event on a
  569 KB collection page, and in-app-browser visitors who left first never counted.
- **Pixel settings save bug.** zod 4 applies `.default()` inside `.partial()`, so saving just the
  Purchase trigger blanked the pixel's name, ticked every event and cleared the test code.
  `UpdatePixelSchema` (`connections.ts`) is now built without defaults.

## Tests

- Run here and passing: core `client.test.ts`, `meta.test.ts`, `collect.test.ts` (and the whole
  `src/pixels` folder), api `test/pixels.test.ts`, storefront `lib/pixels/ad-click.test.ts` (new),
  `track.test.ts`, `lib/plain-html/*`. Typecheck: core, db, blocks, api, storefront, admin.

## Left to do / for the owner to check

- **Privacy check pending (owner):** keeping the click id before consent (7 days, browser only,
  cleared on a no) needs the owner's DPDP/legal OK before release.
- Live: Send Purchase was changed to "When the order is placed" on 29 Nov. That save (the bug
  above) blanked the pixel's name "Waimer data": re-type it under Edit.
- Existing pixels have Search unticked: tick **Search** on the pixel's card.
- Purchase on "placed" counts COD orders that are later cancelled or returned (known overcount).
- Liquid-theme search pages that do not use our search route do not fire Search.
