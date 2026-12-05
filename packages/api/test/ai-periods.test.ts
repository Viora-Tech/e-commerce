import { describe, expect, it } from 'vitest'
import { resolvePeriod, spanText } from '../src/services/ai/periods'

const TZ = 'Asia/Kolkata'
// Friday 31 Oct 2026, 10:00 in India.
const NOW = new Date('2026-10-31T04:30:00Z')
const ist = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16)

describe('AI periods (#103)', () => {
  it('this month starts on the 1st in the store time zone and runs to now', () => {
    const p = resolvePeriod({ period: 'this_month', days: 30 }, NOW, TZ)
    expect(ist(p.from)).toBe('2026-10-01T00:00')
    expect(p.to).toEqual(NOW)
    expect(p.label).toContain('this month')
  })

  it('last month is the whole calendar month', () => {
    const p = resolvePeriod({ period: 'last_month', days: 30 }, NOW, TZ)
    expect(ist(p.from)).toBe('2026-09-01T00:00')
    expect(ist(p.to)).toBe('2026-10-01T00:00')
  })

  it('weeks start on Monday', () => {
    const p = resolvePeriod({ period: 'this_week', days: 7 }, NOW, TZ)
    expect(ist(p.from)).toBe('2026-10-26T00:00')
    const last = resolvePeriod({ period: 'last_week', days: 7 }, NOW, TZ)
    expect(ist(last.from)).toBe('2026-10-19T00:00')
    expect(ist(last.to)).toBe('2026-10-26T00:00')
  })

  it('a custom range includes its last day and the window before is as long', () => {
    const p = resolvePeriod(
      { period: 'custom', days: 7, from: '2026-10-10', to: '2026-10-12' },
      NOW,
      TZ,
    )
    expect(ist(p.from)).toBe('2026-10-10T00:00')
    expect(ist(p.to)).toBe('2026-10-13T00:00')
    expect(ist(p.prevFrom)).toBe('2026-10-07T00:00')
  })

  it('N days keeps working as before', () => {
    const p = resolvePeriod({ period: 'days', days: 7 }, NOW, TZ)
    expect(ist(p.from)).toBe('2026-10-25T00:00')
    expect(p.label).toContain('last 7 days')
  })

  it('a week so far is compared with the same days of last week, up to the same time', () => {
    const p = resolvePeriod({ period: 'this_week', days: 7 }, NOW, TZ)
    expect(ist(p.prevFrom)).toBe('2026-10-19T00:00')
    expect(ist(p.prevTo)).toBe('2026-10-24T10:00')
    expect(p.running).toBe(true)
    expect(p.label).toBe('this week so far (26–31 Oct)')
    expect(p.prevLabel).toBe('the same days last week (19–24 Oct)')
  })

  it('today is compared with yesterday up to the same time', () => {
    const p = resolvePeriod({ period: 'today', days: 1 }, NOW, TZ)
    expect(ist(p.prevFrom)).toBe('2026-10-30T00:00')
    expect(ist(p.prevTo)).toBe('2026-10-30T10:00')
    expect(p.prevLabel).toContain('yesterday up to the same time')
  })

  it('this month so far is compared with the same days of last month', () => {
    const p = resolvePeriod({ period: 'this_month', days: 30 }, NOW, TZ)
    expect(ist(p.prevFrom)).toBe('2026-09-01T00:00')
    // 31 Oct: September has only 30 days, so it is all of September.
    expect(ist(p.prevTo)).toBe('2026-10-01T00:00')
    // 5 Dec 10:00: the same days of November, not the 30 days before.
    const dec = resolvePeriod(
      { period: 'this_month', days: 30 },
      new Date('2026-12-05T04:30:00Z'),
      TZ,
    )
    expect(ist(dec.prevFrom)).toBe('2026-11-01T00:00')
    expect(ist(dec.prevTo)).toBe('2026-11-05T10:00')
    expect(dec.prevLabel).toBe('the same days last month (1–5 Nov)')
  })

  it('the same days never run past the end of a shorter month', () => {
    // 31 Mar 2026, 10:00 IST: February has 28 days.
    const p = resolvePeriod(
      { period: 'this_month', days: 30 },
      new Date('2026-03-31T04:30:00Z'),
      TZ,
    )
    expect(ist(p.prevTo)).toBe('2026-03-01T00:00')
  })

  it('a finished month is compared with the whole month before, not 30 days', () => {
    const p = resolvePeriod({ period: 'last_month', days: 30 }, NOW, TZ)
    expect(ist(p.prevFrom)).toBe('2026-08-01T00:00')
    expect(ist(p.prevTo)).toBe('2026-09-01T00:00')
    expect(p.running).toBe(false)
    expect(p.label).toMatch(/^last month \(1–30 Sept?\)$/)
    expect(p.prevLabel).toContain('the month before')
  })

  it('last week is compared with the week before', () => {
    const p = resolvePeriod({ period: 'last_week', days: 7 }, NOW, TZ)
    expect(ist(p.prevFrom)).toBe('2026-10-12T00:00')
    expect(ist(p.prevTo)).toBe('2026-10-19T00:00')
  })

  it('rates can default to last month', async () => {
    const { z } = await import('zod')
    const { periodInput } = await import('../src/services/ai/periods')
    expect(z.object(periodInput(30, 'last_month')).parse({}).period).toBe('last_month')
    expect(z.object(periodInput(7)).parse({}).period).toBe('days')
  })

  it('dates read like "5 Dec", "1–30 Nov" and "28 Nov – 5 Dec"', () => {
    const at = (s: string) => new Date(`${s}T00:00:00+05:30`)
    const now = at('2026-12-05')
    expect(spanText(at('2026-12-05'), at('2026-12-06'), TZ, now)).toBe('5 Dec')
    expect(spanText(at('2026-11-01'), at('2026-12-01'), TZ, now)).toBe('1–30 Nov')
    expect(spanText(at('2026-11-28'), at('2026-12-06'), TZ, now)).toBe('28 Nov – 5 Dec')
    expect(spanText(at('2025-11-01'), at('2025-12-01'), TZ, now)).toBe('1–30 Nov 2025')
  })
})
