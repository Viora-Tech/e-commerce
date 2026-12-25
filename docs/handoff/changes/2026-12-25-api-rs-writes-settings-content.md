# api-rs: first admin writes for settings, content and SEO (25 Dec, branch rust-move)

- 18 admin writes now run in Rust (`apps/api-rs/src/procs/kit_writes_a.rs`, guards in
  `kit_routes_writes.rs`): blog posts and blogs (create, edit, publish, unpublish), pages (create,
  edit, with the redirect and menu follow-up on a new handle), URL redirects (save, dismiss broken
  links), menu settings, policies and policy settings, the message on/off switch, pre-order
  settings and note, and the admin accent colour. Off in production like the rest of api-rs.
- Inputs are read by each procedure's own Zod schema, turned into a program by the new
  `tools/zod_input.ts`. Anything Zod refuses, or a case TS would crash on, is handed back to TS.
- New sweep `tools/parity_writes.ts`: TS and Rust on two copies of the local DB, answers compared
  and a full database diff after every case (every table hashed; tables that moved compared row by
  row, activity log and outbox included). Result 87/87.
- TS bugs found: #1924 (taken page handle answers 500), #1925 (unknown post picture answers 500),
  #1926 (saving a deleted redirect answers 500).
- Small shared changes: `handle_change.rs` takes a kind (`plan_kind`), `writes.rs` `area_of` knows
  the settings/content namespaces, `store_prefs::preorder` is shared.
