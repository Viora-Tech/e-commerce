import { dealItems, EmiOffersBlock } from '@commerce/blocks'
import { EMI_EMBED } from '@commerce/core/theme'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { emiBlocks, emiEmbeds } from '../src/blocks'
import { emiOfferFor } from '../src/offer'
import { emiPlugin } from '../src/plugin'

const block = emiBlocks[0]

describe('EMI & offers app', () => {
  it('draws the Offers card beside the EMI card when there are offers', () => {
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
    expect(html).toContain('emi-card emi-card--offers')
    expect(html).toContain('<strong>2 offers</strong>')
    expect(html).toContain('save up to ₹405')
    expect(html).toContain('View offers')
    // Without offers the cards are as before.
    const plain = renderToStaticMarkup(<EmiOffersBlock context={offer} />)
    expect(plain).not.toContain('emi-card--offers')
    expect(plain).toContain('emi-cards--one')
  })

  it('is a builtin app with one settings page and one namespaced block', () => {
    expect(emiPlugin.name).toBe('EMI & offers')
    expect(emiPlugin.id).toBe('emi-pay-later')
    expect(emiPlugin.kind).toBe('builtin')
    expect(emiPlugin.admin?.pages?.map((p) => p.path)).toEqual([''])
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
    // One card EMI card (Razorpay and Cashfree): "EMI on cards", whole rupees, no cost claim,
    // the four bank tiles; no cardless card without Snapmint. The card opens the sheet.
    expect(html).toContain('class="emi-cards emi-cards--one"')
    expect(html).toContain('EMI on cards')
    expect(html).not.toContain('No Cost EMI')
    expect(html).toContain('<strong>₹1,000</strong>')
    expect(html).toContain('/emi-logos/marks/HDFC.png')
    expect(html).not.toContain('+')
    expect(html).toContain('View plans')
    expect(html).toContain('Secured by')
    expect(html).toContain('<dialog')
  })

  it('shows the cardless card for Snapmint with its own amount', () => {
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
    expect(html).toContain('Cardless EMI · Pay later')
    expect(html).toContain('<strong>₹675</strong>')
    expect(html).toContain('/emi-logos/snapmint.png')
    expect(html).not.toContain('EMI on cards')
    // No Razorpay: no "Secured by Razorpay".
    expect(html).not.toContain('Secured by')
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
