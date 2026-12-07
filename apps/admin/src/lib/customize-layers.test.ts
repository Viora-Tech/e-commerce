// @vitest-environment jsdom
import type { TemplateSection } from '@commerce/core/theme'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearLayerHover,
  getLayerHover,
  installLayerHover,
  layerIdAt,
  layerMatches,
  setLayerHover,
} from './customize-layers'

// A canvas with a container section holding a nested block, and a plain section.
const CANVAS = `
  <div data-puck-entry>
    <div data-puck-component="cols">
      <div data-puck-component="text-1"><p class="words">Words</p></div>
      <span class="gap">gap</span>
    </div>
    <div data-puck-component="hero"><h1 class="title">Hi</h1></div>
  </div>
`

const q = (selector: string) => document.querySelector(selector) as HTMLElement
const marked = () =>
  [...document.querySelectorAll('[data-layer-hover]')].map((el) =>
    el.getAttribute('data-puck-component'),
  )

let uninstall: () => void = () => {}

beforeEach(() => {
  document.body.innerHTML = CANVAS
  setLayerHover(null, 'tree')
  uninstall = installLayerHover(document)
})

afterEach(() => uninstall())

describe('layerIdAt', () => {
  it('maps a pointer target to the innermost block holding it', () => {
    expect(layerIdAt(q('.words'))).toBe('text-1')
    expect(layerIdAt(q('.gap'))).toBe('cols')
    expect(layerIdAt(q('.title'))).toBe('hero')
  })

  it('gives null off any block and for non-elements', () => {
    expect(layerIdAt(q('[data-puck-entry]'))).toBeNull()
    expect(layerIdAt(q('.words').firstChild)).toBeNull()
    expect(layerIdAt(null)).toBeNull()
  })
})

describe('installLayerHover', () => {
  it('a pointer over the page sets the hovered layer, and leaving the page clears it', () => {
    q('.words').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    expect(getLayerHover()).toEqual({ id: 'text-1', from: 'canvas' })
    q('.title').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    expect(getLayerHover().id).toBe('hero')
    document.documentElement.dispatchEvent(new MouseEvent('mouseleave'))
    expect(getLayerHover().id).toBeNull()
    // Puck outlines what the pointer is over on the page; no second outline from us.
    expect(marked()).toEqual([])
  })

  it('a hovered row outlines its block, and only that one', () => {
    setLayerHover('text-1', 'tree')
    expect(marked()).toEqual(['text-1'])
    setLayerHover('hero', 'tree')
    expect(marked()).toEqual(['hero'])
    clearLayerHover('text-1') // a stale leave from the first row changes nothing
    expect(marked()).toEqual(['hero'])
    clearLayerHover('hero')
    expect(marked()).toEqual([])
  })

  it('removes its mark when uninstalled', () => {
    setLayerHover('hero', 'tree')
    uninstall()
    expect(marked()).toEqual([])
  })
})

describe('layerMatches', () => {
  const labelOf = (type: string) =>
    ({ Columns: 'Columns', Text: 'Text', Hero: 'Split hero' })[type] ?? type
  const section = {
    type: 'Columns',
    props: {
      id: 'cols',
      items: [{ type: 'Text', props: { id: 't', _name: 'Shipping note' } }],
    },
  } as unknown as TemplateSection

  it('matches the section name or a nested block name, in any case', () => {
    expect(layerMatches(section, labelOf, 'colu')).toBe(true)
    expect(layerMatches(section, labelOf, 'SHIPPING')).toBe(true)
    expect(layerMatches(section, labelOf, 'hero')).toBe(false)
  })

  it('keeps everything for an empty search', () => {
    expect(layerMatches(section, labelOf, '  ')).toBe(true)
  })
})
