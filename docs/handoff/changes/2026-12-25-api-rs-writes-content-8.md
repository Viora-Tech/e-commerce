# api-rs content writes, round 8: held-back calls (unswept)

- Ported: `marketing.campaigns.schedule`, `marketing.campaigns.cancel`, `marketing.autopilot.approve`
  (campaign proposals needing no new discount code), `themes.publish`, `themes.thumbnail` (forget
  the picture). None calls an outside service.
- Shared helper: `kit_writes_content6::snapshot_theme` (theme version batch); content1's
  `err`, `conflict`, `autopilot_state`, `save_autopilot_state` are now `pub(super)`.
- Still TS, with reasons in apps/api-rs/docs/plan.md: saveDesign (refines), MJML, Liquid editor and
  import, custom section sanitiser, media storage, automations runNow.
- Not built or swept yet: `PW_ONLY=content8`.
