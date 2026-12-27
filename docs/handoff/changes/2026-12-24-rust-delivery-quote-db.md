# Rust: the delivery quote at checkout (database side and cached courier answers)

Branch `rust-move` only. Off: nothing forwards to these routes; Next keeps answering.

- `apps/storefront-rs/src/actions/zodish.rs`: zod v4 parsing in Rust (defaults, strip, nullish,
  records, unions) with JS object key order and a byte-exact `JSON.stringify`, so the Delivery
  options config `version` hash matches.
- `checkout/delivery_db.rs`, `checkout/zone.rs`: `activeDeliveryConfig`, shipping settings and
  policy, cart line keys, cart parcel (boxes, packing, volumetric), item facts, and zone rates by
  profile with local delivery / pickup and free-shipping codes (`quoteCartShipping`). Check route
  `POST /rs/actions/checkout/delivery-facts`.
- `checkout/quote.rs`, `actions/redis.rs`: `POST /rs/actions/checkout/delivery-quote`, the whole
  `checkoutDelivery` answer from fresh cached courier answers, with the snapshot and counters in
  Dragonfly. Hands back (501 + `x-rs-fallback`) when a courier must be asked live, the cart may
  split by location or pre-order, or product rules share no courier.
- Parity: `delivery.parity.test.ts` 297 steps / 0 mismatches; `delivery-quote.parity.test.ts`
  (the storefront's own `checkoutDelivery` imported, `server-only` stubbed in the vitest config)
  28 steps / 0 mismatches. Test DB and test-store Redis keys only; keys deleted after.
- Left: live courier calls, split carts, `storeCheckoutMethods`, `cartDiscountView` (see
  `apps/storefront-rs/docs/actions-plan.md`).
