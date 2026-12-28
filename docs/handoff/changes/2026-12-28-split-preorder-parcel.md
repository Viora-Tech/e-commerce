# Split a pre-order parcel when booking part of it

Booking only some items of a pre-order order (#2650: hub now, cables later) failed with
"Internal server error": the booking first splits the parcel, and the split refused any parcel
whose status was not `open`. Pre-order parcels are `on_hold` (goods waiting for stock).

- `splitFulfillmentOrder` now accepts `open` and `on_hold` parcels; a parcel stopped by a
  fulfilment hold (`held_at`) is still refused.
- The part left behind keeps `on_hold` when the source was a pre-order parcel, so it stays a
  pre-order parcel in To ship.
- Tests: two new cases in `fulfillment-orders.test.ts`.

Not changed: the refusal still shows as a 500 (`invalid_state`) in the admin logs.
