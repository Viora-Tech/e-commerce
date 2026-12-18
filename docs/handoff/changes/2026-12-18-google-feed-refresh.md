# Google Merchant Center: re-send unchanged products (18 Dec 2026)

Merchant Center showed "93 products in this data source will be removed within the next 3 days"
for the "Waimers (Koomerce)" source. Google expires a product input that is not inserted again
within 30 days; our sync (`packages/core/src/sales-channels/sync.ts`, worker sweep every 6 h via
`apps/worker/src/channel-sync.ts`) sent only items whose hash changed.

## What changed

- `packages/core/src/sales-channels/refresh.ts` (new): `itemsDueForRefresh` picks unchanged items
  still in the catalog whose `channel_listing.synced_at` is 20+ days old, oldest first, at most
  250 per sync (4 syncs a day → up to 1,000 a day, so ~1,000 products spread over a day).
- `sync.ts`: for `provider === 'google'` only, those items are added to the batch sent with
  `productInputs:insert` (same `googlePushItems`, 4 in parallel). On success their `synced_at`
  is updated by the existing upsert, so they are not due again for 20 days. On failure nothing
  is recorded and the next sync tries again (existing behaviour). Meta and OpenAI unchanged.
- No migration: `channel_listing.synced_at` already holds the last successful send.
- Merchant guide: Sales channels → Social media and Google → Sync mentions the 20-day re-send.

## Tests

`bunx vitest run packages/core/src/sales-channels/refresh.test.ts` (4 tests: cut-off, catalog
and already-sending filters, oldest first + cap, nothing due). Core typecheck clean for the files.

## After release

Nothing to set. The first syncs after release re-send every product last sent 20+ days ago
(250 per sync); the "will be removed" warning in Merchant Center should clear within a day.
