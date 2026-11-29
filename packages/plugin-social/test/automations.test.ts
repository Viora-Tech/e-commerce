import { describe, expect, it } from 'vitest'
import {
  AutomationInputSchema,
  automationAccounts,
  newProductDueAt,
  newProductSkipReason,
  planRoutineDay,
  postedRecently,
  postsPerDayFor,
  routinePostsPerWeek,
} from '../src/automation-rules'
import { bestSlots, localDay, pickMinutes, slotsInWindow, zonedInstant } from '../src/best-time'
import { mergeCaptions, parseCaptionStyle, templateCaption } from '../src/caption-template'
import { networkBlocker, sendableMedia } from '../src/connectors'
import { composeCaption, INSTAGRAM_LINK_LINE } from '../src/limits'
import { postStatusFrom } from '../src/rollup'

const IST = 'Asia/Kolkata'
const DAY = 24 * 60 * 60_000
/** 10:00 IST on Tuesday 1 December 2026 (04:30 UTC). */
const tue10 = new Date('2026-12-01T04:30:00Z')
const seq = (...values: number[]) => {
  let i = 0
  return () => values[i++ % values.length] as number
}

describe('networks (connectors)', () => {
  const image = [{ kind: 'image' as const }]
  const video = [{ kind: 'video' as const }]
  it('Instagram and Facebook take pictures now', () => {
    expect(networkBlocker('instagram', image)).toBeNull()
    expect(networkBlocker('facebook', [{}])).toBeNull()
  })
  it('X posts (free: the merchant taps Post on X); YouTube is not connected yet', () => {
    expect(networkBlocker('x', image)).toBeNull()
    expect(networkBlocker('youtube', video)).toBe('network_not_ready')
  })
  it('a video-only post waits for Reels', () => {
    expect(networkBlocker('instagram', video)).toBe('video_later')
    expect(sendableMedia('instagram', [...video, ...image])).toEqual(image)
  })
  it('links: Instagram gets "link in bio", Facebook the link', () => {
    const base = { caption: 'Hi', hashtags: [], linkUrl: 'https://s.in/p' }
    expect(composeCaption({ ...base, network: 'instagram' })).toBe(`Hi\n\n${INSTAGRAM_LINK_LINE}`)
    expect(composeCaption({ ...base, network: 'facebook' })).toBe('Hi\n\nhttps://s.in/p')
    expect(composeCaption({ ...base, network: 'x', hashtags: ['a', 'b', 'c'] })).toBe(
      'Hi\n\nhttps://s.in/p\n\n#a #b',
    )
  })
})

describe('automationAccounts', () => {
  const accounts = [
    { id: 'ig', network: 'instagram' as const, status: 'connected' },
    { id: 'fb', network: 'facebook' as const, status: 'connected' },
    { id: 'old', network: 'instagram' as const, status: 'needs_reconnect' },
    { id: 'x1', network: 'x' as const, status: 'connected' },
  ]
  const media = [{ kind: 'image' as const }]
  it('uses the picked accounts that are still connected', () => {
    const got = automationAccounts({ accountIds: ['ig', 'old'], networks: [] }, accounts, media)
    expect(got.map((a) => a.id)).toEqual(['ig'])
  })
  it('with no accounts picked, every connected account of the chosen networks', () => {
    const got = automationAccounts(
      { accountIds: [], networks: ['instagram', 'facebook'] },
      accounts,
      media,
    )
    expect(got.map((a) => a.id)).toEqual(['ig', 'fb'])
  })
  it('nothing picked: nothing posted; a picked X account posts (free, Post on X)', () => {
    expect(automationAccounts({ accountIds: [], networks: [] }, accounts, media)).toEqual([])
    expect(
      automationAccounts({ accountIds: ['x1'], networks: [] }, accounts, media).map((a) => a.id),
    ).toEqual(['x1'])
  })
})

