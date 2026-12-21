# Tracking starts when the number is saved

The courier poll is hourly (`apps/worker/src/shipping.ts`), so a tracking number typed on an order
showed nothing until the next run or a press of Refresh tracking (owner, 21 Dec 2026).

- `packages/api/src/services/track-now.ts`: `trackNow` asks the courier once, for up to 5 seconds,
  after Fulfil items, bulk Mark as fulfilled, Add tracking and Edit tracking. If the courier fails,
  is slow or does not know the number yet, the number is still saved and the hourly poll follows.
- Bulk Mark as fulfilled and Edit tracking now link the parcel to the connected courier app
  (Add tracking and Fulfil items already did). Before, it was saved under the courier's name only
  and the hourly poll skipped it.
- Parcels saved that way before this change stay unlinked until their tracking is edited.
- No migration.
