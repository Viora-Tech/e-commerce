# Year recap app (25 Dec 2026)

On `dev`, not released. New built-in app **Year recap** (`year-recap`, core-hosted like Quantity
breaks). Figma page "Year recap 2026" (node `1452:163`), purple + gold. Off by default; no
discount code is made until a send goes out.

Migration `0327_year_recap` (additive): table `year_recap_send` (one row per store, year, customer
and channel; RLS) and the SECURITY DEFINER lookup `stores_with_recap_sends()` the worker tick uses.

## What it does

- **Admin** `/apps/year-recap` (`apps/admin/src/components/apps/year-recap/`): Turn on (switch,
  year, link end date), Preview (a customer or a sample type, slide thumbnails, "Open full
  preview" opens the real page with a 2-hour preview link), Thank-you code (percent / fixed ₹ /
  none; separate gift for 1-order customers; end date; prefix), Slides (rank, money saved, first
  name on share cards), Send (group with counts, email and/or WhatsApp, send date, "Send me a
  test", Send). Send stays off until a date and a channel are saved, and always opens a confirm
  with the live count; a changed count answers CONFLICT and asks again. "Stop the rest" cancels
  messages not yet sent.
- **Data** (`packages/core/src/recap/`): `recapFacts` (orders and items in the store's year,
  cancelled, draft and test orders left out; gift cards left out of items), `buildRecapStory`
  (pure; hides slides without data; 1-order customers get pick / club / thanks), 10-minute cache.
  Rank is by orders then items, never money, and shows only in the top 25%. "Saved" is the
  discount on the year's orders (compare-at prices are not stored on order lines). Loyalty points
  show only when the Loyalty app is installed.
- **Storefront** `/recap/<token>` (rewritten to `app/-r/[storeId]/[token]`, outside the theme,
  noindex, no-store, no-referrer; tokens are taken out of error logs): phone story (tap right/left,
  swipe, hold to pause, progress bars) and PC layout (← → Space, click to go on). Share sheet:
  Story 1080×1920 or Square 1080×1080 PNG from `/recap/<token>/card` (next/og on the server, Inter
  from `packages/invoices/fonts`), "Show my first name" switch, no money on cards; shares the
  store's address, never the private link.
- **Link** (`recap/link.ts`): HMAC with `SETTINGS_SECRET`, bound to store, customer, year and
  expiry (the midnight after the link end date, store time). Preview links are a separate purpose;
  the built-in samples open only as previews.
- **Sending** (`recap/send.ts`, worker `apps/worker/src/marketing.ts`): Send queues rows (once per
  customer and channel); the marketing tick picks stores with due rows and sends 50 at a time
  through the existing marketing senders (consent, suppression, unsubscribe footer, tracking). The
  code is made right before each message (`issueRecapCode`: one use, that customer only, ends on
  the code end date). Email = template `year_recap` (shared blocks); WhatsApp = template
  `year_recap` (MARKETING, must be approved in Meta before use). "Send me a test" goes only to the
  signed-in staff member's own email and makes no code.

## Owner decisions (all are settings, nothing hard-coded)

Coupon values (defaults: 10% for repeat customers; ₹300 off ₹2,000+ for 1-order customers; codes
end 31 Jan 2027), who gets it, send date, email vs WhatsApp, rank slide, money-saved slide, first
name on share cards (default on).

## Checks

- vitest: `packages/core/src/recap/{story,link,settings,data}.test.ts` (31 tests),
  `apps/storefront/src/lib/recap-routing.test.ts` + `routing.test.ts`, notifications template
  tests, whatsapp template tests.
- Typecheck (fast checker): core, api, db, notifications, notifications-whatsapp, worker, admin,
  storefront. lint:components and lint:shadcn clean for the new files.

## Watch

- Run `db:migrate` on deploy (0327). The local dev database got it on 25 Dec.
- The WhatsApp template `year_recap` must be created and approved in Meta before WhatsApp sends
  work; until then leave WhatsApp unticked.
- The share card reads its font from `packages/invoices/fonts`; if the live image does not ship
  that folder the card falls back to the default face (still works, looks lighter).
- The card draws the product photo only when the media URL serves PNG or JPEG.
