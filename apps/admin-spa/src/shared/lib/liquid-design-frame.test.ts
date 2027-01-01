import { describe, expect, it } from 'vitest'
import { type CustomizeDoc, FOOTER_ZONE, HEADER_ZONE } from './customize-doc'
import {
  designFrameSelection,
  designFrameZones,
  puckIdForSection,
  sectionIdForPuck,
} from './liquid-design-frame'

const liquid = (key: string, type = 'hero') => ({
  type: 'LiquidSection',
  props: { id: `LiquidSection-${key}`, sectionKey: key, sectionType: type, blocks: [] },
})

const doc = {
  root: { props: {} },
  content: [liquid('hero'), { type: 'RichText', props: { id: 'ours' } }, liquid('faq', 'faq')],
  zones: { [HEADER_ZONE]: [liquid('header', 'header')], [FOOTER_ZONE]: [] },
} as unknown as CustomizeDoc

describe('the Theme scripts frame state', () => {
  it('lists sections by group: imported ones by Shopify section id, ours by name only', () => {
    const zones = designFrameZones(doc, {}, {}, () => 'Rich text')
    expect(Object.keys(zones)).toEqual(['header-group', 'template', 'footer-group'])
    expect(zones.template?.map((s) => s.id)).toEqual([
      expect.stringMatching(/^template--\d+__hero$/),
      'ours',
      expect.stringMatching(/^template--\d+__faq$/),
    ])
    expect(zones.template?.[1]).toEqual({
      id: 'ours',
      placement: null,
      name: 'Rich text',
      locked: false,
    })
    expect(zones['header-group']?.[0]?.id).toMatch(/^sections--\d+__header$/)
  })

  it('maps the selection and a click between Puck ids and section ids', () => {
    const sel = designFrameSelection(doc, {}, 'LiquidSection-faq', null)
    expect(sel?.sectionId).toMatch(/__faq$/)
    expect(sel?.blockId).toBeNull()
    const focused = designFrameSelection(doc, {}, null, {
      sectionId: 'LiquidSection-hero',
      blockId: 'slide_1',
    })
    expect(focused?.blockId).toBe('slide_1')
    expect(designFrameSelection(doc, {}, 'gone', null)).toBeNull()
    expect(puckIdForSection(doc, {}, sel?.sectionId ?? '')).toBe('LiquidSection-faq')
    expect(puckIdForSection(doc, {}, 'nope')).toBeNull()
  })

  it('names sections, marks main ones locked and leaves hidden ones off the page', () => {
    const named = {
      ...doc,
      content: [
        { ...liquid('hero'), props: { ...liquid('hero').props, _name: 'Big banner' } },
        liquid('main', 'main-product'),
        { ...liquid('faq', 'faq'), props: { ...liquid('faq', 'faq').props, _hidden: true } },
      ],
    } as unknown as CustomizeDoc
    const zones = designFrameZones(named, { 'main-product': { name: 'Product information' } })
    expect(zones.template?.map((s) => [s.name, s.locked])).toEqual([
      ['Big banner', false],
      ['Product information', true],
    ])
    const id = sectionIdForPuck(named, {}, 'LiquidSection-faq')
    expect(id).toMatch(/__faq$/)
  })

  it('selects our own section, and the block inside it, as on our own themes', () => {
    const kit = {
      type: 'KitSection',
      props: { id: 'kit', content: [{ type: 'BlocksText', props: { id: 'words' } }] },
    }
    const mixed = { ...doc, content: [liquid('hero'), kit] } as unknown as CustomizeDoc
    expect(designFrameSelection(mixed, {}, 'kit', null)).toEqual({
      sectionId: 'kit',
      blockId: null,
    })
    expect(designFrameSelection(mixed, {}, 'words', null)).toEqual({
      sectionId: 'kit',
      blockId: 'words',
    })
    // Back from the page: a click on either, and the toolbar's action on the block.
    expect(puckIdForSection(mixed, {}, 'kit')).toBe('kit')
    expect(puckIdForSection(mixed, {}, 'words')).toBe('words')
    expect(sectionIdForPuck(mixed, {}, 'kit')).toBe('kit')
  })
})
