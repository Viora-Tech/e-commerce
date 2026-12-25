# worker-rs: clean for `lint:rust` (rust-move only)

Branch `rust-move`. No behaviour change; the TS worker still runs live and the Rust worker stays off.

- `apps/worker-rs/src/db.rs`: new `Cached` trait (`q`, `q_one`, `q_opt`, `exec`) for deadpool
  `Transaction` and pooled clients. Each call goes through `prepare_cached`, so SQL text is parsed
  once per connection. Every worker query now uses it.
- Batched writes (one statement with `unnest(...)` in place of one per row):
  - notification rows after sends (`deliver::Notes`: shopper messages, staff alerts, chat emails,
    order messages; order messages keep their upsert, and fall back to one row at a time if a
    channel id ever repeats);
  - cart-suggestion run items, home cards, theme versions on rollout publish, exchange rates.
- Batched reads: affiliate commission orders (one `= any($1)`), chat-email customer addresses.
- Loops that must stay per row or per store carry a `// rust-api-ok: <why>` comment (one
  transaction per store for row-level security; live stock and quota re-checks in back-in-stock;
  claim-then-send per member; ledger lines with a running balance; outbox rows marked after each
  dispatch).
- Fixed SQL fragments put into `format!` carry the ok comment too; the inbox candidate query lists
  its columns in place of `select *`.
- Parity: full harness run, 109/109 SAME.
