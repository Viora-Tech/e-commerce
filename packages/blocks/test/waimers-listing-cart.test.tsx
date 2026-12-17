import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { sortHref } from '../src/components/blocks-theme/blocks-browse-sort-href'
import { emptyShows } from '../src/components/blocks-theme/blocks-empty-when'
import { createBlocksConfig } from '../src/puck-config'
import { renderBlock } from '../src/slots'
import type { BlocksBrowseView, BlocksCartView } from '../src/types'

const components = createBlocksConfig(async () => []).components as unknown as Record<
  string,
  ComponentConfig & { defaultProps?: Record<string, unknown> }
>

const html = (type: string, props: object, metadata: object = {}) =>
  renderToStaticMarkup(
    renderBlock(
      { type, props: { ...components[type]?.defaultProps, ...props, id: 'x' } } as never,
      components as never,
      { metadata: metadata as never },
    ) as never,
  )

const browse = (extra: Partial<BlocksBrowseView> = {}): BlocksBrowseView => ({
  kind: 'collection',
  path: '/collections/mice',
  title: 'Mice',
  description: null,
  imageUrl: null,
  products: [],
  total: 30,
  page: 1,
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

const cart = (extra: Partial<BlocksCartView> = {}): BlocksCartView => ({
  lines: [
    {
      id: 'l1',
      variantId: 'v1',
      productHandle: 'mouse',
      productTitle: 'Lamzu Atlantis',
      variantTitle: 'Black',
      imageUrl: null,
      quantity: 2,
      unitPricePaise: 499900,
      linePaise: 999800,
      available: 5,
      preorder: null,
      priceChanged: false,
    },
  ],
  itemCount: 2,
  subtotalPaise: 999800,
  discount: null,
  totalPaise: 999800,
  shippingLabel: 'Free',
  freeShippingPaise: null,
  taxNote: 'Taxes included.',
  paymentLabels: ['UPI', 'Cards', 'Cash on delivery'],
  shopHref: '/collections',
  priceChangedNote: '',
  ...extra,
})

describe('collection and search looks', () => {
  it('writes the count in the panel banner only when asked', () => {
    const on = html(
      'BlocksCollectionBanner',
      { look: 'panel', showCount: true },
      { browseView: browse() },
    )
    expect(on).toContain('30 products')
    expect(html('BlocksCollectionBanner', {}, { browseView: browse() })).not.toContain(
      '30 products',
    )
  })

  it('links each sort order to the same filters on the first page', () => {
    const href = sortHref(browse({ page: 2 }), 'price-ascending')
    expect(href).toContain('filter.p.vendor=Lamzu')
    expect(href).toContain('price-ascending')
    expect(href).not.toContain('page=')
  })

  it('tells an empty collection, an empty filter and a search with no words apart', () => {
    const nothing = browse({ total: 0, active: [] })
    const filtered = browse({ total: 0 })
    expect(emptyShows('nothing', nothing, undefined)).toBe(true)
    expect(emptyShows('filtered', nothing, undefined)).toBe(false)
    expect(emptyShows('filtered', filtered, undefined)).toBe(true)
    expect(emptyShows('results', browse(), undefined)).toBe(true)
  })
})

describe('cart looks', () => {
  it('draws payment logos with their names for a screen reader, other words as words', () => {
    const out = html('BlocksCheckoutButton', { look: 'raised' }, { cartView: cart() })
    expect(out.match(/<svg/g)?.length).toBeGreaterThanOrEqual(4)
    expect(out).toContain('<span class="sr-only">Cards</span>')
    expect(out).toContain('Cash on delivery')
    expect(out).not.toContain('checkout-bar')
  })

  it('pins the total and the button on phones only when asked', () => {
    const out = html(
      'BlocksCheckoutButton',
      { look: 'raised', phoneBar: true },
      { cartView: cart() },
    )
    expect(out).toContain('data-slot="checkout-bar"')
    expect(out.match(/href="\/checkout\/start"/g)).toHaveLength(2)
  })

  it('adds the code field and the UPI price to the summary, and nothing without them', () => {
    const metadata = {
      cartView: cart({ freeShippingPaise: 1499900, upi: { totalPaise: 979804, savePaise: 19996 } }),
      cartActions: { discountField: <b>code field</b> },
    }
    const on = html(
      'BlocksCartSummary',
      { look: 'large', showCode: true, showFree: true, showUpi: true },
      metadata,
    )
    expect(on).toContain('code field')
    expect(on).toContain('role="progressbar"')
    expect(on).toContain('with UPI')
    const off = html('BlocksCartSummary', {}, metadata)
    expect(off).not.toContain('code field')
    expect(off).not.toContain('with UPI')
  })

  it('lists what Buy again could not add over the soft lines', () => {
    const cartView = cart({ skipped: { titles: ['Old mouse'], more: 2 } })
    expect(html('BlocksCartLines', { look: 'soft' }, { cartView })).toContain('and 2 more')
    expect(html('BlocksCartLines', {}, { cartView })).not.toContain('Old mouse')
  })
})
