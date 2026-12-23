/** SOURCE OF TRUTH: My Orders tab, chip and button rules — WHAT: each order state's tab and one button / WHY: owner's 22 Dec answers (Active / Completed) */
import { describe, expect, it } from 'vitest'
import { orderCardAction, orderChipTone, orderTab, tabFromQuery } from './order-card-state'

const o = (over: Partial<Parameters<typeof orderTab>[0]> = {}) => ({
  status: 'open' as const,
  shipment: 'in_transit' as const,
  fulfillmentStatus: 'shipped' as const,
  openRequest: false,
  ...over,
})

describe('orderTab', () => {
  it('keeps undelivered orders and open requests in Active', () => {
    expect(orderTab(o())).toBe('active')
    expect(orderTab(o({ shipment: 'unfulfilled', fulfillmentStatus: 'unfulfilled' }))).toBe(
      'active',
    )
    expect(orderTab(o({ shipment: 'rto' }))).toBe('active')
    expect(
      orderTab(o({ shipment: 'delivered', fulfillmentStatus: 'delivered', openRequest: true })),
    ).toBe('active')
  })

  it('moves delivered, cancelled and returned orders to Completed', () => {
    expect(orderTab(o({ shipment: 'delivered', fulfillmentStatus: 'delivered' }))).toBe('completed')
    expect(orderTab(o({ status: 'cancelled' }))).toBe('completed')
    expect(orderTab(o({ shipment: 'rto', fulfillmentStatus: 'returned' }))).toBe('completed')
  })

  it('reads only ?tab=completed as Completed', () => {
    expect(tabFromQuery('completed')).toBe('completed')
    expect(tabFromQuery(undefined)).toBe('active')
    expect(tabFromQuery(['completed', 'x'])).toBe('active')
  })
})

describe('orderCardAction', () => {
  it('gives each state its one button', () => {
    expect(orderCardAction(o(), false)).toBe('track')
    expect(orderCardAction(o({ shipment: 'out_for_delivery' }), false)).toBe('track')
    expect(orderCardAction(o({ shipment: 'unfulfilled' }), false)).toBe('view')
    expect(orderCardAction(o({ shipment: 'rto' }), false)).toBe('help')
    expect(orderCardAction(o({ shipment: 'delivered', openRequest: true }), true)).toBe('help')
    expect(orderCardAction(o({ shipment: 'delivered' }), true)).toBe('review')
    expect(orderCardAction(o({ shipment: 'delivered' }), false)).toBe('buyAgain')
    expect(orderCardAction(o({ status: 'cancelled' }), true)).toBe('buyAgain')
    expect(orderCardAction(o({ shipment: 'rto', fulfillmentStatus: 'returned' }), true)).toBe(
      'view',
    )
  })
})

describe('orderChipTone', () => {
  it('colours the chip by state', () => {
    expect(orderChipTone(o())).toBe('brand')
    expect(orderChipTone(o({ shipment: 'created' }))).toBe('neutral')
    expect(orderChipTone(o({ shipment: 'delivered' }))).toBe('good')
    expect(orderChipTone(o({ shipment: 'rto' }))).toBe('bad')
    expect(orderChipTone(o({ status: 'cancelled' }))).toBe('bad')
  })
})
