# Rust checkout step 9b: the back and start routes in shadow (off)

Branch `agent-checkout2` (from `origin/dev` fdf94649f). It finishes step 9 of
`2027-01-01-rust-checkout.md` §3, after `2027-01-03-rs-checkout-step-9.md` (return and recover).
Nothing is switched on, and nothing changes what a shopper gets.

## What it does

All four step-9 routes now have a Rust plan that Next compares in shadow, under the same switch:

| Route (TS) | Rust plan | Compared |
|---|---|---|
| `GET /checkout/back/<number>` (`apps/storefront/src/app/-s/[storeId]/checkout/back/[number]/route.ts`) | `POST /rs/actions/checkout/back-plan` | the redirect `Location` |
| `GET /checkout/start` (`.../checkout/start/route.ts`) | `POST /rs/actions/checkout/start-plan` | the redirect `Location` |
| `GET /checkout/recover/<token>` (step 9) | `checkout/recover-plan` | now also the `Location`, so Buy it now's target is checked |

Rust code:
- `apps/storefront-rs/src/actions/checkout/back_start.rs`: the two new plans.
- `apps/storefront-rs/src/actions/checkout/handoff.rs`: exact ports of
  - `storefrontOrigin`, `checkoutOrigin`, `checkoutOriginFor`, `primaryStoreHostname`
    (`packages/core/src/domains/origin.ts`);
  - `signHandoffToken` (`packages/core/src/checkout/handoff.ts`);
  - `checkoutHandoffTarget` (`apps/storefront/src/lib/checkout-handoff.ts`);
  - `parseCheckoutPay` (`apps/storefront/src/lib/checkout-pay.ts`).
- Buy it now (`buy_now.rs`) now signs its hand-off token and reads `CHECKOUT_SUBDOMAIN` through
  `handoff.rs`. Same code, moved, so its answers do not change.

Each plan runs on one read-only snapshot that is always rolled back. It never writes and never
calls a gateway.

**Back plan:**
1. Access is checked as `accessibleOrderId` does: the signed-in owner, or the order-view token
   from `?t=` (else the `wc_ov` cookie, `orderPageToken`). No access → home.
2. A stored gateway key that does not open hands back, as TS's `storeStartedPaymentProviders`
   throws (a 500).
3. TS's `leaveUnpaidPayment` asks every gateway try's status API, records money it finds, and
   marks an unpaid try. Rust never calls a gateway. It decides from the **stored** rows, which TS
   has just written:
   - money recorded (an order try authorized, or captured and not waiting for a refund) → paid;
   - not an unpaid checkout (`unpaidCheckoutAttempt`, ported exactly) → stay;
   - a try with a checkout session whose gateway is no longer connected (TS throws and stays) →
     stay;
   - otherwise → reopen on the order's cart.
4. Paid or stay → `/checkout/thank-you/<n>?t=<fresh token>`. Reopen →
   `checkoutHandoffTarget(cart, shopper, buyNow)`: `/checkout/now?step=payment` on the store's
   origin, or the branded `https://<sub>.<primary>/c/<token>`.
