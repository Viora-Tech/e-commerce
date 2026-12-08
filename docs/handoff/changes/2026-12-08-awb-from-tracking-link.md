# A pasted tracking link alone now keeps the link (AWB read from it)

**8 December 2026, on `dev`.** Owner approved. No migration.

Order #2488 was fulfilled twice with only a RapidShyp link (`https://app.rapidshyp.com/t/375997797418`)
in "Tracking link" and the Tracking number box empty. Fulfil saves the link only with a waybill, so
the link was dropped silently: no tracking, no tracking email.

## Changes

- `packages/core/src/shipping/tracking-numbers.ts`: `awbFromTrackingUrl(url)` (browser-safe,
  `@commerce/core/tracking-numbers` and the core barrel). Reads RapidShyp `/t/<awb>`, Shiprocket
  `/tracking/<awb>`, Delhivery `/track/package/<awb>`, `?awb=` / `?awbno=` / `?waybill=` /
  `?tracking_id=` / `?tracking_number=` / `?trackno=` style params, and otherwise a last path segment
  of 8–20 letters/digits with at least 6 digits. Null when unsure (home pages, words, short ids,
  UUIDs, non-web links). Tests in `tracking-numbers.test.ts`.
- Admin `components/orders/tracking-fields.tsx` (Fulfil items, Add tracking): typing a link while the
  number is empty fills the number; the courier stays "Other" so the link is kept, and the "Could be"
  hints show. "Looks like X" now shows only when the courier picked is that courier. With a link and
  no number found, the help under the link field says "Add the tracking number too — the link is only
  saved with it." Same fill + hint in `components/shipments/edit-tracking-dialog.tsx`.
- Copy: `fulfilDialog.linkNeedsNumber` in `data/order-detail.ts`, `linkNeedsNumber` in
  `data/shipping.ts` (`editTrackingContent`), Hindi in `data/hi/`.
- Server safety net: `fulfilOrderLines` (fulfil + bulk fulfil), `addTrackingToParcel` and
  `updateShipmentTracking` use the link's AWB when the number is empty. The API's `addTracking` and
  `shipments.updateTracking` inputs no longer require a non-empty number (core still refuses when
  neither gives one); `orders.fulfil` also looks up a connected courier app when only a link is given.
  Test in `packages/core/src/order/fulfil.test.ts`.
