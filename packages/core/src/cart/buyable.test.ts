/** SOURCE OF TRUTH: tests for "can be bought now" — WHAT: stock, untracked, pre-order by switch and by campaign, limits, launch dates, and the price and kind each gives / WHY: the cart offers a product only on this answer, so it must match Add to cart */
import { describe, expect, it } from 'vitest'
import type { PreorderCampaignTerms } from '../preorder/campaigns'
import { type BuyableRow, buyState } from './buyable'

const row = (over: Partial<BuyableRow> = {}): BuyableRow => ({
  variantId: 'v',
  pricePaise: 10_000,
  trackInventory: true,
  giftCard: false,
  launchAt: null,
  onHand: 0,
  reserved: 0,
  preorderCampaignId: null,
  preorderOverride: null,
  preorderEnabled: false,
  preorderShipDate: null,
  preorderShipsInDays: null,
  preorderLimit: null,
  preorderButtonLabel: 'Pre-order',
  preorderPaymentMode: 'full',
  preorderDepositPaise: null,
  preorderDepositPercent: null,
  preorderOwn: [],
  ...over,
})

const campaign = (over: Partial<PreorderCampaignTerms> = {}): PreorderCampaignTerms => ({
  id: 'c',
  name: 'Winter',
  status: 'active',
  shipDate: null,
  shipsInDays: null,
  limit: null,
  paymentMode: 'full',
  depositPaise: null,
  depositPercent: null,
  discountType: 'percentage',
  discountValue: 10,
  marketIds: [],
  locationIds: [],
  channels: ['online_store'],
  mixedCart: 'split',
  soldOutInCart: 'preorder',
  content: {},
  design: {},
  ...over,
})

describe('buyState', () => {
  it('sells from stock, or without counting it, and not at all when sold out', () => {
    expect(buyState(row({ onHand: 1 }))?.kind).toBe('stock')
    expect(buyState(row({ trackInventory: false }))?.kind).toBe('stock')
    expect(buyState(row())).toBeNull()
    expect(buyState(row({ onHand: 2, reserved: 2 }))).toBeNull()
  })

  it('needs a price and a launch that has passed', () => {
    expect(buyState(row({ onHand: 1, pricePaise: null }))).toBeNull()
    expect(buyState(row({ onHand: 1, launchAt: new Date(Date.now() + 60_000) }))).toBeNull()
  })

  it('sells past stock on pre-order until the limit is used up', () => {
    const on = { preorderEnabled: true }
    expect(buyState(row(on))).toMatchObject({ kind: 'preorder', pricePaise: 10_000 })
    const limited = { ...on, preorderLimit: 2 }
    expect(buyState(row({ ...limited, reserved: 1 }))?.kind).toBe('preorder')
    expect(buyState(row({ ...limited, reserved: 2 }))).toBeNull()
    // The limit counts where the pre-order is held, not over every warehouse (#1538).
    expect(buyState(row({ ...limited, reserved: 2, homeOnHand: 0, homeReserved: 1 }))?.kind).toBe(
      'preorder',
    )
    // This variant does not take pre-orders.
    expect(buyState(row({ ...on, preorderOverride: { enabled: false } }))).toBeNull()
  })

  it('is stock while there is stock, though the line is marked a pre-order by the switch', () => {
    expect(buyState(row({ preorderEnabled: true, onHand: 3 }))).toMatchObject({
      kind: 'stock',
      linePreorder: true,
    })
    expect(buyState(row({ onHand: 3 }), campaign())).toMatchObject({
      kind: 'stock',
      pricePaise: 10_000,
      linePreorder: false,
    })
  })

  it('takes a campaign’s price, limit and own locations', () => {
    expect(buyState(row(), campaign())).toMatchObject({ kind: 'preorder', pricePaise: 9_000 })
    expect(buyState(row({ reserved: 5 }), campaign({ limit: 5 }))).toBeNull()
    expect(buyState(row({ onHand: 3 }), campaign(), 0)?.kind).toBe('preorder')
  })
})
