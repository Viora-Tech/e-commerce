import { describe, expect, it } from 'vitest'
import { clickIntent, planDesignUpdate } from './liquid-design-mode'

const section = (id: string, heading = 'Hi') => ({
  id,
  placement: {
    id,
    type: 'hero',
    settings: { heading },
    blocks: [],
    location: 'template',
    index: 0,
  },
})

describe('planDesignUpdate', () => {
  it('renders every section on the first state: the page holds the saved theme', () => {
    const plan = planDesignUpdate(new Map(), null, {
      zones: { template: [section('a'), section('b')] },
      selected: { sectionId: 'a', blockId: null },
    })
    expect(plan.render.map((s) => s.id)).toEqual(['a', 'b'])
    expect(plan.remove).toEqual([])
    expect(plan.select).toEqual({ sectionId: 'a', blockId: null })
    expect(plan.deselect).toBeNull()
  })

  it('renders only what changed, removes what is gone, and moves the selection', () => {
    const first = planDesignUpdate(new Map(), null, {
      zones: { template: [section('a'), section('b'), section('c')] },
      selected: null,
    })
    const plan = planDesignUpdate(
      first.known,
      { sectionId: 'a', blockId: null },
      {
        zones: { template: [section('b', 'New'), section('a')] },
        selected: { sectionId: 'b', blockId: 'slide-1' },
      },
    )
    expect(plan.render.map((s) => s.id)).toEqual(['b'])
    expect(plan.remove).toEqual(['c'])
    expect(plan.deselect).toEqual({ sectionId: 'a', blockId: null })
    expect(plan.select).toEqual({ sectionId: 'b', blockId: 'slide-1' })
  })

  it('fires no selection events when the selection stays', () => {
    const sel = { sectionId: 'a', blockId: null }
    const first = planDesignUpdate(new Map(), null, {
      zones: { template: [section('a')] },
      selected: sel,
    })
    const plan = planDesignUpdate(first.known, sel, {
      zones: { template: [section('a')] },
      selected: { ...sel },
    })
    expect(plan.render).toEqual([])
    expect(plan.select).toBeNull()
    expect(plan.deselect).toBeNull()
  })
})

describe('clickIntent', () => {
  const hero = { sectionId: 'hero', blockId: null }
  const slide = { sectionId: 'hero', blockId: 'slide-1' }

  it('selects on the first click on a section or block that is not selected', () => {
    expect(clickIntent(hero, null, true)).toBe('select')
    expect(clickIntent(hero, { sectionId: 'faq', blockId: null }, true)).toBe('select')
    // A block inside the selected section is selected first.
    expect(clickIntent(slide, { sectionId: 'hero', blockId: null }, true)).toBe('select')
    // Another block of the same section too.
    expect(clickIntent(slide, { sectionId: 'hero', blockId: 'slide-2' }, true)).toBe('select')
    // The section's own parts, while one of its blocks is selected.
    expect(clickIntent(hero, { sectionId: 'hero', blockId: 'slide-1' }, true)).toBe('select')
  })

  it('acts once what owns the click is selected', () => {
    expect(clickIntent(hero, { sectionId: 'hero', blockId: null }, true)).toBe('act')
    expect(clickIntent(slide, { sectionId: 'hero', blockId: 'slide-1' }, true)).toBe('act')
  })

  it('always acts with the Inspector off, and outside every section', () => {
    expect(clickIntent(hero, null, false)).toBe('act')
    expect(clickIntent(slide, { sectionId: 'faq', blockId: null }, false)).toBe('act')
    expect(clickIntent(null, null, true)).toBe('act')
  })
})
