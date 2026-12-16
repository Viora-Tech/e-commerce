import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'
import { BLOCKS_PAGE_SECTIONS } from '../src/sections/blocks-theme'
import { renderBlock } from '../src/slots'
import type { BlocksCartView } from '../src/types'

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
  discount: { label: 'WELCOME10', paise: 99980 },
  totalPaise: 899820,
  shippingLabel: 'Free',
  freeShippingPaise: 1499900,
  taxNote: 'Inclusive of all taxes.',
  paymentLabels: ['UPI', 'Cards'],
  shopHref: '/collections',
  priceChangedNote: 'Price changed',
  ...extra,
})

const components = createBlocksConfig(async () => []).components as unknown as Record<
  string,
  ComponentConfig & { defaultProps?: Record<string, unknown> }
>
const html = (metadata: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    renderBlock(
      {
        type: 'BlocksMainCart',
        props: { ...components.BlocksMainCart?.defaultProps, id: 'cart' },
      } as never,
      components as never,
      { metadata },
    ) as never,
  )

describe('Blocks cart page', () => {
  it('draws the lines, note, free shipping bar, totals and Check out', () => {
    expect(BLOCKS_PAGE_SECTIONS).toContain('BlocksMainCart')
    const out = html({ cartView: cart() })
    expect(out).toContain('data-slot="blocks-main-cart"')
    expect(out).toContain('2 items')
    expect(out).toContain('Lamzu Atlantis')
    expect(out).toContain('>Remove</button>')
    expect(out).toContain('id="blocks-cart-note"')
    expect(out).toContain('more for free shipping')
    expect(out).toContain('WELCOME10')
    expect(out).toContain('href="/checkout/start"')
    expect(out).not.toContain('data-slot="empty-state"')
  })

  it('shows only the empty state for an empty cart', () => {
    const out = html({ cartView: cart({ lines: [], itemCount: 0 }) })
    expect(out).toContain('Your cart is empty')
    expect(out).not.toContain('data-slot="cart-contents"')
  })

  it("draws the empty state under the editor's sample lines, and nowhere else", () => {
    const sample = cart({ sample: true })
    const editor = html({ cartView: sample, designMode: true })
    expect(editor).toContain('Lamzu Atlantis')
    expect(editor).toContain('Your cart is empty')
    expect(html({ cartView: cart(), designMode: true })).not.toContain('Your cart is empty')
    expect(html({ cartView: sample })).not.toContain('Your cart is empty')
  })

  it('draws nothing without a cart on the live store', () => {
    expect(html()).toBe('')
  })
})
