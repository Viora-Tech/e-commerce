import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'
import { hiddenPackSections } from '../src/section-categories'
import { BLOCKS_PAGE_SECTIONS } from '../src/sections/blocks-theme'
import { renderBlock } from '../src/slots'
import type { CardProduct } from '../src/types'

type Item = { type: string; props: Record<string, unknown> }

const product = (n: number): CardProduct => ({
  id: `p${n}`,
  handle: `mouse-${n}`,
  title: `Mouse ${n}`,
  vendor: null,
  productType: null,
  pricePaise: 100000,
  mrpPaise: null,
  available: 3,
  images: [],
})
const loadProducts = vi.fn(async ({ limit }: { limit: number }) =>
  [1, 2, 3, 4, 5].slice(0, limit).map(product),
)
const loadRecentlyViewed = vi.fn(async () => [product(7), product(8)])
const components = createBlocksConfig(loadProducts, { loadRecentlyViewed })
  .components as unknown as Record<
  string,
  ComponentConfig & { defaultProps?: Record<string, unknown> }
>

const fresh = (type: string): Item => ({
  type,
  props: { ...components[type]?.defaultProps, id: type },
})
const html = (item: Item, metadata: Record<string, unknown> = {}) =>
  renderToStaticMarkup(renderBlock(item as never, components as never, { metadata }) as never)
const SECTIONS = [
  'BlocksSlideshow',
  'BlocksLogoList',
  'BlocksTestimonials',
  'BlocksFaq',
  'BlocksRichText',
  'BlocksVideo',
  'BlocksMultirow',
  'BlocksRelatedProducts',
  'BlocksRecentlyViewed',
  'BlocksSaleBanner',
  'BlocksContactForm',
]

describe('Blocks content sections', () => {
  it('are page sections that hide their older namesakes in a Blocks theme', () => {
    for (const t of SECTIONS) expect(BLOCKS_PAGE_SECTIONS, t).toContain(t)
    const hidden = hiddenPackSections(['blocks'])
    for (const t of ['RichText', 'Testimonials', 'Faq', 'LogoList', 'Video', 'RelatedProducts'])
      expect(hidden.has(t), t).toBe(true)
  })

  it('draw from their starting groups and blocks', () => {
    for (const t of SECTIONS) {
      const out = html(fresh(t), { designMode: true })
      expect(out.length, t).toBeGreaterThan(50)
    }
    expect(html(fresh('BlocksSlideshow'))).toContain('data-slot="slide"')
    expect(html(fresh('BlocksFaq'))).toContain('How long does delivery take?')
    expect(html(fresh('BlocksTestimonials'))).toContain('Aarav, Pune')
    expect(html(fresh('BlocksContactForm'))).toContain('Get in touch')
  })

  it("fills a grid with the product's related products, or the shopper's recently viewed", async () => {
    const grid = components.BlocksProductGrid
    const related = await grid?.resolveData?.(
      { props: { ...grid.defaultProps, source: 'related', limit: 3 } } as never,
      {
        metadata: {
          product: { id: 'p2', collection: { title: 'Mice', url: '/collections/mice' } },
        },
      } as never,
    )
    expect(loadProducts).toHaveBeenLastCalledWith({ collectionHandle: 'mice', limit: 4 })
    const ids = ((related as { props: { resolved: CardProduct[] } }).props.resolved ?? []).map(
      (p) => p.id,
    )
    expect(ids).toEqual(['p1', 'p3', 'p4'])
    const recent = await grid?.resolveData?.(
      { props: { ...grid.defaultProps, source: 'recent', limit: 4 } } as never,
      { metadata: {} } as never,
    )
    expect(
      (recent as { props: { resolved: CardProduct[] } }).props.resolved.map((p) => p.handle),
    ).toEqual(['mouse-7', 'mouse-8'])
  })
})
