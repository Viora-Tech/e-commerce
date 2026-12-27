# worker-rs: bug-report-sync in Rust (25 Dec, branch rust-move)

`apps/worker-rs/src/jobs/bug_reports.rs` copies the 15-minute "Report a bug" poll
(`createBugReportSync` + `pollBugReports`): open reports' GitHub issues are read again (state,
labels, closing commit, whether the fix is in main, the team's latest public reply with secrets
scrubbed) and written as the webhook would. A report turning fixed or live tells its reporter
(`notifyBugReportUpdate`): platform email (rendered by the render step's new `emailPlain` op,
no store brand, like `SesChannel.send`) and the store's own WhatsApp with a notification row.

- Off by default like every Rust sweep: it only runs when `bug-report-sync` is in
  `RUST_WORKER_JOBS`. Without `GITHUB_ISSUES_TOKEN` it answers `{ skipped: 1 }`.
- `GITHUB_API_URL` points the client at a fake server in tests; production keeps
  `https://api.github.com`.
- Parity (`tools/parity/run.py`, `bug-report-sync` and `bug-report-sync:notoken`): 19 reports in
  2 stores against a fake GitHub (no real GitHub, made-up token), fake SES and fake Graph.

Nothing live changes.
