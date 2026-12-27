# api-rs: content writes, round 6 (25 Dec, unswept)

Branch `rust-move`. Written and `cargo check`ed only; the coordinator runs the one build and the
full sweep (section `content6` of `tools/parity_writes.ts`). Not in ported.ts / api-rs-paths yet.

New file `apps/api-rs/src/procs/kit_writes_content6.rs`; `rollouts.end` added to
`kit_writes_content1.rs`; guards in `kit_routes_writes.rs`; Zod programs `in_c6_*`; constant
`consts/blocks_page_templates.json` (a Blocks theme's own page templates).

Written (7):

- `themes.templates.saveDraft`: the editor's draft, with the draft source checks
  (`bindingProblems` without a catalog) and the "same as saved" test (`comparableTemplate`).
- `themes.templates.create`: a new alternate from `loadTemplate` (draft, saved, code default,
  Blocks default).
- `themes.templates.commit` when there is nothing to save (`{ saved: 0 }`).
- `rollouts.end` when nothing is applied or rolled back.
- `marketing.recommendations` (read) and `marketing.dismissRecommendation`.
- `marketing.automations.mode` (read).

Hand-backs, before any write: Custom HTML in a template (embed sanitiser), keys JS would
reorder (array-index keys, `__proto__`, control / non-ASCII), Save with drafts (theme
screenshot job on BullMQ), ending a rollout that applies or rolls back changes, quiet links tied
on clicks.

Not written, stays on TS: custom section save (embed sanitiser, random v4 ids), automations run
now / retry / approval decide (BullMQ step queue), Save with drafts (BullMQ screenshot queue).
