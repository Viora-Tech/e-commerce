# api-rs: store settings and platform wave (unswept)

Branch rust-move. `cargo check` passes. Not built or swept yet: the harness sections are `PW_ONLY=store1`, `store2` and `store3`.

## What moved to Rust

New files `apps/api-rs/src/procs/kit_writes_store.rs` (handlers) and `kit_routes_store.rs` (guards and dispatch, wired in `mod.rs`):

- **Home:** `dashboard.setTiles`, `dashboard.setTodos`.
- **Bug reports:** `bugReports.unreadCount`, `bugReports.markSeen`. Neither writes an activity row, as in TS.
- **Delivery options:** `option`, `deleteOption`, `deleteRule`, `deleteRouteSetting`, `addPreset` (Standard and Express), `collectionTwins`.
- **Couriers:** `store.setCourierActive` (only `inactive` changes) and `shipping.zones.couriers` (active couriers that ship abroad).
- **Preview tokens:** `store.getTheme` (live theme settings and its preview token) and `honoPreview.token` (owner only).
- **Server switches:** `store.serverConfig`. An env value TS's `loadEnv` would refuse hands back.
- **File storage:**
  - `store.getStorage`, `store.storageMigrationStatus`, `store.updateStorage`.
  - `store.migrateStorage` queues the core `migrateStorage` job. Without a BullMQ connection it hands back.
  - The R2 and S3 field checks were added to `kit_batch15::provider_errors`. The input program `zod/in_store_update_storage.json` was written by hand, because `tools/zod_input.ts` could not load `_app` from the main checkout.
- **Shipping profiles:** `shipping.profiles.productEntries`, `shipping.profiles.collectionProducts`.
- **Plan & billing (the store's own rows only, no money moves):** `billing.stopApp`, `billing.keepPlan`.
- **Sign-in page:** `signInPage.options` is public, so `main.rs` answers it before the session and spec checks.

Small visibility changes: `kit_writes_i` (`profile_entries`, `delivery_installed`, `to_entry`, `save_entry`), `kit_batch15::prepare_providers`, and `home::HOME_METRICS` and `HOME_TODOS`.

## Reads that TS logs as changes

These paths are not in TS's read list, so every call writes a `store_activity` row:

- `store.serverConfig`
- `deliveryOptions.collectionTwins`
- `shipping.profiles.productEntries` and `shipping.profiles.collectionProducts`
- `honoPreview.token`

Rust copies the row for now, as with #1932. The issue is #1940. Once TS treats them as reads, Rust should drop the row.

## Still on TS, and why

- **Outside calls:** courier quotes, health checks and connection tests: `store.courierStates`, `estimateDelivery`, `verifyShipping`, `verifyStorage` and every `store.test*Connection`. Also `deliveryOptions.overview`, `status`, `routeCatalogue` and `tryPin`, plus `platformApps.*` (Meta WhatsApp) and `bugReports.create` (GitHub and screenshot upload).
- **Engines not ported:**
  - `deliveryOptions.ruleSuggestions` and `shipping.freeAbove` need the shipping profile and rate engines.
  - `checkoutSettings.phoneCode` needs the checkout code and notification readiness checks.
  - `umami.report` needs the Umami report client.
- **Not a store procedure:**
  - `platform.*` is platform staff only, and api-rs has no platform guard.
  - `onboarding.*` creates the organization through Better Auth.
  - `devEmails.*` is dev only, and rendering needs MJML.
- **Payments and the sales store:** `billing.view`, `apps`, `quote`, `buy*`, `choose`, `start`/`cancelAutopay` and `usageBillCsv`. `store.updatePayments` belongs to the outside-calls helper.
- **apps.\*:** install and uninstall rewrite four settings blobs, seed loyalty, pause workflows and run connect forms and tests.
- **`dashboard.dismissCard`:** it returns nothing (`undefined`), which the Rust answer type cannot express yet.

## Tests

- New harness sections `store1`, `store2` and `store3` in `tools/parity_writes.ts`. `store3` queues a BullMQ job, so compare it on content7's Redis dbs.
- A new mask in the harness checks the two-part `<exp>.<sig>` theme and hono preview tokens against `SETTINGS_SECRET`.
- Not run yet.
