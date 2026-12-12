# RapidShyp: book under the next suffix when the order id is spent (12 Dec 2026)

## Problem

Booking order #2580 on RapidShyp failed with "Order 2580 is on RapidShyp from an earlier booking
but cancelled there, so it cannot be booked again under 2580, and we did not make a second copy."
RapidShyp keeps an order id forever, even after a cancel. When we cancelled from our admin the
rebook already went under a suffix (#2576 went as `2576-2`), but when the earlier booking was
cancelled in RapidShyp's panel (or half-failed), booking retried the plain `2580` and gave up.
The owner called it the thing that always happens with RapidShyp.

## Owner decision

When RapidShyp says the id is taken and there is no live AWB on it, book under the next suffix
automatically: `2580-1`, then `2580-2`, up to `-9`. The first rebook is `-1` from now on (our own
post-cancel rebook too). Ids already stored (`2576-2`) are not changed. A live booking with an
AWB is never copied.

## Change

- `packages/shipping/src/order-ref.ts` `courierOrderRef`: the 2nd booking is `2471-1` (was
  `2471-2`). New `CreateShipmentInput.usedOrderRefs`: ids never sent again.
- Core `createShipmentForOrder` passes `usedOrderRefs` (`courierOrderRefsUsed` in
  `order-push.ts`: this order's shipments' `providerRef`s with this courier, plus pushed
  `courier_order` ids). So #2576 (holding `2576` and `2576-2`) goes as `2576-3` next, not a second
  `2576-2`. Shiprocket uses the same helper, so its second booking is now `2471-1` too.
- `packages/shipping-rapidshyp/src/booking.ts` `sendOrder` (both the picked-courier
  `create_order` path and the wrapper) tries up to 10 ids (`MAX_ORDER_REF_TRIES`). On a "taken"
  refusal it looks that id up first:
  - picked courier: `bookExisting` (`existing.ts`) as before (Get Order Info, Track Order,
    Approve Order). A live AWB is returned as the booking. A pending order left there gets the
    courier. Cancelled there (lookup, approve or assign remark), or not there although Get Order
    Info answered (half-failed): it returns `RefTaken` and the next suffix is sent;
  - wrapper: `liveOrTaken`. A live AWB is returned; anything else moves on (before, the wrapper
    moved on blindly, so it could copy a live booking).
  - If no lookup answered at all, or the courier refused the existing order: the staff message
    is the same as before ("Open order X in RapidShyp and assign ...").
- Every id from the first to `-9` spent: "RapidShyp already holds order ids 2580 to 2580-9, each
  cancelled or used there, so order 2580 could not be booked under a new id. Book it in RapidShyp
  under another order id, then add its AWB here with Ship › Shipped yourself."
- `remarks.ts` `isDuplicateOrderRemark` also matches "duplicate order", "order id already
  used/taken/present", and "order id ... cancelled". RapidShyp's exact wording is not documented.
- New `CreateShipmentResult.bookingNote`. Core writes it as an order note (`noteBooking` in
  `booking-truth.ts`). RapidShyp sets it after a skip: "Booked as 2580-1 on RapidShyp (2580 was
  cancelled there). Search 2580-1 in RapidShyp's Orders to find it."
- The id actually used is the shipment's `providerRef`. Label (`getLabel` with the order-id
  fallback), pickup, cancel (deallocate then cancel) and tracking already read it. The RapidShyp
  label and panel show that order id (`2580-1`).

## Not verified live

No calls were made to RapidShyp. On the next real booking of #2580, expect `2580-1` and the
timeline note. If RapidShyp words "taken" differently from the patterns above, the booking fails
with RapidShyp's own remark: add the wording to `isDuplicateOrderRemark`.

## Tests

- `packages/shipping-rapidshyp/test/rebook-suffix.test.ts`: cancelled there → `2580-1` with the
  note; `2580-1` also taken → `2580-2`; live AWB on 2580 → returned, no new copy (picked courier
  and wrapper); own cancel then rebook → `2580-1` directly; `2576-2` stored → `2576-3`; label and
  cancel use the stored `2580-1`.
- `rapidshyp.test.ts`: suffix tests moved to `-1`, and the old "cancelled there" tests now expect
  the 10-try exhaustion message. `courierOrderRef` cases with `usedOrderRefs` added.
- Shiprocket second booking `2471-1`. Core `shipments.test.ts` checks `usedOrderRefs` on a rebook.
