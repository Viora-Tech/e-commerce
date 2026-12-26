# api-rs: payments and EMI calls (26 Dec 2026, unswept)

Branch `rust-move`. The new routes are not in `tools/ported.ts` / api-rs-paths yet. The combined sweep runs them first (`PW_ONLY=outside-pay`).

## New Rust files (apps/api-rs/src/procs)
- `pay_core.rs`: the pure payment helpers from core (methods, modes/key sets, activate/deactivate, routing, manual rows), each payment factory's `validateConfig`, `loadSettings`/`writeSettings` (it uses `kit_batch15::prepare_providers`: masked secret = unchanged, a changed destination field refuses a kept secret, encryption with crate::crypto), the test-connection rate limit (Redis, 5 per 5 min, `ratelimit:payments-test-connection:<store>`), `markGatewayHealthy`, `workerPublicUrl`.
- `pay_setup.rs`: gatewayAlerts, saveMethods, saveRouting, saveMethodRules, saveCapture, saveManual, saveIntlBank, saveAdjustment, skipSetup, setActive, testConnection, connect, switchMode.
- `pay_test.rs`: the `testConnection()` of Razorpay, Cashfree, Snapmint and Velocity. Each host comes from `<GATEWAY>_BASE_URL` when set (the TS packages already read these).
- `pay_oauth.rs`: razorpayOAuthStart (signed state), the refusals of razorpayOAuthComplete, fixWebhook for pasted keys, and the not-installed / not-found answers of emi.offerCodes and emi.tryVariant.
- `emi_snapmint.rs`: emi.settings.get and emi.settings.save.

## What still hands back to TS
- razorpayOAuthComplete with a valid state (the code exchange and the webhook registration).
- fixWebhook on a Connect Razorpay account.
- emi.offerCodes list (describeDiscountValue) and the emi.tryVariant explanation.
- Going Live on Decentro (its testConnection is not ported).
- A Cashfree, Snapmint or Velocity network failure, because Bun's fetch error words can't be copied. A timeout is answered here.
- Non-ASCII provider values, manual `intlAccounts`, a refused intlBank refine.
- payments.setup and payments.testOrderLink are not routed: they stay on TS.

## Shared-file edits
- `kit_batch15.rs`: `prepare_providers` is now pub(super), and `provider_errors` sends payment ids to `pay_core::payment_errors`.
- `kit_routes.rs` and `mod.rs`: the routes and the modules.
- Zod programs: `zod/in_pay_*.json`, `in_emi_*.json` and `emi_widget.json`. The EMI list transforms were rewritten to `keep_order`. The bank-offer filter is applied in Rust after the parse. The intlBank accounts node was written out by hand, and its one-per-currency check is done in Rust.
- Sweep files:
  - `gateway_fakes.ts` (per side, shared with the refunds sweep): the Test connection probes of Cashfree (`/orders/connection-test-*` by x-client-id `cf-good|cf-bad|cf-down|cf-odd`), Snapmint (bearer `sm-good|sm-bad|sm-odd|sm-down`) and Velocity (API key `vl-good|vl-bad|vl-down`); the random probe id is masked in its log.
  - `razorpay_fake.ts`: `GET /v1/orders`, a live twin key `rzp_live_pwfake`, `pw-down-secret` (503) and `pw-blank-secret` (bare 500).
  - `parity_writes.ts`:
    - a made-up Connect Razorpay app in env;
    - `tsRateLimit` in the TS context (my section sets a store that never refuses, and resets Rust's Redis budget before each call);
    - the OAuth state checked and masked in `mask()`;
    - the `outside-pay` section, which compares each side's gateway and Razorpay requests.

## Known gaps
- If Rust hands back after its rate-limit hit, TS counts the same call again. This only happens on the network-failure paths.
