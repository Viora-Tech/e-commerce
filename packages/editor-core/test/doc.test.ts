import { describe, expect, it } from 'vitest'
import {
  findBySavedId,
  isHidden,
  loadParts,
  loadTemplate,
  partOf,
  saveParts,
  saveTemplate,
  sectionOf,
  slotKind,
  type TemplateData,
} from '../src'
import { FIXTURES, fixture, rawFixture } from './helpers'

describe('load and save keep the saved data exactly', () => {
  it.each(FIXTURES)('%s round-trips byte for byte', (name) => {
    const raw = rawFixture(name)
    const doc = loadTemplate(JSON.parse(raw))
    expect(JSON.stringify(saveTemplate(doc))).toBe(JSON.stringify(JSON.parse(raw)))
  })

  it('header, page and footer load as one document and save as three rows', () => {
    const parts = {
      header: fixture('waimers-native-header'),
      main: fixture('waimers-native-home'),
      footer: fixture('waimers-native-footer'),
    }
    const doc = loadParts(parts)
    expect(Object.keys(doc.parts)).toEqual(['header', 'main', 'footer'])
    expect(JSON.stringify(saveParts(doc))).toBe(JSON.stringify(parts))
  })

  it('indexes every block at any depth: Puck slots and Liquid blocks', () => {
    const doc = loadTemplate(fixture('waimers-native-home'))
    const nodes = Object.values(doc.nodes)
    expect(nodes.filter((n) => n.shape === 'root')).toHaveLength(1)
    expect(nodes.filter((n) => n.shape === 'puck').length).toBeGreaterThan(500)
    const glide = loadTemplate(fixture('waimers-glide-home'))
    const liquid = Object.values(glide.nodes).filter((n) => n.shape === 'liquid')
    expect(liquid.length).toBeGreaterThan(10)
    // A Liquid block's node id is namespaced by its section (saved ids repeat across copies).
    const slide = liquid[0]
    expect(slide?.id).toBe(`${slide?.parent}/${slide?.sid}`)
  })

  it('finds a node by the ids the canvas uses, and its section and part', () => {
    const doc = loadTemplate(fixture('waimers-native-home'))
    const id = findBySavedId(doc, 'KitSection-wm-ships_today', 'KitCountdown-wm-ships_today-1')
    expect(id).toBe('KitCountdown-wm-ships_today-1')
    expect(sectionOf(doc, id as string)).toBe('KitSection-wm-ships_today')
    expect(partOf(doc, id as string)).toBe('main')
    expect(findBySavedId(doc, 'KitSection-wm-ships_today')).toBe('KitSection-wm-ships_today')
    expect(findBySavedId(doc, 'nope')).toBeNull()
    const glide = loadTemplate(fixture('waimers-glide-home'))
    expect(findBySavedId(glide, 'LiquidSection-hero', 'video_slide_NRn8RN')).toBe(
      'LiquidSection-hero/video_slide_NRn8RN',
    )
  })

  it('keeps two copies with the same saved id apart, and saves both ids unchanged', () => {
    const data: TemplateData = {
      root: { props: {} },
      content: [
        { type: 'Hero', props: { id: 'Hero-1', title: 'a' } },
        { type: 'Hero', props: { id: 'Hero-1', title: 'b' } },
      ],
    }
    const doc = loadTemplate(data)
    expect(doc.nodes['root:main']?.slots.content).toEqual(['Hero-1', 'Hero-1#2'])
    expect(saveTemplate(doc)).toEqual(data)
  })

  it('keeps odd shapes: no root props, extra keys, zones with non-list values, empty lists', () => {
    const data = {
      extraTop: 1,
      content: [
        { type: 'A', readOnly: { x: true }, props: { list: [], id: 'A-1', _hidden: true } },
      ],
      root: { title: 'x' },
      zones: { 'A-1:col': [{ type: 'B', props: { id: 'B-1' } }], weird: 5, 'root:empty': [] },
    } as unknown as TemplateData
    const doc = loadTemplate(data)
    expect(JSON.stringify(saveTemplate(doc))).toBe(JSON.stringify(data))
    expect(isHidden(doc.nodes['A-1'] as never)).toBe(true)
    expect(doc.nodes['root:main']?.slots['zone:A-1:col']).toEqual(['B-1'])
  })

  it('tells slots from plain lists', () => {
    expect(slotKind([{ type: 'A', props: { id: 'x' } }])).toBe('puck')
    expect(slotKind([{ id: 'b', type: 't', settings: {} }])).toBe('liquid')
    expect(slotKind([])).toBeNull()
    expect(slotKind([{ _key: 'a', title: 'slide' }])).toBeNull()
    expect(
      slotKind([
        { type: 'A', props: { id: 'x' } },
        { id: 'b', type: 't', settings: {} },
      ]),
    ).toBeNull()
  })
})
