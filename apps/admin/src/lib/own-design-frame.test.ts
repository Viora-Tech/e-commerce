import { describe, expect, it } from 'vitest'
import { FOOTER_ZONE, HEADER_ZONE } from './customize-doc'
import { ownFrameSelection, ownFrameZones } from './own-design-frame'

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
})