describe('new-product automation', () => {
  const base = {
    unpostable: null,
    lastPostedAt: null,
    noRepeatDays: 30,
    postedToday: 0,
    dailyCap: 5,
    accounts: 1,
    now: tue10,
  }
  it('posts a live product with a picture', () => {
    expect(newProductSkipReason(base)).toBeNull()
  })
  it('never posts sold out or picture-less products', () => {
    expect(newProductSkipReason({ ...base, unpostable: 'sold_out' })).toBe('sold_out')
    expect(newProductSkipReason({ ...base, unpostable: 'no_image' })).toBe('no_image')
  })
  it('never reposts within noRepeatDays (default 30), and 0 turns it off', () => {
    const tenDaysAgo = new Date(tue10.getTime() - 10 * DAY)
    expect(newProductSkipReason({ ...base, lastPostedAt: tenDaysAgo })).toBe('reposted_recently')
    expect(postedRecently(new Date(tue10.getTime() - 31 * DAY), 30, tue10)).toBe(false)
    expect(postedRecently(tenDaysAgo, 0, tue10)).toBe(false)
  })
  it('stops at the daily cap and without accounts', () => {
    expect(newProductSkipReason({ ...base, postedToday: 5 })).toBe('daily_cap')
    expect(newProductSkipReason({ ...base, accounts: 0 })).toBe('account_removed')
  })
  it('waits the delay, inside the window', () => {
    const win = { from: '11:00', to: '21:00' }
    // 10:00 + 30 min is before the window: 11:00 IST the same day.
    expect(newProductDueAt(tue10, 30, win, IST).toISOString()).toBe('2026-12-01T05:30:00.000Z')
    // 13:00 IST + 30 min is inside.
    const one = new Date('2026-12-01T07:30:00Z')
    expect(newProductDueAt(one, 30, win, IST).toISOString()).toBe('2026-12-01T08:00:00.000Z')
    // 20:45 IST + 30 min is past the window: 11:00 IST the next day.
    const late = new Date('2026-12-01T15:15:00Z')
    expect(newProductDueAt(late, 30, win, IST).toISOString()).toBe('2026-12-02T05:30:00.000Z')
  })
  it('defaults: 5 a day for new products, the routine at most 3', () => {
    expect(postsPerDayFor('new_product', undefined)).toBe(5)
    expect(postsPerDayFor('routine', undefined)).toBe(1)
    expect(postsPerDayFor('routine', 9)).toBe(3)
  })
})

describe('weekly routine', () => {
  const routine = {
    days: [2, 4, 6],
    windowFrom: '09:00',
    windowTo: '22:00',
    postsPerDay: 2,
    networks: ['instagram' as const],
  }
  it('posts N a week: days times posts per day', () => {
    expect(routinePostsPerWeek(routine)).toBe(6)
  })
  it('plans today at Instagram best times (IST) and wakes on the next chosen day', () => {
    const plan = planRoutineDay(routine, tue10, IST, seq(0, 0.5))
    const minutes = plan.times.map((t) => localDay(t, IST).minute)
    // Weekday Instagram slots 11:00–13:00 and 19:00–21:00: one post in each.
    expect(minutes).toEqual([11 * 60, 20 * 60])
    // Thursday 00:05 IST.
    expect(plan.nextRunAt?.toISOString()).toBe('2026-12-02T18:35:00.000Z')
  })
  it('only plans times still ahead, and nothing on other days', () => {
    const evening = new Date('2026-12-01T14:00:00Z') // 19:30 IST
    const plan = planRoutineDay(routine, evening, IST, seq(0.99))
    expect(plan.times).toHaveLength(1)
    const wed = new Date('2026-12-02T04:30:00Z')
    expect(planRoutineDay(routine, wed, IST).times).toEqual([])
  })
  it('keeps to the window, and no days means no runs', () => {
    const narrow = { ...routine, windowFrom: '12:00', windowTo: '12:30', postsPerDay: 1 }
    const [time] = planRoutineDay(narrow, tue10, IST, seq(0.5)).times
    expect(localDay(time as Date, IST).minute).toBe(12 * 60 + 15)
    expect(planRoutineDay({ ...routine, days: [] }, tue10, IST)).toEqual({
      times: [],
      nextRunAt: null,
    })
  })
  it('best slots: weekends later; posts two hours apart where they fit', () => {
    expect(bestSlots(['facebook'], 3)[0]).toEqual({ from: 720, to: 840 })
    expect(bestSlots(['instagram'], 0)[0]).toEqual({ from: 660, to: 750 })
    expect(slotsInWindow([{ from: 600, to: 700 }], { from: 800, to: 900 })).toEqual([
      { from: 800, to: 900 },
    ])
    const picked = pickMinutes([{ from: 0, to: 600 }], 2, seq(0, 0.01, 0.5))
    expect((picked[1] ?? 0) - (picked[0] ?? 0)).toBeGreaterThanOrEqual(120)
  })
  it('converts store wall-clock time to an instant', () => {
    const d = { year: 2026, month: 12, day: 1 }
    expect(zonedInstant(d, 11 * 60, IST).toISOString()).toBe('2026-12-01T05:30:00.000Z')
    expect(zonedInstant(d, 11 * 60, 'America/New_York').toISOString()).toBe(
      '2026-12-01T16:00:00.000Z',
    )
  })
})

