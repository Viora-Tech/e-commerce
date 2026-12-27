# api-rs content writes, round 7: BullMQ producer (unswept)

- New `apps/api-rs/src/procs/bull_writer.rs`: BullMQ `Queue.add` from Rust (BullMQ's own Lua in
  `apps/api-rs/lua/`, worker-rs's MessagePack rules). Redis: `BULL_REDIS_URL`, else `REDIS_URL`.
- Ported: `automations.runs.retry`, `automations.approvals.decide` (step job on
  `{automations}-step`), `themes.templates.commit` with drafts (version taken).
- Found: TS never queues a theme screenshot on Save; BullMQ refuses the job id
  `theme-shot:<id>` and `queueThemeScreenshot` swallows the error. Rust matches it (no job).
- Still TS: `automations.runNow`.
- Parity harness compares the BullMQ keys of both sides after every case (Redis dbs 14 and 15).
  Not built or swept yet: `PW_ONLY=content6,content7`.
