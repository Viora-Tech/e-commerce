# Meta and Google catalog sync no longer gets stuck

- Live, the Meta catalog was last synced on 10 Dec although the sweep runs every 6 hours. The
  worker's logs show each sweep running only the OpenAI sync.
- Cause: the sweep adds each sync under a fixed job id. A failed job was kept for 14 days
  (`KEEP_FINISHED`), and BullMQ ignores an add whose id already exists, so one failure stopped
  that platform's syncs without any error.
- Fix (`apps/worker/src/channel-sync.ts`): a failed sweep job is removed (the failure is still
  logged and reported), and the id starts with `channel-sweep:` so jobs already stuck on live
  block nothing after the release.
- Until the release, "Sync now" in Sales channels works: it uses a new id each time.
