# Split a pre-order parcel when booking part of it

Booking only some items of a pre-order order (#2650: hub now, cables later) failed with
"Internal server error": the booking first splits the parcel, and the split refused any parcel
whose status was not `open`. Pre-order parcels are `on_hold` (goods waiting for stock).

- `splitFulfillmentOrder` now accepts `open` and `on_hold` parcels; a parcel stopped by a
  fulfilment hold (`held_at`) is still refused.
- The part left behind keeps `on_hold` when the source was a pre-order parcel, so it stays a
  pre-order parcel in To ship.
- Tests: two new cases in `fulfillment-orders.test.ts`.



## Clear message instead of "Internal server error"

`packages/api/src/procedures/store.ts`: a `CommerceError` thrown inside any store procedure
(core refusing on purpose) now reaches the admin as an `ORPCError` with its own message:
404 for not-found codes, 400 for the rest, `data.code` = the core code. Codes that mean a
real fault (`INTERNAL`, `*_INSERT_FAILED`, `*_NOT_SAVED`) stay 500 and still go to error
tracking. Checked: packages/api type check; abandoned-detail, company-contracts, aftercare,
business-gst tests (16 passed).
