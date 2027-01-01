import type { TemplateSection } from '@commerce/core/theme'
import { describe, expect, it } from 'vitest'
import { keepsLayer, type LayerNaming, layerItemKey, searchLayers } from './customize-layer-search'

const FIELDS: Record<string, Record<string, unknown>> = {
  Product: { content: { type: 'slot', label: 'Content' } },
  Group: { content: { type: 'slot', label: 'Content' } },
  Faq: {
    items: {
      type: 'array',
      label: 'Questions',
      arrayFields: { question: { type: 'text' } },
      getItemSummary: (item: { question?: string }) => item.question ?? 'Question',
    },
  },
}

const naming: LayerNaming = {
  labelOf: (type) => ({ Product: 'Product information', Faq: 'FAQ' })[type] ?? type,
  fieldsOf: (type) => FIELDS[type],
  menus: [],
  collections: [],
  itemFallback: (i) => `Item ${i + 1}`,
  itemName: () => () => null,
}

const block = (type: string, id: string, props: Record<string, unknown> = {}) =>
  ({ type, props: { id, ...props } }) as unknown as TemplateSection

const page = [
  block('Product', 'product', {
    content: [
      block('Group', 'group', { content: [block('Price', 'price')] }),
      block('Text', 'note', { text: '<p>Compare-at price note</p>' }),
      block('Badge', 'badge'),
    ],
  }),
  block('Faq', 'faq', {
    items: [
      { question: 'Do you ship abroad?', _key: 'q1' },
      { question: 'Price match?', _key: 'q2' },
    ],
  }),
  block('Hero', 'hero'),
]

describe('searchLayers', () => {
  it('keeps the matching rows at any depth, with the rows around them', () => {
    const found = searchLayers(page, '  PRICE ', naming)
    expect([...found.hits]).toEqual(['price', 'note', layerItemKey('faq', 'q2')])
    expect(found.parents).toEqual(new Set(['product', 'group', 'faq']))
    expect(keepsLayer(found, 'hero')).toBe(false)
    expect(keepsLayer(found, 'badge')).toBe(false)
  })

  it('keeps a section matched by its own name without opening it', () => {
    const found = searchLayers(page, 'faq', naming)
    expect([...found.hits]).toEqual(['faq'])
    expect(found.parents.size).toBe(0)
  })

  it('finds nothing for words no row shows', () => {
    expect(searchLayers(page, 'newsletter', naming).hits.size).toBe(0)
  })
})
