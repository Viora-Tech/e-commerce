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

  it('never names a block by a stored key: option labels, outside names, numbered fallback', () => {
    const fields = {
      socials: {
        type: 'array',
        label: 'Social links',
        getItemSummary: (s: Record<string, unknown>) => String(s.platform ?? ''),
        arrayFields: {
          platform: { type: 'select', options: [{ label: 'Instagram', value: 'instagram' }] },
        },
      },
      menus: {
        type: 'array',
        label: 'Menus',
        getItemSummary: (m: Record<string, unknown>) => String(m.heading || m.menu || 'Menu'),
        arrayFields: { menu: { type: 'text' }, heading: { type: 'text' } },
      },
    }
    const props = {
      socials: [{ platform: 'instagram' }],
      menus: [
        { menu: 'footer-shop', heading: '' },
        { menu: 'footer-community', heading: '' },
        { menu: 'gone-menu', heading: '' },
        { menu: 'footer-shop', heading: 'Our shop' },
      ],
    }
    const nameOf = (list: string, item: Record<string, unknown>) =>
      list === 'menus'
        ? ({ 'footer-shop': 'Shop', 'footer-community': 'Community' }[String(item.menu)] ?? null)
        : null
    expect(itemBlockRows(props, fields, fallback, nameOf).map((r) => r.title)).toEqual([
      'Instagram',
      'Shop',
      'Community',
      'Menu 3',
      'Our shop',
    ])
  })
})

describe('a list whose items should differ', () => {
  const LINKS = {
    links: {
      type: 'array',
      uniqueBy: 'platform',
      defaultItemProps: { platform: 'instagram', url: '' },
      arrayFields: {
        platform: {
          type: 'select',
          options: [
            { label: 'Instagram', value: 'instagram' },
            { label: 'YouTube', value: 'youtube' },
          ],
        },
      },
    },
  }

  it('gives a new item a platform not used yet, then the default once all are used', () => {
    const one = { links: [{ platform: 'instagram', _key: 'l1' }] }
    const next = withItemBlockAdded(one, LINKS, 'links').props.links as { platform: string }[]
    expect(next.map((l) => l.platform)).toEqual(['instagram', 'youtube'])
    const full = withItemBlockAdded({ links: next }, LINKS, 'links').props.links as {
      platform: string
    }[]
    expect(full.at(-1)?.platform).toBe('instagram')
  })

  it('names each row by its platform and keeps it as the row picture', () => {
    const rows = itemBlockRows({ links: [{ platform: 'youtube', _key: 'l1' }] }, LINKS, fallback)
    expect(rows[0]?.glyph).toBe('youtube')
  })
})

describe('itemBlockTypes add rows', () => {
  const lists = {
    announcements: { type: 'array', label: 'Announcements', addLabel: 'Add announcement' },
    socials: {
      type: 'array',
      label: 'Social links',
      visibleIf: { field: 'showSocial', not: false },
    },
  }

  it("keeps a list's own add words and leaves out a list that is switched off", () => {
    expect(itemBlockTypes({ showSocial: false }, lists)).toEqual([
      { type: 'announcements', name: 'Announcements', addLabel: 'Add announcement' },
    ])
    expect(itemBlockTypes({}, lists).map((t) => t.type)).toEqual(['announcements', 'socials'])
  })
})
