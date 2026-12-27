# api-rs: payments and EMI calls (26 Dec 2026, unswept)

Branch `rust-move`. The new routes are not in `tools/ported.ts` / api-rs-paths yet. The combined sweep runs them first (`PW_ONLY=outside-pay`).

## Owner's rule: nothing hands back after a gateway call
Every check that could hand back runs before the first outside request (and before the test-connection rate limit counts the try, so TS never counts a call twice). After a request, every outcome is answered in Rust with TS's words:
- `pay_test.rs` is split in two: `prepare` (builds the request; Decentro, a bad base URL or a key that can't be a header hand back here) and `probe` (sends it; never hands back).
- `connect` builds the blob it will save before the key check; `switchMode` and `testConnection` plan everything before the limit.
- Connect Razorpay and fixWebhook try the save once with stand-in tokens before the first request.
- `payments.setup` builds its page once from the stored settings before a token renewal request.
- Network failures carry Bun's own `fetch` words, measured with Bun 1.4.4 against a closed local port, an unknown host and a dropped connection (`pay_net.rs`):
  - `ECONNREFUSED: Unable to connect. Is the computer able to access the url?`
  - `getaddrinfo ENOTFOUND <host>`
  - ``ECONNRESET: The socket connection was closed unexpectedly. For more information, pass `verbose: true` in the second argument to fetch()`` for anything else.
- Gateway words that are not text go through JS `String()`: Cashfree's `message`, and Razorpay's `error.description` when it is truthy.

## New Rust files (apps/api-rs/src/procs)
- `pay_core.rs`:
  - the pure payment helpers from core: methods, modes/key sets, activate/deactivate, routing, manual rows;
  - each payment factory's `validateConfig`. A non-text value hands back; non-ASCII text hands back only for Velocity and manual. Razorpay, Cashfree, Decentro and Snapmint use JS `trim`;
  - `loadSettings`, plus `writeSettings` split into `plan_settings`, `settings_for_change` and `finish_settings` (`kit_batch15::prepare_providers`);
  - the test-connection rate limit, `markGatewayHealthy` and `workerPublicUrl`.
- `pay_setup.rs`: gatewayAlerts, the saves, skipSetup, setActive, testConnection, connect and switchMode.
- `pay_test.rs`: `testConnection()` of Razorpay, Cashfree, Snapmint and Velocity. Hosts come from `testBaseUrl(<GATEWAY>_BASE_URL)`; in production only a loopback override counts, as in TS.
- `pay_net.rs`: one request with the failure words above, and the JS value rules (`String()`, truthiness, `Number()`).
- `pay_view.rs`:
  - **payments.setup** (`paymentsSetup`): gateway status and problems, gateway apps, routing, capture, manual rows, webhook URLs, Razorpay websites and the latest "website not registered" block, after the token renewal;
  - **payments.testOrderLink**: the ₹1 draft test product (made once), a fresh cart with one line, and the signed recovery link on the store's storefront origin.
- `pay_rzp.rs`:
  - **razorpayOAuthComplete** on a valid state: the code exchange, the webhook registered with a new secret, the key set saved, the gateway marked healthy. The answer is `{webhook:'registered'}` or `{webhook:'failed', webhookError}`; a refused code is a 500, as in TS;
  - **fixWebhook** for a Connect account: PATCH the saved webhook; when it is gone (404) or none is saved, register a new one and save its secret. Refusals give "Razorpay said no: …";
  - `refresh_tokens`: `refreshPaymentCredentials`, the access token renewed a week before it runs out, with every provider re-encrypted (`encryptPaymentSettings`).
- `pay_oauth.rs`: razorpayOAuthStart, the state checks, fixWebhook's pasted-keys answer, and the EMI install check.
- `emi_snapmint.rs`: emi.settings.get and emi.settings.save.
- `emi_try.rs`:
  - **emi.offerCodes**: `describeDiscountValue` (tiers, combos, free shipping, gift, buy X get Y, per-item ranges);
  - **emi.tryVariant**: `explainEmiFor` with `emiOffersConfig`, `providerOfferFor` (estimates, No Cost months, Snapmint and Velocity fees, Velocity parts and limits) and `cheapestOffer`.

## TS change
`packages/payments-razorpay/src/oauth.ts`: the token endpoint reads `testBaseUrl('RAZORPAY_AUTH_BASE_URL')`, and the webhook calls read `testBaseUrl('RAZORPAY_BASE_URL')`. Unset (and always in production unless the value is loopback), the hosts stay Razorpay's.

## What still hands back to TS (always before any outside call)
- Going Live on Decentro (its testConnection is not ported).
- Non-ASCII Velocity or manual values, manual `intlAccounts`, and a refused intlBank refine.
- A saved `accessExpiresAt` that is not an ISO time.
- testOrderLink when the test product was changed so that `addToCart` has rules to apply: pre-order, a campaign, tracked stock, not launched, hidden, no price, or a store cart limit.
- Discount rows with a list column that is not a list, or per-product values that are not whole numbers.

## Known differences
- The token and webhook requests have no timeout in TS. Rust gives up after 120 s and says "The operation timed out.", inside webhookError / "Razorpay said no: …". A token exchange that times out is a 500.
- Tokens from a renewal that are not ASCII are not saved by Rust; TS saves them. Non-text token fields are saved as text (TS would keep the JSON type).
- A token with a Latin-1 character can't go in a header in Rust. It is answered with Bun's "Header 'Authorization' has invalid value"; Bun would have sent it.

## Shared-file edits
- `kit_batch15.rs`:
  - `prepare_providers` is pub(super);
  - `provider_errors` sends payment ids to `pay_core::payment_errors` before its ASCII guard.
- `kit_routes.rs` and `mod.rs`: the routes (now also payments.setup and payments.testOrderLink) and the modules.
- Zod programs: `zod/in_pay_*.json`, `in_emi_*.json` and `emi_widget.json`.
- Sweep files:
  - `gateway_fakes.ts`: the Test connection probes (`cf-*`, `sm-*`, `vl-*`). Wave 2 adds `cf-num` and `cf-list` (a message that is not text) and `cf-hang` (12 s, past Bun.serve's idle limit, so the connection drops).
  - `razorpay_fake.ts`:
    - `GET /v1/orders`, a live twin key, `pw-down-secret`, `pw-blank-secret`;
    - wave 2: `pw-num-secret`; `POST /token` (client `pw-oauth-client`; codes `pw-code`, `pw-code-hookfail`, `pw-code-odd`; refresh token `pw-refresh`); and the account webhooks (`acc_pwfail` refused; PATCH `hook_pwgone` is a 404, `hook_pwbad` a 400).
  - `parity_writes.ts`:
    - `RAZORPAY_AUTH_BASE_URL` for both sides;
    - `tsRateLimit`;
    - `mask()` checks the OAuth state and the recovery link's signature, and masks the random webhook secret (`maskHookSecret`, set only in the section);
    - the `outside-pay` section adds OAuth complete, fixWebhook, setup (renewal, refused renewal, routing/websites), testOrderLink, offerCodes, tryVariant, and the new Test connection cases. The Connect cases run only when TS's oauth.ts reads `RAZORPAY_AUTH_BASE_URL`.