describe('saved automation input', () => {
  it('fills defaults: 30 days no repeat, skip sold out, Tue/Thu/Sat', () => {
    const a = AutomationInputSchema.parse({ kind: 'routine' })
    expect(a).toMatchObject({ noRepeatDays: 30, skipSoldOut: true, days: [2, 4, 6] })
  })
  it('refuses a window that ends before it starts, and a collection source without one', () => {
    expect(
      AutomationInputSchema.safeParse({ kind: 'routine', windowFrom: '20:00', windowTo: '10:00' })
        .success,
    ).toBe(false)
    expect(
      AutomationInputSchema.safeParse({ kind: 'routine', productSource: 'collection' }).success,
    ).toBe(false)
  })
})

describe('captions: template and merge', () => {
  const facts = {
    title: 'MX Master 3S',
    storeName: 'Waimers',
    collection: 'Mice',
    pricePaise: 8_995_00,
    includePrice: false,
    cta: '',
    language: 'en' as const,
  }
  it('the template says only the store’s facts', () => {
    expect(templateCaption('instagram', facts)).toBe('MX Master 3S, now in store. Shop now.')
    expect(templateCaption('facebook', { ...facts, includePrice: true })).toBe(
      'MX Master 3S, now in store. ₹8,995. Shop now.',
    )
  })
  it('keeps AI captions that passed the guard and fills the rest from the template', () => {
    const merged = mergeCaptions(
      ['instagram', 'facebook'],
      { captions: { instagram: 'Quiet clicks.' }, hashtags: ['logitech'] },
      facts,
      ['waimers'],
      5,
    )
    expect(merged.captions).toEqual({
      instagram: 'Quiet clicks.',
      facebook: 'MX Master 3S, now in store. Shop now.',
    })
    expect(merged.hashtags).toEqual(['waimers', 'logitech'])
    expect(merged.aiWritten).toBe(true)
  })
  it('AI off: template everywhere, store and collection hashtags', () => {
    const merged = mergeCaptions(['instagram'], null, facts, [], 5)
    expect(merged.aiWritten).toBe(false)
    expect(merged.hashtags).toEqual(['Waimers', 'Mice'])
  })
  it('caption style falls back field by field', () => {
    expect(parseCaptionStyle({ mode: 'template', hashtagCount: 99 })).toMatchObject({
      mode: 'template',
      hashtagCount: 8,
      tone: 'friendly',
    })
  })
})

describe('posts waiting for a caption or approval', () => {
  it('stay draft / needs approval while their targets are held', () => {
    expect(postStatusFrom(['scheduled'], 'draft')).toBe('draft')
    expect(postStatusFrom(['scheduled', 'scheduled'], 'needs_approval')).toBe('needs_approval')
    expect(postStatusFrom(['scheduled'], 'scheduled')).toBe('scheduled')
  })
})
