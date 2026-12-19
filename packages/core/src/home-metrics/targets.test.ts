/** SOURCE OF TRUTH: analytics targets tests — WHAT: target periods, days left and progress / WHY: a wrong month end would misstate every target */
import { describe, expect, it } from 'vitest'
import {
  isRateMetric,
  monthPeriod,
  TARGET_METRIC_GROUPS,
  TARGET_METRICS,
  targetDaysLeft,
  targetProgress,
  targetStatus,
} from './targets'

const DEC = { start: '2026-12-01', end: '2026-12-31' }

describe('analytics targets', () => {
  it('reads the calendar month of a day, leap Februaries included', () => {
    expect(monthPeriod('2026-12-14')).toEqual(DEC)
    expect(monthPeriod('2028-02-03')).toEqual({ start: '2028-02-01', end: '2028-02-29' })
    expect(monthPeriod('2026-02-28')).toEqual({ start: '2026-02-01', end: '2026-02-28' })
  })

  it('counts the days left with today and the last day included', () => {
    expect(targetDaysLeft(DEC, '2026-12-01')).toBe(31)
    expect(targetDaysLeft(DEC, '2026-12-31')).toBe(1)
    expect(targetDaysLeft(DEC, '2027-01-01')).toBe(0)
    // A period that has not started yet has all its days left.
    expect(targetDaysLeft(DEC, '2026-11-20')).toBe(31)
  })

  it('reads progress as a whole percent of the target', () => {
    expect(targetProgress(42_000, 100_000)).toBe(42)
    expect(targetProgress(129_999, 100_000)).toBe(129)
    expect(targetProgress(0, 100)).toBe(0)
    expect(targetProgress(10, 0)).toBeNull()
  })

  it('paces a running total evenly through the period', () => {
    const base = { metric: 'gross' as const, target: 3100, period: DEC }
    // 10 of 31 days gone: an even pace is 1000.
    expect(targetStatus({ ...base, value: 1000, today: '2026-12-10' })).toBe('on_track')
    expect(targetStatus({ ...base, value: 999, today: '2026-12-10' })).toBe('behind')
    expect(targetStatus({ ...base, value: 3100, today: '2026-12-10' })).toBe('achieved')
    expect(targetStatus({ ...base, value: 0, today: '2026-11-30' })).toBe('scheduled')
    expect(targetStatus({ ...base, value: 3000, today: '2027-01-02' })).toBe('ended')
    expect(targetStatus({ ...base, value: 3200, today: '2027-01-02' })).toBe('achieved')
  })

  it('compares a rate as it stands and calls it achieved only once the period is over', () => {
    const base = { metric: 'conversion' as const, target: 2.5, period: DEC }
    expect(targetStatus({ ...base, value: 2.6, today: '2026-12-02' })).toBe('on_track')
    expect(targetStatus({ ...base, value: 2.4, today: '2026-12-30' })).toBe('behind')
    expect(targetStatus({ ...base, value: 2.5, today: '2027-01-01' })).toBe('achieved')
    expect(targetStatus({ ...base, value: 2.4, today: '2027-01-01' })).toBe('ended')
    expect(isRateMetric('aov')).toBe(true)
    expect(isRateMetric('orders')).toBe(false)
  })

  it('files every target metric in exactly one picker group', () => {
    const grouped = Object.values(TARGET_METRIC_GROUPS).flat()
    expect([...grouped].sort()).toEqual([...TARGET_METRICS].sort())
  })
})
