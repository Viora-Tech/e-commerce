# A double press asks the courier once (20 Dec 2026)

Create pickup, Try again / new address / Send back on a failed delivery, and Return to sender had no
lock on the server. A double click, or two staff at once, could send the same request to the courier
twice (shown by tests with a slow courier; not seen in real use).

- `packages/core/src/shipping/courier-lock.ts` `lockCourierRequest`: an advisory lock per store and
  courier (pickups) or per parcel (the rest), held until the transaction ends. Not a row lock, so
  tracking scans still save while a courier is slow.
- `schedulePickup`: the second press joins the pickup the first one booked. A courier that books a
  pickup per parcel (RapidShyp) is asked only for parcels not already on one.
- `applyNdrAction`: the same answer at the same time counts as done. A different one, or a second new
  address, is refused with "Someone just answered this failed delivery...".
- `returnShipmentToSender`: both presses get the returned parcel.
- `schedulePickupForStore` asks couriers in a fixed order, so two requests cannot block each other.

After a refusal the courier can be asked again, as before. Booking a label is not covered: it has no
unique key to the courier yet. No migration. No real courier was called.
