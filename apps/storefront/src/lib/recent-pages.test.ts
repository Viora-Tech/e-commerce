import { describe, expect, it } from 'vitest'
import { noteVisit, pagesToWarm, pagesToWarmAfterSale, recentVisits } from './recent-pages'

const page = (path: string) => ({ host: 'shop.in', proto: 'https', path })

describe('recent pages', () => {
  it('keeps each store’s latest pages, most recent first, without repeats', () => {
    noteVisit('s1', page('/'), 1_000)
    noteVisit('s1', page('/products/a'), 2_000)
    noteVisit('s1', page('/'), 3_000)
    noteVisit('s2', page('/collections/x'), 3_000)
    expect(pagesToWarm('s1', 4_000).map((p) => p.path)).toEqual(['/', '/products/a'])
    expect(pagesToWarm('s2', 4_000).map((p) => p.path)).toEqual(['/collections/x'])
    expect(pagesToWarm('nobody', 4_000)).toEqual([])
  })

  it('warms at most eight pages after an edit, 24 after a sale, and forgets ones not viewed for a day', () => {
    for (let i = 0; i < 40; i++) noteVisit('s3', page(`/pages/${i}`), 10_000 + i)
    const kept = pagesToWarm('s3', 20_000).map((p) => p.path)
    expect(kept).toHaveLength(8)
    expect(kept[0]).toBe('/pages/39')
    expect(pagesToWarmAfterSale('s3', 20_000)).toHaveLength(24)
    expect(pagesToWarm('s3', 10_039 + 24 * 60 * 60_000)).toEqual([])
  })
})

describe('recent visits across a store’s hosts', () => {
  it('keeps a market domain’s pages however busy the main domain is', () => {
    noteVisit('s4', { host: 'us.shop.in', proto: 'https', path: '/products/a' }, 1)
    for (let i = 0; i < 30; i++) noteVisit('s4', page(`/pages/${i}`), 10 + i)
    expect(recentVisits('s4', 100).at(-1)).toMatchObject({ host: 'us.shop.in' })
    expect(recentVisits('s4', 100)).toHaveLength(25)
    expect(pagesToWarm('s4', 100)).toHaveLength(8)
  })

  it('stays bounded when the host header keeps changing', () => {
    for (let i = 0; i < 500; i++)
      noteVisit('s5', { host: `shop.in:${i}`, proto: null, path: '/' }, i)
    expect(recentVisits('s5', 1_000)).toHaveLength(96)
  })
})
