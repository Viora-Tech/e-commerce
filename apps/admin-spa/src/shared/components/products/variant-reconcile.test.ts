import { describe, expect, it } from 'vitest'
import { emptyVariant, type OptionRow, type VariantRow } from './form-state'
import { reconcileVariants, withVariant } from './variant-reconcile'

const opt = (name: string, values: string[]): OptionRow => ({ name, values })
const row = (optionValues: string[], price = '100'): VariantRow => ({
  ...emptyVariant(optionValues, undefined),
  price,
})
const titles = (rows: VariantRow[]) => rows.map((r) => r.optionValues.join(' / '))

describe('reconcileVariants: deleted combinations', () => {
  const size = opt('Size', ['M', 'L'])
  const colour = opt('Colour', ['Red', 'Blue'])
  // L / Blue was deleted (bulk Delete): three rows of a 2 x 2 matrix.
  const rows = [row(['M', 'Red']), row(['M', 'Blue']), row(['L', 'Red'])]

  it('does not bring a deleted combination back when an option is edited', () => {
    const out = reconcileVariants([size, colour], [size, colour], rows)
    expect(titles(out.variants)).toEqual(['M / Red', 'M / Blue', 'L / Red'])
    expect(out.dropped).toEqual([])
  })

  it('still adds rows for a new value', () => {
    const bigger = opt('Size', ['M', 'L', 'XL'])
    const out = reconcileVariants([bigger, colour], [size, colour], rows)
    expect(titles(out.variants)).toEqual([
      'M / Red',
      'M / Blue',
      'L / Red',
      'XL / Red',
      'XL / Blue',
    ])
  })

  it('a new product still gets the whole matrix', () => {
    const out = reconcileVariants([size, colour], [], [])
    expect(out.variants).toHaveLength(4)
  })
})

describe('reconcileVariants: boxes (#1517)', () => {
  it("gives a new row the product's package, not the first row's own box", () => {
    const size = opt('Size', ['80%', '60%'])
    // The first row (the template for prices) ships in its own box.
    const rows = [
      { ...row(['80%']), boxPresetId: 'big', boxOwn: true },
      { ...row(['60%']), boxPresetId: 'small' },
    ]
    const out = reconcileVariants([opt('Size', ['80%', '60%', '100%'])], [size], rows)
    const added = out.variants.find((v) => v.optionValues[0] === '100%')
    expect(added?.boxPresetId).toBe('small')
    expect(added?.boxOwn).toBe(false)
  })
})

describe('reconcileVariants: reordered options and values', () => {
  const size = opt('Size', ['M', 'L'])
  const colour = opt('Colour', ['Red', 'Blue'])
  const rows = [row(['M', 'Red'], '1'), row(['M', 'Blue'], '2'), row(['L', 'Red'], '3')]

  it('keeps every row (and its price) when the options swap places', () => {
    const out = reconcileVariants([colour, size], [size, colour], rows)
    expect(out.dropped).toEqual([])
    expect(out.variants.map((v) => `${v.optionValues.join(' / ')}=${v.price}`)).toEqual([
      'Red / M=1',
      'Red / L=3',
      'Blue / M=2',
    ])
  })

  it('follows a new value order without dropping anything', () => {
    const out = reconcileVariants([opt('Size', ['L', 'M']), colour], [size, colour], rows)
    expect(out.dropped).toEqual([])
    expect(titles(out.variants)).toEqual(['L / Red', 'M / Red', 'M / Blue'])
  })
})

describe('withVariant', () => {
  const rows = [row(['M', 'Red'], '250'), row(['M', 'Blue'])]

  it('adds a deleted combination back with the first row as its template', () => {
    const out = withVariant(rows, ['L', 'Red'])
    expect(titles(out)).toEqual(['M / Red', 'M / Blue', 'L / Red'])
    expect(out[2]?.price).toBe('250')
  })

  it('leaves the rows alone when the combination is there', () => {
    expect(withVariant(rows, ['M', 'Blue'])).toBe(rows)
  })
})
