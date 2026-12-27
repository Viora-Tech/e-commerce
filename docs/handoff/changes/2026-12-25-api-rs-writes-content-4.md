# api-rs: content writes, round 4 (25 Dec)

Branch `rust-move`. New file `apps/api-rs/src/procs/kit_writes_content4.rs` (it reuses the
library card from `kit_writes_content3.rs`), guards in `kit_routes_writes.rs`, Zod programs
`in_themes_update`, `in_themes_create*`, `in_growth_auto_*`, `in_automations_set_status`,
`in_email_templates_create`, constants `consts/theme_create.json` (preset looks, blank and Blocks
starter templates, Blocks tokens) and `consts/growth_automation_templates.json` (Growth's legacy
templates), and the `content4` section of `tools/parity_writes.ts`.

Ported (10):

- `themes.update` (own packs kept, a missing `preset` leaves the column), `themes.create`
  (preset look with the live brand, the live templates copied), `themes.createBlank`,
  `themes.createBlocks`; all answer the library card with a signed preview token.
- `marketing.automations.create`, `update`, `setStatus`, `delete` for a store on the legacy
  Growth runner.
- `marketing.emailTemplates.create` when the design has no MJML (stored `html` is '').
- `automations.setStatus`: on (published and already on, or a Growth workflow), off (waiting runs
  finished or cancelled).

Hand-backs, all before any write: no live theme (TS creates it), live templates with imported
Liquid sections, a store on the new automations engine, a template design with MJML, without a `project` key (Zod refuses)
or with a project near its size limit, switching an Automations workflow on from off (plan room check), a Growth
workflow switched by a non-owner.

Metaobject and metafield definitions were already all in Rust. Still on TS: Liquid imports,
MJML compiles, publish, screenshots, sends, Growth on the engine (`publishSteps`).

Parity: `PW_ONLY=content,content2,content3,content4` 194/194 (answers 158/158, DB diff 194/194).
