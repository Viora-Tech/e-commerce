# api-rs: content writes, round 1 (25 Dec)

Branch `rust-move`. New file `apps/api-rs/src/procs/kit_writes_content1.rs`, guards in
`kit_routes_writes.rs`, 18 Zod input programs (`src/procs/zod/in_media_*`, `in_rollouts_*`,
`in_campaigns_*`, `in_email_templates_update`, `in_autopilot_*`, `in_automations_*`), the
built-in workflow templates as `consts/automation_templates.json` (`tools/consts.ts`), and the
`content` section of `tools/parity_writes.ts`.

Ported (21), none of them sends a message, calls an outside service or touches a stored file:

- Files: `media.createFolder`, `renameFolder`, `moveToFolder`, `update` (alt text, name),
  `setPoster`.
- Rollouts: `rollouts.create`, `update` (no dates), `archive`, and `startNow`, `pause`, `resume`
  for A/B tests (they change nothing on the store); `pause` also for an event with nothing applied.
- Growth: `marketing.campaigns.create`, `update`, `duplicate` (no visual design),
  `marketing.emailTemplates.update` (rename only), `marketing.autopilot.saveSettings`,
  `marketing.autopilot.dismiss`.
- Automations app: `automations.create` (template or trigger), `update`, `restoreVersion`,
  `duplicate`.

Hand-backs on purpose: rollout dates (`z.coerce.date`), catalog changes, a discount two other
rollouts hold (TS names whichever its unordered scan finds first), starting / resuming a rollout
for everyone (applies the theme, branding and discounts); any campaign or template design (MJML
compile); media errors core throws as `CommerceError` (TS answers 500); a Growth workflow edited
by a non-owner (TS checks the extra marketing grant).

Not ported (stay on TS): every delete, `themes.*` writes left after group B (signed preview tokens,
template sanitising, screenshot queues), `notifications.saveDesign`/`saveBranding`/
`resetBranding`, Growth automations (`marketing.automations.*`, engine publish), campaign
schedule/cancel/testSend, autopilot plan/approve, `automations.publish`/`setStatus`/`runNow`,
`marketing.emailTemplates.create` (design always compiled), `marketing.dismissRecommendation`
(answer is the unported recommendations read).

Sweep `PW_ONLY=content`: 92/92, answers 72/72, DB diff 92/92, every table the same at the end.
