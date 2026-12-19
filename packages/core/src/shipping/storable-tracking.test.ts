/** SOURCE OF TRUTH: storable tracking tests — WHAT: a courier's raw dates cleaned before they are stored / WHY: a day-first date once took down the order page */
import { describe, expect, it } from 'vitest'
import { storableTracking } from './apply-tracking'

// The shape stored on #2503's shipment before 28 Nov 2026 (events kept to the fields read here).
const stored = {
  waybill: '90751526482',
  status: 'in_transit' as const,
  expectedDate: '30-11-2026',
  events: [
    { at: '2026-11-28T12:40:00.000Z', status: 'in_transit' as const, description: 'In transit' },
  ],
}

describe('storableTracking', () => {
  it('turns the raw day-first expected date into YYYY-MM-DD', () => {
    expect(storableTracking(stored).expectedDate).toBe('2026-11-30')
  })

  it('drops an expected date and event times that are not dates, never stores them', () => {
    const t = storableTracking({
      ...stored,
      expectedDate: 'NA',
      events: [
        ...stored.events,
        { at: '', status: 'in_transit', description: 'blank time' },
        { at: '30-11-2026 10:00', status: 'in_transit', description: 'raw courier time' },
      ],
    })
    expect('expectedDate' in t).toBe(false)
    expect(t.events.map((e) => e.description)).toEqual(['In transit'])
  })

  it('leaves good tracking as it is', () => {
    const good = { ...stored, expectedDate: '2026-11-30' }
    expect(storableTracking(good)).toEqual(good)
  })
})
