import { describe, expect, it } from 'vitest'
import { cancelChoices, cancelOffered, splitCourierPickups } from './courier-pickup'

describe('cancelChoices (owner, 23 Nov 2026)', () => {
  it('offers Cancel pickup on a pickup the store asked for (Delhivery and the rest)', () => {
    expect(cancelChoices('created', true, null)).toEqual(['back', 'shipment', 'marked'])
  })

  it('never offers it when the courier scheduled its own pickup at booking (RapidShyp)', () => {
    expect(cancelChoices('created', true, 'RapidShyp')).toEqual(['shipment', 'marked'])
    expect(cancelChoices('created', false, 'RapidShyp')).toEqual(['shipment', 'marked'])
  })

  it('after pickup it is only bring back (RTO), whatever the courier (owner, 7 Dec 2026)', () => {
    expect(cancelChoices('in_transit', true, 'RapidShyp')).toEqual(['sendBack'])
    expect(cancelChoices('picked_up', true, null)).toEqual(['sendBack'])
    expect(cancelChoices('out_for_delivery', false, null)).toEqual(['sendBack'])
  })
})

describe('cancelOffered', () => {
  it('always at the store; after pickup only when the courier takes an RTO (12 Dec 2026)', () => {
    expect(cancelOffered('created', false)).toBe(true)
    expect(cancelOffered('in_transit', true)).toBe(true)
    expect(cancelOffered('picked_up', false)).toBe(false)
    expect(cancelOffered('delivered', true)).toBe(false)
    expect(cancelOffered('cancelled', true)).toBe(false)
  })
})

describe('splitCourierPickups', () => {
  it('keeps the parcels a pickup action may take and names the courier left out', () => {
    expect(splitCourierPickups(['a', 'b', 'c'], { b: 'RapidShyp' })).toEqual({
      movable: ['a', 'c'],
      courier: 'RapidShyp',
    })
    expect(splitCourierPickups(['a'], {})).toEqual({ movable: ['a'], courier: null })
  })
})
