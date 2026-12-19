# Merchant app: returns, analytics, live view, discounts, notifications, settings

Store tab has new rows (Returns, Analytics, Discounts, Settings). Language, theme and sign out moved
from the Store tab to Settings. Home has a bell.

## Screens

- **`/returns`**: tabs use the same filters as the admin list; search by order, return number, name or
  email.
- **`/return/[id]`**: items, the customer's words and photos, timeline and the next step. Approve (and
  book the pickup), Decline, Mark as received, Refund, Send the new item. Each opens a sheet that
  says what will happen and who is told.
- **`/analytics`**: `dashboard.analytics` with `compare: 'previous'` and `analytics.overview`, the
  admin's own procedures. Bars are plain Views; 90 days shows weeks.
- **`/live`**: `analytics.live` every 15 seconds, only while the page is in front.
- **`/discounts`**: list, on/off with a confirm, and a quick one-time code (one use, 24 hours).
- **`/notifications`**: `activity.feed`, the admin bell's feed. There is no read state in the app.
- **`/settings`**: account, store switch, order alerts, language, theme, version, sign out.

## Return rules (`src/lib/return-steps.ts`, tested)

- Built on core's `returnActions`, less what the role or the server refuses. An exchange or claim
  shows no button until `aftercare.get` is read.
- An exchange is refunded only when its new item is sold out or they asked for money.
- Every call goes out once (`src/hooks/use-return-act.ts`). After an unclear answer nothing is sent
  again: the buttons go away until "Check again" has read the return.
- A refund can be accepted and then fail at the payment company. The return is closed by then, so the
  page reads the order's refunds and shows a red notice.
- Left to the admin, and the page says so: warranty tests and decisions, offers for a sold-out item,
  fees, store credit, sending an RTO again, closing without a refund, restocking later.

## Shared pieces

- `src/lib/photo-url.ts`: in development, swaps a localhost picture address for the app's API
  address. Use it for every picture the server sends.
- `BottomSheet` now lifts above the keyboard and scrolls when it is taller than the screen.
- `src/hooks/use-polling.ts` came out of `use-inbox.ts`; `NoticeCard`, `NoteField`, `BarChart` are new.

## API

- `discounts.list` items also have `managedBy`: a discount an app keeps has no switch here, because
  the server refuses to change it. Permission is unchanged (`discounts.read`).