5. A return is never taken as paid. Only a stored capture (the webhook, or TS's status check)
   makes the order paid.

**Start plan:** `checkoutHandoffTarget` for the `wc_cart` cart (`readCartId`), the signed-in
shopper and `?pay=`. TS applies a typed `?discount=` first (a write). That never changes the
target, so Rust does not read it.

**Recover plan:** it now returns `location` too (`/`, `/checkout`, or Buy it now's target with no
shopper in the token).

## The switch

This uses the same switch as step 9: `STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1`, plus
`STOREFRONT_RS_URL`. It is off by default and off everywhere. This work changed no environment
variable anywhere.

When it is on, each route answers first. Then, in `after()`, it asks Rust (3 s timeout) and logs
rows. Every failure is swallowed.

Next code:
- `apps/storefront/src/lib/storefront-rs/routes-shadow.ts`: `shadowBack`, `shadowStart`;
  `shadowRecover` now also compares the location.
- `apps/storefront/src/lib/storefront-rs/routes-compare.ts` (pure):
  - Tokens are hidden before comparing: `t=*`, and a hand-off token keeps its store, cart and
    shopper ids but loses its expiry and mac.
  - Log lines never show a hand-off token (`/c/*`). They name which id differs instead
    (`ids=cart,customer`).

**The Rust server needs the same `CHECKOUT_SUBDOMAIN` and `STOREFRONT_URL` as Next.** Rust does
not take Next's `http://localhost:3100` default. When a subdomain and a live primary domain are
set but `STOREFRONT_URL` is not, it hands back (`back: no STOREFRONT_URL`), as Buy it now
already does.

## Reading the log (owner)

This adds to the step 9 shadow week. Same query, with the new paths:

```sql
select day, path, reason, hits from rust_handback
where service = 'storefront-rs'
  and (path like 'back-plan%' or path like 'start-plan%' or path like 'recover-plan%' or path like 'return-plan%')
order by day desc, hits desc;
```

- `same`: the redirects matched.
- `differs`: see the `<path>:location` row, e.g. `ts=/checkout/now?step=payment rs=/checkout/thank-you/2441?t=* left=stay/reopen`.
  For back, `left=` is TS's answer and then Rust's.
- `rate-limited` (back): TS did not ask the gateways, so nothing is compared.
- Any other reason is Rust's hand-back, e.g. `back: a stored key does not open`.

Try on dev:
- Come back unpaid from Snapmint or Velocity.
- Open a paid order's back link.
- Press Checkout from the cart, with and without `?pay=snapmint`.
- Open an abandoned-cart link while another basket has things in it.

Known harmless differences (back):
- `left=stay/reopen`: TS could not reach a gateway, so it stayed; Rust cannot see that.
- A webhook can land between TS's answer and Rust's read.

## Differential review (`.claude/skills/differential-review`)

The review read every changed file (14) and went deep, because the risk is high (payment state, signed
tokens). Findings:

- **R1 (low, fixed before the first build):** `back_start.rs` used a module path the crate does
  not have (`crate::actions::webhooks_pay`). It now uses `crate::webhooks_pay` like
  return_routes.rs.
- **R2 (info, by design):** log lines never show a hand-off token: `/c/*`, plus the names of the
  ids that differ. Cart and customer ids stay out of `rust_handback`; the recover row already
  kept cart ids out.
- **R3 (low, written down):** the plan endpoints mint real tokens: a 10-year order-view token
  (back) and a 2-minute hand-off token (start, back, recover). They mint only for a caller that
  passes the same check as the public route. Only Next's signed forward reaches them, and Next
  drops the tokens (they are normalised away).
- **R4 (info):** the back route's query (with its `t=` token) and the start route's query (with a
  typed discount code) go to Rust over the signed internal call, as step 8 sends view tokens. They
  are not logged.
- **R5 (info):** `back-plan:location` rows carry the order number, as `return-plan:location`
  already does.
- **R6 (info):** recover now also compares the `Location`. Rust and Next must go out together,
  or every recover row reads `differs` with an empty `rs=`.
- **R7 (info, cleanup for later):** `buy_now.rs` keeps its own `origins()`. It agrees with
  handoff.rs (its tests still pass), but only one copy should remain.

Checked and found no problem:
- Every query is scoped by `store_id`.
- No write, no gateway call, and no key in any log.
- Buy it now's token is the same as before the move.
- With the switch off, each route runs exactly the code it ran before; only an `if` was added.

## Tests

- Rust, all with local fakes, no database:
  - `handoff`: the token is pinned to Node's `createHmac(...).digest('base64url')`; origins;
    targets; `?pay=`; `CHECKOUT_SUBDOMAIN`.
  - `back_start`: `unpaidCheckoutAttempt` for every refusal; paid / stay / reopen from stored
    rows; a gateway no longer connected; "a return never makes an order paid"; replays; the
    locations; `?t=` before the cookie.
  - `return_routes`: recover's locations.
- DB-free parity set: `apps/storefront-rs/src/actions/checkout/routes_parity.json`.
  - Rust reads it in `back_start.rs` (`parity_*`).
  - Vitest runs the same cases through the real TS functions (`storefrontOrigin`,
    `checkoutOrigin`, `checkoutHandoffTarget` with the clock fixed, `unpaidCheckoutAttempt`):
    `apps/storefront/src/lib/storefront-rs/routes-parity.test.ts`.
- `routes-compare.test.ts`: the normalising and the log lines.
- The results are in the commit's report to the coordinator.

## Left for step 10

- Serving any step 9 route from Rust (not just comparing). That needs the clean shadow weeks and
  the owner's yes. Then Rust still needs:
  - the rate limits (return 30 a minute per IP, back 20);
  - `nudgeOutbox` after a capture;
  - writing the cookies (`wc_cart` on recover, `wc_buy_now` on recover, back and start);
  - for back, the gateway status check and the "returned unpaid" mark. Rust must not make these
    itself, so serving back from Rust needs a design (for example, Next keeps the gateway step).
  - for start, the typed discount.
- A database-backed parity run like `tools/actions_parity/pay.parity.test.ts` for the four plans.
- Step 10 of the plan itself (`2027-01-01-rust-checkout.md` §3).
