import type { SourceOption } from '@commerce/core/dynamic-sources'
import { describe, expect, it } from 'vitest'
import { hasHiddenEntries, pickerGroups, splitMatch } from './dynamic-source-groups'

const titles = {
  product: 'Product',
  productMetafields: 'Product metafields',
  collection: 'Collection',
  collectionMetafields: 'Collection metafields',
  shop: 'Store',
}
const labelOf = (o: SourceOption) => o.label ?? o.path.split('.').at(-1) ?? o.path

const meta = (type: string, def: string, handle: string, entry: string, key: string) =>
  ({
    path: `metaobjects.${type}.${handle}.${key}`,
    type: 'single_line_text',
    group: 'metaobject',
    label: key,
    entry,
    definition: def,
  }) as SourceOption

const options: SourceOption[] = [
  { path: 'product.title', type: 'single_line_text', group: 'product' },
  { path: 'product.vendor', type: 'single_line_text', group: 'product' },
  {
    path: 'product.metafields.custom.care',
    type: 'multi_line_text',
    group: 'product_metafields',
    label: 'Care',
  },
  { path: 'shop.name', type: 'single_line_text', group: 'shop' },
  meta('color', 'Color', 'black', 'Black', 'label'),
  meta('color', 'Color', 'red', 'Red', 'label'),
  meta('faq', 'FAQ', 'shipping', 'Shipping', 'answer'),
]

describe('pickerGroups', () => {
  it('lists the page resource, its metafields, then the store; entries wait for a search', () => {
    expect(pickerGroups(options, labelOf, titles).map((g) => [g.title, g.rows.length])).toEqual([
      ['Product', 2],
      ['Product metafields', 1],
      ['Store', 1],
    ])
    expect(hasHiddenEntries(options, '')).toBe(true)
    expect(hasHiddenEntries(options, 'x')).toBe(false)
  })

  it('keeps the entry that holds the connected source', () => {
    const groups = pickerGroups(options, labelOf, titles, '', 'metaobjects.faq.shipping.answer')
    expect(groups.map((g) => g.title)).toContain('FAQ · Shipping')
    expect(groups.map((g) => g.title)).not.toContain('Color · Black')
  })

  it('searches every source, entries included, by group title or row', () => {
    expect(pickerGroups(options, labelOf, titles, 'black').map((g) => g.title)).toEqual([
      'Color · Black',
    ])
    expect(pickerGroups(options, labelOf, titles, 'vend').map((g) => g.rows)).toEqual([
      [{ path: 'product.vendor', label: 'vendor' }],
    ])
    expect(pickerGroups(options, labelOf, titles, 'zzz')).toEqual([])
  })
})

describe('splitMatch', () => {
  it('marks each case-insensitive match', () => {
    expect(splitMatch('Large label', 'la')).toEqual([
      { text: 'La', match: true },
      { text: 'rge ', match: false },
      { text: 'la', match: true },
      { text: 'bel', match: false },
    ])
    expect(splitMatch('Title', '')).toEqual([{ text: 'Title', match: false }])
  })
})
