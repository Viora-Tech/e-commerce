import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'
import { BLOCKS_PAGE_SECTIONS } from '../src/sections/blocks-theme'
import { renderBlock } from '../src/slots'
import type { BlocksBrowseView, CardProduct } from '../src/types'

type Item = { type: string; props: Record<string, unknown> }

const product = (n: number): CardProduct => ({
  id: `p${n}`,
  handle: `mouse-${n}`,
  title: `Mouse ${n}`,
  vendor: 'Lamzu',
  productType: null,
  pricePaise: 499900,
  mrpPaise: null,
  available: 5,
  images: [],
})

const view = (extra: Partial<BlocksBrowseView> = {}): BlocksBrowseView => ({
  kind: 'collection',
  path: '/collections/mice',
  title: 'Mice',
  description: 'Light and fast mice.',
  imageUrl: null,
  products: [product(1), product(2)],
  total: 30,
  page: 2,
  pages: 3,
  sort: 'manual',
  sortParam: null,
  sorts: [
    { value: 'manual', label: 'Featured' },
    { value: 'price-ascending', label: 'Price, low to high' },
  ],
  groups: [
    {
      id: 'vendor',
      title: 'Brand',
      param: 'filter.p.vendor',
      type: 'list',
      values: [{ value: 'Lamzu', label: 'Lamzu', count: 2, checked: true }],
      open: true,
    },
  ],
  active: [{ label: 'Lamzu', href: '/collections/mice' }],
  clearHref: '/collections/mice',
  pageHref: '/collections/mice?filter.p.vendor=Lamzu&page={page}',
  ...extra,
})

const components = createBlocksConfig(async () => []).components as unknown as Record<
  string,
  ComponentConfig & { defaultProps?: Record<string, unknown> }
>
const html = (item: Item, metadata: Record<string, unknown> = {}) =>
  renderToStaticMarkup(renderBlock(item as never, components as never, { metadata }) as never)
const section = (): Item => ({
  type: 'BlocksMainCollection',
  props: { ...components.BlocksMainCollection?.defaultProps, id: 'main' },
})

describe('Blocks collection page', () => {
  it('draws the listing: banner, count, sort, filters, chips, cards and pages', () => {
    expect(BLOCKS_PAGE_SECTIONS).toContain('BlocksMainCollection')
    const out = html(section(), { browseView: view() })
    expect(out).toContain('data-slot="blocks-main-collection"')
    expect(out).toMatch(/<h1[^>]*>Mice<\/h1>/)
    expect(out).toContain('Light and fast mice.')
    expect(out).toContain('30 products')
    expect(out).toContain('Price, low to high')
    expect(out).toContain('name="filter.p.vendor"')
    expect(out).toContain('aria-label="Remove filter Lamzu"')
    expect(out.match(/data-slot="product-card"/g)).toHaveLength(2)
    expect(out).toContain('href="/collections/mice?filter.p.vendor=Lamzu&amp;page=3"')
    expect(out).not.toContain('data-slot="empty-state"')
  })

  it('shows the empty state only when nothing matches', () => {
    const out = html(section(), { browseView: view({ products: [], total: 0, pages: 1 }) })
    expect(out).toContain('data-slot="empty-state"')
    expect(out).toContain('No products here yet')
  })

  it('draws nothing without a listing on the live store, a hint in the editor', () => {
    expect(html(section())).toBe('')
    expect(html(section(), { designMode: true })).toContain('Shown on collection and search pages')
  })

  it('draws a search page with its box, the words searched and the results', () => {
    const search: Item = {
      type: 'BlocksMainSearch',
      props: { ...components.BlocksMainSearch?.defaultProps, id: 'search' },
    }
    const out = html(search, { browseView: view({ kind: 'search', q: 'lamzu', path: '/search' }) })
    expect(BLOCKS_PAGE_SECTIONS).toContain('BlocksMainSearch')
    expect(out).toContain('data-slot="blocks-main-search"')
    expect(out).toContain('value="lamzu"')
    expect(out).toContain('30 results for “lamzu”')
    expect(out.match(/data-slot="product-card"/g)).toHaveLength(2)
  })

  it('offers predictive search as a block with a search field', () => {
    const out = html({
      type: 'BlocksPredictiveSearch',
      props: { ...components.BlocksPredictiveSearch?.defaultProps, id: 'ps' },
    })
    expect(out).toContain('data-slot="predictive-search"')
    expect(out).toContain('action="/search"')
    expect(out).toContain('name="q"')
  })
})
