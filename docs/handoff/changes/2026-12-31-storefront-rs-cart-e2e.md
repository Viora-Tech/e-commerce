# Rust storefront: cart re-price and segment discounts run end to end (31 Dec 2026)

Branch `storefront-rs-cart-e2e` (from dev 57025fe2b). Not pushed.

## What was run

storefront-rs (debug build) against a scratch copy of the local database (`commerce_carte2e`,
dropped afterwards), logged in as `app`, "Waimers native v2" made the live theme in the copy.
Requests carried Next's signed forward (`x-hono-forward`, own test `SETTINGS_SECRET`) and
`x-rs-page: 1`. Cart lines were added with Rust's own `cart/add-line` action.

| Check | Result |
| --- | --- |
| Stale line, price up (8,999 → 9,499) | 200; row 899900 → 949900, `sale_ended_from_paise` 899900; page shows ₹9,499 and "The price of this item has changed" |
| Stale line, price down | 200; row → 849900, flag cleared; message gone |
| Re-price write fails (UPDATE on `cart_line` revoked from `app`) | 404 `blocks:cart:reprice`, row unchanged |
| No second connection (`POOL=1`) | 404 `blocks:cart:reprice` after ~2.4 s, row unchanged |
| Segment discount (city = Mumbai, spend, orders) on the cart page | matching shopper and guest: shown; other shopper: not shown (guest matches TS `customerAllowed`: unknown shoppers are let through) |
| `checkout/discount` action | matching: 10% (180000); other: `null` |
| `checkout/place-plan` | matching email: discount 180000, total 1619800; other: no discount; no order written |
| Spend fact exact | `spend gte 2136603` matches the shopper's net paid, `2136604` does not |
| Pre-order line, EMI line (Cashfree) | Blocks and Liquid cart pages: 200, badge, "Ships around 15 February 2027", "or ₹…/month with EMI" |
| RLS guard (a BYPASSRLS login) | pages and `/products.json` 404 `db-role-skips-rls`, action 501, `/healthz` 200, one ERROR line |

## Bug fixed

A signed-in shopper whose stored phone is encrypted (`v1.`/`v2.`, which every checkout writes)
made every Rust page answer **500** ("customer phone is encrypted and no decryptor was given"):
`pages::render` called `customer::load` without a decryptor. Next falls back on a 500, but counts
it against the Rust breaker. Now the page passes `decryptCustomerPhone`'s Rust twin
(`webhooks_pay::secrets::decrypt` with `SETTINGS_SECRET` and `SETTINGS_SECRET_PREVIOUS`); a key
that does not fit reads as no phone, as in TypeScript. Test: `phone_decryptor_reads_ts_blobs`.
`cargo test --bin storefront-rs`: 345 passed, 0 failed, 6 ignored.

## Not checked

- The case where Rust's read still says "needs a re-price" right after a successful write.
- A real superuser login (the guard was checked with a temporary BYPASSRLS role, then dropped).
- Next in front of Rust, and a browser click-through.
