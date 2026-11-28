# Backup dead man's switch in the Cloudflare monitor

Branch `fix/backup-alert` (from `origin/main` 6abc7dfb4). No migration. Build #34.

## Why

From 11 to 13 Nov 2026 the nightly backup was killed for running out of memory and nobody knew.
The 14 Nov fix (`scripts/backup-alert.ts`, called from `deploy/backup-cron.sh`) runs inside the
backup container. It cannot report that container being stopped, crash-looping or never
redeployed, and its state lives in `/tmp`, so a restart resets its 26-hour clock. Whether its
email keys are set on the Dokploy `backup` app cannot be checked from here (Dokploy hides env),
and its logs show no `backup-alert:` line since 14 Nov, which is expected when nothing failed.

## What

`apps/monitor` (the `koomerce-monitor` Worker that already emails uptime and Dokploy alerts to the
owner's Gmail through Email Routing) now also checks the result in R2:

- `src/backup.ts`, pure: on the first cron tick of each hour, take the newest object under
  `postgres/daily/`. More than 26 hours old: one "Backup missing" email. A new dump after that:
  one "Backups OK again" email. A failed listing (or a missing binding) keeps the last dump seen,
  so it only alerts once that dump is a day old, never on one bad hour. State in KV
  `backup:postgres`, written only when it changes (about once a day).
- `src/index.ts`: `listBackups` and `runBackupCheck`, run from `scheduled`.
- `wrangler.jsonc`: R2 binding `BACKUPS` → bucket `koomerce-backup`. List only, about 24 Class A
  operations a day.
- Tests: `src/backup.test.ts` (14 cases, including the 12–13 Nov case and an unreadable bucket).
- Docs: developer docs `operations/backups.mdx`, "The monitor's check on the bucket".

## To go live (owner)

From `apps/monitor`: `bunx wrangler deploy`. It needs the `koomerce-backup` bucket to be in the
same Cloudflare account as the Worker; if wrangler says the bucket does not exist, that is why.
After the deploy, the first email can only come once the newest dump is over 26 hours old.
Nothing changes in Dokploy.
