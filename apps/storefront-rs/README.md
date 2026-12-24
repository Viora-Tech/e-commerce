# storefront-rs

The Rust storefront server (Rust plan step 1, 24 Dec 2026). axum + tokio-postgres. It answers the
storefront's SEO files and Shopify JSON byte-for-byte like Next (`apps/storefront`); Next stays
the fallback for everything else. Off in production until switched on.

- Build: `cargo build --release` (set `CARGO_TARGET_DIR` outside the repo if you like).
- Run: `DATABASE_URL=postgres://app:app@localhost:5432/commerce PORT=4600 target/release/storefront-rs`
  (the local dev login from `docker-compose.yml`; never a production URL).
- Parity: `python tools/parity.py <host>` diffs each path against Next on localhost:3100.
- Load: `tools/load` (memory, req/s, p50/p99).

Every query runs in a transaction that first does `set_config('app.store_id', $1, true)` as the
`app` role, like `withStore`, so row-level security applies.
