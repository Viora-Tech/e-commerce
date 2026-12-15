import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api-client', () => ({ api: {} }))

import { itemBlockRows } from './customize-item-blocks'
import { type StoreMenus, storeItemName } from './customize-store-menus'

const STORE: StoreMenus = {
  menus: [],
  footerHandles: [],
  collections: [
    { handle: 'mousepads', title: 'Mousepads' },
    { handle: 'glass-pads', title: 'Glass pads' },
  ],
}

const FIELDS = {
  handles: {
    type: 'array',
    label: 'Collections',
    getItemSummary: () => 'Collection',
    arrayFields: { handle: { type: 'text' } },
  },
}

const props = { handles: [{ handle: 'mousepads' }, { handle: 'glass-pads' }, { handle: 'gone' }] }
const fallback = (at: number) => `Block ${at + 1}`

describe('storeItemName for Collection list blocks', () => {
  it('names each block by its collection title, numbering a missing one', () => {
    const nameOf = (list: string, item: Record<string, unknown>) =>
      storeItemName(STORE, 'CollectionList', list, item)
    expect(itemBlockRows(props, FIELDS, fallback, nameOf).map((r) => r.title)).toEqual([
      'Mousepads',
      'Glass pads',
      'Collection 3',
    ])
  })

  it('numbers every block while the collections are not loaded yet', () => {
    const nameOf = (list: string, item: Record<string, unknown>) =>
      storeItemName(null, 'CollectionList', list, item)
    expect(itemBlockRows(props, FIELDS, fallback, nameOf).map((r) => r.title)).toEqual([
      'Collection 1',
      'Collection 2',
      'Collection 3',
    ])
  })

  it('leaves other sections alone', () => {
    expect(storeItemName(STORE, 'Header', 'handles', { handle: 'mousepads' })).toBeNull()
  })
})
