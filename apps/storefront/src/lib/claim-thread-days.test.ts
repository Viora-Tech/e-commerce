import { describe, expect, it } from 'vitest'
import { groupByDay, timeOfDay } from './claim-thread-days'

const TZ = 'Asia/Kolkata'
const words = { today: 'Today', yesterday: 'Yesterday' }
const now = new Date('2026-12-23T10:00:00+05:30')
const at = (iso: string) => ({ at: new Date(iso) })

describe('groupByDay', () => {
  it('splits by the store day and names Today, Yesterday and older days', () => {
    const days = groupByDay(
      [
        at('2025-12-30T09:00:00+05:30'),
        at('2026-12-14T10:12:00+05:30'),
        at('2026-12-14T23:50:00+05:30'),
        at('2026-12-22T08:00:00+05:30'),
        at('2026-12-23T00:10:00+05:30'),
      ],
      TZ,
      now,
      words,
    )
    expect(days.map((d) => [d.label, d.entries.length])).toEqual([
      ['30 Dec 2025', 1],
      ['14 Dec', 2],
      ['Yesterday', 1],
      ['Today', 1],
    ])
  })

  it('uses the store zone, not UTC: 23 Dec 00:10 IST is still 22 Dec in UTC', () => {
    const [day] = groupByDay([at('2026-12-22T18:40:00Z')], TZ, now, words)
    expect(day?.label).toBe('Today')
  })

  it('skips an unreadable date instead of throwing', () => {
    expect(groupByDay([{ at: new Date('nope') }], TZ, now, words)).toEqual([])
  })
})

describe('timeOfDay', () => {
  it('reads like 10:12 am', () => {
    expect(timeOfDay(new Date('2026-12-14T10:12:00+05:30'), TZ)).toMatch(/^10:12\s?am$/i)
  })
})
