# Why live Rust pages said `not-imported` (31 Dec)

## What we saw
On www.waimers.in every collection and product page said `x-rust-fallback: skip:not-imported`,
even after the Blocks theme port was released. On a copy of the local database, with
"Waimers native v2" made the live theme, Rust draws those pages (collection, product, cart: 200).

## Cause
Rust gets the same answer as live only when it logs in to the database with a login that
row-level security does not hold, such as `postgres` (a superuser). Most store queries in
storefront-rs have no `store_id` filter of their own. They count on row-level security
(`app.store_id`) to keep to one store. With a superuser login,
`select … from theme where role = 'main' limit 1` returns ANOTHER store's live theme. Locally
that theme is test2's "Minimal": no Liquid import and not a Blocks theme, so the answer is
`not-imported`. That is exactly what live shows.

Public evidence from live: Rust's `/products.json` (277 products) lists the handle
`midori-sojourn-glasspad` twice, as two different products (ids 885370818314745 and
884304367806242). The database allows a handle only once per store (`product_store_handle`), so
the list mixes in products from more than one store.

So the live storefront-rs `DATABASE_URL` most likely uses a login that skips row-level security
(a superuser, a BYPASSRLS role, or the tables' owner). The code expects the `app` role
(see the comment at `DATABASE_URL` in `main.rs`).

## The fix
- `apps/storefront-rs/src/platform/rls.rs`: on its first request, the server asks the database
  whether row-level security holds its login (not a superuser, not BYPASSRLS, RLS on for
  `theme` and `product` and forced where the login owns them). If it does not hold, the server
  logs one ERROR line and answers no store request itself. Pages and files get
  `404` + `x-plain-skip-reason: db-role-skips-rls`, and shopper actions get
  `501` + `x-rs-fallback: db-role-skips-rls`, so Next answers them. `/healthz` and the payment
  webhooks work as before.
- Tests: 3 unit tests for the check, plus a database test. It runs only when
  `RS_TEST_DATABASE_URL` (an `app` login) and/or `RS_TEST_DATABASE_URL_SUPER` (a superuser)
  are set.

## What the owner must do on live
Set storefront-rs `DATABASE_URL` to the `app` login, the same kind the storefront uses. Until
then, after this ships, every Rust request on live hands back to Next with
`db-role-skips-rls`. That includes the SEO files and `/products.json`, which Rust answers today
(with other stores' rows mixed in). Once the login is `app`, the Waimers collection and product
pages are expected to go to Rust.
