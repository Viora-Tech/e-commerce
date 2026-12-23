# Courier list marks a service that failed earlier today

**Why:** RapidShyp listed Amazon Shipping Surface as serviceable for #2627 and #2628, then twice
answered "AWB allocation failed for all shipments". Its list cannot tell staff a booking will
fail, so ours now remembers that it did.

**What changed**
- Migration `0326_courier_refusal` (additive): `courier_refusal` (store, courier app, service
  id/label, PIN code, the courier's words, time).
- `packages/api/src/services/courier-refusal.service.ts` (new): `refusalNote` (moved here from
  `shipping.service`), `refusalWriter` (timeline line, plus a `courier_refusal` row when the
  answer is "AWB allocation failed"), `recentRefusals`, `markFailedRecently`.
- Create shipment (rolled back, written through `afterRollback`) and the bulk booking both use
  `refusalWriter`.
- `quoteShipments`: rows refused for that PIN code in the last 24 hours get `failedRecently`
  (new optional field on `CourierRateRow`), lose their badges and go last.
- Admin: the courier table shows "Failed earlier today" and the courier's words; Ship now on such
  a row asks "Book anyway?" first. The bulk picker adds the tag and shows the reason under the
  select; the bulk auto-pick skips a failed row unless nothing else can take the parcel.

**Not covered:** a failed row picked by hand in the bulk picker shows the warning but books on
Book without a second press.

**Tests:** `courier-failed-recently.test.ts` (new), `refusal-note.test.ts`, bulk-book partial and
courier-pick, `shipment-details.test.ts` (the quote path with the new table), admin
`bulk-ship-state` and `flow-state`.
