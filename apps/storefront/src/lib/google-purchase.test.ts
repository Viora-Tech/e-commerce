import { describe, expect, it } from 'vitest'
import { googlePurchaseParams, googlePurchaseSentKey } from './google-purchase'

describe('googlePurchaseParams', () => {
  it('sends the order number, rupees and variant ids (the Merchant Center offerId)', () => {
    expect(
      googlePurchaseParams({
        id: 'ord-1',
        number: 2441,
        totalPaise: 249_950,
        lines: [
          { variantId: 'v-1', quantity: 2, unitPricePaise: 99_900 },
          { variantId: null, quantity: 1, unitPricePaise: 5_000 },
          { variantId: 'v-2', quantity: 1, unitPricePaise: 45_150 },
        ],
      }),
    ).toEqual({
      transaction_id: '2441',
      value: 2499.5,
      currency: 'INR',
      items: [
        { item_id: 'v-1', quantity: 2, price: 999 },
        { item_id: 'v-2', quantity: 1, price: 451.5 },
      ],
    })
  })

  it('keys the once-per-order mark by order id', () => {
    expect(googlePurchaseSentKey('ord-1')).toBe('wc_gpurchase:ord-1')
  })
})
