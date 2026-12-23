# Shipway: booking, pickup and status fixes (23 Dec 2026)

Found while the owner booked order #2631 on live. All shipped as hotfixes from `main`
(#1893, #1894, #1895, #1896) and merged back into `dev`.

- `carrier_id` goes as a number (`packages/shipping-shipway/src/mapping.ts` `orderBody`).
- An order Shipway saved without an AWB is kept in Shipway, never cancelled. The error shows
  Shipway's own words from `awb_response` (`message`, `msg`, `error_message`, `errors`, `error`,
  `reason`; helper `awbWords` in `shipway.ts`) and its raw answer (first 400 characters).
- Shipway does not refuse an order id it already holds: it answers "Order has been updated
  successfully." and updates that order. An order cancelled by an earlier try then never gets an
  AWB from any courier. `createShipment` now moves to the next id (`2631-1`) on "updated", as it
  did for "already exists".
- Pickups: on our account Shipway assigns them itself (before 11 AM today, else tomorrow; Shipway's
  team to the owner). `createpickup` refuses with "didn't Create Pickup ... contact administrator";
  `scheduleShipwayPickups` (`pickup.ts`) reads that as done, id "Assigned by Shipway automatically".
  Other refusals still throw.
- Status: `PKP` ("Picked Up") maps to `picked_up`, `INT`/`UND` to `in_transit`. Any other unknown
  code now follows the newest scan (`readTracking`) instead of always `in_transit`. The PKP code is
  from Shipway's code list, not seen in a live answer yet.
- Tests: `packages/shipping-shipway/test/shipway.test.ts` (42 pass).
