import { expect, it } from 'vitest'
import { feedShipDay } from './catalog'

// A Sunday.
const now = new Date('2026-12-20T10:00:00Z')
const days = (shipsInDays: number, at = now) => feedShipDay({ shipDate: null, shipsInDays }, at)

it('sends the shop’s own date as it is, midnight in India', () => {
  const shipDate = new Date('2027-01-31T00:00:00+05:30')
  expect(feedShipDay({ shipDate, shipsInDays: 5 }, now)).toBe('2027-01-30T18:30:00.000Z')
})

it('rounds "ships in N days" up to a Monday, so it changes once a week', () => {
  expect(days(1)).toBe('2026-12-21T00:00:00.000Z')
  expect(days(2)).toBe('2026-12-28T00:00:00.000Z')
  expect(days(8)).toBe('2026-12-28T00:00:00.000Z')
  expect(days(2, new Date('2026-12-25T10:00:00Z'))).toBe('2026-12-28T00:00:00.000Z')
})

it('sends no date when there is none, it has passed, or it is over a year away', () => {
  const on = (iso: string) => feedShipDay({ shipDate: new Date(iso), shipsInDays: null }, now)
  expect(feedShipDay({ shipDate: null, shipsInDays: null }, now)).toBeUndefined()
  expect(on('2026-12-19T00:00:00Z')).toBeUndefined()
  expect(on('2028-01-01T00:00:00Z')).toBeUndefined()
})
