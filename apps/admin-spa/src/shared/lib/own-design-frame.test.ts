import { describe, expect, it } from 'vitest'
import type { CustomizeDoc } from './customize-doc'
import { FOOTER_ZONE, HEADER_ZONE } from './customize-doc'
import {
  changedNativeSections,
  changedOwnSections,
  changedTexts,
  ownFrameSelection,
  ownFrameStructure,
  ownFrameZones,
  topSectionOf,
} from './own-design-frame'

const doc = {
  root: { props: {} },
  content: [
    { type: 'Hero', props: { id: 'h1' } },
    { type: 'RichText', props: { id: 'r1', _name: 'Our story' } },
    { type: 'Faq', props: { id: 'f1', _hidden: true } },
  ],
  zones: {
    [HEADER_ZONE]: [{ type: 'Header', props: { id: 'hd' } }],
    [FOOTER_ZONE]: [{ type: 'Footer', props: { id: 'ft' } }],
  },
} as never

describe('ownFrameZones', () => {
  it('names each visible section by group, in page order, by its Puck id', () => {
    const zones = ownFrameZones(doc, (t) => (t === 'Hero' ? 'Hero banner' : t))
    expect(zones.template?.map((s) => [s.id, s.name])).toEqual([
      ['h1', 'Hero banner'],
      ['r1', 'Our story'],
    ])
    expect(zones['header-group']?.[0]).toMatchObject({ id: 'hd', locked: true })
    expect(zones['footer-group']?.[0]).toMatchObject({ id: 'ft', locked: true })
  })

  it('selects by Puck id', () => {
    expect(ownFrameSelection('h1')).toEqual({ sectionId: 'h1', blockId: null })
    expect(ownFrameSelection(null)).toBeNull()
  })

  it('selects a nested Blocks theme block as a block of its section, at any depth', () => {
    const nested = {
      root: { props: {} },
      content: [],
      zones: {
        [FOOTER_ZONE]: [
          {
            type: 'BlocksFooter',
            props: {
              id: 'bf',
              content: [
                {
                  type: 'BlocksGroup',
                  props: {
                    id: 'top',
                    content: [{ type: 'BlocksMenu', props: { id: 'help', menu: '' } }],
                  },
                },
              ],
            },
          },
        ],
      },
    } as never
    expect(topSectionOf(nested, 'help')).toBe('bf')
    expect(ownFrameSelection('help', null, nested)).toEqual({ sectionId: 'bf', blockId: 'help' })
    expect(ownFrameSelection('top', null, nested)).toEqual({ sectionId: 'bf', blockId: 'top' })
    expect(ownFrameSelection('bf', null, nested)).toEqual({ sectionId: 'bf', blockId: null })
    expect(topSectionOf(nested, 'missing')).toBeNull()
  })
})

type Doc = {
  root: { props: object }
  content: { type: string; props: Record<string, unknown> }[]
  zones: Record<string, { type: string; props: Record<string, unknown> }[]>
}

describe('ownFrameStructure', () => {
  const base = doc as unknown as Doc
  it('stays the same when only settings change', () => {
    const edited = {
      ...base,
      content: [
        { ...base.content[0], props: { id: 'h1', heading: 'New' } },
        ...base.content.slice(1),
      ],
    }
    expect(ownFrameStructure(edited as never)).toBe(ownFrameStructure(doc))
  })

  it('changes when a section is moved, removed or shown', () => {
    const moved = { ...base, content: [...base.content].reverse() }
    const removed = { ...base, content: base.content.slice(1) }
    const shown = {
      ...base,
      content: [...base.content.slice(0, 2), { type: 'Faq', props: { id: 'f1' } }],
    }
    for (const next of [moved, removed, shown])
      expect(ownFrameStructure(next as never)).not.toBe(ownFrameStructure(doc))
  })
})

describe('changedOwnSections', () => {
  it('lists the sections whose object changed, with their template', () => {
    const base = doc as unknown as Doc
    const header = base.zones[HEADER_ZONE] ?? []
    const after = {
      ...base,
      content: [{ type: 'Hero', props: { id: 'h1', heading: 'Hi' } }, ...base.content.slice(1)],
      zones: {
        ...base.zones,
        [HEADER_ZONE]: [{ ...header[0], props: { id: 'hd', sticky: true } }],
      },
    }
    expect(
      changedOwnSections(doc, after as never, 'product').map((s) => [s.id, s.template]),
    ).toEqual([
      ['hd', 'header'],
      ['h1', 'product'],
    ])
  })
})

describe('changedTexts', () => {
  it('pairs the words that changed, nested blocks included', () => {
    expect(
      changedTexts(
        { heading: 'Summer sale', slides: [{ props: { title: 'One' } }], padding: 4 },
        { heading: 'Summer sales', slides: [{ props: { title: 'Uno' } }], padding: 8 },
      ),
    ).toEqual([
      ['Summer sale', 'Summer sales'],
      ['One', 'Uno'],
    ])
  })

  it('leaves out links, pictures, colours, choices and empty starting values', () => {
    expect(
      changedTexts(
        { url: '/a', image: 'a.jpg', textColor: '#000', align: 'left', heading: '' },
        { url: '/b', image: 'b.jpg', textColor: '#fff', align: 'center', heading: 'New' },
      ),
    ).toEqual([])
  })
})

describe('changedNativeSections (our sections on an imported theme)', () => {
  const ours = (id: string, props = {}) => ({ type: 'KitSection', props: { id, ...props } })
  const theirs = (id: string, props = {}) => ({ type: 'LiquidSection', props: { id, ...props } })
  const page = (...content: unknown[]) =>
    ({ root: { props: {} }, content, zones: {} }) as unknown as CustomizeDoc

  it("redraws our edited section and leaves the theme's own to the state message", () => {
    const [a, l] = [ours('a'), theirs('l')]
    const { added, edited } = changedNativeSections(
      page(a, l),
      page(ours('a', { gap: 8 }), theirs('l', { settings: {} })),
      'home',
    )
    expect(edited.map((s) => s.id)).toEqual(['a'])
    expect(added).toBe(false)
  })

  it('draws nothing again for a section that is only a new object (a move, an undo)', () => {
    const before = page(ours('a', { gap: 8 }), theirs('l'))
    const copy = page(theirs('l'), ours('a', { gap: 8, resolved: [1] }))
    expect(changedNativeSections(before, copy, 'home')).toEqual({ added: false, edited: [] })
  })

  it('asks for the page only when a section of ours comes onto it', () => {
    const [a, b, l] = [ours('a'), ours('b'), theirs('l')]
    const moved = changedNativeSections(page(a, l, b), page(b, a, l), 'home')
    expect(moved).toEqual({ added: false, edited: [] })
    expect(changedNativeSections(page(a, b), page(a), 'home').added).toBe(false)
    expect(changedNativeSections(page(a), page(a, b), 'home').added).toBe(true)
    const hidden = ours('b', { _hidden: true })
    expect(changedNativeSections(page(a, hidden), page(a, b), 'home').added).toBe(true)
    expect(changedNativeSections(page(a, b), page(a, hidden), 'home').edited).toEqual([])
  })
})
