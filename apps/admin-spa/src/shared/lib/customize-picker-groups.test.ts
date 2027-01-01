import { describe, expect, it } from 'vitest'
import { likelyGroup, PICKER_GROUPS, pickerGroups } from './customize-picker-groups'

describe('pickerGroups', () => {
  it('keeps every group but Build your own at 8 sections or fewer', () => {
    for (const g of PICKER_GROUPS)
      if (g.id !== 'buildYourOwn') expect(g.types.length).toBeLessThanOrEqual(8)
  })

  it('puts every page template section in one Page sections group, past 8 if need be', () => {
    const older = PICKER_GROUPS.find((g) => g.id === 'pageSections')?.types ?? []
    const groups = pickerGroups([
      ...older,
      'BlocksMainProduct',
      'BlocksMainCollection',
      'BlocksMainCart',
      'BlocksMainSearch',
      'BlocksMainArticle',
      'BlocksMainNotFound',
    ])
    expect(groups).toEqual([
      {
        id: 'pageSections',
        types: [
          'BlocksMainProduct',
          'BlocksMainCollection',
          'BlocksMainCart',
          'BlocksMainSearch',
          'BlocksMainArticle',
          'BlocksMainNotFound',
          ...older,
        ],
      },
    ])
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

  it('opens Page sections on page templates, the hero at the top of a page, else New', () => {
    expect(likelyGroup('home', 0)).toBe('hero')
    expect(likelyGroup('home', 3)).toBe('new')
    for (const t of ['product', 'collection', 'cart', 'search'])
      expect(likelyGroup(t, 0)).toBe('pageSections')
  })
})
