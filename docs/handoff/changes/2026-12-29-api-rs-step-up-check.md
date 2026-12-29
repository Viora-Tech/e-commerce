# api-rs runs the step-up check itself (29 Dec)

Before: with `STEP_UP_ENFORCE` on (the default in production), every sensitive admin action (175 paths plus cancelling an order and bulk deleting products) went back to TS, even though Rust had them ported.

Now `run()` in apps/api-rs/src/main.rs does what TS's `requireStepUp` does (packages/api/src/procedures/store.ts):
- The check runs after the approval check, like TS. A role whose change would queue still goes to TS, and is never asked to step up.
- Browser session: reads `session.reauthenticated_at`. Inside 10 minutes (`STEP_UP_WINDOW_MS`) the call runs in Rust. Older than that, or no row, it answers `STEP_UP_REQUIRED` with status 403, the same message as TS and `data.path`, which opens the admin's step-up dialog.
- Bearer callers (access tokens and phone app sessions) and `mobile:` sessions still go back to TS. TS never gates access tokens, and app sessions keep their stamp in `mobile_session`.
- Session-only routes (account, onboarding, people) and the assistant keep handing sensitive calls to TS (`step_up::refuse_all`).

Checks: `cargo test --bin api-rs step_up` gives 3 passed (window edges, sensitive paths, error shape).
