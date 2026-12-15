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

describe('Filters block settings (frame 68)', () => {
  const colour = {
    id: 'colour',
    title: 'Colour',
    param: 'filter.m.colour',
    type: 'list' as const,
    values: [
      { value: 'red', label: 'Red', count: 7, checked: false },
      { value: 'moss', label: 'Moss', count: 3, checked: false },
    ],
    open: true,
  }
  const filters = (props: Record<string, unknown>) =>
    html(
      {
        type: 'BlocksFacetFilters',
        props: { ...components.BlocksFacetFilters?.defaultProps, ...props, id: 'f' },
      },
      { browseView: view({ groups: [colour] }) },
    )

  it('draws a block saved before the settings as the sidebar, with counts', () => {
    const out = filters({})
    expect(out).not.toContain('data-filters-wide')
    expect(out).toContain('>7</span>')
    expect(out).not.toContain('Sort by')
    expect(out).not.toContain('background-color:red')
  })

  it('top bar and drawer, sort menu, no counts, colour dots only for known colours', () => {
    const bar = filters({ layout: 'bar', showSort: true, showCounts: false, swatches: true })
    expect(bar).toContain('data-filters-wide')
    expect(bar).toContain('name="bar-menus"')
    expect(bar).toContain('Sort by')
    expect(bar).not.toContain('>7</span>')
    // In the row of menus and in the phone's sheet.
    expect(bar.match(/background-color:/g)).toHaveLength(2)
    const drawer = filters({ layout: 'drawer' })
    expect(drawer).not.toContain('side-colour')
    expect(drawer.match(/<form/g)).toHaveLength(1)
  })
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
