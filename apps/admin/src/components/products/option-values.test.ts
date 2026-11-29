/** SOURCE OF TRUTH: the Variants card's option value edits (add, rename, add a variant) */
import { describe, expect, it } from 'vitest'
import { emptyVariant, type OptionRow } from './form-state'
import {
  addValue,
  matrixIndexOf,
  planAddVariant,
  renameInVariant,
  renameValue,
} from './option-values'

const opt = (name: string, values: string[]): OptionRow => ({ name, values })

describe('addValue', () => {
  it('appends a trimmed new value and refuses blanks and repeats', () => {
    expect(addValue(['S'], ' M ')).toEqual(['S', 'M'])
    expect(addValue(['S'], '  ')).toBeNull()
    expect(addValue(['Red'], 'red')).toBeNull()
  })
})

describe('renameValue', () => {
  it('renames in place, allows a change of case, refuses blanks and clashes', () => {
    expect(renameValue(['S', 'M'], 'S', 'Small')).toEqual(['Small', 'M'])
    expect(renameValue(['red'], 'red', 'Red')).toEqual(['Red'])
    expect(renameValue(['S', 'M'], 'S', 'm')).toBeNull()
    expect(renameValue(['S'], 'S', '')).toBeNull()
    expect(renameValue(['S'], 'S', 'S')).toBeNull()
  })
})

describe('matrixIndexOf', () => {
  it('skips options without values', () => {
    const options = [opt('Size', ['S']), opt('Fit', []), opt('Colour', ['Red'])]
    expect(matrixIndexOf(options, 0)).toBe(0)
    expect(matrixIndexOf(options, 1)).toBeNull()
    expect(matrixIndexOf(options, 2)).toBe(1)
  })
})

describe('renameInVariant', () => {
  it('renames only a matching value at that position', () => {
    expect(renameInVariant(['S', 'Red'], 0, 'S', 'Small')).toEqual(['Small', 'Red'])
    const same = ['M', 'Red']
    expect(renameInVariant(same, 0, 'S', 'Small')).toBe(same)
  })
})

describe('planAddVariant', () => {
  const options = [opt('Size', ['S', 'M']), opt('Colour', ['Red'])]
  const rows = [emptyVariant(['S', 'Red'])]

  it('spots an existing combination, matching values case-insensitively', () => {
    expect(planAddVariant(options, rows, ['s', 'red']).exists).toBe(true)
  })

  it('brings back a deleted combination of known values', () => {
    const plan = planAddVariant(options, rows, ['M', 'Red'])
    expect(plan).toMatchObject({ exists: false, newValues: false, combo: ['M', 'Red'] })
  })

  it('adds a new value to its option', () => {
    const plan = planAddVariant(options, rows, ['L', 'Red'])
    expect(plan.newValues).toBe(true)
    expect(plan.options[0]?.values).toEqual(['S', 'M', 'L'])
  })
})
