# Growth, second pass: Attribution and Autopilot as Shopify's, Growth's top-right controls (1 Dec 2026)

The owner checked the first pass (`2026-12-01-growth-like-shopify.md`): Attribution and
Autopilot "look really different", and Shopify's Growth page has more at the top right. Each
page was compared again with Shopify's (Cairn & Trail dev store, look only) and matched card by
card. Our separate cards with gaps stay.

## Growth (`/growth`)

Shopify's top-right controls are the date pill and View details (both already ours) plus the
hero's picture and ×. What was missing behind them:

1. Date picker: Shopify's "Last [30] [Days] [x] Include today" row. Added to the shared picker
   (`layout/last-range-row.tsx`, `lastRange()` in `lib/home-range.ts`, days, weeks or months),
   so Home and Analytics get it too. Typing a number or changing the unit moves the calendar.
2. The chart legend dates are buttons in Shopify: each hides or shows its line. Done on
   "Sales attributed to marketing".
3. "Sessions by traffic type" lists only the types that had sessions (all four when none).

## Attribution (`/growth/attribution`)

1. Slim bar: "‹" back to Growth, the Growth icon, Attribution, and Shopify's **Performance ⇕**
   switch (Performance / Path to purchase, `?view=path`).
2. Traffic pill on the right after Last non-direct click: All, Marketing (default, as Shopify),
   Paid, Organic, each with its line (`?traffic=`). Real: `marketing.overview` takes
   `traffic` and filters every visit and order by `trafficMatches()` (core
   `growth-report.ts`); orders with no tracked visit count only under All. The funnel's visits
   stay every visit (its carts are not split by traffic). Tests: core `growth-report.test.ts`,
   api `marketing-overview.test.ts`.
3. Under the four tiles only Shopify's two cards: Top performing marketing channels (top 10 by
   sales, bars coloured by traffic type, an insight line, legend, View all) and Top performing
   marketing campaigns (insight line, Campaign / Channel / Sessions / Orders / Total sales, View
   all). Empty: "No data for this date range" in the same tall card, as Shopify.
4. Path to purchase view: Shopify's three median tiles ("-") and "Total sales by marketing
   channel path", which says plainly that paths are not tracked (we keep one channel per
   order). Model and traffic pills hide there, as in Shopify.
5. Our own cards with no Shopify counterpart (sales by source or channel with first-time and
   returning, the visit-to-order funnel, what marketing earned, best source) moved into a closed
   **More from Koomerce** section at the bottom (`attribution-more.tsx`). Attributed sales over
   time, sessions over time and traffic types left the page (the first two are on Growth; the
   sessions line is the tile's sparkline). `overview/sessions-card.tsx` deleted.

## Autopilot (`/growth/autopilot`)

1. Slim bar: "‹" back to Growth and the title, nothing on the right (as Shopify).
2. No card boxes (Shopify has none here) and a soft glow behind the column.
3. While off: a warning banner across the top with **Turn on** (Shopify's setup banner spot).
4. Headline in Shopify's regular weight with bold words.
5. Activity: history glyph and heading, then a timeline grouped by day (Today, Yesterday,
   date) with a dot per line and the time on the right: each proposal (approve, open, dismiss
   inline while it waits) and when Autopilot last looked at the store. Plan campaigns stays on
   the heading (`autopilot-activity.tsx`).
6. Configuration as Shopify's rows (icon, label, grey value pill opening a small editor):
   Autopilot on/off switch, Goals, Emails per week, Campaigns per week, Largest discount,
   Permissions "Approve each" (read-only, with a tooltip). `autopilot-config*.tsx`,
   `autopilot-goals-field.tsx`, `autopilot-number-field.tsx`.
7. Connect to a channel: heading with the info glyph (Learn more, our guide) and a + that lists
   Meta and Google Ads as coming with their apps (disabled items).
8. The attributed-sales chart left the page (it is on Growth). The proposals card, settings
   card and ad-channels card were replaced and deleted.

## Not like Shopify (and why)

- Attribution models other than last non-direct click: one model is stored per order.
- Path to purchase numbers: we do not record each touch, so the view says so.
- Autopilot Regions, Languages, Target return on ad spend, Customer acquisition cost: our
  Autopilot plans email only, for every subscriber; no ads, so no targets. Not faked.
- Shopify's date pill shows a calendar glyph; ours keeps the shared clock glyph.
- Activity timeline with proposals was not seen with live proposals on localhost (Plan
  campaigns would write drafts into the owner's local store); checked by typecheck only.

Docs: merchant guide Growth, Attribution and Autopilot pages updated.
