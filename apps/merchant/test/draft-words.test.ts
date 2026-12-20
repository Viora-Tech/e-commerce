import { describe, expect, it } from 'vitest'
import { newOrderCopy } from '../src/data/new-order'
import { missingParts, NO_ADDRESS } from '../src/lib/draft-address'
import { contactProblem } from '../src/lib/draft-contact'
import { deliveryCharge } from '../src/lib/draft-delivery'
import { deliveryWords, rateDays } from '../src/lib/draft-words'

const copy = newOrderCopy.delivery
const ASKED = { ships: true, asked: true }

describe('the delivery row', () => {
  it('names the days a rate takes', () => {
    expect(rateDays({ minTransitDays: 2, maxTransitDays: 4 }, copy)).toBe('2 to 4 days')
    expect(rateDays({ minTransitDays: 1, maxTransitDays: 1 }, copy)).toBe('1 day')
    expect(rateDays({ minTransitDays: null, maxTransitDays: null }, copy)).toBeUndefined()
  })
  it('asks for a charge when the store has no rate', () => {
    const d = deliveryCharge({ kind: 'auto' }, { kind: 'not_configured' }, ASKED)
    expect(deliveryWords(d, copy).title).toBe(copy.ask)
  })
  it('says a typed charge of nothing is no charge', () => {
    const d = deliveryCharge({ kind: 'typed', paise: 0 }, undefined, ASKED)
    expect(deliveryWords(d, copy).body).toBe(copy.noCharge)
  })
})

describe('a typed contact', () => {
  const c = { name: 'Riya', phone: '', email: '' }
  it('needs one way to reach them', () => {
    expect(contactProblem(c, true)).toBe('needContact')
    expect(contactProblem({ ...c, phone: '98200 00001' }, true)).toBeNull()
    expect(contactProblem({ ...c, email: 'riya@example.com' }, true)).toBeNull()
  })
  it('catches slips', () => {
    expect(contactProblem({ ...c, name: ' ', phone: '9820000001' }, true)).toBe('needName')
    expect(contactProblem({ ...c, phone: '98200' }, true)).toBe('badPhone')
    expect(contactProblem({ ...c, email: 'riya@example' }, true)).toBe('badEmail')
  })
})

describe('an address', () => {
  it('lists what it lacks in the order of the form', () => {
    expect(missingParts(NO_ADDRESS)).toEqual([
      'pincode',
      'line1',
      'city',
      'stateCode',
      'name',
      'phone',
    ])
  })
})
