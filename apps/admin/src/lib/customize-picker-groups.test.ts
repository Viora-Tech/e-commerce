import { describe, expect, it } from 'vitest'
import { likelyGroup, PICKER_GROUPS, pickerGroups } from './customize-picker-groups'

describe('pickerGroups', () => {
  it('keeps every group at 8 sections or fewer', () => {
    for (const g of PICKER_GROUPS) expect(g.types.length).toBeLessThanOrEqual(8)
  })

  it('lists only the sections the store can add, and drops empty groups', () => {
    expect(pickerGroups(['Hero', 'Faq'])).toEqual([
      { id: 'hero', types: ['Hero'] },
      { id: 'engage', types: ['Faq'] },
    ])
  })

  it('puts each Blocks section first in its group, not in "More"', () => {
    expect(pickerGroups(['SplitHero', 'BlocksHero', 'CtaBanner', 'BlocksAnnouncementBar'])).toEqual(
      [
        { id: 'hero', types: ['BlocksHero', 'SplitHero'] },
        { id: 'promo', types: ['BlocksAnnouncementBar', 'CtaBanner'] },
      ],
    )
  })

  it('puts sections no group names into "More" groups of 8', () => {
    const extra = Array.from({ length: 10 }, (_, i) => `Extra${i}`)
    const groups = pickerGroups(extra)
    expect(groups.map((g) => [g.id, g.types.length])).toEqual([
      ['more', 8],
      ['more-1', 2],
    ])
  })

  it('opens the hero at the top of a page and product sections on a product page', () => {
    expect(likelyGroup('home', 0)).toBe('hero')
    expect(likelyGroup('home', 3)).toBe('new')
    expect(likelyGroup('product', 0)).toBe('productPage')
  })
})
