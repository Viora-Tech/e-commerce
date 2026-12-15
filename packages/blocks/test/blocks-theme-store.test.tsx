import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'
import { BLOCKS_IN_GROUPS, BLOCKS_PAGE_SECTIONS } from '../src/sections/blocks-theme'
import { renderBlock } from '../src/slots'
import type { CardProduct } from '../src/types'

type Item = { type: string; props: Record<string, unknown> }

const product = (n: number, extra: Partial<CardProduct> = {}): CardProduct => ({
  id: `p${n}`,
  handle: `mouse-${n}`,
  title: `Mouse ${n}`,
  vendor: 'Lamzu',
  productType: 'Mice',
  pricePaise: 499900,
  mrpPaise: 599900,
  available: 10,
  images: [{ url: `https://cdn.test/m${n}.jpg`, alt: null }],
  ...extra,
})

const loadProducts = vi.fn(async ({ limit }: { limit: number }) =>
  [1, 2, 3, 4, 5, 6].slice(0, limit).map((n) => product(n)),
)
const loadProduct = vi.fn(async (handle: string) => (handle === 'mouse-1' ? product(1) : null))
const collection = (n: number) => ({
  handle: `c${n}`,
  title: `Collection ${n}`,
  imageUrl: `https://cdn.test/c${n}.jpg`,
  productCount: n * 3,
})
const loadCollections = vi.fn(async (handles: string[]) =>
  handles.filter((h) => h === 'c5').map(() => collection(5)),
)
const loadCollectionList = vi.fn(async () => [1, 2, 3, 4].map(collection))
const config = createBlocksConfig(loadProducts, {
  loadProduct,
  loadCollections,
  loadCollectionList,
})
const components = config.components as unknown as Record<
  string,
  ComponentConfig & { defaultProps?: Record<string, unknown> }
>

const html = (item: Item, puck: Record<string, unknown> = {}) =>
  renderToStaticMarkup(renderBlock(item as never, components as never, puck) as never)
const leaf = (type: string, props: Record<string, unknown> = {}): Item => ({
  type,
  props: { ...components[type]?.defaultProps, id: `${type}-1`, ...props },
})
const resolve = async (type: string, props: Record<string, unknown>) => {
  const config = components[type]
  const result = await config?.resolveData?.(
    { props: { ...config.defaultProps, ...props } } as never,
    {} as never,
  )
  return (result as { props: Record<string, unknown> }).props
}
const editing = { metadata: { designMode: true } }

