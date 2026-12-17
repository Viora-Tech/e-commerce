import { dealItems, EmiOffersBlock } from '@commerce/blocks'
import { EMI_EMBED } from '@commerce/core/theme'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { emiBlocks, emiEmbeds } from '../src/blocks'
import { emiOfferFor } from '../src/offer'
import { emiPlugin } from '../src/plugin'

const block = emiBlocks[0]

describe('EMI & offers app', () => {
  it('draws the offers line under the EMI banner when there are offers', () => {
    const offer = emiOfferFor(
      { minPricePaise: 0, providers: [{ id: 'razorpay', razorpayKeyId: null }] },
      1_349_900,
    )
    const deals = dealItems(
      {
        upi: { type: 'percent', value: -300 },
        bankOffers: [{ title: '10% off on HDFC credit cards', detail: '' }],
        discounts: [],
        shipping: null,
      },
      1_349_900,
    )
    const html = renderToStaticMarkup(<EmiOffersBlock context={offer} deals={deals} />)
    expect(html).toContain('class="emi-deals-line"')
    expect(html).toContain('<strong>2 offers</strong>')
    expect(html).toContain('save up to ₹405')
    expect(html).toContain('View offers')
    // Without offers the banner shows alone.
    const plain = renderToStaticMarkup(<EmiOffersBlock context={offer} />)
    expect(plain).not.toContain('emi-deals-line')
    expect(plain).toContain('class="emi-banner"')
  })

  it('is a builtin app with four pages in the app frame and one namespaced block', () => {
    expect(emiPlugin.name).toBe('EMI & offers')
    expect(emiPlugin.id).toBe('emi-pay-later')
    expect(emiPlugin.kind).toBe('builtin')
    expect(emiPlugin.admin?.pages?.map((p) => p.path)).toEqual([
      '',
      'gateways',
      'placements',
      'offers',
    ])
    expect(emiBlocks.map((b) => b.type)).toEqual(['emi-pay-later/EmiOffers'])
  })

  it('offers the "EMI offers" embed, off until the merchant turns it on', () => {
    expect(emiPlugin.storefront?.embeds).toBe(emiEmbeds)
    const [embed] = emiEmbeds
    // The type the storefront and core read (`emiPlacement`).
    expect(embed?.type).toBe(EMI_EMBED)
    expect(embed?.label).toBe('EMI offers')
    expect(embed?.enabledByDefault).toBe(false)
    expect(Object.keys(embed?.fields ?? {})).toEqual(['underPrice', 'onCards'])
    expect(embed?.defaultProps).toEqual({ underPrice: true, onCards: true })
    expect(embed?.render({})).toBeNull()
  })

  it('draws the offer handed over by the product page', () => {
    const html = renderToStaticMarkup(
      block?.render({
        puck: {
          metadata: {
            appBlockContext: {
              emiOffers: emiOfferFor(
                {
                  minPricePaise: 0,
                  providers: [{ id: 'razorpay', razorpayKeyId: null }, { id: 'cashfree' }],
                },
                1_200_000,
              ),
            },
          },
        },
      }) as React.ReactElement,
    )
    // Without Snapmint, card EMI leads the banner (Razorpay and Cashfree): "Easy EMI", whole
    // rupees, no "0%", the bank marks; no card EMI strip under it. It opens the sheet.
    expect(html).toContain('class="emi-banner"')
    expect(html).toContain('EMI on cards')
    expect(html).not.toContain('No Cost EMI')
    expect(html).toContain('<strong>₹1,000/month</strong>')
    expect(html).toContain('Easy EMI')
    expect(html).not.toContain('0%</text>')
    expect(html).toContain('Credit cards')
    expect(html).toContain('/emi-logos/marks/HDFC.png')
    expect(html).not.toContain('emi-card-line')
    expect(html).toContain('View EMI plans')
    expect(html).toContain('Secured by')
    expect(html).toContain('<dialog')
  })

  it('leads with EMI on UPI for Snapmint, with its own amount', () => {
    const html = renderToStaticMarkup(
      block?.render({
        puck: {
          metadata: {
            appBlockContext: {
              emiOffers: emiOfferFor(
                {
                  minPricePaise: 0,
                  providers: [
                    {
                      id: 'snapmint',
                      terms: [
                        {
                          months: 3,
                          downPaymentPercent: 25,
                          instalmentPercent: 25,
                          minRupees: 199,
                          maxRupees: 100_000,
                        },
                      ],
                    },
                  ],
                },
                269_900,
              ),
            },
          },
        },
      }) as React.ReactElement,
    )
    expect(html).toContain('class="emi-banner emi-banner--upi"')
    expect(html).toContain('EMI on UPI')
    expect(html).toContain('<strong>₹675/month</strong>')
    expect(html).toContain('(3 months)')
    expect(html).toContain('Recommended')
    expect(html).toContain('Pay ₹675 now · No credit card')
    expect(html).toContain('Buy on EMI with Snapmint')
    expect(html).toContain('/emi-logos/snapmint-mark.png')
    expect(html).not.toContain('Card EMI from')
    // No Razorpay: no "Secured by Razorpay".
    expect(html).not.toContain('Secured by')
  })

  it('keeps EMI on UPI first even when card EMI is cheaper, card EMI as a line under it', () => {
    const offer = emiOfferFor(
      {
        minPricePaise: 0,
        providers: [
          { id: 'razorpay', razorpayKeyId: null },
          {
            id: 'snapmint',
            terms: [
              {
                months: 3,
                downPaymentPercent: 25,
                instalmentPercent: 25,
                minRupees: 199,
                maxRupees: 100_000,
              },
            ],
          },
        ],
      },
      2_500_000,
    )
    const html = renderToStaticMarkup(<EmiOffersBlock context={offer} />)
    expect(html).toContain('class="emi-banner emi-banner--upi"')
    expect(html).toContain('class="emi-card-line"')
    expect(html.indexOf('EMI on UPI')).toBeLessThan(html.indexOf('Card EMI from'))
  })

  it('draws nothing without an offer (app off, or price under the minimum)', () => {
    const none = renderToStaticMarkup(block?.render({}) as React.ReactElement)
    const nulled = renderToStaticMarkup(
      block?.render({
        puck: { metadata: { appBlockContext: { emiOffers: null } } },
      }) as React.ReactElement,
    )
    expect(none).toBe('')
    expect(nulled).toBe('')
  })
})
