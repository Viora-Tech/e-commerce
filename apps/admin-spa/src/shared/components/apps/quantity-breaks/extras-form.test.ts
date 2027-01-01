import { describe, expect, it } from 'vitest'
import { quantityBreaksExtrasContent } from '@/data/quantity-breaks-extras'
import {
  addonFormOf,
  addonInput,
  blankAddon,
  blankGift,
  extrasErrors,
  giftFormOf,
  giftInput,
  versionBInput,
  versionBOf,
} from './extras-form'

const tiers = [
  { id: 't1', quantity: '1', method: 'none', value: '' },
  { id: 't2', quantity: '2', method: 'percent', value: '10' },
  { id: 't3', quantity: '3', method: 'percent', value: '15' },
]

describe('quantity breaks extras form', () => {
  it('leaves a phase 1 deal with no gift and no add-on', () => {
    expect(giftInput(blankGift(), tiers)).toBeNull()
    expect(addonInput(blankAddon(), tiers)).toBeNull()
  })

  it('round-trips a gift per tier and add-ons in paise', () => {
    const gift = {
      enabled: true,
      tiers: [{ quantity: 3, productId: 'p-gift', count: 1 }],
      showLocked: true,
      line: 'Unlocks at 3',
      tag: 'FREE GIFT',
    }
    const form = giftFormOf(gift, tiers)
    expect(form.byTier.t3).toEqual({ productId: 'p-gift', count: '1' })
    expect(giftInput(form, tiers)).toEqual(gift)
    const addon = {
      enabled: true,
      items: [{ productId: 'p-skates', method: 'price' as const, value: 29_900 }],
      fromQuantity: 2,
      title: 'Add skates',
      line: '',
      tag: '',
    }
    const a = addonFormOf(addon, tiers)
    expect(a.items[0]?.value).toBe('299')
    expect(a.fromId).toBe('t2')
    expect(addonInput(a, tiers)).toEqual(addon)
  })

  it('needs a gift tier and a valid count once the gift is on', () => {
    const copy = quantityBreaksExtrasContent.errors
    const on = { ...blankGift(), enabled: true }
    expect(extrasErrors(on, blankAddon(), tiers, copy).gift).toBe(copy.giftTier)
    const bad = { ...on, productIds: ['g'], byTier: { t2: { productId: 'g', count: '0' } } }
    expect(extrasErrors(bad, blankAddon(), tiers, copy)['giftCount:t2']).toBe(copy.giftCount)
  })

  it('starts version B as a copy of A and can be no deal', () => {
    const b = versionBOf(tiers, true, false)
    expect(b.tiers.map((t) => t.quantity)).toEqual([1, 2, 3])
    const { b: input } = versionBInput(b)
    expect(input.kind === 'deal' && input.tiers[2]).toMatchObject({
      method: 'percent',
      value: 1500,
    })
    expect(versionBInput({ ...b, kind: 'none' }).b).toEqual({ kind: 'none' })
  })
})
