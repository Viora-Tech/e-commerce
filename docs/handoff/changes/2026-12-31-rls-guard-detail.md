# Login guard: exact cause in the log, and api-rs + worker-rs guarded (31 Dec)

Release #1995 put the row-level security guard on live storefront-rs. It fired at once: Waimers'
pages and /products.json are now drawn by Next (`x-rust-fallback: skip:db-role-skips-rls`) and the
other store's products are gone. Its log line did not say which of the three causes it was.

- storefront-rs (`platform/rls.rs`): the ERROR line now names the login, its superuser and
  BYPASSRLS flags, and for each checked table whether RLS and FORCE are on and whether the login
  owns it.
- api-rs (new `rls.rs`, `rls_gate` in main.rs): same check (tables store, product, order). While
  the login is not held, every `/api/rpc/*` and `/api/auth/*` call answers the usual 501 fallback
  (reason `db-role-skips-rls`), so the admin proxy sends it to TS; one ERROR line with the facts.
- worker-rs (new `rls.rs`, `run` in main.rs): `worker-rs run` refuses to start on such a login,
  with the same facts in the error. No job is taken.

Checked locally: unit tests plus real logins (`app` held, `postgres` not held) in api-rs and
storefront-rs tests; worker-rs run as `postgres` stops with
`login postgres superuser=true bypassrls=true; ...`, as `app` it starts.
api-rs 394 passed, storefront-rs 345 passed, worker-rs 94 passed.
