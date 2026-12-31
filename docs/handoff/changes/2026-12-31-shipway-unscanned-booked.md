# Shipway: a parcel with no scans stays booked, not "in transit" (31 Dec)

Order #2668 (Ekart via Shipway, AWB SBBP1003200796) showed In transit while its pickup was still
scheduled and Shipway had sent no scan. Cause: `readTracking` in
`packages/shipping-shipway/src/mapping.ts` took any shipment_status code it did not know as
`in_transit`, and with no scans nothing corrected it. The webhook only triggers a fresh read, so
both paths went through this.

Now an unknown code with no scans keeps the parcel booked (`created`) and logs the code
(`shipway: unknown shipment_status with no scans`), so it can be added to the known list. An
unknown code with scans still takes the newest scan, as before. Test added (43 pass).

Note: #2668 is already saved as in transit; it moves on with its first real scan.

## Follow-up: the exact code (31 Dec, evening)

After the release, a tracking refresh on #2668 logged Shipway's status: the words
`"Shipment Booked"`, not a short code like `SCH`. Shipway sends some statuses as words. Now any
status with a space or longer than five letters is read by its words (`wordStatus`): booked,
pickup scheduled, manifested, pending pickup → booked; picked up; in transit; out for delivery;
delivered; RTO; cancelled ("Pickup Cancelled" stays booked). A known word status wins over the
scans, like a code does. Unclear words still fall back as before. Tests: 44 pass.
