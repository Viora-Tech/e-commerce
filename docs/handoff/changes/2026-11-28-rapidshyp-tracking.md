# RapidShyp: real scan dates, "no record" note, re-assigned AWB, Edit tracking (28 Nov 2026)

Branch `fix/rapidshyp-tracking`, from `origin/dev`. Owner approved on 28 Nov ("lets complete
roadmap 31 items"). No migrations.

## Why

- RapidShyp tracking events showed 1 Jan 1970. `track()` read scan keys `date`, `status_code`,
  `status_description`, `location`. RapidShyp sends `scan_datetime`, `scan`, `scan_location`,
  `rapidshyp_status_code` (docs.rapidshyp.com, B2B Tracking API sample; the B2C sample shows
  `track_scans` only as `[]`/`null`). Every time was unreadable and fell back to `new Date(0)`.
- The courier "no record" order note (#1812) worked only for Delhivery's batched `trackMany`.
- RapidShyp's `schedule_pickup` can answer a different AWB than `assign_awb` gave. Order #2503 got
  a new one, we kept the old, and the DB was fixed by hand. Staff could not fix it themselves:
  Edit tracking was hidden on courier-booked shipments.

## What changed

1. **Scan dates** (`packages/shipping-rapidshyp/src/track.ts`, new; `track()` in `rapidshyp.ts`
   now calls it). Reads the documented scan fields (old names kept as a fallback). Times go through
   `courierTimeToIso` (day first, India time when no offset). A scan whose time cannot be read is
   left out, never dated 1970. With no readable scan, one event for the current status stands.
   `expectedDate` from `current_courier_edd` ("01-12-2026") now reads as `2026-12-01`. Slicing it
   gave the text "01-12-2026".
2. **"No record" note for any courier** (provider-neutral). New `CourierErrorDetail`
   `{ code: 'no_record' }` and `courierHasNoRecord(err)` in `@commerce/shipping`. RapidShyp's
   `track()` throws it when Track Order has no record. The worker's one-parcel-at-a-time path
   (`trackSingly` in `apps/worker/src/shipping.ts`) sends a `no_record` error to the same
   `noRecord` → `flagUntrackedShipment` path the batched Delhivery answer uses. That means one note
   per waybill, still `created`, and booked over 30 minutes ago. Other couriers get it by adding the
   same detail to their "no record" throw.
3. **Re-assigned AWB.**
   - Shared types: `CreateShipmentResult.awbChangedFrom` and `SchedulePickupResult.awbChanges`.
   - RapidShyp booking (`booking.ts` `finishBooking`): if schedule_pickup answers SUCCESS with
     another AWB, that AWB is the parcel's waybill and `awbChangedFrom` names the old one. The
     helpers `pickupTaken` and `pickupMovedAwb` moved to `pickup.ts`.
   - RapidShyp Create pickup (`pickup.ts`) reports each moved parcel in `awbChanges`.
   - Core (`packages/core/src/shipping/awb-change.ts`, new):
     - `moveShipmentToCourierAwb` (called from `schedulePickup`) changes the waybill, clears
       `tracking` and `tracking_url`, and writes the note `"<Courier> changed AWB from X to Y.
       Tracking now follows Y."` (author `system`).
     - If Y is already another shipment's AWB, the waybill stays and a "check both" note is
       written instead.
     - `createShipmentForOrder` writes the same note when the booking result has `awbChangedFrom`.
4. **Edit tracking on courier-booked shipments.**
   - `trackingEditable(status, courierBooked)` (core `tracking-edit.ts`): hand-entered shipments
     can be edited unless cancelled. Courier-booked ones can be edited only while created,
     picked up, in transit or out for delivery.
   - `updateShipmentTracking(..., { courierBooked })` refuses past that. For a courier-booked
     shipment with a new AWB, it clears the stored tracking. A tracking link left unchanged that
     contains the old AWB gets the new one.
   - The duplicate-AWB check, cancelled check, timeline line and `shipment.tracking_updated` stay.
   - `editShipmentTracking` (api) no longer refuses courier rows. `describeShipment` returns
     `canEditTracking` from `trackingEditable` and a new `enteredByHand`. The order timeline now
     uses `enteredByHand` for "Tracking added" vs "Shipment booked", because `canEditTracking` no
     longer means hand-entered.
   - Dialog copy for courier shipments: `editTrackingContent.courierBody` in
     `apps/admin/src/data/shipping.ts`, with Hindi in `data/hi/shipping.ts`.
   - The router JSDoc and `action-docs.generated.ts` were regenerated.

## Checks run (branch flow: touched files only)

- Vitest:
  - shipping-rapidshyp: `track-awb.test.ts` (new), `rapidshyp.test.ts`, `amounts-pickup.test.ts`:
    83 pass.
  - worker: `shipping.test.ts`: 5 pass.
  - core, 2 workers: `shipping/awb-change.test.ts` (new, DB), `shipments.test.ts`,
    `pickup-leave.test.ts`, `one-booking.test.ts`, `order/fulfil.test.ts`: all pass.
- Typecheck: shipping, shipping-rapidshyp, core, api, worker, admin.
- Biome on changed files.

## How to check on localhost (admin 3200)

1. **Dates**: open an order shipped by RapidShyp, then Refresh tracking on its shipment card. The
   timeline's shipment events show real November dates, none in 1970.
2. **No record**: nothing to click. A RapidShyp shipment RapidShyp does not know, still "Label
   created" over 30 minutes after booking, gets one order note "RapidShyp has no record of waybill
   ..." after the worker's hourly tracking run.
3. **Edit tracking**: on a RapidShyp (or Delhivery) shipment that is not delivered, the shipment
   card now shows Edit tracking. The dialog says "Use this when RapidShyp moved the parcel to a new
   AWB...". Save a new AWB, and the card shows it. The timeline adds "Tracking changed: AWB A → B".
   On a delivered courier shipment the button does not show. A hand-entered shipment behaves as
   before, and its timeline still says "Tracking added".
4. **Re-assigned AWB**: this cannot be forced on purpose. It is covered by tests with RapidShyp's
   schedule_pickup answer. When it happens, the order shows the system note "RapidShyp changed AWB
   from X to Y."

## Notes

- `rapidshyp.ts` was 919 lines and is now 865 after the track split, still over the cap (not split
  further here). `shipping.service.ts` went from 607 to 605. `booking.ts` is 499.
- A label stored for the old AWB (couriers that hand back a PDF) is not refetched after Edit
  tracking. RapidShyp asks for the label fresh by AWB, so it prints the new one.
