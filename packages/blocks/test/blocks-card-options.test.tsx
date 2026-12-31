import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { namesBetween } from '../src/components/blocks-kit/tab-picked'
import { createBlocksConfig } from '../src/puck-config'
import { picturesWanted } from '../src/sections/blocks-theme-card-tree'
import { renderBlock } from '../src/slots'
import type { CardProduct } from '../src/types'

type Item = { type: string; props: Record<string, unknown> }

const product = (extra: Partial<CardProduct> = {}): CardProduct => ({
  id: 'p1',
  handle: 'lamzu-maya',
  title: 'Lamzu Maya X',
  vendor: 'Lamzu',
  productType: 'Mice',
  pricePaise: 600000,
  mrpPaise: 800000,
  available: 10,
  quickAddVariantId: 'v1',
  images: [1, 2, 3, 4].map((n) => ({ url: `https://cdn.test/${n}.jpg`, alt: null })),
  ...extra,
})

const components = createBlocksConfig(async () => [], { loadProduct: async () => null })
  .components as unknown as Record<string, { defaultProps: Record<string, unknown> }>

/** One card with one block in it, its product given. */
const card = (type: string, props: Record<string, unknown>, p: CardProduct = product()) => {
  const child: Item = { type, props: { ...components[type]?.defaultProps, id: 'c', ...props } }
  const item: Item = {
    type: 'BlocksProductCard',
    props: {
      ...components.BlocksProductCard?.defaultProps,
      id: 'card',
      productHandle: p.handle,
      resolved: p,
      content: [child],
    },
  }
  return renderToStaticMarkup(renderBlock(item as never, components as never, {}) as never)
}

describe('Card blocks, optional looks', () => {
  it('a stock badge says what is true of the product, pre-order before low stock', () => {
    const badge = (p: Partial<CardProduct>) =>
      card('BlocksCardBadge', { kind: 'stock' }, product(p))
    expect(badge({})).not.toContain('data-slot="badge"')
    expect(badge({ available: 5 })).toContain('Low stock')
    expect(badge({ available: 5, preorderOn: true })).toContain('Pre-order')
    expect(badge({ available: 0 })).toContain('Sold out')
    expect(badge({ available: 0, preorder: { buttonLabel: 'Book' } })).toContain('Pre-order')
    expect(badge({ available: 0, comingSoon: true })).toContain('Coming soon')
  })

  it('quick add opens the product page for a pre-order only when asked to', () => {
    const pre = product({ preorderOn: true })
    expect(card('BlocksCardQuickAdd', { label: 'Add to cart' }, pre)).toContain('Add to cart')
    const opens = card('BlocksCardQuickAdd', { preorderOpens: true }, pre)
    expect(opens).toContain('href="/products/lamzu-maya"')
    expect(opens).toContain('Pre-order')
    const gone = card(
      'BlocksCardQuickAdd',
      { preorderOpens: true },
      product({ available: 0, quickAddVariantId: null }),
    )
    expect(gone).toContain('disabled')
  })

  it('quick add names its variant for the Rust page’s plain script, as Rust draws it', () => {
    // storefront-rs `card.rs` writes the same attribute in the same place (`card_script.rs` reads it).
    expect(card('BlocksCardQuickAdd', {})).toContain(
      'data-slot="button" data-variant-id="v1" aria-live="polite"',
    )
    expect(card('BlocksCardQuickAdd', {}, product({ available: 0 }))).toContain(
      'data-slot="button" data-variant-id="v1" disabled="" aria-live="polite"',
    )
    const none = card(
      'BlocksCardQuickAdd',
      { preorderOpens: true },
      product({ available: 0, quickAddVariantId: null }),
    )
    expect(none).not.toContain('data-variant-id')
  })

  it('the percentage saved is never shown on a sold-out product', () => {
    expect(card('BlocksCardPrice', {})).not.toContain('25%')
    expect(card('BlocksCardPrice', { saving: true })).toContain('25%')
    expect(card('BlocksCardPrice', { saving: true }, product({ available: 0 }))).not.toContain(
      '25%',
    )
  })

  it('a title can drop its brand and still names the product to a screen reader', () => {
    const html = card('BlocksCardTitle', { hideBrand: true })
    expect(html).toContain('aria-label="Lamzu Maya X"')
    expect(html).toContain('>Maya X<')
  })

  it('card blocks carry their id only on the store page inside the editor', () => {
    const types = ['Title', 'Price', 'Image', 'QuickAdd', 'Wishlist'].map((t) => `BlocksCard${t}`)
    for (const type of types) {
      const own = (designMode: boolean) =>
        renderToStaticMarkup(
          renderBlock(
            {
              type: 'BlocksProductCard',
              props: {
                ...components.BlocksProductCard?.defaultProps,
                id: 'card',
                resolved: product(),
                content: [{ type, props: { ...components[type]?.defaultProps, id: 'leaf' } }],
              },
            },
            components as never,
            { isEditing: false, metadata: { designMode } },
          ),
        ).includes('data-block-id="leaf"')
      expect([type, own(true)]).toEqual([type, true])
      // Quick add fills the card by default, so its own box carries the id for everyone already.
      if (type !== 'BlocksCardQuickAdd') expect([type, own(false)]).toEqual([type, false])
    }
  })

  it('the heart names its product for an imported theme’s own wishlist', () => {
    expect(card('BlocksCardWishlist', {})).toContain('data-wishlist-handle="lamzu-maya"')
  })

  it('a film strip sends one picture and a dot per other picture', () => {
    const html = card('BlocksCardImage', { scrub: true, scrubLook: 'strip' })
    expect(html).toContain('1.jpg')
    expect(html).not.toContain('2.jpg')
  })

  it('a grid asks for more pictures only when its card scrubs through them', () => {
    const image = (props: object) => [
      { type: 'BlocksGroup', props: { content: [{ type: 'BlocksCardImage', props }] } },
    ]
    expect(picturesWanted(image({ pictures: 4 }))).toBe(2)
    expect(picturesWanted(image({ scrub: true, pictures: 4 }))).toBe(4)
    expect(picturesWanted(image({ scrub: true }))).toBe(2)
  })
})

describe('Tabs heading', () => {
  it('a boxed card puts its blocks in one box and keeps quick add reachable by keyboard', () => {
    const inBox = (type: string, boxed: boolean | undefined) =>
      renderToStaticMarkup(
        renderBlock(
          {
            type: 'BlocksProductCard',
            props: {
              ...components.BlocksProductCard?.defaultProps,
              id: 'card',
              productHandle: 'lamzu-maya',
              resolved: product(),
              boxed,
              content: [{ type, props: { ...components[type]?.defaultProps, id: 'c' } }],
            },
          } as never,
          components as never,
          {},
        ) as never,
      )
    expect(inBox('BlocksCardQuickAdd', true)).toContain('[container-type:inline-size]')
    expect(inBox('BlocksCardQuickAdd', true)).toContain('group-focus-within/card:opacity-100!')
    expect(inBox('BlocksCardTitle', true)).not.toContain('text-sm!')
    // Saved before the setting: as it was.
    expect(components.BlocksProductCard?.defaultProps).not.toHaveProperty('boxed')
    expect(inBox('BlocksCardQuickAdd', undefined)).not.toContain('container-type')
  })

  it('rolls through the names between two tabs, either way', () => {
    const labels = ['A', 'B', 'C', 'D']
    expect(namesBetween({ labels, from: 0, to: 2 })).toEqual(['A', 'B', 'C'])
    expect(namesBetween({ labels, from: 3, to: 2 })).toEqual(['D', 'C'])
  })
})
