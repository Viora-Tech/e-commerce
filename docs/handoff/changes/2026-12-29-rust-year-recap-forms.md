# Rust admin API: Year recap and Forms app procedures

Branch `rs-a1`. New modules `apps/api-rs/src/procs/recap.rs` and `apps/api-rs/src/procs/forms_rs.rs`,
registered in `procs/mod.rs`. Two hand-written zod programs: `procs/zod/year_recap_settings.json`
(`YearRecapSettingsSchema`) and `procs/zod/in_forms_custom_update.json` (the `forms.custom.update` input).

## Ported

- `yearRecap.state`, `saveSettings`, `sampleCustomers`, `preview`, `sendCount`, `send`, `cancel`.
  `send` only queues `year_recap_send` rows (one per customer and channel, on conflict nothing),
  as `queueRecapSend` does. The worker sends them. CONFLICT (`data.count`) and
  PRECONDITION_FAILED (`data.problems`) answer as TS does.
- `forms.custom.list`, `get`, `create`, `update`, `delete`, `submissions`, `exportCsv`, `file`.
  `exportCsv` gives the same CSV (BOM, CRLF, formula-safe cells), file name `<slug>-submissions.csv`
  and type `text/csv;charset=utf-8`. `forms.submissions.list` was already in Rust (kit_batch2).
- The activity log follows TS `isRecordedChange`. Calls whose names are not reads are logged:
  `state`, `sampleCustomers` and `sendCount` too, as TS does today. The approval `write` flag is
  `!isReadPath`.

## Hands back to TS

- `yearRecap.sendTest`, always. It renders the React email and sends it inside the request.
- A store time zone other than IST/UTC. Year windows, link ends and send times need the zone rules.
- No `SETTINGS_SECRET`. It is needed for WhatsApp phones and the preview token.
- A stored settings value the zod runner cannot read.
- Forms: local-folder storage when a file must be read or deleted, storage settings Rust cannot
  resolve, a cut that splits a UTF-16 surrogate pair, CSV cells that are not text.

## Differences to know

- TS caches year totals and facts in-process for 10 minutes. Rust reads them fresh in the
  call's transaction. Rust's `saveSettings` cannot clear the TS process cache. That only matters
  for freshness: the cache keys include the year.
- Rows tied on orders and items keep the database's row order, as in TS. That order is not fixed.

## Checks

`cargo check --tests` and `cargo test recap` / `cargo test forms_rs` were run (unit tests only:
settings parse and defaults, problems and day maths, story slides for both samples, the token
shape, cleanFields/cleanSettings, slug, CSV, the update input program). Nothing was tested
against a database or the parity sweep.
