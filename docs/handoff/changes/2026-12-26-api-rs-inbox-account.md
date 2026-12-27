# api-rs: Inbox staff side, account notifications, mobile email-code sign-in

- New: `apps/api-rs/src/procs/inbox_writes.rs` (staff Inbox), `procs/inbox_pub.rs` (Redis
  `PUBLISH` after commit, redis crate, `REDIS_URL`), `procs/account_writes.rs`,
  `src/ba/people_auth.rs` (mobileAuth requestCode / verifyCode).
- Changed: `ba/routes.rs` (the OTP check moved into `otp_sign_in`, used by the Better Auth route and
  verifyCode; behaviour unchanged), `ba/mod.rs` (`limit` is `pub(crate)`, `people_auth`),
  `procs/bull_writer.rs` (`flush_after_commit` sends `__inbox_publish__` jobs to `inbox_pub`),
  `procs/mod.rs`, `main.rs` (routing).
- Matches TS: rate limits first (keys `ratelimit:inbox-typing:…`, `inbox-staffPerMinute`,
  `mobile-otp-send:ip|email`, `mobile-otp-verify:ip|email`, `push-test`), constant-time OTP compare,
  3 tries per code, tokens stored as SHA-256 only, the browser session Better Auth opens is deleted.
- Copied TS bug: `inbox.settings.save` with one field resets the others to defaults (Zod 4
  `.partial()` keeps defaults). `account.notifications` is logged as a change. Both filed.
- Not ported (reasons in `apps/api-rs/docs/plan.md`, "Inbox and account last round").
- Sweep: `PW_ONLY=inbox2,people3` in `apps/api-rs/tools/parity_writes.ts`, written, not run.
  Live updates are not compared by the sweep.
