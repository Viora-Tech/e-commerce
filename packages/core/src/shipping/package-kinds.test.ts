/** SOURCE OF TRUTH: saved package tests (audit #162) — WHAT: package kinds in the shipping settings / WHY: guard Settings › Shipping › Packages */
import { describe, expect, it } from 'vitest'
import { volumetricWeightGrams } from './parcel'
import { parseShippingSettings } from './settings'

const box = {
  id: 'b1',
  name: 'Small box',
  lengthCm: 20,
  widthCm: 15,
  heightCm: 10,
  weightGrams: 200,
}

describe('saved packages (audit #162)', () => {
  it('reads a box saved before package types as a box', () => {
    const [saved] = parseShippingSettings({ boxPresets: [box] }).boxPresets
    expect(saved?.kind).toBe('box')
  })

  it('keeps envelopes and soft packages, and refuses other types', () => {
    const settings = parseShippingSettings({
      boxPresets: [
        { ...box, kind: 'envelope', heightCm: 1 },
        { ...box, id: 'b2', kind: 'soft_package' },
      ],
    })
    expect(settings.boxPresets.map((b) => b.kind)).toEqual(['envelope', 'soft_package'])
    expect(parseShippingSettings({ boxPresets: [{ ...box, kind: 'crate' }] }).boxPresets).toEqual(
      [],
    )
  })
})

describe('how many packages', () => {
  it('reads more than the limit, so a lower limit never drops the shipping settings', () => {
    const boxPresets = Array.from({ length: 140 }, (_, i) => ({ ...box, id: `b${i}` }))
    const settings = parseShippingSettings({ enabled: ['delhivery'], boxPresets })
    expect(settings.enabled).toEqual(['delhivery'])
    expect(settings.boxPresets).toHaveLength(140)
  })

  it('counts a 21 × 13 × 9 cm box as at least 492 g', () => {
    expect(volumetricWeightGrams({ lengthCm: 21, widthCm: 13, heightCm: 9 })).toBe(492)
  })
})
