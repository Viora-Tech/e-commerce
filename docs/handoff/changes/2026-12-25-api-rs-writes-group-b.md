# api-rs: writes group B, content types, theme odds and ends, email settings (25 Dec, branch rust-move)

- 17 more admin writes run in Rust (`apps/api-rs/src/procs/kit_writes_b.rs`, guards in
  `kit_routes_writes.rs`): content types (create, from a preset, edit) and extra fields (create,
  edit, reorder); theme packs, saved section rename, alternate template rename, discard template
  and code drafts, put back drafts; reset an email design, allow a suppressed email again; menu
  save; online-store preferences; redirects CSV import. Off in production like the rest of api-rs.
- All in_*.json input programs were written again with the zod.ts that keeps uuid/email/url formats.
- `store_prefs.rs` gained `preferences_input` (the save's strict parse) and `preferences_of`.
- Sweep `tools/parity_writes.ts` now covers both groups: 164/164 cases, full database diff after
  every case, non-uuid id cases included.
- Not ported and why: see `apps/api-rs/docs/plan.md`, "Writes, group B".
