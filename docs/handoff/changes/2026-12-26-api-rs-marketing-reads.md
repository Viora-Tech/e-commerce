# api-rs: marketing reads, notifications overview, automations (unswept)

Branch `rust-move`. New `apps/api-rs/src/procs/kit_writes_marketing2.rs`, routed in
`kit_routes_writes.rs`:

- `marketing.overview`, `marketing.campaignPerformance`, `marketing.campaigns.audience`,
  `marketing.emailBrand`, `notifications.overview`, `automations.listManual`,
  `automations.testRun` (trivial cases only), `automations.publish`.
- `marketing.searchSummary` added to `search_console.rs` (`summary`), reading stored rows only.
- Small visibility changes: `kit_writes_content9.rs` (`Pieces`, `pieces_allowed`, `catalogue`),
  `sender_email.rs` (`platform_sending`), `segments.rs` (`Fact`, `passing`).
- New constant `consts/message_catalogue.json` (tools/consts.ts eval over `MESSAGE_CATALOGUE` and
  `designableTemplate`); Zod inputs `zod/in_mk_*.json`.
- Not ported: `marketing.setup`, `marketing.campaigns.whatsappTemplates` (channel resolution).
- Sweep: `PW_ONLY=content13` in `tools/parity_writes.ts`, not run. See `apps/api-rs/docs/plan.md`.
