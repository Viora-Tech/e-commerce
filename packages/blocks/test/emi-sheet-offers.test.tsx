import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { dealItems } from '../src/app-blocks/emi-deals-view'
import type { EmiOffersContext, EmiProviderOffer } from '../src/app-blocks/emi-offers-types'
import EmiSheet from '../src/app-blocks/emi-sheet'

const snapmint: EmiProviderOffer = {
  id: 'snapmint',
  monthlyPaise: 300_000,
  estimate: false,
  plans: [
    { months: 3, monthlyPaise: 300_000, downPaymentPaise: null, noCost: true, extraPaise: null },
  ],
  razorpayKeyId: null,
}
const razorpay: EmiProviderOffer = {
  id: 'razorpay',
  monthlyPaise: 300_000,
  estimate: true,
  plans: [
    { months: 3, monthlyPaise: 300_000, downPaymentPaise: null, noCost: null, extraPaise: null },
  ],
  razorpayKeyId: null,
}
const offer = (providers: EmiProviderOffer[]): EmiOffersContext => ({
  amountPaise: 900_000,
  monthlyPaise: 300_000,
  cheapest: providers[0]?.id ?? 'razorpay',
  providers,
})
const noop = () => undefined

describe('EMI sheet, EMI plans tab', () => {
  it('lists EMI on UPI first, each group with its gateway chip, and names the gateways', () => {
    const html = renderToStaticMarkup(
      <EmiSheet
        offer={offer([razorpay, snapmint])}
        startTab="plans"
        deals={[]}
        onChoose={noop}
        busy={false}
        failed={false}
      />,
    )
    expect(html.indexOf('EMI on UPI')).toBeLessThan(html.indexOf('Credit card EMI'))
    expect(html).toContain('No credit card needed')
    expect(html).toContain('via Snapmint')
    expect(html).toContain('via Razorpay')
    expect(html).toContain('Plans come from your connected gateways: Razorpay and Snapmint.')
    // The foot keeps the picked plan (EMI on UPI leads), Buy with EMI and the fine line.
    expect(html).toContain('Snapmint · 3 months')
    expect(html).toContain('Buy with EMI')
    expect(html).toContain('Pick EMI when you pay.')
    // One tab only (no offers): no tab bar.
    expect(html).not.toContain('role="tablist"')
  })

  it('names one gateway plainly', () => {
    const html = renderToStaticMarkup(
      <EmiSheet
        offer={offer([snapmint])}
        startTab="plans"
        deals={[]}
        onChoose={noop}
        busy={false}
        failed={false}
      />,
    )
    expect(html).toContain('Plans come from Snapmint.')
    expect(html).not.toContain('Razorpay')
  })
})

describe('EMI sheet, Buy with EMI', () => {
  it('turns the button off with the reason when the variant cannot be bought', () => {
    const html = renderToStaticMarkup(
      <EmiSheet
        offer={offer([snapmint])}
        startTab="plans"
        deals={[]}
        buyBlocked="soldOut"
        busy={false}
        failed={false}
      />,
    )
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Buy with EMI</)
    expect(html).toContain('Sold out')
  })

  it('shows only the fine line where nothing can be bought (cart, checkout)', () => {
    const html = renderToStaticMarkup(
      <EmiSheet
        offer={offer([snapmint])}
        startTab="plans"
        deals={[]}
        busy={false}
        failed={false}
      />,
    )
    expect(html).not.toContain('Buy with EMI')
    expect(html).toContain('Pick EMI when you pay.')
  })
})

describe('EMI sheet Offers tab', () => {
  const deals = dealItems(
    {
      upi: { type: 'percent', value: -300 },
      bankOffers: [],
      discounts: [
        {
          code: 'SAVE10',
          method: 'percent',
          value: 1000,
          minSubtotalPaise: null,
          minQuantity: null,
        },
      ],
      shipping: { charged: true, freeAbovePaise: 99_900 },
    },
    900_000,
  )

  it('opens on Offers (with its count) with the groups, Save chips and a Copy code button', () => {
    const html = renderToStaticMarkup(
      <EmiSheet
        offer={offer([razorpay])}
        startTab="offers"
        deals={deals}
        busy={false}
        failed={false}
      />,
    )
    expect(html).toContain('role="tablist"')
    expect(html).toContain('aria-selected="true"')
    expect(html).toContain('Payment offers')
    expect(html).toContain('3% off with UPI')
    expect(html).toContain('SAVE10')
    expect(html).toContain('Copy code')
    expect(html).toContain('Free shipping on this item')
    expect(html).toContain('EMI plans')
    expect(html).toContain('class="emi-tabs__count">3<')
    expect(html).toContain('Save ₹270')
    expect(html).toContain('class="emi-deal__code">SAVE10<')
  })

  it('leaves the Offers tab out when there are no offers', () => {
    const html = renderToStaticMarkup(
      <EmiSheet
        offer={offer([razorpay])}
        startTab="plans"
        deals={[]}
        busy={false}
        failed={false}
      />,
    )
    expect(html).not.toContain('Payment offers')
    expect(html).not.toContain('role="tablist"')
  })
})
