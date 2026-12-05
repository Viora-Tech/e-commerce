import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { EmiOffersContext, EmiProviderOffer } from '../src/app-blocks/emi-offers-types'
import { tileEmiLine } from '../src/app-blocks/emi-offers-view'
import ProductCard from '../src/components/product-card'
import { EmiTileContext, type EmiTileOffer } from '../src/emi-tile'
import { cardShowsEmi } from '../src/sections/imported-defaults'
import type { CardProduct } from '../src/types'

const card = (over: Partial<CardProduct> = {}): CardProduct => ({
  id: 'p1',
  handle: 'claw-corvus-control',
  title: 'Claw Corvus Control',
  vendor: 'Claw',
  productType: 'Mousepads',
  pricePaise: 269_900,
  mrpPaise: null,
  available: 10,
  images: [],
  quickAddVariantId: 'v1',
  ...over,
})

const provider = (monthlyPaise: number, estimate: boolean): EmiProviderOffer => ({
  id: 'snapmint',
  monthlyPaise,
  estimate,
  plans: [{ months: 3, monthlyPaise, downPaymentPaise: null, noCost: null, extraPaise: null }],
  razorpayKeyId: null,
})

const offer = (monthlyPaise: number, estimate: boolean): EmiOffersContext => ({
  amountPaise: 269_900,
  monthlyPaise,
  cheapest: 'snapmint',
  providers: [provider(monthlyPaise, estimate)],
})

const render = (offerFor: EmiTileOffer | null, product = card()) =>
  renderToStaticMarkup(
    <EmiTileContext value={offerFor}>
      <ProductCard product={product} />
    </EmiTileContext>,
  )

describe('EMI line on a product tile', () => {
  it('shows "or ₹X/month with EMI" from the provider plan, inside the tile link', () => {
    const html = render(() => offer(67_475, false))
    expect(html).toContain('<p class="product-card__emi">or ₹675/month with EMI</p>')
    // Plain text in the link: the tile still opens the product.
    expect(html).toMatch(
      /<a href="\/products\/claw-corvus-control"[^>]*>.*product-card__emi.*<\/a>/s,
    )
  })

  it('says "from" when the amount is only worked out from the price', () => {
    expect(render(() => offer(22_492, true))).toContain('or from ₹225/month with EMI')
  })

  it('draws nothing without the page offer (app off, abroad, setting off)', () => {
    expect(render(null)).not.toContain('product-card__emi')
    expect(renderToStaticMarkup(<ProductCard product={card()} />)).not.toContain(
      'product-card__emi',
    )
  })

  it('draws nothing when the price has no offer (below the minimum) or no price', () => {
    expect(render(() => null)).not.toContain('product-card__emi')
    expect(render(() => offer(67_475, false), card({ pricePaise: null }))).not.toContain(
      'product-card__emi',
    )
  })
})

describe('tileEmiLine', () => {
  it('rounds to whole rupees with Indian grouping', () => {
    expect(tileEmiLine(offer(22_449, false))).toEqual({ monthly: '₹224', estimate: false })
    expect(tileEmiLine(offer(22_450, true))).toEqual({ monthly: '₹225', estimate: true })
    expect(tileEmiLine(offer(12_500_000, false))?.monthly).toBe('₹1,25,000')
    expect(tileEmiLine(null)).toBeNull()
  })
})

describe('"Show EMI on product cards" default', () => {
  it('is on for our themes and off for an imported one unless saved', () => {
    expect(cardShowsEmi(undefined, false)).toBe(true)
    expect(cardShowsEmi(undefined, true)).toBe(false)
    expect(cardShowsEmi(true, true)).toBe(true)
  })
})
