# Meta and Google catalog sync no longer gets stuck

- Live, the Meta catalog was last synced on 10 Dec although the sweep runs every 6 hours. The
  worker's logs show each sweep running only the OpenAI sync.
- Cause: the sweep adds each sync under a fixed job id. A failed job was kept for 14 days
  (`KEEP_FINISHED`), and BullMQ ignores an add whose id already exists, so one failure stopped
  that platform's syncs without any error.
- Fix (`apps/worker/src/channel-sync.ts`): a failed sweep job is removed (the failure is still
  logged and reported), and the id starts with `channel-sweep:` so jobs already stuck on live
  block nothing after the release.
- A second cause on live, found with "Sync now": the worker service has no `META_APP_ID` or
  `META_APP_SECRET` ("Facebook connections are not set up."); only storefront and admin do since
  the server move. `META_WEBHOOK_VERIFY_TOKEN`, `SHOPIFY_APP_CLIENT_SECRET`,
  `MERCHANT_GOOGLE_CLIENT_ID/SECRET`, `R2_*` and `SENTRY_DSN` are missing from it too. The worker
  receives Meta's webhooks and sends social posts, so those need the settings as well.
