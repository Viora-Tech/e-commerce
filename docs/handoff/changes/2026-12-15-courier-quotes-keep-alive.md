# Courier prices at checkout use open connections, wait up to 3 s, and a late price still counts in Profit

Committed on `dev`. No issue yet. No migration (one optional field in the order's `shipping` JSON).

## Why

On live, 12 of 24 checkouts in a day used the backup Shipping rate though no courier failed. One
Delhivery quote asks 9 things at once. Node's `fetch` drops idle connections after about 4 s, so
nearly every quote opened 9 new ones. Order #2599 then showed ₹269.86 delivery in Profit (the
highest charge to that state in 60 days) where the courier asks about ₹59.

## What changed

- **Open connections**: `packages/shipping/src/courier-connections.ts`. `courierLookupFetch` keeps
  connections for 170 s; Delhivery closes an idle one after exactly 180 s (measured). It is used
  for price, PIN code and transit day lookups of Delhivery and RapidShyp only. A lookup whose kept
  connection had been closed is asked once more. Bookings, cancels, pickups, labels and tracking
  keep plain `fetch` and are never repeated. The worker runs on Bun and is unchanged.
- **Opened early**: live has about one checkout an hour, far more than 180 s apart, so keeping
  connections open is not enough alone. `openCheckoutCouriers` (storefront
  `lib/courier-connections.ts`) opens them, in `after()`, when a shopper opens checkout and when
  they leave the contact field. Empty requests, no credentials, at most once per 30 s, no timer.
- **Wait**: with nothing cached, checkout waits 3 s (was 2.5 s). With an older answer still 0.8 s.
- **Late price**: an answer that missed the limit lands in the quote cache as before; the failed
  answer now carries its cache key (`lateKey`). When the order is placed on backup,
  `landedAnswers` reads it and `lateQuoteFor` (core `delivery-options/late-quote.ts`) saves what
  the courier costs as `shipping.delivery.lateQuote`. Profit reads it after the real charge and
  the saved quote, before the 60-day highest charge. The price charged, the prices shown, the
  courier list and booking do not read it.

## Measured, and not

Delhivery, Node 22.23.4, the owner's PC, 15 Dec 2026, one full quote (ms, three runs):

| Gap since the last quote | Before | After |
| --- | --- | --- |
| 1 s | 295, 335, 289 | 268, 326, 333 |
| 7 s | 1916, 797, 1880 | 320, 368, 315 |
| 30 s | 6013, 6011, 2765 | 2691, 561, 302 |
| 120 s | 2085, 2995, 1776 | 370, 353, 355 |

After the first quote no run of the new code opened a connection, so its 2691 was a slow answer,
not a new connection. With nothing open: 2188, 1714, 6042, 720, 1007; opened 5 s early: 345, 329,
345, 309, 306.

RapidShyp prices could not be measured: the local API key is disabled, so it only refuses. On those
refusals (ms, gaps 1, 7, 30, 120 s): before 87, 199, 141, 1220; after 89, 95, 95, 88. A new
connection usually adds about 0.1 s, so it probably does not explain the 3.9 s on live; that time
is more likely RapidShyp's own. Open connections help it little, and the 3 s wait may
still miss it. Check both couriers' times on live after the release.

## Left to do

- Old orders are not changed: #2599 keeps its estimate until its real charge arrives.
- An answer that lands after the order is placed is not used.
- After the quote, checkout may ask Delhivery for the PIN code once more (`estimateForPincode`,
  6 s limit, its own cache), outside the 3 s limit.
- Other courier apps still use plain `fetch` for prices; they can opt in the same way.
