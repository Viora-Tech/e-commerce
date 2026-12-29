# Platform console → Rust hand-backs page

Reads the hand-back log (`rust_handback`, see 2026-12-29-rust-handback-log.md) for Koomerce staff.

- `/platform/rust-handbacks` in both admins (Next page + SPA route, one shared view
  `components/platform/platform-handbacks-view.tsx`), in the console's left menu.
- Tabs: Today / Last 7 / 30 (default) / 90 days, and Both / Admin API / Shop. One row per path +
  reason with times, days seen and last time, busiest first (top 500); the card title shows the
  total hand-backs and kinds.
- API: `platform.rustHandbacks({ days, service? })` (platformProcedure, read-only owner
  connection, one access-log row per read), core `listRustHandbacks`
  (`packages/core/src/platform/handbacks.ts`), filters in `@commerce/core/platform`.
- api-rs does not port it: it hands it to TS (and that hand-back is itself counted).
- Copy in `data/platform.ts` + Hindi.
