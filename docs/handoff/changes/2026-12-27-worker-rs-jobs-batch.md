# worker-rs: money sweeps, queue workers, 14 sweeps proven (27 Dec night)

All off: nothing moves until a name is in `RUST_WORKER_JOBS` on both workers (empty everywhere).
Full parity run, 37 of 37 cases SAME (rows, results, jobs, outgoing requests); `cargo test` 92 passed;
apps/worker type check passed (TS7).

- **Proven (Rust ✅):** shipping-tracker (now handles a replacement paid with store credit via
  `refresh_carried_over`), sender-email-verify (dev provider + env checks), marketing-tick,
  automations-tick, import-snapshot-cleanup, member-daily-summary, inbox-chat-emails, member-reports,
  social-routines, seo-weekly-email, shopify-token-sweep, whatsapp-app-sync, fx-rates (Bun error words),
  bug-report-sync.
- **New money/order sweeps:** payment-fees, refund-sync, courier-charges fully native.
  unpaid-order-expiry, preorder-balance, billing-sweep, order-push: Rust runs the sweep, the money
  steps run in TS through the render step (`render/money.ts`, `money:*` ops). Status "Rust ✅, money in TS".
  preorder-balance: a gateway lookup failure skips one order in Rust (TS skips the store).
- **Queue workers (`src/jobs/queue_workers/`):** notifications, push, mobile-push, inbox-whatsapp-send,
  pixels-order, pixels-send, channel-sync, back-in-stock. Switch: the queue name in RUST_WORKER_JOBS
  makes the TS Worker start with `autorun: false`. Still via TS render ops: messages without an order,
  gift cards, Web Push encryption (no P-256 crate), inbox templates, Meta pixel send, channel syncs.
- **Not started:** loyalty-points (~2,500 lines of ledger code), store-export (needs a zip crate: owner OK).
- The render step needs Node, so the worker-rs image (Dockerfile) cannot run TS-backed paths yet.
- Harness: `python apps/worker-rs/tools/parity/run.py <worker-rs.exe> <cases...>`; the VAPID pair in run.py is test-only.
