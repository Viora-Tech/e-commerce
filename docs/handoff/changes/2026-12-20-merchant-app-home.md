# Merchant app: the fuller Home page (20 Dec 2026)

Straight on `dev`. App only (`apps/merchant`): no API change, no migration. Every procedure used is
already on `main`. Figma: 1399:3803 (light), 1399:4098 (dark), 1399:4039 (quiet day).

## On the page

Alert notice, sales today, next step, three tiles, waiting for you, latest orders, worth doing,
right now, month so far, best sellers, stock coming. On a quiet day "Worth doing" moves up under
"All caught up". Rules for what shows are in `lib/home-rules.ts` and `lib/month-so-far.ts` (tested).

## Figures

- "Visits" are sessions. The count of people has no hours, and "bought" is orders per session.
- Month so far compares the same finished hours, so a running day is never held against a whole
  one. When last month had no such day, it is compared with all of that month.
- The server's suggestions can be a day old, so basket money and the stock left are read again.
- Stock coming uses the nearest dated purchase order from today on. An order that came in part is
  read by itself, because the list does not count refused units. With more than 100 open orders
  the card stays away.
- A card whose figures fail or are refused is left out. Only today's sales and the tiles offer a
  retry.

## Loading

- Cards under "Waiting for you" ask only after the first ones are in, and when they come within
  about a third of a screen (`lib/scroll-watch.ts`, `hooks/use-in-view.ts`). `Screen` takes `watch`.
- Visitors poll every 15 seconds, only while that card is near the screen and the app is in front.
- "Remind" only opens `/unfinished`. "Not now" hides a suggestion for the whole store for 30 days.

## Checks

- Type check, Biome, `lint:components` for these files, all merchant tests, both phone bundles.
- Not seen on a phone, and not tried against real figures.

## 21 Dec: more air

The owner found Home crowded on a phone. `Screen` takes `roomy` (1.75rem between cards, Home only). The three tiles are always equally tall, with room for a two-line label so the numbers line up. Lines between waiting rows start under the text.

**21 Dec, after the owner's look.** The three count boxes side by side (to ship, COD, low on stock) are
now one card with a row each (`todo-row.tsx`, was `todo-tile.tsx`), spaced like "Waiting for you".
