import { describe, expect, it } from 'vitest'
import {
  findItemBlock,
  itemBlockRows,
  itemBlockTypes,
  withItemBlockAdded,
  withItemBlockDuplicated,
  withItemBlockRemoved,
  withItemBlocksOrdered,
  withItemBlockToggled,
  withItemBlockValue,
} from './customize-item-blocks'

const FIELDS = {
  announcements: {
    type: 'array',
    label: 'Announcements',
    defaultItemProps: { text: 'New', link: '' },
    arrayFields: { text: { type: 'text' }, link: { type: 'text' } },
  },
  socials: {
    type: 'array',
    label: 'Social links',
    max: 2,
    getItemSummary: (s: Record<string, unknown>) => String(s.platform ?? ''),
    arrayFields: { platform: { type: 'select' } },
  },
  displayMode: { type: 'select' },
}

const props = () => ({
  announcements: [
    { text: '<p>Free shipping</p>', link: '/a', _key: 'a1' },
    { text: 'Sale', link: '/b', _key: 'a2' },
  ],
  socials: [{ platform: 'instagram', _key: 's1' }],
  displayMode: 'rotate',
})

const fallback = (i: number) => `Item ${i + 1}`

describe('item blocks', () => {
  it('lists every list item as a row, titled by its own words', () => {
    const rows = itemBlockRows(props(), FIELDS, fallback)
    expect(rows.map((r) => [r.id, r.title, r.typeName, r.list, r.at])).toEqual([
      ['a1', 'Free shipping', 'Announcements', 'announcements', 0],
      ['a2', 'Sale', 'Announcements', 'announcements', 1],
      ['s1', 'instagram', 'Social links', 'socials', 0],
    ])
  })

  it('offers only lists under their max', () => {
    const full = { ...props(), socials: [{ _key: 'x' }, { _key: 'y' }] }
    expect(itemBlockTypes(full, FIELDS).map((t) => t.type)).toEqual(['announcements'])
  })

  it('adds a keyed default block and finds it', () => {
    const { props: next, id } = withItemBlockAdded(props(), FIELDS, 'announcements')
    expect(id).toBe('announcements-2')
    expect(findItemBlock(next, FIELDS, id)?.item).toEqual({ text: 'New', link: '', _key: id })
  })

  it('hides and shows, duplicates with a new key, removes, edits', () => {
    const hidden = withItemBlockToggled(props(), FIELDS, 'announcements', 1)
    expect((hidden.announcements as Record<string, unknown>[])[1]?._hidden).toBe(true)
    const shown = withItemBlockToggled(hidden, FIELDS, 'announcements', 1)
    expect((shown.announcements as Record<string, unknown>[])[1]).not.toHaveProperty('_hidden')

    const dup = withItemBlockDuplicated(props(), FIELDS, 'announcements', 0)
    const keys = (dup.announcements as { _key: string }[]).map((i) => i._key)
    expect(keys).toHaveLength(3)
    expect(new Set(keys).size).toBe(3)

    const removed = withItemBlockRemoved(props(), FIELDS, 'announcements', 0)
    expect(removed.announcements).toEqual([{ text: 'Sale', link: '/b', _key: 'a2' }])

    const edited = withItemBlockValue(props(), FIELDS, 'announcements', 1, 'link', '/c')
    expect((edited.announcements as Record<string, unknown>[])[1]?.link).toBe('/c')
  })

  it('reorders each list by the dragged ids, never across lists', () => {
    const next = withItemBlocksOrdered(props(), FIELDS, ['s1', 'a2', 'a1'])
    expect((next.announcements as { _key: string }[]).map((i) => i._key)).toEqual(['a2', 'a1'])
    expect(next.socials).toEqual(props().socials)
  })

  it('keys old items that were saved without one', () => {
    const old = { announcements: [{ text: 'A' }], socials: [] }
    const rows = itemBlockRows(old, FIELDS, fallback)
    expect(rows[0]?.id).toBe('announcements-0')
    expect(findItemBlock(old, FIELDS, 'announcements-0')?.at).toBe(0)
  })
})
