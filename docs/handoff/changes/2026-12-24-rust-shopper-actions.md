# Rust shopper actions: cart writes, Quantity breaks adds, webhook checks (off)

24 Dec 2026, Rust plan part 2. All in `apps/storefront-rs`, nothing live: no route forwards to it.

- `src/actions/`: cart writes in Rust under `/rs/actions/*` (add line, set quantity / remove incl.
  deal gifts and add-ons, discount remove, Quantity breaks tier add with gift and add-ons, the
  imported theme's `/cart/add` and `/cart.js`). Same trust rule as the rest of the crate (signed
  forward from Next, or `RS_ALLOW_UNSIGNED=1` locally). One write transaction per action with
  `app.store_id` set; getCart's re-price is written back like Next.
- Requests whose side effects are not ported (attribution/visitor/A/B/chat cookies, Buy it now
  and checkout-session carts, a discount code beside a deal with extras) answer 501 with
  `x-rs-fallback` so Next can take them.
- `webhooks.rs`: Razorpay and Velocity signature check + normalised event (pure, not wired).
- Parity: `tools/actions_parity/` runs the TS core and Rust on two carts of the same fresh
  fixture in the test database: 70 steps, 388 rows equal; webhooks 37/37 cases.
- Not ported: discount apply (discount engine), checkout steps, delivery quote, totals,
  placeOrder, webhook state changes, Cashfree/Snapmint/Decentro/courier webhooks. Plan and
  estimates: `apps/storefront-rs/docs/actions-plan.md`.
- `src/main.rs`: 4 lines send `/rs/actions/` paths (any method) to `actions::handle`.
