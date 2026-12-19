/** What the merchant app's failed-delivery card may offer as "Send back", per courier. */
import { describe, expect, it } from 'vitest'
import { sendBackWay } from '../src/services/ndr-queue.service'

describe('sendBackWay', () => {
  it('uses the cancel after pickup for a courier that turns it into a return', () => {
    expect(sendBackWay('delhivery', { rtoAfterPickup: true, ndr: true })).toBe('rto')
  })
  it('uses the failed-delivery call only where that call takes a return', () => {
    expect(sendBackWay('rapidshyp', { rtoAfterPickup: false, ndr: true })).toBe('ndr')
    expect(sendBackWay('shiprocket', { rtoAfterPickup: false, ndr: true })).toBeNull()
    expect(sendBackWay('xpressbees', { rtoAfterPickup: false, ndr: true })).toBeNull()
  })
  it('offers nothing for a courier that is not connected', () => {
    expect(sendBackWay('rapidshyp', { rtoAfterPickup: false, ndr: false })).toBeNull()
  })
})
