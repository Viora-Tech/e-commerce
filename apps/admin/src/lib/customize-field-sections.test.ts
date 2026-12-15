import { describe, expect, it } from 'vitest'
import { sectionOf, sectionRuns } from './customize-field-sections'

describe('right panel sections', () => {
  it('groups fields under their section title, in field order', () => {
    const runs = sectionRuns(['a', 'b', 'c', 'd'], (n) =>
      n === 'a' ? 'Content' : n === 'd' ? 'Padding' : 'Layout',
    )
    expect(runs).toEqual([
      { title: 'Content', items: ['a'] },
      { title: 'Layout', items: ['b', 'c'] },
      { title: 'Padding', items: ['d'] },
    ])
  })

  it('draws a title once when later fields name it again', () => {
    const runs = sectionRuns(['a', 'b', 'c'], (n) => (n === 'b' ? 'Layout' : 'Content'))
    expect(runs).toEqual([
      { title: 'Content', items: ['a', 'c'] },
      { title: 'Layout', items: ['b'] },
    ])
  })

  it('leaves fields without a section in one untitled run', () => {
    expect(sectionRuns(['x', 'y'], () => null)).toEqual([{ title: null, items: ['x', 'y'] }])
    expect(sectionOf({ type: 'text' })).toBeNull()
    expect(sectionOf({ section: 'Layout' })).toBe('Layout')
  })
})
