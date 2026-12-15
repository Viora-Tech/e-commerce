import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { valueBuyable, variantFor } from '../src/components/blocks-theme/blocks-pdp-variant-match'
import { createBlocksConfig } from '../src/puck-config'
import { BLOCKS_PAGE_SECTIONS } from '../src/sections/blocks-theme'
import { renderBlock } from '../src/slots'
import type { ProductDetail } from '../src/types'

type Item = { type: string; props: Record<string, unknown> }

const variant = (
  id: string,
  values: string[],
  extra: Partial<ProductDetail['variants'][number]> = {},
) => ({
  id,
  title: id,
  sku: null,
  pricePaise: 499900,
  mrpPaise: 599900,
  available: 10,
  purchasable: true,
  optionValueIds: values,
  imageUrl: null,
  ...extra,
})

const product: ProductDetail = {
  id: 'p1',
  handle: 'mouse',
  title: 'Lamzu Atlantis',
  description: 'Light and fast.',
  vendor: 'Lamzu',
  productType: 'Mice',
  images: [
    { url: 'https://cdn.test/a.jpg', alt: null },
    { url: 'https://cdn.test/b.jpg', alt: null },
  ],
  options: [
    {
      id: 'o1',
      name: 'Colour',
      values: [
        { id: 'black', value: 'Black' },
        { id: 'white', value: 'White' },
      ],
    },
    {
      id: 'o2',
      name: 'Size',
      values: [
        { id: 's', value: 'Small' },
        { id: 'l', value: 'Large' },
      ],
    },
  ],
  variants: [
    variant('v1', ['black', 's']),
    variant('v2', ['black', 'l'], { available: 0, purchasable: false }),
    variant('v3', ['white', 's'], { available: 3 }),
  ],
}

const components = createBlocksConfig(async () => []).components as unknown as Record<
  string,
  ComponentConfig & { defaultProps?: Record<string, unknown> }
>
const html = (item: Item, metadata: Record<string, unknown> = {}) =>
  renderToStaticMarkup(renderBlock(item as never, components as never, { metadata }) as never)
const section = (): Item => ({
  type: 'BlocksMainProduct',
  props: { ...components.BlocksMainProduct?.defaultProps, id: 'main' },
})

describe('Blocks product page', () => {
  it('is a page section that starts as a gallery half and a buy box half', () => {
    expect(BLOCKS_PAGE_SECTIONS).toContain('BlocksMainProduct')
    const [media, details] = section().props.content as Item[]
    expect(((media?.props.content ?? []) as Item[]).map((b) => b.type)).toEqual([
      'BlocksProductGallery',
    ])
    expect(((details?.props.content ?? []) as Item[]).map((b) => b.type)).toEqual([
      'BlocksProductTitle',
      'BlocksProductRating',
      'BlocksProductPrice',
      'BlocksVariantPicker',
      'BlocksStockNote',
      'BlocksBuyButtons',
      'BlocksDeliveryEstimate',
      'BlocksProductDescription',
      'KitAccordion',
      'BlocksProductShare',
    ])
  })

  it("draws the page's product: title, price, variants, buy buttons, rows", () => {
    const out = html(section(), {
      product,
      appBlockContext: { rating: { rating: 4.5, count: 8 } },
    })
    expect(out).toContain('data-slot="blocks-main-product"')
    expect(out).toMatch(/<h1[^>]*>Lamzu Atlantis<\/h1>/)
    expect(out).toContain('Rated 4.5 out of 5 from 8 reviews')
    expect(out).toContain('data-slot="variant-picker"')
    expect(out).toContain('>Black<')
    expect(out).toContain('Add to cart')
    expect(out).toContain('Buy it now')
    expect(out).toContain('Inclusive of all taxes')
    expect(out).toContain('Shipping')
    expect(out).toContain('Light and fast.')
  })

  it('draws nothing without a product on the live store, hints in the editor', () => {
    expect(html(section())).toBe('')
    expect(html(section(), { designMode: true })).toContain('Shown on product pages')
  })

  it('picks the variant with the other values kept, else any with the value', () => {
    const black = product.variants[0]
    expect(variantFor(product, black, 'o1', 'white')?.id).toBe('v3')
    expect(variantFor(product, black, 'o2', 'l')?.id).toBe('v2')
    expect(valueBuyable(product, black, 'o2', 'l')).toBe(false)
    expect(valueBuyable(product, black, 'o1', 'white')).toBe(true)
  })
})
