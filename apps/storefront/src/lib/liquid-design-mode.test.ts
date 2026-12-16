import { describe, expect, it } from 'vitest'
import {
  clickIntent,
  type MatchNode,
  planDesignUpdate,
  signatureBlockAt,
} from './liquid-design-mode'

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

describe('planDesignUpdate with our own sections on the page', () => {
  it('never renders or removes them: the server draws those', () => {
    const own = { id: 'KitSection-1', placement: null, name: 'Hero' }
    const first = planDesignUpdate(new Map(), null, {
      zones: { template: [section('a'), own] },
      selected: null,
    })
    expect(first.render.map((s) => s.id)).toEqual(['a'])
    const plan = planDesignUpdate(first.known, null, {
      zones: { template: [section('a')] },
      selected: null,
    })
    expect(plan.remove).toEqual([])
    expect(plan.render).toEqual([])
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

describe('signatureBlockAt', () => {
  type Node = MatchNode
  const node = (
    tagName: string,
    textContent: string,
    parentElement: Node | null,
    attrs: Record<string, string> = {},
  ): Node => ({ tagName, textContent, parentElement, getAttribute: (n) => attrs[n] ?? null })
  const blocks = [
    { id: 'a1', texts: ['Free shipping over ₹999'], links: ['/collections/all'], images: [] },
    { id: 'a2', texts: ['Diwali sale'], links: [], images: ['https://cdn.x/files/hero-1.jpg'] },
  ]
  const section = node('DIV', 'Free shipping over ₹999 Diwali sale', null)
  const list = node('UL', 'Free shipping over ₹999 Diwali sale', section)

  it('picks the block whose words were clicked', () => {
    const item = node('LI', ' Free shipping  over ₹999 ', list)
    const span = node('SPAN', 'over ₹999', item)
    expect(signatureBlockAt(span, section, blocks)).toBe('a1')
  })

  it('matches by link and by picture file', () => {
    const link = node('A', '', list, { href: 'https://shop.test/collections/all/?x=1' })
    expect(signatureBlockAt(link, section, blocks)).toBe('a1')
    const img = node('IMG', '', list, { src: '/_next/image?url=https%3A%2F%2Fcdn%2Fhero-1.jpg' })
    expect(signatureBlockAt(img, section, blocks)).toBe('a2')
  })

  it('is the section itself when the click names several blocks or none', () => {
    expect(signatureBlockAt(list, section, blocks)).toBeNull()
    expect(signatureBlockAt(node('SPAN', 'Shop now', section), section, blocks)).toBeNull()
  })
})
