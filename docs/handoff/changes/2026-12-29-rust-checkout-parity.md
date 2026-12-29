# Rust checkout before the order: parity run, ways to pay, discount line with Quantity breaks (29 Dec 2026)

Branch `rs-parity` (from `origin/dev` at 955087cbe, which has the `rs-checkout` work). Follows
`2026-12-29-rust-checkout-before-order.md`. Everything stays **off** (`/rs/actions/...` answers
only with `STOREFRONT_RS_ACTIONS`; Next does not call `checkout/methods` or `checkout/discount`
yet). Nothing here writes orders, stock or payments. placeOrder is not started.

## What changed

1. **The delivery parity was run and passes.** `delivery-quote.parity.test.ts`: 25 steps,
   0 mismatches. `delivery-live.parity.test.ts`: 19 steps, 0 mismatches. Each step compares the
   answer, the snapshot, the courier cache and health state, and the requests sent to the fake
   couriers. Across the run there were 165 live courier answers and 12 split parcels.
   - The fake couriers' dynamic import was broken under vite. It now uses `pathToFileURL`.
   - **Ekart** (`src/couriers/ekart.rs`): concurrent calls on one provider now share one login,
     as TS's `LoginTokenCache.pending` does. A call that finds a login under way waits for it and
     takes its token, or its failure. Before this, Rust logged in once per serviceability call
     (3 per quote, where TS logs in once). The api-rs copy (`apps/api-rs/src/procs/courier_ekart.rs`)
     still has the old behaviour. Its flows make one call at a time, so it does not show there.
   - Test side only: `askedBy` now counts each courier login once and sorts the requests without
     regard to key order. Rust's JSON bodies list keys A to Z; TS lists them as written. How many
     Shiprocket logins happen is timing on both sides: TS keeps `this.token` and has no pending
     login, so two parcels asked at once log in 3 or 6 times.
   - `delivery-live` now runs every step and fails at the end with the full list of differences,
     where before it stopped at the first one.
2. **Real courier calls in the first run, now blocked.** Under Node, `courierLookupFetch`
   (`packages/shipping/src/courier-connections.ts`) uses `node:https` directly, so api-rs's fetch
   shim never sees it. Two runs went out before the guard worked: the first stopped after one
   `delivery-live` step, and the second ran all 19 steps (the first guard try was silently
   overridden, see below). Both also ran `delivery-quote`. In those runs the TS side sent **rate
   and PIN lookups to the real Delhivery, Shipway and RapidShyp APIs**, about three couriers' worth
   per live step. They carried the fixtures' fake keys (for example `test-token-not-real`), were
   read only, and were refused or not answered. No booking or write was sent. The new
   `tools/actions_parity/no-real-couriers.setup.ts` runs before every parity file. It replaces
   `courierLookupFetch` with plain `fetch` (where the shim sends it to the fakes), and throws on
   any `http(s).request` or `fetch` to a courier or payment gateway host. A probe confirmed both
   nets work. `parallelDbTests()` returns its own `setupFiles`, which had silently overridden the
   first try; `vitest.config.mts` now merges the two.
3. **Parity for the ways to pay** (`pay-methods.parity.test.ts`, new): 28 cases. 26 answers are
   equal (38 rows), 2 hand-backs were checked, 0 mismatches. No Rust change was needed. The two
   hand-back cases are a Razorpay token due for renewal and a key check due: TS would call the
   gateway there, so only Rust's 501 is checked.
4. **The discount line's Quantity breaks parts are ported** (`checkout/discount_view.rs`):
   - `cartGiftNeeds` (`deals.rs` `cart_gift_needs`, read only);
   - `tierNudges` (`discounts.rs` `tier_nudges`; `resolve_cart_discount` now returns `nudges`);
   - `breaksSettings` (zod-like parse of `cartChip` / `cartNudge`, defaults for anything refused);
   - `cartNudge` and `cartLineBreaks` (`allocatePaise`, whole rupees per line, a JS object's key
     order).

   The label shows the code plus the deals it adds up with ("SAVE10 + Bundle"). The cart's lines
   come from `tier::cart_lines_view`, the `getCart` view split out of `tier.rs` and read without
   re-pricing (the page read the cart first). The old hand-backs for "a tiered discount" and "an
   open gift pick" are gone. A rule limited to customer segments still hands back, as everywhere
   else. Parity: `discount-view.parity.test.ts` (new), 28 steps, 0 mismatches. 8 of the answers
   carry chips, 21 carry a nudge and 3 a gift reminder. The test runs the storefront's own
   `cartDiscountView`. Only the store id, the signed-in shopper, `inStore` and the cached
   settings read are stood in.

## Proof (all on the test database `commerce_test_rsactions_w1` and the local Dragonfly, fakes only)

| Suite | Result |
| --- | --- |
| delivery-quote | 25 steps, 25 answers, 25 snapshots, 25 counter steps, 0 mismatches |
| delivery-live | 19 steps, 19 answers / snapshots / courier states / request lists, 165 live answers, 12 parcels, 0 mismatches |
| pay-methods (new) | 28 cases, 26 answers (38 rows), 2 hand-backs, 0 mismatches |
| discount-view (new) | 28 steps, 28 answers, 0 mismatches |
| cart (re-run: `tier.rs` and the resolver changed) | 71 steps, 394 rows, 0 mismatches |
| discount (re-run) | 61 steps, 346 rows, 0 mismatches |
| checkout (re-run) | 181 steps, 287 rows, 0 mismatches |
| `cargo test -- actions couriers` | 51 passed, 2 ignored |

How it was run: from `wt-spa`, the only checkout with node_modules. The files the tests need
were copied in and then restored exactly; `git status` matched before and after each run:

```
RS_BIN=<target>/debug/storefront-rs.exe TEST_WORKERS=1 bunx --no-env-file vitest run --maxWorkers=1 \
  --config apps/storefront-rs/tools/actions_parity/vitest.config.mts delivery-live delivery-quote pay-methods discount-view
```

## Still handed back to Next

- Delivery quote: as in `2026-12-29-rust-checkout-before-order.md`: a courier Rust does not
  know, an adapter answer it cannot read, no shipping location (TS would create one), a snapshot
  parcel that is not variant ids, a date that is not a calendar date.
- Ways to pay: a Razorpay token due for renewal, a key check due, a key no secret opens, a
  staff-only sandbox while `wc_staff_as` is set.
- Discount line: a rule limited to customer segments for a known shopper.

## Next

Have Next call `checkout/methods` and `checkout/discount` behind `STOREFRONT_RS_ACTIONS`. Then
placeOrder (plan item 3).
