# api-rs: AI calls group 1 + Judge.me import (25 Dec 2026, unswept)

Branch `rust-move`. Compiled with `cargo check` only; not built, unit-tested or swept.

- `apps/api-rs/src/procs/ai_client.rs`: Vercel AI SDK compatible client for the AI Gateway and
  OpenRouter (generate with a JSON schema; stream bodies, tool calls and SSE parsing ready but not
  routed), plus the `guard.ts` gate (switch, burst limit, settings, quota, usage, credits,
  `guardData`). Request shapes come from `apps/api-rs/tools/ai_capture.ts` ->
  `tools/ai_capture.json` (the real SDK pointed at canned fetch replies).
- `kit_writes_ai1.rs`: `reviews.writeReply`, `analytics.refineQuery`.
- `kit_writes_apps7.rs`: `reviews.judgeme.import` (queues `reviews:copy-photos`).
- Shared files, my lines only: `mod.rs`, `kit_routes_writes.rs`, one new function in
  `analytics_query.rs` (`parse_and_format`).
- Rust-only env: `AI_GATEWAY_BASE_URL`, `OPENROUTER_BASE_URL` (default to the real hosts).
- A model failure hands back to TS, which calls the model again (two calls on a fallback).

Left: Ask AI streaming route, SEO assistant, worker AI jobs, portal domain, loyalty points, an AI
sweep section with a fake server.
