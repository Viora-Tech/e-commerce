/**
 * The dead man's switch for the nightly database backup. Once an hour the monitor lists the
 * daily backups in the R2 bucket and emails when the newest one is more than `STALE_HOURS` old,
 * then once more when a new one lands.
 *
 * It looks at the bucket, not at the backup service, so it catches every way a backup can go
 * missing: the dump killed for memory (12–13 Nov 2026), the container stopped or crash-looping,
 * a wrong backup hour, or R2 refusing the upload. The backup service's own alert
 * (scripts/backup-alert.ts) runs inside the same container, so it cannot report that container
 * being gone; this one runs on Cloudflare.
 */

/** Where `scripts/backup-db.ts` writes the nightly Postgres dumps. */
export const BACKUP_PREFIX = 'postgres/daily/'
/** The backup runs once a day; 26 hours leaves room for a late or retried run. */
export const STALE_HOURS = 26

export type BackupObject = { key: string; uploaded: Date }

/** What the last hourly check saw. Stored in KV, written only when it changes. */
export type BackupState = {
  /** When the monitor first looked; stands in for the newest backup until one is seen. */
  watchingSince: string
  /** The newest daily backup seen so far, and when it was uploaded. */
  newestKey: string | null
  newestAt: string | null
  /** A "no backup" email went out and no new backup has landed since. */
  stale: boolean
  /** Why the last listing failed; blank when it worked. */
  detail: string
}

export const freshBackupState = (now: string): BackupState => ({
  watchingSince: now,
  newestKey: null,
  newestAt: null,
  stale: false,
  detail: '',
})

export const sameBackupState = (a: BackupState, b: BackupState) =>
  a.watchingSince === b.watchingSince &&
  a.newestKey === b.newestKey &&
  a.newestAt === b.newestAt &&
  a.stale === b.stale &&
  a.detail === b.detail

/** The cron fires every 5 minutes; the backup check runs on the first tick of each hour. */
export const isBackupCheckTick = (scheduledTime: number) =>
  new Date(scheduledTime).getUTCMinutes() < 5

/** The most recently uploaded object, or null for an empty listing. */
export function newestBackup(objects: BackupObject[]): BackupObject | null {
  let newest: BackupObject | null = null
  for (const o of objects) {
    if (!newest || o.uploaded.getTime() > newest.uploaded.getTime()) newest = o
  }
  return newest
}

export type BackupListing = { ok: true; newest: BackupObject | null } | { ok: false; error: string }

/** Hours since a time, rounded down. */
export const hoursSince = (iso: string, now: string) =>
  Math.floor((Date.parse(now) - Date.parse(iso)) / 3_600_000)

/**
 * One hourly check. A failed listing keeps the newest backup seen before, so a bucket the
 * monitor cannot read is reported once that backup is over a day old, never on one bad hour.
 */
export function nextBackupState(
  prev: BackupState,
  listing: BackupListing,
  now: string,
  staleHours = STALE_HOURS,
): { state: BackupState; event: 'stale' | 'fresh' | null } {
  const seen = listing.ok ? listing.newest : null
  const newerSeen =
    seen !== null && (prev.newestAt === null || seen.uploaded.getTime() > Date.parse(prev.newestAt))
  const base: BackupState = {
    ...prev,
    newestKey: newerSeen ? seen.key : prev.newestKey,
    newestAt: newerSeen ? seen.uploaded.toISOString() : prev.newestAt,
    detail: listing.ok ? '' : listing.error,
  }
  const reference = base.newestAt ?? base.watchingSince
  const isStale = Date.parse(now) - Date.parse(reference) >= staleHours * 3_600_000
  if (isStale && !prev.stale) return { state: { ...base, stale: true }, event: 'stale' }
  if (!isStale && prev.stale) return { state: { ...base, stale: false }, event: 'fresh' }
  return { state: base, event: null }
}

/** The two emails. `ist` formats an ISO time for India. */
export function backupEmail(
  event: 'stale' | 'fresh',
  state: BackupState,
  now: string,
  bucket: string,
  ist: (iso: string) => string,
): { subject: string; text: string } {
  if (event === 'fresh') {
    return {
      subject: 'Backups OK again: a new nightly database backup arrived',
      text: [
        `A new database backup is in R2 bucket ${bucket}:`,
        `${state.newestKey ?? '-'}\nUploaded: ${state.newestAt ? `${ist(state.newestAt)} IST` : '-'}`,
        'Nothing else to do.',
      ].join('\n\n'),
    }
  }
  const newest = state.newestAt
    ? `${state.newestKey}\nUploaded: ${ist(state.newestAt)} IST (${hoursSince(state.newestAt, now)} hours ago)`
    : `none seen since the monitor started watching (${ist(state.watchingSince)} IST)`
  return {
    subject: 'Backup missing: no nightly database backup for over a day',
    text: [
      `No new database backup has reached R2 bucket ${bucket} (${BACKUP_PREFIX}) for more than ${STALE_HOURS} hours.`,
      `Newest backup: ${newest}`,
      state.detail ? `The monitor could not read the bucket: ${state.detail}` : '',
      'Check the "backup" app in Dokploy: is it running, and do its logs end with "wrote postgres/daily/… to R2"? "Killed" means it ran out of memory.',
      'You get one more email when a new backup arrives.',
    ]
      .filter(Boolean)
      .join('\n\n'),
  }
}
