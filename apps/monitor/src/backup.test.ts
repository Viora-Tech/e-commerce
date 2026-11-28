import { describe, expect, it } from 'vitest'
import {
  type BackupState,
  backupEmail,
  freshBackupState,
  hoursSince,
  isBackupCheckTick,
  newestBackup,
  nextBackupState,
  STALE_HOURS,
  sameBackupState,
} from './backup'

/** Hours after the nightly run of 27 Nov 2026, 21:04 UTC. */
const at = (hours: number) => new Date(Date.UTC(2026, 10, 27, 21, 4) + hours * 3_600_000)
const iso = (hours: number) => at(hours).toISOString()
const dump = (hours: number) => ({
  key: `postgres/daily/${iso(hours).slice(0, 19).replaceAll(':', '-')}Z.dump.gz`,
  uploaded: at(hours),
})
const listed = (...hours: number[]) => ({
  ok: true as const,
  newest: newestBackup(hours.map(dump)),
})
const failed = { ok: false as const, error: 'R2 said 500' }
const ist = (s: string) => `IST(${s})`

/** State after the monitor has seen last night's backup. */
const seen = (): BackupState =>
  nextBackupState(freshBackupState(iso(-48)), listed(-24, 0), iso(1)).state

describe('newestBackup', () => {
  it('picks the latest upload, whatever the listing order', () => {
    expect(newestBackup([dump(-24), dump(0), dump(-48)])?.uploaded).toEqual(at(0))
  })

  it('is null for an empty bucket', () => {
    expect(newestBackup([])).toBeNull()
  })
})

describe('nextBackupState', () => {
  it('says nothing while a backup lands every night', () => {
    let state = seen()
    for (const h of [2, 10, 23, 25]) {
      const step = nextBackupState(state, listed(-24, 0), iso(h))
      expect(step.event).toBeNull()
      state = step.state
    }
    const nextNight = nextBackupState(state, listed(0, 24), iso(25))
    expect(nextNight.event).toBeNull()
    expect(nextNight.state.newestAt).toBe(iso(24))
  })

  it('emails once when no new backup lands for 26 hours (the 12-13 Nov case)', () => {
    let state = seen()
    const events: Array<string | null> = []
    for (let h = 2; h <= 60; h++) {
      const step = nextBackupState(state, listed(-24, 0), iso(h))
      events.push(step.event)
      state = step.state
    }
    expect(events.filter((e) => e === 'stale')).toHaveLength(1)
    expect(events[STALE_HOURS - 2]).toBe('stale')
    expect(state.stale).toBe(true)
  })

  it('emails once more when a new backup arrives', () => {
    const stale = nextBackupState(seen(), listed(0), iso(30)).state
    const back = nextBackupState(stale, listed(0, 31), iso(32))
    expect(back.event).toBe('fresh')
    expect(back.state).toMatchObject({ stale: false, newestAt: iso(31) })
    expect(nextBackupState(back.state, listed(0, 31), iso(33)).event).toBeNull()
  })

  it('does not alert on one failed listing, and keeps the newest backup it saw', () => {
    const step = nextBackupState(seen(), failed, iso(3))
    expect(step.event).toBeNull()
    expect(step.state).toMatchObject({ newestAt: iso(0), detail: 'R2 said 500' })
  })

  it('reports an unreadable bucket once the last backup it saw is a day old', () => {
    let state = seen()
    let event: string | null = null
    for (let h = 2; h <= STALE_HOURS && event === null; h++) {
      const step = nextBackupState(state, failed, iso(h))
      event = step.event
      state = step.state
    }
    expect(event).toBe('stale')
    expect(state.detail).toBe('R2 said 500')
  })

  it('counts from when it started watching when the bucket never had a backup', () => {
    const start = freshBackupState(iso(0))
    expect(nextBackupState(start, listed(), iso(STALE_HOURS - 1)).event).toBeNull()
    expect(nextBackupState(start, listed(), iso(STALE_HOURS)).event).toBe('stale')
  })

  it('ignores an older object than the one already seen', () => {
    const step = nextBackupState(seen(), listed(-24), iso(2))
    expect(step.state.newestAt).toBe(iso(0))
  })

  it('writes nothing to KV while nothing changes', () => {
    const state = seen()
    expect(sameBackupState(state, nextBackupState(state, listed(-24, 0), iso(5)).state)).toBe(true)
    expect(sameBackupState(state, nextBackupState(state, failed, iso(5)).state)).toBe(false)
  })
})

describe('isBackupCheckTick', () => {
  it('runs on the first 5-minute tick of each hour only', () => {
    expect(isBackupCheckTick(Date.UTC(2026, 10, 28, 9, 0))).toBe(true)
    expect(isBackupCheckTick(Date.UTC(2026, 10, 28, 9, 0, 3))).toBe(true)
    expect(isBackupCheckTick(Date.UTC(2026, 10, 28, 9, 5))).toBe(false)
    expect(isBackupCheckTick(Date.UTC(2026, 10, 28, 9, 55))).toBe(false)
  })
})

describe('backupEmail', () => {
  it('names the newest backup, its age and where to look', () => {
    const state = nextBackupState(seen(), failed, iso(30)).state
    const { subject, text } = backupEmail('stale', state, iso(30), 'koomerce-backup', ist)
    expect(subject).toMatch(/^Backup missing/)
    expect(text).toContain(dump(0).key)
    expect(text).toContain(`${hoursSince(iso(0), iso(30))} hours ago`)
    expect(text).toContain('could not read the bucket: R2 said 500')
    expect(text).toContain('Dokploy')
  })

  it('says when no backup was ever seen', () => {
    const state = nextBackupState(freshBackupState(iso(0)), listed(), iso(30)).state
    const { text } = backupEmail('stale', state, iso(30), 'koomerce-backup', ist)
    expect(text).toContain('none seen since the monitor started watching')
    expect(text).not.toContain('could not read')
  })

  it('confirms the new backup when it is fresh again', () => {
    const state = nextBackupState(seen(), listed(31), iso(32)).state
    const { subject, text } = backupEmail('fresh', state, iso(32), 'koomerce-backup', ist)
    expect(subject).toMatch(/^Backups OK again/)
    expect(text).toContain(dump(31).key)
    expect(text).toContain(`IST(${iso(31)})`)
  })
})
