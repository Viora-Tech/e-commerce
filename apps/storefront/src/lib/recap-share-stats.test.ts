import type { RecapStory } from '@commerce/core/recap'
import { describe, expect, it } from 'vitest'
import { recapContent } from '@/data/recap'
import { cardOrderDays, pickShareStats, shareStatOptions } from './recap-share-stats'

const story: RecapStory = {
  kind: 'full',
  year: 2026,
  firstName: 'Arjun',
  orders: 6,
  items: 9,
  gift: null,
  codeEndsOn: '2027-01-31',
  code: null,
  badges: { brand: 'Pulsar', bucket: 'night' },
  slides: [
    {
      id: 'orders',
      orders: 6,
      items: 9,
      months: [0, 0, 1, 0, 1, 0, 0, 2, 0, 1, 1, 0],
      busiestMonth: 7,
    },
    { id: 'hour', hour: 23, bucket: 'night', hours: [] },
    { id: 'rank', topPercent: 5 },
  ],
}

describe('share card stats', () => {
  it('offers only what the story has, never money', () => {
    const keys = shareStatOptions(story, recapContent).map((s) => `${s.key}:${s.value}`)
    expect(keys).toEqual([
      'rank:Top 5%',
      'brand:Pulsar',
      'hour:11 PM',
      'orders:6',
      'items:9',
      'month:Aug',
    ])
  })

  it('keeps the chosen ones, at most three, and falls back to the first three', () => {
    const options = shareStatOptions(
      { ...story, slides: [], badges: { brand: null, bucket: null } },
      recapContent,
    )
    expect(options.map((o) => o.key)).toEqual(['orders', 'items'])
    const all = shareStatOptions(story, recapContent)
    expect(pickShareStats(all, 'items,month,orders,rank').map((s) => s.key)).toEqual([
      'rank',
      'orders',
      'items',
    ])
    expect(pickShareStats(all, 'nope').map((s) => s.key)).toEqual(['rank', 'brand', 'hour'])
    expect(pickShareStats(all, null)).toHaveLength(3)
  })

  it('rings the intro order days, or the one order day of a one-order story', () => {
    expect(cardOrderDays(story)).toEqual({ orderDays: [], daysInYear: 365 })
    const intro = { id: 'intro' as const, image: null, orderDays: [3, 9], daysInYear: 365 }
    expect(cardOrderDays({ ...story, slides: [intro] }).orderDays).toEqual([3, 9])
    const pick = {
      id: 'pick' as const,
      orderedOn: '2026-08-12',
      deliveredInDays: 3,
      title: 'Pad',
      variantTitle: null,
      vendor: null,
      image: null,
      units: 1,
      firstOn: '2026-08-12',
    }
    expect(cardOrderDays({ ...story, kind: 'one', slides: [pick] }).orderDays).toEqual([223])
  })
})
