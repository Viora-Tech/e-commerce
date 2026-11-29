import { describe, expect, it } from 'vitest'
import { toggleVariantPick } from './resource-pick-variants'

const SKATES = {
  id: 'skates',
  title: 'Skates',
  variants: [
    { id: 'v20', title: 'Speed / 20' },
    { id: 'v40', title: 'Speed / 40' },
    { id: 'v80', title: 'Speed / 80' },
  ],
}

describe('variant ticks in the Browse picker', () => {
  it('unticking one variant of a whole product leaves it partly ticked', () => {
    const next = toggleVariantPick({ ids: ['skates'], partial: {} }, SKATES, 'v80', false)
    expect(next).toEqual({ ids: ['skates'], partial: { skates: ['v20', 'v40'] } })
  })

  it('ticking the last variant left makes the product whole again', () => {
    const picks = { ids: ['skates'], partial: { skates: ['v20', 'v40'] } }
    expect(toggleVariantPick(picks, SKATES, 'v80', true)).toEqual({ ids: ['skates'], partial: {} })
  })

  it('ticking a variant of an unticked product ticks it partly; unticking it unticks it', () => {
    const one = toggleVariantPick({ ids: [], partial: {} }, SKATES, 'v20', true)
    expect(one).toEqual({ ids: ['skates'], partial: { skates: ['v20'] } })
    expect(toggleVariantPick(one, SKATES, 'v20', false)).toEqual({ ids: [], partial: {} })
  })
})
