# api-rs writes, round 15: money 3 (unswept)

Branch rust-move. `cargo check --tests` passes. Not built or swept yet: the harness section is `PW_ONLY=money15`.

## What moved to Rust

New file `apps/api-rs/src/procs/kit_writes_money3.rs`:

- **Gateway refunds:** `orders.refund` now runs Cashfree, Snapmint, Velocity and Decentro refunds in Rust, the same way each TS adapter does:
  - The refund key, the duplicate look-up and the amount in rupees match TS.
  - Any gateway failure is a 500, as in TS.
  - After a refund call nothing hands back. This matters most for Velocity, which has no refund key.
  - Provider resolution is now shared with Razorpay (`kit_writes_money2::gateway_config`).
- **Courier wallets:**
  - `shipments.wallets` (read).
  - `shipments.refreshWallet`: Shiprocket's live balance (new `getWalletBalance` in `courier_shiprocket.rs` and the Courier trait); other couriers keep their saved balance.
  - `shipments.recordWalletBalance`.

Still on TS: `shipments.importCourierBill`. It reads an .xlsx file, and there is no xlsx crate.

## Security follow-ups from the money review

- **Base-URL overrides:** with `NODE_ENV=production`, the gateway test-base overrides (`RAZORPAY_`, `CASHFREE_`, `SNAPMINT_`, `VELOCITY_` and `DECENTRO_BASE_URL`) are ignored unless the host is loopback.
  - TS: the new `testBaseUrl` in `@commerce/payments`.
  - Rust: `test_base` and `is_loopback`.
- **Imported refunds:** `carried_over` reads `import_meta->>'refundedPaise'` the way JS `Number()` does, so a bad value never causes a cast error. Text that is not a number counts as 0, and a fraction is cut to whole paise.
  - TS's own `profitFacts` still casts with `::int`, so on such data TS answers 500 and Rust answers a number.
- **Logging:** Razorpay failures and the other gateways' refund failures are logged with the HTTP status and the provider's error code only. No keys, URLs or bodies are logged.
- **Step-up:** in `step_up.rs`, an unset `STEP_UP_ENFORCE` with `NODE_ENV=production` now counts as on. Sensitive calls then go to TS, which runs its own gate.

## Tests

- `tools/gateway_fakes.ts`: one fake per side, made-up keys only.
- `tools/courier_fakes/shiprocket.ts`: new wallet-balance route.
- Harness section `money15`:
  - It compares the requests each side sends to its fake after every refund.
  - It refuses to run if the TS adapters in the checkout have no `testBaseUrl`.
