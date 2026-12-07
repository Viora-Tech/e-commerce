import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EMI_EMBED } from '@commerce/core/theme'
import { emiBlocks, emiEmbeds } from '../src/blocks'
import { emiOfferFor } from '../src/offer'
import { emiPlugin } from '../src/plugin'

const block = emiBlocks[0]

describe('EMI & pay later app', () => {
  it('is a builtin app with one settings page and one namespaced block', () => {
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
    // A card: the estimate says "from", whole rupees, no cost claim; the whole card opens the sheet.
    expect(html).toContain('<button type="button" class="emi-card"')
    expect(html).toContain('from ₹1,000/month')
    expect(html).not.toContain('No extra cost')
    expect(html).toContain('Razorpay')
    expect(html).toContain('Cashfree')
    expect(html).toContain('View plans')
    expect(html).toContain('<dialog')
  })

  it('says "No extra cost" on the card for Snapmint terms that add nothing', () => {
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
    expect(html).toContain('₹675/month')
    expect(html).not.toContain('from ₹675')
    expect(html).toContain('No extra cost')
    expect(html).toContain('UPI')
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
