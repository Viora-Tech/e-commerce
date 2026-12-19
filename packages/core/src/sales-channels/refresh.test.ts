/** SOURCE OF TRUTH: Google feed refresh tests — WHAT: who is due to be re-sent / WHY: Google expires products not sent within 30 days */
import { describe, expect, it } from 'vitest'
import { itemsDueForRefresh, REFRESH_AFTER_MS } from './refresh'

const now = new Date('2026-12-18T00:00:00Z')
const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60_000)

describe('itemsDueForRefresh', () => {
  it('picks items last sent 20 days ago or more, not newer ones', () => {
    const listed = [
      { itemId: 'a', syncedAt: daysAgo(25) },
      { itemId: 'b', syncedAt: daysAgo(19) },
      { itemId: 'c', syncedAt: new Date(now.getTime() - REFRESH_AFTER_MS) },
    ]
    expect(itemsDueForRefresh(listed, new Set(['a', 'b', 'c']), new Set(), now)).toEqual(['a', 'c'])
  })

  it('skips items no longer in the catalog and items already being sent', () => {
    const listed = [
      { itemId: 'gone', syncedAt: daysAgo(40) },
      { itemId: 'changed', syncedAt: daysAgo(40) },
      { itemId: 'keep', syncedAt: daysAgo(21) },
    ]
    expect(
      itemsDueForRefresh(listed, new Set(['changed', 'keep']), new Set(['changed']), now),
    ).toEqual(['keep'])
  })

  it('sends the oldest first and stops at the cap', () => {
    const listed = [
      { itemId: 'x', syncedAt: daysAgo(22) },
      { itemId: 'y', syncedAt: daysAgo(29) },
      { itemId: 'z', syncedAt: daysAgo(25) },
    ]
    const all = new Set(['x', 'y', 'z'])
    expect(itemsDueForRefresh(listed, all, new Set(), now, 2)).toEqual(['y', 'z'])
    expect(itemsDueForRefresh(listed, all, new Set(), now, 0)).toEqual([])
  })

  it('returns nothing when everything is fresh', () => {
    expect(
      itemsDueForRefresh([{ itemId: 'a', syncedAt: daysAgo(1) }], new Set(['a']), new Set(), now),
    ).toEqual([])
  })
})
