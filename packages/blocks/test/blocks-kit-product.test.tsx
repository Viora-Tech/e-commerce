import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import StoreActionsProvider from '../src/components/store-actions-provider'
import { createBlocksConfig } from '../src/puck-config'
import { renderBlock } from '../src/slots'
import type { NotifyMeFormProps, ProductDetail } from '../src/types'

type Def = {
  defaultProps: Record<string, unknown>
  resolveData?: (item: { props: Record<string, unknown> }) => Promise<{
    props: Record<string, unknown>
  }>
}

const product = (sold = false) =>
  ({
    id: 'p1',
    handle: 'claw-aquila',
    title: 'Claw Aquila',
    description: 'a long description',
    images: [1, 2].map((n) => ({ url: `https://cdn.test/${n}.jpg`, alt: null })),
    options: [
      {
        id: 'o1',
        name: 'Colour',
        values: [
          { id: 'black', value: 'Black' },
          { id: 'purple', value: 'Purple' },
        ],
      },
    ],
    variants: ['black', 'purple'].map((c, n) => ({
      id: `v-${c}`,
      title: c,
      pricePaise: 269900,
      mrpPaise: 349900,
      available: sold ? 0 : 3,
      purchasable: !sold,
      optionValueIds: [c],
      imageUrl: `https://cdn.test/${n + 1}.jpg`,
    })),
  }) as unknown as ProductDetail

const NotifyMe = ({ variantId, widget }: NotifyMeFormProps) => (
  <form data-variant={variantId} data-display={widget?.display} />
)

const components = createBlocksConfig(async () => [], {
  loadProductDetail: async (handle) =>
    handle === 'claw-aquila' ? { product: product(), notify: null } : null,
}).components as unknown as Record<string, Def>

/** A Product block with one block in it. */
const draw = (
  resolved: unknown,
  type = 'BlocksProductTitle',
  props: Record<string, unknown> = {},
  puck: Record<string, unknown> = {},
) =>
  renderToStaticMarkup(
    <StoreActionsProvider addToCart={async () => undefined}>
      {
        renderBlock(
          {
            type: 'KitProduct',
            props: {
              ...components.KitProduct?.defaultProps,
              id: 'kp',
              resolved,
              content: [{ type, props: { ...components[type]?.defaultProps, id: 'c', ...props } }],
            },
          } as never,
          components as never,
          puck,
        ) as never
      }
    </StoreActionsProvider>,
  )

describe('Product block (a chosen product sold on any page)', () => {
  it('finds its product by handle, and an unknown one is nothing on the live site', async () => {
    const found = await components.KitProduct?.resolveData?.({
      props: { productHandle: ' claw-aquila ' },
    })
    expect(found?.props.resolved).toMatchObject({ product: { id: 'p1' } })
    const missing = await components.KitProduct?.resolveData?.({ props: { productHandle: 'gone' } })
    expect(missing?.props.resolved).toBeNull()
    expect(draw(null)).toBe('')
    expect(draw(null, undefined, {}, { isEditing: true })).toContain('Choose a product')
  })

  it('its blocks read the chosen product, the title as a section heading when asked', () => {
    expect(draw({ product: product() })).toContain('<h1')
    const h2 = draw({ product: product() }, 'BlocksProductTitle', { level: 'h2', size: 'heading' })
    expect(h2).toContain('<h2')
    expect(h2).toContain('Claw Aquila')
  })

  it('a sold out product takes names only with the option on and the app covering it', () => {
    const sold = { product: product(true), notify: { whatsappEnabled: false, widget: null } }
    const puck = { metadata: { NotifyMe } }
    const on = { showNotify: true }
    expect(draw(sold, 'BlocksBuyButtons', on, puck)).toContain('data-variant="v-black"')
    expect(draw(sold, 'BlocksBuyButtons', {}, puck)).not.toContain('data-variant')
    expect(draw({ product: product(true) }, 'BlocksBuyButtons', on, puck)).toContain('Sold out')
    expect(
      draw({ product: product(), notify: sold.notify }, 'BlocksBuyButtons', on, puck),
    ).not.toContain('data-variant')
  })

  it('fine swatches show the variant pictures', () => {
    const html = draw({ product: product() }, 'BlocksVariantPicker', {
      look: 'swatches',
      fine: true,
    })
    expect(html).toContain('cdn.test/2.jpg')
    expect(draw({ product: product() }, 'BlocksVariantPicker', { look: 'swatches' })).not.toContain(
      'cdn.test',
    )
  })

  it('a framed gallery has its own arrows and one thumbnail per picture', () => {
    const html = draw({ product: product() }, 'BlocksProductGallery', { framed: true })
    expect(html).toContain('aria-label="Next picture"')
    expect(html).toContain('aria-label="Picture 2 of 2"')
    expect(draw({ product: product() }, 'BlocksProductGallery')).not.toContain('Next picture')
  })
})
