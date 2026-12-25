# api-rs: content writes, round 5 (25 Dec)

Branch `rust-move`. New file `apps/api-rs/src/procs/kit_writes_content5.rs`, guards in
`kit_routes_writes.rs`, Zod programs `in_c5_*`, constant `consts/default_templates.json` (the
code default of every template key) and the `content5` section of `tools/parity_writes.ts`.

Ported (6): `themes.templates.delete`, `themes.customSections.delete`, `themes.versions.restore`
(the version's templates become drafts; a missing template is created with the code default
saved), `navigation.delete` (the storefront header/footer pointer forgets the handle),
`pages.delete` (a live page leaves the `seo.paths_removed` outbox event), `automations.runs.cancel`.

Hand-backs, before any write: a version holding an unknown template key or the same template
twice, a run whose detail the read port hands back.

Still on TS in the content area (writes): theme template save draft / commit / create (editor
normalising, bindings, screenshot queue), custom section save (embed sanitising, random ids),
Liquid import and code editor, publish, thumbnail, screenshots, theme performance check, SEO
assistant (AI), notifications sends / sender email / designs (MJML, SES), Growth autopilot,
campaign schedule / cancel / test send, automations run now / retry / approvals (queue), media
upload / delete (storage), rollouts end, marketing recommendations dismiss, automations mode.
Parity: `PW_ONLY=content..content5` 216/216 (answers 177/177, DB diff 216/216).
