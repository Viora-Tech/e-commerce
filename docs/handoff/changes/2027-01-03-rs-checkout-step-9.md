# Rust checkout step 9: the return and recover routes in shadow (off)

Branch `agent-checkout` (from `origin/dev` 31ca2bf13). Step 9 of
`2027-01-01-rust-checkout.md` §3. Step 8 (payment buttons, `STOREFRONT_RS_PAY_SHADOW`) was
already built; this is the next one. Nothing is switched on, and nothing changes what a shopper gets.

## What it does

Two of the four step-9 routes now have a Rust plan that Next compares in shadow:

| Route (TS) | Rust plan | Compared |
|---|---|---|
| `GET/POST /checkout/return/<provider>` (`apps/storefront/src/app/-s/[storeId]/checkout/return/[provider]/route.ts`) | `POST /rs/actions/checkout/return-plan` | the redirect `Location`, with the view token shown as `t=*` |
| `GET /checkout/recover/<token>` (`.../checkout/recover/[token]/route.ts`) | `POST /rs/actions/checkout/recover-plan` | the branch taken (`home` / `buy-now` / `checkout`) and the cart |

Rust code: `apps/storefront-rs/src/actions/checkout/return_routes.rs`. Both plans run on one
read-only snapshot that is always rolled back. They never write and never call a gateway.

**Return plan:**
1. It reads the gateway's fields exactly as `returnFields` does: the query, then a JSON body's
   plain values or a form body on top; a body is cut at 64,000 UTF-16 units.
2. It finds the store's gateway the way the Rust webhooks do (`webhooks_pay::providers::resolve`,
   the same `resolveStartedPaymentProviders` rules). The keys are decrypted in memory only.
3. It checks the return as each adapter's `parseReturn` does:
   - Snapmint: the SHA-512 checksum with both merchant keys.
   - Velocity: our own signed `state`, the first 32 hex characters of HMAC-SHA256 with the API
     secret.
   - Other gateways have no return check, so the shopper goes home.
4. It picks the redirect from the attempt's **stored** status. TS first asks the gateway's status
   API (`confirmClientPayment`) and records the answer; Rust reads the row that TS, or the
   webhook, left.
5. A return is never treated as paid on its own (owner's rule 2). The post's `status` only
   decides, for a signed return, between "wait for the money" (`&wait=1`) and "back to
   checkout" (`/checkout/back/<n>`).

**Recover plan:**
- It checks the token exactly as `verifyRecoveryToken` does (HMAC over
  `recovery:<cart>.<expiry>`).
- It reads the basket and the shopper's own `wc_cart` the way `readCartId` / `getCart` count lines.
- It sends the shopper where TS does: home, Buy it now when they have another basket, or checkout.

Also in this change:
- `Keys::Velocity` now keeps `api_secret`. The webhook already required it, so webhooks behave
  the same.
- `Keys` no longer derives `Debug`: it prints only the gateway's name, so a stray `{:?}` can
  never log a key (review finding F1).

## The switch

`STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1`, plus `STOREFRONT_RS_URL`, on the storefront. It is off
by default and off everywhere now. This work changed no environment variable anywhere.

When it is on:
- Each route first answers the shopper as before.
- Then, in `after()`, it asks Rust (3 s timeout) and logs one row. Every failure is swallowed.
- A rate-limited return is not asked.
- Next code: `apps/storefront/src/lib/storefront-rs/routes-shadow.ts`.

## How to run the shadow week (owner)

1. On dev, set `STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1`. This is a storefront variable, so saving
   it restarts the storefront; do it in quiet hours.
2. Use it: a Snapmint or Velocity test payment that is paid, one that is cancelled, and opening
   the same return link twice. Open an abandoned-cart email link with and without another basket.
3. Read the log each day:
   ```sql
   select day, path, reason, hits from rust_handback
   where service = 'storefront-rs' and (path like 'return-plan%' or path like 'recover-plan%')
   order by day desc, hits desc;
   ```
   - `same`: the redirect matched.
   - `differs`: see the `return-plan:location` row (`ts=… rs=… status=…`) or the
     `recover-plan:go` row (`ts=… rs=…`).
   - `confirm-failed`: TS could not reach the gateway's status API, so its answer is not
     compared.
   - Any other reason is Rust's hand-back (`x-rs-fallback`), e.g. a stored key that does not open.
4. After one clean week on dev, do one week on live. Then comes the owner's yes before any Rust
   answer is served (that is not built yet).

Known harmless differences:
- A webhook can land between TS's commit and Rust's read. That shows as `differs` with
  `status=captured`.
- `payment.provider_ref` is not unique, so a duplicate ref could pick a different row on each
  side.

## Differential review (`.claude/skills/differential-review`)

The change is small (7 files), so the review went deep; the risk is high. Summary:

- **F1 (medium, fixed):** `webhooks_pay::providers::Keys` derived `Debug`, so `{:?}` would have
  printed every gateway secret. This was true before this change, and this change added one
  more secret. It now has a `Debug` that names the gateway only.
- **F2 (low, was already there, not changed):** an unsigned return with a guessed `provider_ref`
  redirects to `/checkout/thank-you/<number>` without a token, which tells the caller an order
  number. Rust copies it exactly. Changing it would change what shoppers get, so it is the
  owner's call.
- **F3 (low, written down):** `provider_ref` is not unique. TS and Rust both take an arbitrary
  first row.
- **F4 (info):** the webhook race above, and TS confirm failures, logged as `confirm-failed`.
- **F5 (info):** the gateway's return fields (name, email, checksum) go to Rust over the signed
  internal call, the same way step 8 already sends view tokens.

Checked and found no problem:
- The plan endpoints are only answered for Next's signed forward, and the only caller is the
  shadow. So they are not an outside way to mint tokens: they mint only what the real route
  mints for the same signed input.
- Every query is scoped by `store_id`.
- No write, no gateway call.
- Replaying a return gives the same decision.

## Tests

- 21 new Rust unit tests (`cargo test return_routes`), all with local fakes:
  - Snapmint: paid, failed, cancelled, tampered status, another order's id, another merchant's
    keys, short or missing checksum, wrong amount (and the same amount written another way),
    no order id.
  - Velocity: good state, wrong secret, empty secret, changed id, id with dots, malformed.
  - Razorpay and Cashfree have no return check.
  - Every redirect kind, plus draft `D<n>` refs.
  - "The stored status decides paid, never the post".
  - Duplicate and replayed returns.
  - Recovery token: expired, wrong secret, wrong purpose, changed id.
  - Cart cookie pattern, and the recover branches.
  - The Velocity MAC is pinned to Node's `createHmac`.
- Full crate: `test result: ok. 470 passed; 0 failed; 6 ignored`.
- TS: Biome check is clean on the three files. **Not compiled or run**: this worktree has no
  `node_modules`, and no database-backed parity run was done.

## Left for later

- `back/[number]` and `start`:
  - `back` asks the gateway (`leaveUnpaidPayment`).
  - `start` and `recover`'s Buy it now target need `checkoutHandoffTarget` and the checkout
    origins (`checkoutOriginFor`) in Rust.
  - A plan could copy `back`'s access check and its decision from stored state, the same way.
- Serving any of these from Rust (not just comparing) needs:
  - the return route's rate limit (30 a minute per IP);
  - `nudgeOutbox` after a capture;
  - and, for return, the gateway status check, which Rust must not do.
  It waits for the clean shadow weeks and the owner's yes.
- A DB parity test like `tools/actions_parity/pay.parity.test.ts` for the two plans.
