/** Add/Edit package form and list search: what is typed, read into what is saved. */
import { describe, expect, it } from 'vitest'
import { packageDims, packageForm, readPackageForm, type SavedPackage } from './package-form'
import { packageMatches } from './package-search'

const PADS: SavedPackage = {
  id: 'pads',
  name: 'All Glasspads',
  kind: 'box',
  lengthCm: 64,
  widthCm: 64,
  heightCm: 8,
  weightGrams: 900,
  isDefault: false,
  costPaise: 18_050,
  isMain: false,
  products: 14,
}

describe('package form', () => {
  it('reads a saved package back as it was', () => {
    const { data, errors } = readPackageForm(packageForm(PADS, false))
    expect(errors).toEqual([])
    expect(data).toEqual({
      kind: 'box',
      name: 'All Glasspads',
      lengthCm: 64,
      widthCm: 64,
      heightCm: 8,
      weightGrams: 900,
      costPaise: 18_050,
      main: false,
    })
  })

  it('names every wrong field, and an empty cost is not one', () => {
    expect(readPackageForm(packageForm(null, true)).errors).toEqual([
      'name',
      'length',
      'width',
      'height',
      'weight',
    ])
    const typed = { ...packageForm(PADS, false), length: '201', weight: '1.5', cost: 'ten' }
    expect(readPackageForm(typed).errors).toEqual(['length', 'weight', 'cost'])
  })

  it('keeps an envelope 1 cm high, and asks for a height once it is a box', () => {
    const envelope = { ...packageForm(PADS, false), kind: 'envelope' as const }
    expect(packageDims(envelope)?.heightCm).toBe(1)
    const back = { ...packageForm({ ...PADS, kind: 'envelope', heightCm: 1 }, false) }
    expect(readPackageForm({ ...back, kind: 'box' }).errors).toEqual(['height'])
  })
})

describe('package search', () => {
  it('finds by name, type and size however the size is typed', () => {
    for (const query of ['glass', 'BOX', '64 × 64', '64x64', '64 * 64 * 8', '64 x', ' ']) {
      expect(packageMatches(PADS, 'Box', query), query).toBe(true)
    }
    for (const query of ['monitor', '64x65', 'envelope']) {
      expect(packageMatches(PADS, 'Box', query), query).toBe(false)
    }
  })
})
