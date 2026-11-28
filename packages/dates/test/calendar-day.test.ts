import { describe, expect, it } from 'vitest'
import { calendarDayOf, isValidDate } from '../src/index'

// #2503 (29 Nov 2026): shipment.tracking.expectedDate held RapidShyp's raw "30-11-2026".
describe('calendarDayOf', () => {
  it('reads the stored day-first value that crashed the order page', () => {
    expect(isValidDate(new Date('30-11-2026'))).toBe(false)
    expect(calendarDayOf('30-11-2026')).toBe('2026-11-30')
  })

  it('keeps a YYYY-MM-DD day and drops a time after it', () => {
    expect(calendarDayOf('2026-11-30')).toBe('2026-11-30')
    expect(calendarDayOf('2026-11-30 00:00:00')).toBe('2026-11-30')
    expect(calendarDayOf('01/12/2026')).toBe('2026-12-01')
  })

  it("reads an instant with its own zone as the store's day", () => {
    // 30 Nov 20:00 UTC is 1 Dec 01:30 in India.
    expect(calendarDayOf('2026-11-30T20:00:00.000Z')).toBe('2026-12-01')
    expect(calendarDayOf(new Date('2026-11-30T20:00:00.000Z'))).toBe('2026-12-01')
  })

  it('is null for anything that is not a real day', () => {
    for (const raw of [
      '',
      '  ',
      'NA',
      '31-02-2026',
      '2026-13-01',
      'tomorrow',
      null,
      undefined,
      5,
    ]) {
      expect(calendarDayOf(raw)).toBeNull()
    }
    expect(calendarDayOf(new Date('nope'))).toBeNull()
  })
})
