# Merchant app: every screen against its Figma frame (20 Dec 2026)

Straight on `dev`. App (`apps/merchant`) plus two small additive API fields. No migration.

## API (additive, old apps and old servers both keep working)

- `shipments.list` rows have `imageUrl`, the picture of the order's first line. The subquery moved
  from the Orders list to `packages/api/src/services/order-first-image.ts`; both use it.
- `activity` order events have `customerName` (`packages/core/src/activity/feed.ts`).
- The live admin does not send these yet: rows then show initials, and no name.

## App

- Orders: filter sheet, "COD to confirm" (from the COD & RTO app), "Label ready".
- Order: arrival date from the checkout promise, messages and refunds in the timeline, "…" menu.
- Home: tiles open their list; COD to confirm, low on stock, the next step.
- Products: "+" makes a draft from a name and a price. Product: "…" menu and "Scan to add".
- Store: theme name, counts on Shipments, Returns and Discounts, Settings button, Appearance.
- Discounts: the quick code as the top card; "+" for a code of your own (`lib/own-code.ts`). Both
  sheets make codes through `useMakeCode`, which looks a code up after an unclear answer.
- Notifications: the failed delivery to answer first, "{n} need you", stock rows open the low list.
- Live view: black in light mode too (`NightPage`).
- Chat: the order's picture and its newest return. Search: scan button.
- Settings: open in the browser, Help (the site's support email).
- Log in: the sample alert, marked "Example".

## Left out: there is no data or no way to do it yet

- Attempt counts on shipments, refunds this month and return rate on Returns.
- Browsing / in cart / paying on Live view, email chats in the Inbox, "faster than last week".
- Attach button in a chat, marking notifications as read.
- "Scan QR from computer" at Log in (needs a server part), Face ID (needs
  `expo-local-authentication` and a new build).

## Checks

- Type check, Biome, all merchant tests. Not seen on a phone.
