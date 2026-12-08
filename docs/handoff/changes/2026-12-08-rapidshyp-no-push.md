# RapidShyp no longer gets orders in advance (8 Dec 2026)

Owner's decision. Every new order used to go to RapidShyp as a pending order (order push), with no
box, so as the 10 cm cube. Booking it later first asked RapidShyp's Update Order for the real
package, and on live that never worked: 2529, 2537 and 2565 were all refused (2565 with a bare
`{"status":"Failed"}`). So every booking of a pushed order failed. Bookings worked (2082, 2088,
2503) when the RapidShyp order was created at booking time.

## What changed

- `RapidshypProvider` has no `pushOrder`, so `pushCouriers` leaves it out and the order push job
  sends it nothing. `pushRapidshypOrder` in `booking.ts` is gone. Shiprocket's push is unchanged.
- `pushCouriers` moved to `@commerce/shipping` (`src/push.ts`); `@commerce/core` re-exports it.
- Booking a new order from Koomerce: `bookRapidshypShipment` → `bookChosen` (`create_order` with
  `packageDetails` from the parcel's weight and box, then `assign_awb`) or `bookByPriority`
  (`wrapper`, same payload). No `order_update`.
- Kept for orders pushed before this (~35 `courier_order` rows `pushed` on live):
  `cancelPushedOrder`, `bookPushed` and `updatePushedPackage`.
- Worker `order-push`: takes back cancelled pushed orders for any courier with
  `cancelPushedOrder` (RapidShyp too) before returning early when no courier pushes. Before, a
  RapidShyp-only store would have stopped cancelling its old pushed orders.
- Order page "Courier apps" card: **Send again** shows only for Shiprocket; the retry service
  refuses a courier with no `pushOrder` before deleting the failed row.
- Docs: developer shipping + worker jobs pages, merchant guide Couriers → RapidShyp tab.

## Checks

- `packages/shipping-rapidshyp` vitest: 106 passed (new: no `pushOrder` / not in `pushCouriers`,
  still cancels a pushed order; booking a new order sends `create_order` with the real
  `packageDetails` and no `order_update`).
- `tsc --noEmit`: shipping, shipping-rapidshyp clean; core only the 2 known
  `market-currency-payment.test.ts` errors.
