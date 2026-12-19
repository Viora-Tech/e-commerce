/** SOURCE OF TRUTH: made from other items rules tests — Made from other items maths: what a bundle can sell, history notes, recipe rules. */
import { describe, expect, it } from 'vitest'
import {
  BUNDLE_COMPONENTS_MAX,
  bundleAvailable,
  bundleNote,
  bundleProblem,
  unitsFrom,
} from './shared-stock-rules'

describe('unitsFrom', () => {
  it('whole units only: 7 pieces at 2 per unit is 3; never below zero', () => {
    expect(unitsFrom(7, 2)).toBe(3)
    expect(unitsFrom(160, 8)).toBe(20)
    expect(unitsFrom(-5, 2)).toBe(0)
    expect(unitsFrom(9, 0)).toBe(0)
  })
})

describe('bundleAvailable', () => {
  it('a one-item recipe sells what a 0289 pack did: floor(free / pieces)', () => {
    expect(bundleAvailable([{ available: 7, quantity: 2 }])).toBe(3)
    expect(bundleAvailable([{ available: 9, quantity: 1 }])).toBe(9)
  })
  it('sells the fewest whole units any component covers', () => {
    // Hub 5, Short cable 9, Long cable 2: two combos.
    expect(
      bundleAvailable([
        { available: 5, quantity: 1 },
        { available: 9, quantity: 1 },
        { available: 2, quantity: 1 },
      ]),
    ).toBe(2)
    expect(
      bundleAvailable([
        { available: 10, quantity: 2 },
        { available: 3, quantity: 1 },
      ]),
    ).toBe(3)
  })
  it('one short component makes the bundle sold out; no components sells nothing', () => {
    expect(
      bundleAvailable([
        { available: 50, quantity: 1 },
        { available: 0, quantity: 1 },
      ]),
    ).toBe(0)
    expect(bundleAvailable([])).toBe(0)
  })
})

describe('bundleNote', () => {
  it('names the bundle that moved the component', () => {
    expect(bundleNote(null, 'Speed / 40', 2)).toBe('Via Speed / 40, 2 per unit')
    expect(bundleNote('Label cancelled: unpacked', 'Speed / 40', 2)).toBe(
      'Label cancelled: unpacked (via Speed / 40, 2 per unit)',
    )
  })
})

describe('bundleProblem', () => {
  const hub = { id: 'hub', isBundle: false, archived: false }
  const found = [hub, { id: 'short', isBundle: false, archived: false }]
  const ok = {
    variantId: 'combo',
    components: [
      { variantId: 'hub', quantity: 1 },
      { variantId: 'short', quantity: 2 },
    ],
    found,
    usedIn: 0,
  }

  it('accepts items that hold their own stock, and an empty list', () => {
    expect(bundleProblem(ok)).toBeNull()
    expect(bundleProblem({ ...ok, components: [], usedIn: 3 })).toBeNull()
  })
  it('refuses itself, duplicates, too many, bad quantities', () => {
    expect(bundleProblem({ ...ok, components: [{ variantId: 'combo', quantity: 1 }] })).toBe('self')
    expect(
      bundleProblem({
        ...ok,
        components: [
          { variantId: 'hub', quantity: 1 },
          { variantId: 'hub', quantity: 2 },
        ],
      }),
    ).toBe('duplicate')
    const many = Array.from({ length: BUNDLE_COMPONENTS_MAX + 1 }, (_, i) => ({
      variantId: `v${i}`,
      quantity: 1,
    }))
    expect(bundleProblem({ ...ok, components: many })).toBe('too_many')
    for (const quantity of [0, 1.5, 10_001]) {
      expect(bundleProblem({ ...ok, components: [{ variantId: 'hub', quantity }] })).toBe(
        'bad_quantity',
      )
    }
  })
  it('refuses a missing or archived item, a bundle as an item, and a variant that is an item', () => {
    expect(bundleProblem({ ...ok, found: [hub] })).toBe('component_missing')
    expect(
      bundleProblem({ ...ok, found: [hub, { id: 'short', isBundle: false, archived: true }] }),
    ).toBe('component_missing')
    expect(
      bundleProblem({ ...ok, found: [hub, { id: 'short', isBundle: true, archived: false }] }),
    ).toBe('component_is_bundle')
    expect(bundleProblem({ ...ok, usedIn: 1 })).toBe('variant_is_component')
  })
})
