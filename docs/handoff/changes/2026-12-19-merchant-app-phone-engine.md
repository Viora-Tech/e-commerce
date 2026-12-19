# Merchant app: two crashes that only happen on a phone (19 Dec 2026)

Node accepts both of these, the phone's engine (Hermes) does not, so tests and bundles were green.

- Customers: "Invalid time value". `customers.list` gives `lastOrderAt` in Postgres's own format.
  Every server time now goes through `lib/server-date.ts` (`serverDate`, used by `lib/format.ts`).
- Create shipment: "undefined is not a function" on `toSorted`. The app line uses `sort`, and
  `lib/engine-fallbacks.ts` (first import of the app shell) fills in `toSorted`, `toReversed` and
  `toSpliced`, which Expo Router uses.
- Metro keeps at most 200 cache files open (EMFILE on Windows).
