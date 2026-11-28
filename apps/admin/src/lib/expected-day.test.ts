import { describe, expect, it } from 'vitest'
import { expectedDayLabel } from './expected-day'
import { formatters } from './format'
import { formatAgo, formatPattern, formatWhen, NO_DATE } from './format-date'

const fmt = formatters('en')

// #2503 (29 Nov 2026): the order page threw "Invalid time value" on this stored value.
const BAD = '30-11-2026'

describe('order page dates from courier data', () => {
  it('reproduces the crash the old code hit', () => {
    expect(() =>
      new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(new Date(BAD)),
    ).toThrow(RangeError)
  })

  it('shows the stored day-first expected date as a day', () => {
    expect(expectedDayLabel(BAD, fmt)).toBe('30 Nov')
    expect(expectedDayLabel('2026-11-30', fmt)).toBe('30 Nov')
  })

  it('shows nothing for an expected date it cannot read', () => {
    for (const raw of [undefined, null, '', 'NA', '31-02-2026']) {
      expect(expectedDayLabel(raw, fmt)).toBeNull()
    }
  })

  it('never throws on an unreadable date anywhere in the formatters', () => {
    expect(formatPattern(BAD, { day: 'numeric', month: 'short' })).toBe(NO_DATE)
    expect(fmt.pattern('', { day: 'numeric', month: 'short' })).toBe(NO_DATE)
    expect(fmt.date(BAD)).toBe(NO_DATE)
    expect(fmt.dateTime(BAD)).toBe(NO_DATE)
    expect(fmt.day(BAD)).toBe(NO_DATE)
    expect(formatWhen(BAD)).toBe(NO_DATE)
    expect(formatAgo(BAD)).toBe(NO_DATE)
  })
})
