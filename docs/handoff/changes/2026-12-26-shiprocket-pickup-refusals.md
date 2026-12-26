# Shiprocket pickup and refusal words (26 Dec 2026)

Fixes #1949.

- `packages/shipping/src/courier-error.ts`: a 401/403 keeps the courier's own reason in the message
  ("Shiprocket refused the request (HTTP 403): ...") and in `reason`; "rejected the credentials"
  only when the courier says nothing. Kind stays `auth`.
- `packages/shipping-shiprocket/src/pickup.ts`: Create pickup for a parcel Shiprocket already has on a
  pickup ("Already in Pickup Queue", "already generated") counts as done, whether Shiprocket answers
  200 or 4xx. Real refusals still fail.
- `packages/shipping-shiprocket/src/shiprocket.ts`: "Wrong Pickup location entered" on booking carries
  `detail: no_pickup_location` so the admin explains where the exact nickname is.
- Tests: 5 new in `packages/shipping-shiprocket/test/shiprocket.test.ts`.

Not done: loading the Shiprocket pickup addresses into a dropdown on Connect (needs a new API call
and Connect page field).
