# Order page "Invalid time value" on RapidShyp orders (29 Nov 2026)

Branch `hotfix/order-page-invalid-date`, from `origin/main` (6abc7dfb4, release #1814). Not
pushed, merged or deployed: the owner decides on the hotfix release. No migrations.

## Why

The admin order page for #2503 (RapidShyp, AWB 90751526482) crashed with the error boundary
"Something went wrong / Invalid time value".

- The RapidShyp adapter before #1814 stored `current_courier_edd.slice(0, 10)` as
  `shipment.tracking.expectedDate`. RapidShyp writes day first, so the row held `"30-11-2026"`
  (and its events were all `1970-01-01T00:00:00.000Z`, the old scan-field bug).
- `order-next-step.tsx` (the in-transit banner) and `order-transit-steps.tsx` ("Expected …" under
  Delivered) called `fmt.pattern(tracking.expectedDate, …)` on it unguarded. `new Date("30-11-2026")`
  is an Invalid Date and `Intl.DateTimeFormat.format` throws `RangeError: Invalid time value`, which
  took down the whole page. `shipment-panel.tsx` already checked the shape, so only the banner and
  steps threw. They render only while the parcel is in transit, so the page broke when the tracker
  moved #2503 to `in_transit` (28 Nov 17:35 UTC, old code, just before #1814 went live).
- #1814's new parser already stores `YYYY-MM-DD`; its first run (18:35 UTC) rewrote #2503 to
  `"2026-11-30"` with real scan times. Delivered #2082 and #2088 still hold `"27-11-2026"` and
  `"24-11-2026"` and are no longer tracked. The storefront account tracking page and the chat
  order card format the same field and could throw on them too.

## What changed

1. **`calendarDayOf(raw)` and `isValidDate(d)`** in `@commerce/dates`: a stored day as
   `YYYY-MM-DD` (reads `YYYY-MM-DD`, day-first `DD-MM-YYYY`, or a zoned instant), null otherwise.
2. **Never store a bad date.** `rapidshypTracking` stores `expectedDate` only through
   `calendarDayOf`, and leaves the key out when unreadable. `applyTracking` now runs every answer
   through `storableTracking` (new, exported). It drops events whose `at` is not a date and
   normalises or drops `expectedDate` for every courier and the manual path.
3. **Never crash on one.** Admin `formatPattern` (every `fmt.*` date formatter goes through it)
   returns `NO_DATE` ("—") for an Invalid Date. `formatAgo` does the same. `RelativeTime` skips
   `dateTime` instead of calling `toISOString`. The order timeline leaves out an entry with an
   unreadable time (`groupByDay` keys by day and would throw). The new
   `lib/expected-day.ts` `expectedDayLabel` is used by the next-step banner, the transit steps and
   the shipment panel, so legacy `"30-11-2026"` shows "30 Nov".
4. **Storefront.** Core `accountOrder` and `chat-track-actions` hand out `calendarDayOf(expectedDate)`.
   `formatAccountDate` / `formatAccountDateTime` and the chat card's `day()` show "—" for an
   unreadable value.

## Tests

- `packages/dates/test/calendar-day.test.ts`
- `packages/shipping-rapidshyp/test/track-expected-date.test.ts`
- `packages/core/src/shipping/storable-tracking.test.ts`
- `apps/admin/src/lib/expected-day.test.ts`: reproduces the RangeError with `"30-11-2026"`, then
  checks every formatter returns "—".

## Follow-ups (owner)

- Optional one-off: rewrite `expectedDate` on #2082 and #2088 to ISO (`2026-11-27`, `2026-11-24`).
  It is not needed once this ships, because reads normalise it.
- `courier-activity.ts` compares `tracking->>'expectedDate'` as text against today's day key, so a
  day-first legacy value never counts as late. This is harmless now that new rows are ISO.
