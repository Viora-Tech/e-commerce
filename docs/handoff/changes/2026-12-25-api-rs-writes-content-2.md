# api-rs: content writes, round 2 (25 Dec)

Branch `rust-move`. New file `apps/api-rs/src/procs/kit_writes_content2.rs`, rollout dates in
`kit_writes_content1.rs`, guards in `kit_routes_writes.rs`, Zod input programs (`in_blog_delete*`,
`in_redirects_delete`, `in_mo_delete_*`, `in_media_delete_folder`, `in_themes_delete`; the two
rollout programs regenerated with `z.coerce.date()`), and the `content2` section of
`tools/parity_writes.ts`.

Ported (12 new paths, plus dates on 2 old ones). None deletes a stored file or calls anyone:

- Rollout dates: `rollouts.create` / `update` with `startsAt` / `endsAt` (scheduled status, the
  event end rules, theme and checkout clashes by time window, an active rollout's new end).
- Deletes: `rollouts.delete`, `blog.delete`, `blog.deleteBlog`, `redirects.delete`,
  `metaobjects.deleteEntries`, `deleteDefinition`, `deleteMetafieldDefinition`,
  `media.deleteFolder`, `automations.delete`, `marketing.campaigns.delete`,
  `marketing.emailTemplates.delete`, `themes.delete`.

Hand-backs on purpose: a date text that is not ISO (TS reads it with `Date.parse`), several
blockers on a content type delete or several clashing rollouts (TS words them in scan order), a
Growth workflow deleted by a non-owner.

Still on TS: `notifications.saveBranding` / `resetBranding` (no MJML, but both answer with the
live theme's email look: theme settings, an imported theme's Liquid logo, the shop address; no
Rust copy of `themeEmailBrand` yet), `themes.rename` / `duplicate` / `update` and the rest (they
answer with the library card, which signs preview tokens), `media.delete` (removes the file).
