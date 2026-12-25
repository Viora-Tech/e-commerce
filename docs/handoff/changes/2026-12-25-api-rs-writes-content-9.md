# api-rs content writes, round 9: storage, design refines, runNow (unswept)

- Storage in Rust (`apps/api-rs/src/procs/storage.rs`): store settings + env defaults, decryption,
  R2/S3/local providers, SigV4 presigned PUT and signed HEAD/DELETE/PUT. `S3_ENDPOINT_OVERRIDE`
  (also one env-only line in `packages/storage-s3-compat/src/client.ts`) points both sides at the
  fake S3 in `apps/api-rs/tools/fake_s3.ts`; never a real bucket.
- Ported: `media.presign`, `media.confirm`, `media.delete`, `themes.thumbnail` with a picture,
  `themes.webPerformance`, `notifications.saveDesign`, `automations.runNow`.
- zparse: refines `designable_email`, `safe_image`, `safe_link`, `email_design`; every automation
  piece's config schema in `zod/c9_piece_configs.json`.
- Shared changes: `bull_writer` gained after-commit jobs (`after_commit`, `run_with_after_commit`,
  `flush_after_commit`), wired into main.rs `run`; content8's `themes_thumbnail` calls the upload.
- Still TS: `media.replaceFromUrl` (safe-fetch), `marketing.autopilot.plan` (detached AI writer),
  MJML, Liquid, sanitiser. Reasons in apps/api-rs/docs/plan.md.
- Not built or swept yet: `PW_ONLY=content9`.
