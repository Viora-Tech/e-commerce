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
