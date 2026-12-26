# api-rs: store settings and platform, round 2 (swept 48/48)

Branch rust-move. `cargo build` passes. Swept `PW_ONLY=store4,store5`: 48/48 match, answers 40/40, DB diff 48/48. The harness gives TS a fresh in-memory rate-limit store on each budget reset (so TS and Rust count their own tries), and the zod case sends 21 recent errors (TS's max is 20).

## What moved to Rust

New files in `apps/api-rs/src/procs/`: `kit_writes_store2.rs` (handlers), `kit_routes_store2.rs` (guards and dispatch, wired in `mod.rs`) and `platform_rs.rs` (the platform console, called from `main.rs` before the store checks).

- **Home:** `dashboard.dismissCard`. It answers `undefined`, using the existing `rpc::undefined()`.
- **A courier app's pages:** `shipments.courierOverview` and `shipments.courierPickupPlaces`. Their bodies were already in `kit_batch_b.rs` but not routed. They are routed now and write the activity row TS writes.
- **Courier charges:** `shipments.weightDisputes` and `shipments.productRecharges`, routed the same way.
- **NDR queue:** `shipments.listNdrQueue`. It asks each courier whether its NDR action is allowed, as TS does.
- **Pickup options:** `shipments.listPickupOptions`.
- **Couriers in Settings:**
  - `store.courierStates` (the on/off list, with the delivery rules that name each courier).
  - `store.verifyShipping` (checks the primary courier's keys against a PIN).
  - "Test connection" for Delhivery, Shiprocket, Xpressbees, Ekart, Shadowfax, DHL Express, FedEx and ShipGlobal. Masked secrets are merged with the saved ones, and the rate limit is the same as TS: 5 tries per 5 minutes on `ratelimit:shipping-test-connection:<store>`. Anything that could hand back is checked before the try is counted.
- **Bug report:** `bugReports.create`, only when no `GITHUB_ISSUES_TOKEN` is set. When one is set it hands back before anything else, because there is no GitHub fake.
  - Secrets are scrubbed from the text as TS does. Text that is not ASCII hands back.
  - The screenshot goes to the store's S3-type storage. Local disk storage hands back.
  - The limit is 10 reports per hour per member.
- **Platform console:** `platform.whoami`, `platform.stores.list`, `platform.stores.get`, `platform.users.list`, `platform.audit.list`.
  - The guard is the same as TS, and every failed check answers NOT_FOUND "Not found". The checks: a cookie session (any `Authorization` header hands back), an email on `PLATFORM_ADMIN_EMAILS`, and the newest sign-in of that session made with a passkey.
  - The reads run in a READ ONLY transaction on the owner connection. One `platform_access_log` row is written after each read.
  - api-rs needs a new env value, `DATABASE_URL_OWNER`, for the owner connection (pool of 2). Without it, every `platform.*` call hands back to TS.
  - `platform.overview` stays on TS, because it asks GitHub and the queues.

Small visibility change: `kit_writes_store::delivery_options` and `delivery_rules` are now `pub(super)`.

## Reads that TS logs as changes

`store.courierStates`, `shipments.courierOverview`, `courierPickupPlaces`, `weightDisputes` and `productRecharges` (#1914) are reads, but TS's activity log records them as changes. Rust answers them as writes with the same activity row, as was done for #1940.

## TS bug found

Of the courier "Test connection" calls, only `store.testDelhiveryConnection` is in `READ_PATHS` (`packages/api/src/mcp/action-catalogue.ts`). For a role with the approval tick on `settings.manage`, a test of Shiprocket, Xpressbees and the other couriers is queued for approval instead of running. Rust copies this: the Delhivery test has `write: false` and the others `write: true`. Filed as a GitHub issue (see the plan).

## Still on TS

These calls stay on TS:

- **Storage checks:** `store.estimateDelivery`, `store.verifyStorage`, `store.testStorageConnection`.
- **Couriers not on the Rust trait:** `store.testRapidshypConnection` and `store.testShipwayConnection` list pickup locations, and that call is not on the Rust courier trait.
- **Rate and delivery engines:** `deliveryOptions.overview`, `status`, `routeCatalogue`, `tryPin` and `ruleSuggestions`; `shipping.freeAbove`; `shipments.quote`.
- **Apps:** install, uninstall, uninstallMany, disconnect, connectForm and testConnection. Each rewrites four settings blobs with zod defaults, seeds loyalty and pauses workflows.
- **Checkout:** `checkoutSettings.phoneCode`, which checks whether notifications are ready.
- **WhatsApp:** `platformApps.*` (Meta WhatsApp has no local fake).
- **GitHub:** `platform.overview`, and `bugReports.create` when a GitHub token is set.
- **Billing and onboarding:** billing buy, quote and autopay; `onboarding.*`.

`shipments.wallets` was already in Rust (money round 15).

## Harness

`apps/api-rs/tools/parity_writes.ts` has two new sections:

- **store4:** the courier pages, NDR queue, pickup options, courier states, Verify shipping and the Test connection calls, on the local courier fake. The requests each side sent are compared, and the 6th test in a row is checked for the 429.
- **store5:** bug reports and the platform console.

The harness passes `platformDb` to TS only during store5. To get past the guard, the runner must:

- start api-rs with `DATABASE_URL_OWNER` set to the Rust copy's database;
- list the owner's email in `PLATFORM_ADMIN_EMAILS`;
- add a passkey `member_sign_in` row for the parity session.

With only `DATABASE_URL_OWNER` set, both sides should answer NOT_FOUND. Without it, api-rs hands back. The harness file parses (`bun build --no-bundle`).
