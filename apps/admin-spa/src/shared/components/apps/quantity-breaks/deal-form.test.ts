import { DealInputSchema } from '@commerce/core/quantity-breaks'
import { describe, expect, it } from 'vitest'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import {
  blankDeal,
  errorsOf,
  formOf,
  type LoadedDeal,
  nextTier,
  previewDeal,
  type TierForm,
  toInput,
} from './deal-form'

const copy = quantityBreaksContent.errors
const PRODUCT = '01a16a5d-78e1-724f-ac94-1a1b1d790eb5'
const filled = () => ({
  ...blankDeal(),
  name: 'Pads',
  title: 'Bundle & save',
  productIds: [PRODUCT],
})

describe('the deal form', () => {
  it('starts as the design and saves as the server’s own shape', () => {
    const input = toInput(filled())
    expect(errorsOf(filled(), copy)).toEqual({})
    expect(DealInputSchema.parse(input)).toEqual(input)
    expect(input.defaultQuantity).toBe(2)
    expect(input.tiers.map((t) => [t.quantity, t.value])).toEqual([
      [1, 0],
      [2, 1_000],
      [3, 1_500],
    ])
  })

  it('says what is missing', () => {
    const f = blankDeal()
    const [one, two] = f.tiers as [TierForm, TierForm]
    const bad = {
      ...f,
      tiers: [
        { ...one, quantity: '2' },
        { ...two, value: '120' },
      ],
    }
    expect(errorsOf(bad, copy)).toEqual({
      name: copy.name,
      title: copy.title,
      items: copy.products,
      [`quantity:${two.id}`]: copy.twice('2'),
      [`value:${two.id}`]: copy.percent,
    })
  })

  it('refuses a deal with no price drop, and an end before its start', () => {
    const f = filled()
    const none = f.tiers.map((t) => ({ ...t, method: 'none' as const }))
    const bad = { ...f, tiers: none, startsAt: '2026-12-20T10:00', endsAt: '2026-12-19T10:00' }
    expect(errorsOf(bad, copy)).toEqual({ tiers: copy.noDrop, endsAt: copy.end })
  })

  it('reads a saved deal back unchanged, dates and order included', () => {
    const f = { ...filled(), startsAt: '2026-12-20T10:00', endsAt: '2026-12-31T23:59' }
    f.tiers = [...f.tiers].reverse()
    const input = toInput(f)
    const saved = { ...input, id: 'x', state: 'scheduled', targets: [] } as unknown as LoadedDeal
    expect(toInput(formOf(saved))).toEqual(input)
  })

  it('previews only the tiers that are complete', () => {
    const f = filled()
    f.tiers = [...f.tiers, nextTier(f.tiers)]
    expect(f.tiers.at(-1)?.quantity).toBe('4')
    expect(previewDeal(f)?.tiers).toHaveLength(3)
  })
})
