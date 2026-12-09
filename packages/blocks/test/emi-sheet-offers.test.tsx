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

describe('EMI sheet fine print', () => {
  it('names Snapmint as setting the final plan for a Snapmint plan', () => {
    const html = renderToStaticMarkup(
      <EmiSheet
        offer={offer([snapmint])}
        startTab="cardless"
        deals={[]}
        onChoose={noop}
        busy={false}
        failed={false}
      />,
    )
    expect(html).toContain('Snapmint sets the final plan')
    expect(html).not.toContain('Razorpay')
  })

  it('keeps the bank wording for a Razorpay plan', () => {
    const html = renderToStaticMarkup(
      <EmiSheet
        offer={offer([razorpay])}
        startTab="credit"
        deals={[]}
        onChoose={noop}
        busy={false}
        failed={false}
      />,
    )
    expect(html).toContain('Plans come from Razorpay; your bank sets the final plan.')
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

  it('opens on Offers with the groups and a Copy code button', () => {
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
  })

  it('leaves the Offers tab out when there are no offers', () => {
    const html = renderToStaticMarkup(
      <EmiSheet
        offer={offer([razorpay])}
        startTab="credit"
        deals={[]}
        busy={false}
        failed={false}
      />,
    )
    expect(html).not.toContain('Payment offers')
    expect(html).not.toContain('role="tablist"')
  })
})