describe('Blocks store blocks', () => {
  it('are blocks a group takes, and Featured products is a page section', () => {
    for (const type of [
      'BlocksBadge',
      'BlocksProductCard',
      'BlocksProductGrid',
      'BlocksGrid',
      'BlocksCollectionCard',
    ])
      expect(BLOCKS_IN_GROUPS, type).toContain(type)
    expect(BLOCKS_PAGE_SECTIONS).toContain('BlocksFeaturedProducts')
    expect(BLOCKS_PAGE_SECTIONS).toContain('BlocksCollectionList')
    expect(BLOCKS_PAGE_SECTIONS).toContain('BlocksImageWithText')
    expect(BLOCKS_PAGE_SECTIONS).toContain('BlocksFeatures')
    expect(BLOCKS_PAGE_SECTIONS).toContain('BlocksNewsletter')
  })

  it('draws a badge as a small pill, nothing without words', () => {
    expect(html(leaf('BlocksBadge'))).toContain('data-slot="badge"')
    expect(html(leaf('BlocksBadge'))).toContain('>New<')
    expect(html(leaf('BlocksBadge', { text: ' ' }))).toBe('')
  })

  it('fills a grid with the newest products, or a named collection', async () => {
    const props = await resolve('BlocksProductGrid', { limit: 3 })
    expect(loadProducts).toHaveBeenLastCalledWith({ collectionHandle: undefined, limit: 3 })
    const out = html(leaf('BlocksProductGrid', props))
    expect(out.match(/data-slot="product-card"/g)).toHaveLength(3)
    expect(out).toContain('href="/products/mouse-2"')
    expect(out).toContain('src="https://cdn.test/m1.jpg"')
    expect(out).toContain('grid-cols-2 md:grid-cols-3 lg:grid-cols-4')
    await resolve('BlocksProductGrid', { collectionHandle: ' mice ', limit: 2 })
    expect(loadProducts).toHaveBeenLastCalledWith({ collectionHandle: 'mice', limit: 2 })
  })

  it('scrolls sideways as a carousel', async () => {
    const props = await resolve('BlocksProductGrid', { layout: 'carousel' })
    const out = html(leaf('BlocksProductGrid', props))
    expect(out).toContain('data-slot="product-carousel"')
    expect(out).toContain('snap-x')
  })

  it('shows stand-in cards and a hint only in the editor when there are no products', () => {
    const empty = leaf('BlocksProductGrid', { resolved: [], limit: 4 })
    expect(html(empty)).toBe('')
    const out = html(empty, editing)
    expect(out.match(/data-placeholder=""/g)).toHaveLength(4)
    expect(out).toContain('No products to show yet')
  })

  it('marks sold out products, and an older grid keeps its card settings as blocks', async () => {
    const soldOut = leaf('BlocksProductGrid', { resolved: [product(1, { available: 0 })] })
    expect(html(soldOut)).toContain('Sold out')
    const old = await resolve('BlocksProductGrid', {
      id: 'g1',
      ratio: 'portrait',
      showBadge: false,
      showVendor: true,
    })
    expect(old).not.toHaveProperty('showBadge')
    expect(old).not.toHaveProperty('ratio')
    const [card] = old.content as Item[]
    expect(card?.props).toMatchObject({ id: 'g1-card', ratio: 'portrait' })
    const types = ((card?.props.content ?? []) as Item[]).map((c) => c.type)
    expect(types).toEqual(['BlocksCardImage', 'BlocksGroup'])
    const out = html(
      leaf('BlocksProductGrid', { ...old, resolved: [product(1, { available: 0 })] }),
    )
    expect(out).not.toContain('Sold out')
    expect(out).toContain('Lamzu')
    expect(out).toContain('aspect-[4/5]')
  })

  it('gives a lone card saved before the card blocks its tree, product and shape kept', async () => {
    const old = await resolve('BlocksProductCard', {
      id: 'c1',
      productHandle: 'mouse-1',
      ratio: 'landscape',
      showBadge: true,
      showVendor: false,
    })
    expect(old).not.toHaveProperty('showBadge')
    expect(old.ratio).toBe('landscape')
    const ids = (old.content as Item[]).map((c) => c.props.id)
    expect(ids).toEqual(['c1-image', 'c1-badge', 'c1-details'])
    const out = html(leaf('BlocksProductCard', old))
    expect(out).toContain('Mouse 1')
    expect(out).toContain('aspect-[4/3]')
  })

  it('draws card blocks only inside a card, a hint in the editor elsewhere', () => {
    expect(html(leaf('BlocksCardTitle'))).toBe('')
    expect(html(leaf('BlocksCardTitle'), editing)).toContain('inside a Product card')
  })

  it('repeats one card tree for every product: picture, badge, title, price, rating, swatches', () => {
    const rated = product(2, {
      rating: { average: 4.6, count: 12 },
      swatches: ['Black', 'Navy Blue', 'Sakura'],
      images: [
        { url: 'https://cdn.test/a.jpg', alt: null },
        { url: 'https://cdn.test/b.jpg', alt: null },
      ],
    })
    const out = html(leaf('BlocksProductGrid', { resolved: [product(1), rated] }))
    expect(out).toContain('Rated 4.6 out of 5 from 12 reviews')
    expect(out).toContain('(12)')
    expect(out).toContain('background:navy')
    expect(out).toContain('>S</span>')
    expect(out).toContain('src="https://cdn.test/b.jpg"')
    // The first product has no reviews: no stars.
    expect(out.match(/Rated /g)).toHaveLength(1)
  })

  it('draws one chosen product as a card, a hint in the editor when none is chosen', async () => {
    const props = await resolve('BlocksProductCard', { productHandle: 'mouse-1' })
    expect(html(leaf('BlocksProductCard', props))).toContain('Mouse 1')
    const none = leaf('BlocksProductCard', { resolved: null })
    expect(html(none)).toBe('')
    expect(html(none, editing)).toContain('Choose a product for this card.')
  })

  it('starts Featured products with a heading row and a four-card grid', () => {
    const fresh = leaf('BlocksFeaturedProducts')
    const content = fresh.props.content as Item[]
    expect(content.map((c) => c.type)).toEqual(['BlocksGroup', 'BlocksProductGrid'])
    const out = html(fresh, editing)
    expect(out).toContain('data-slot="blocks-featured-products"')
    expect(out).toContain('Featured products')
    expect(out).toContain('View all')
    expect(out.match(/data-placeholder=""/g)).toHaveLength(4)
  })

  it("draws a collection card from a chosen collection, or the store's Nth with none chosen", async () => {
    const chosen = await resolve('BlocksCollectionCard', { collectionHandle: 'c5' })
    const out = html(leaf('BlocksCollectionCard', chosen))
    expect(out).toContain('href="/collections/c5"')
    expect(out).toContain('Collection 5')
    expect(out).toContain('15 products')
    const second = await resolve('BlocksCollectionCard', { fallback: 2 })
    expect(html(leaf('BlocksCollectionCard', second))).toContain('Collection 2')
    const overlay = html(leaf('BlocksCollectionCard', { ...second, textPosition: 'overlay' }))
    expect(overlay).toContain('from-black/60')
    const none = leaf('BlocksCollectionCard', { resolved: null })
    expect(html(none)).toBe('')
    expect(html(none, editing)).toContain('Choose a collection for this card.')
  })

  it('lays a grid group out in columns, fewer on a phone', () => {
    const out = html(leaf('BlocksGrid', { columns: 4, phoneColumns: '2' }))
    expect(out).toContain('data-slot="blocks-grid"')
    expect(out).toContain('grid-cols-2 md:grid-cols-3 lg:grid-cols-4')
  })

  it('starts Collection list with a heading row and three cards of the first collections', async () => {
    const fresh = leaf('BlocksCollectionList')
    const [row, grid] = fresh.props.content as Item[]
    expect(row?.type).toBe('BlocksGroup')
    expect(grid?.type).toBe('BlocksGrid')
    const cards = grid?.props.content as Item[]
    expect(cards.map((c) => c.props.fallback)).toEqual([1, 2, 3])
    const out = html(fresh, editing)
    expect(out).toContain('data-slot="blocks-collection-list"')
    expect(out).toContain('Shop by collection')
    expect(out).toContain('href="/collections"')
  })

  it('starts Image with text as a picture half and a words half, picture right on request', () => {
    const fresh = leaf('BlocksImageWithText')
    const [media, words] = (fresh.props.content as Item[]).map((g) => g.props.content as Item[])
    expect(media?.[0]?.type).toBe('BlocksImage')
    expect(words?.map((b) => b.type)).toEqual(['BlocksHeading', 'BlocksText', 'BlocksButton'])
    const left = html(fresh, editing)
    expect(left).toContain('data-slot="blocks-image-with-text"')
    expect(left).toContain('flex-col md:flex-row')
    expect(left).not.toContain('md:flex-row-reverse')
    expect(left).toContain('Choose a picture')
    expect(html(leaf('BlocksImageWithText', { imageSide: 'right' }))).toContain(
      'md:flex-row-reverse',
    )
  })

  it('starts Features with a heading and three icon columns, one column on a phone', () => {
    const fresh = leaf('BlocksFeatures')
    const [heading, grid] = fresh.props.content as Item[]
    expect(heading?.type).toBe('BlocksHeading')
    expect(grid?.type).toBe('BlocksGrid')
    const points = ((grid?.props.content ?? []) as Item[]).map((g) =>
      (g.props.content as Item[]).map((b) => b.type),
    )
    expect(points).toHaveLength(3)
    for (const p of points) expect(p).toEqual(['BlocksIcon', 'BlocksHeading', 'BlocksText'])
    const out = html(fresh)
    expect(out).toContain('data-slot="blocks-features"')
    expect(out).toContain('Why shop with us')
    expect(out).toContain('grid-cols-1 md:grid-cols-3')
    expect(out.match(/data-slot="icon"/g)).toHaveLength(3)
  })

  it('starts Newsletter as a narrow centred heading, text and email signup', () => {
    const fresh = leaf('BlocksNewsletter')
    const [column] = fresh.props.content as Item[]
    expect(column?.type).toBe('BlocksGroup')
    expect(((column?.props.content ?? []) as Item[]).map((b) => b.type)).toEqual([
      'BlocksHeading',
      'BlocksText',
      'BlocksEmailSignup',
    ])
    const out = html(fresh)
    expect(out).toContain('data-slot="blocks-newsletter"')
    expect(out).toContain('Get new drops first')
    expect(out).toContain('type="email"')
    expect(out).toContain('max-width:35rem')
  })
})
