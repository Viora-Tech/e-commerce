# api-rs content writes, round 10 (unswept)

- New `apps/api-rs/docs/remaining.md`: every admin procedure still answered only by TS
  (572 of 1,357 after this round), grouped by area.
- `apps/api-rs/src/procs/kit_writes_content10.rs`: `marketing.autopilot.plan` (AI writer on
  ai_client.rs), `media.replaceFromUrl` (safe_send + storage), `themes.list`, `themes.shareToken`,
  `media.usedIn`, `shortLinks.create/update/delete`. Ported but not routed (TS logs these reads as
  changes): `media.folders`, `media.posterFor`, `notifications.emailSuppressions`.
- `apps/api-rs/tools/fake_ai.ts` (the AI Gateway fake) answers campaign copy too; `PW_ONLY=content10` points both sides at
  it (and at the fake S3) and compares the model requests.
- Only `cargo check` so far; the content10 sweep has not run.
- Left alone (owner's decision): MJML, the Liquid editor/import, the HTML sanitiser.
