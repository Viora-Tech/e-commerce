# GitHub webhook: limits in Redis, and api-rs answers it (group `github-webhook`)

Branch `feat/api-rs-finish`.

- TS route `apps/admin/src/app/api/github/webhook/route.ts`: the per-process rate limit and
  "seen delivery id" set moved to Redis so every admin process and api-rs share them
  (`packages/core/src/bug-reports/webhook-state.ts`):
  - rate limit `ratelimit:github-webhook:deliveries`, 300 per 60 s (unchanged numbers);
  - seen ids: sorted set `github-webhook:seen`, newest 500 kept.
- api-rs `src/next_routes/github.rs` (off until `github-webhook` is in `API_RS_ROUTES`): same
  secret check (`GITHUB_WEBHOOK_SECRET`), signature, rate limit, duplicate ids, event reading,
  replies (with secret scrubbing) and status moves that need no outside call.
- Hands back to TS before any write when the delivery needs GitHub or email: an issue closed
  as fixed (TS reads the closing commit from GitHub and emails the reporter) and a release with
  fixed reports waiting (GitHub compare, marks live, emails). Also for bodies or values Rust
  cannot read exactly like JS (non-UTF-8, BOM, odd numbers or times, non-ASCII replies).
  Why not a worker job: the answer carries `notified` and the fix commit, so a queued job would
  change the reply.
- `tools/github_parity.ts`: 33 deliveries compared (answer, bug_report rows, Redis), fakes only.
