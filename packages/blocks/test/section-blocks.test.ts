import { describe, expect, it } from 'vitest'
import {
  blockListKeys,
  fieldVisible,
  newItemKey,
  withHiddenItemsStripped,
  withItemKeys,
  withoutHiddenItems,
} from '../src/section-blocks'

const FIELDS = {
  announcements: { type: 'array', arrayFields: { text: { type: 'text' } } },
  columns: { type: 'array', arrayFields: { content: { type: 'slot' } } },
  displayMode: { type: 'select' },
}

describe('fieldVisible', () => {
  it('shows a field with no rule', () => {
    expect(fieldVisible({ type: 'text' }, {})).toBe(true)
  })
  it('matches one value or a list of values', () => {
    const f = { visibleIf: { field: 'displayMode', is: 'marquee' } }
    expect(fieldVisible(f, { displayMode: 'marquee' })).toBe(true)
    expect(fieldVisible(f, { displayMode: 'rotate' })).toBe(false)
    const g = { visibleIf: { field: 'mode', is: ['a', 'b'] } }
    expect(fieldVisible(g, { mode: 'b' })).toBe(true)
    expect(fieldVisible(g, { mode: 'c' })).toBe(false)
  })
  it('reads not, empty and dotted paths, all rules together', () => {
    expect(fieldVisible({ visibleIf: { field: 'm', not: 'x' } }, { m: 'x' })).toBe(false)
    expect(fieldVisible({ visibleIf: { field: 'buttons', empty: true } }, { buttons: [] })).toBe(
      true,
    )
    expect(fieldVisible({ visibleIf: { field: 'show', empty: false } }, { show: false })).toBe(
      false,
    )
    expect(fieldVisible({ visibleIf: { field: 'a.b', is: 1 } }, { a: { b: 1 } })).toBe(true)
    const both = {
      visibleIf: [
        { field: 'displayMode', is: 'rotate' },
        { field: 'autorotate', is: true },
      ],
    }
    expect(fieldVisible(both, { displayMode: 'rotate', autorotate: true })).toBe(true)
    expect(fieldVisible(both, { displayMode: 'rotate', autorotate: false })).toBe(false)
  })
})

describe('item blocks', () => {
  it('lists only top-level arrays without slots', () => {
    expect(blockListKeys(FIELDS)).toEqual(['announcements'])
  })

  it('adds stable keys without losing content, and keeps unique ones', () => {
    const props = { announcements: [{ text: 'A' }, { text: 'B', _key: 'mine' }], x: 1 }
    const keyed = withItemKeys(props, FIELDS)
    expect(keyed.announcements).toEqual([
      { text: 'A', _key: 'announcements-0' },
      { text: 'B', _key: 'mine' },
    ])
    expect(keyed.x).toBe(1)
    // The same keys on every load, and nothing to do the second time.
    expect(withItemKeys(props, FIELDS)).toEqual(keyed)
    expect(withItemKeys(keyed, FIELDS)).toBe(keyed)
  })

  it('re-keys duplicates and leaves non-block lists alone', () => {
    const props = {
      announcements: [{ _key: 'a' }, { _key: 'a' }],
      columns: [{ content: [] }],
    }
    const keyed = withItemKeys(props, FIELDS)
    const keys = (keyed.announcements as { _key: string }[]).map((i) => i._key)
    expect(new Set(keys).size).toBe(2)
    expect(keyed.columns).toBe(props.columns)
  })

  it('picks a free key for a new item', () => {
    expect(newItemKey('socials', [{ _key: 'socials-1' }])).toBe('socials-2')
    expect(newItemKey('socials', [])).toBe('socials-0')
  })

  it('drops hidden items before rendering, the same object when none is hidden', () => {
    const props = { list: [{ t: 1 }, { t: 2, _hidden: true }], n: 3 }
    expect(withoutHiddenItems(props)).toEqual({ list: [{ t: 1 }], n: 3 })
    const plain = { list: [{ t: 1 }] }
    expect(withoutHiddenItems(plain)).toBe(plain)
  })

  it('wraps renders except the skipped types', () => {
    const seen: unknown[] = []
    const render = (p: unknown) => seen.push(p)
    const out = withHiddenItemsStripped(
      { A: { render }, LiquidSection: { render } },
      new Set(['LiquidSection']),
    )
    out.A.render?.({ list: [{ _hidden: true }] } as never)
    out.LiquidSection.render?.({ list: [{ _hidden: true }] } as never)
    expect(seen).toEqual([{ list: [] }, { list: [{ _hidden: true }] }])
  })
})
