# Six live bug fixes (25 Dec 2026)

Branch `fix/live-bugs-dec25` from `origin/dev`, not pushed (owner approves the push to `dev`).
No migration. All found while porting to Rust on `rust-move`; api-rs needs the same change
for #1915 (`apps/api-rs/src/procs/settings_reads.rs`) and can stop handing #1912, #1913, #1914,
#1916 back to TS once this is live.

## What changed

- **#1915 Settings reads showed an uninstalled app's secret in clear** (security).
  `presentProviderSettings` (`packages/api/src/services/provider-settings.ts`) now masks every
  non-empty value of a provider the store's registry does not know (`••••last4`). Known apps
  keep masking by their declared `secret` fields. Saving the masked form keeps the stored values
  (`mergeMaskedSecrets`), so a reinstall still finds its keys. Covers `store.getPayments`,
  `getShipping`, `getNotifications`, `getStorage`, their update answers and `payments.setup`.
- **#1910 Back in stock email alerts hung.** `storeNotificationChannels`
  (`packages/core/src/sender-email/channels.ts`) takes an optional `inStore` runner; the store
  look and saved email design load through it, in a fresh store transaction, on the first send.
  The restock worker (`apps/worker/src/back-in-stock.ts`) passes it. Other callers send inside
  their transaction and are unchanged; marketing uses `sendMarketing`, which the brand wrapper
  does not touch.
- **#1912 / #1914** `analytics.checkoutDropOff` and `shipments.productRecharges` are in
  `READ_PATHS` (`packages/api/src/mcp/action-catalogue.ts`): no activity row per view, never
  held in Approvals.
- **#1913** `products.update` with a handle another product of the store has answers
  `CONFLICT` "Another product already uses this handle." instead of a 500 with SQL
  (`packages/api/src/services/product.service.ts`).
- **#1916** `shipments.resolveOrderNumbers` takes numbers 1..2147483647 only (int4), a 400
  otherwise (`packages/api/src/routers/shipments.ts`).

## Tests (run, all pass)

- `packages/api/test/provider-settings-mask.test.ts` (new, 3)
- `packages/core/src/sender-email/service.test.ts` (14; the new #1910 case fails with "hung"
  without the `inStore` runner)
- `packages/api/test/products-rename-delete.test.ts`, `packages/api/test/input-guards.test.ts`
- `packages/api/test/mcp-action-catalogue.test.ts`: the new lines pass; one test that was
  already failing on `dev` still fails ("every router namespace has an area": `claimMessages`,
  `metaAds` have no MCP area). Not touched here.

Typecheck (TypeScript 7): api and worker clean; core only shows the two errors already on `dev`
in `src/payments/market-currency-payment.test.ts`.

## Owner checks on localhost

- Install an app with a secret (e.g. Snapmint), save keys, uninstall it, open Settings →
  Payments: no value of that app is readable.
- Products list quick edit: give a product another product's handle → a clear message.

## #1918 (added 25 Dec morning)

`metaobjects.variantMetafields` (a variant's custom fields panel) was logged as a change on every open. It is now on the reads list in `packages/api/src/mcp/action-catalogue.ts`, with a check in `mcp-action-catalogue.test.ts`.

## #1921 and #1922 (added 25 Dec afternoon)

Nine more pages that only read were logged as changes on every view: `customerPrivacy.request`, `themes.lastSaved` (polled by the editor), `orders.sessions`, `orders.sameBoxChoices`, `orders.replacementCandidates`, `orders.checkoutDropOff`, `shipments.courierOverview`, `shipments.courierPickupPlaces`, `shipments.weightDisputes`. All are now on the reads list in `action-catalogue.ts`, with checks in its test.

Also (#1922, second part): `orders.draftMarket`, `analytics.checkoutDropOff` and `analytics.targets.suggestions` are reads too and were added to the list. `shipments.productRecharges` was already on it.
