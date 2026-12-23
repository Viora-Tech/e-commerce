/** SOURCE OF TRUTH: order page step bar map — WHAT: shipment state to step, or the cancelled / returning line / WHY: Figma 1438:15557 */
import { describe, expect, it } from 'vitest'
import { orderProgress } from './order-steps'

describe('orderProgress', () => {
  it('maps shipment states onto Packed, Shipped, Out for delivery, Delivered', () => {
    const at = (shipment: Parameters<typeof orderProgress>[0]['shipment']) =>
      orderProgress({ status: 'open', shipment })
    expect(at('unfulfilled')).toEqual({ kind: 'steps', reached: -1 })
    expect(at('created')).toEqual({ kind: 'steps', reached: 0 })
    expect(at('picked_up')).toEqual({ kind: 'steps', reached: 1 })
    expect(at('in_transit')).toEqual({ kind: 'steps', reached: 1 })
    expect(at('out_for_delivery')).toEqual({ kind: 'steps', reached: 2 })
    expect(at('delivered')).toEqual({ kind: 'steps', reached: 3 })
  })

  it('hides the bar for cancelled and returning orders', () => {
    expect(orderProgress({ status: 'cancelled', shipment: 'in_transit' })).toEqual({
      kind: 'cancelled',
    })
    expect(orderProgress({ status: 'open', shipment: 'cancelled' })).toEqual({ kind: 'cancelled' })
    expect(orderProgress({ status: 'open', shipment: 'rto' })).toEqual({ kind: 'returning' })
  })
})
