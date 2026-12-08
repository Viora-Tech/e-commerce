/** Shared stock maths: what a pack can sell, what a move takes from the source, link rules. */
import { describe, expect, it } from 'vitest'
import {
  linkedAvailable,
  sharedStockNote,
  sourceQuantity,
  stockLinkProblem,
} from './shared-stock-rules'

describe('linkedAvailable', () => {
  it('sells whole packs only: 7 pieces at 2 per sale is 3', () => {
    expect(linkedAvailable(7, 2)).toBe(3)
    expect(linkedAvailable(8, 2)).toBe(4)
    expect(linkedAvailable(160, 8)).toBe(20)
  })

  it('never goes below zero when the source is oversold', () => {
    expect(linkedAvailable(-5, 2)).toBe(0)
    expect(linkedAvailable(1, 2)).toBe(0)
  })

  it('a multiplier of 1 sells exactly what the source has; below 1 sells nothing', () => {
    expect(linkedAvailable(9, 1)).toBe(9)
    expect(linkedAvailable(9, 0)).toBe(0)
  })
})

describe('sourceQuantity', () => {
  const link = { sourceVariantId: 'src', multiplier: 4 }
  it('reserving, releasing or restocking n packs moves n × pieces of the source', () => {
    expect(sourceQuantity(3, link)).toBe(12)
    expect(sourceQuantity(-2, link)).toBe(-8)
  })
  it('a variant with its own stock moves as is', () => {
    expect(sourceQuantity(3, null)).toBe(3)
  })
})

describe('sharedStockNote', () => {
  it('names the pack that moved the source', () => {
    expect(sharedStockNote(null, 'Speed / 40', 2)).toBe('Via Speed / 40, 2 per unit')
    expect(sharedStockNote('Label cancelled: unpacked', 'Speed / 40', 2)).toBe(
      'Label cancelled: unpacked (via Speed / 40, 2 per unit)',
    )
  })
})

describe('stockLinkProblem', () => {
  const v = { id: 'a', productId: 'p', stockSourceVariantId: null }
  const src = { id: 'b', productId: 'p', stockSourceVariantId: null }
  const ok = { variant: v, source: src, multiplier: 2, linkedToVariant: 0 }

  it('accepts a sibling that holds its own stock', () => {
    expect(stockLinkProblem(ok)).toBeNull()
  })
  it('refuses itself, another product, a chain and a bad multiplier', () => {
    expect(stockLinkProblem({ ...ok, source: v })).toBe('self')
    expect(stockLinkProblem({ ...ok, source: { ...src, productId: 'q' } })).toBe('other_product')
    expect(stockLinkProblem({ ...ok, source: { ...src, stockSourceVariantId: 'c' } })).toBe(
      'source_is_linked',
    )
    expect(stockLinkProblem({ ...ok, linkedToVariant: 1 })).toBe('variant_is_source')
    expect(stockLinkProblem({ ...ok, multiplier: 0 })).toBe('bad_multiplier')
    expect(stockLinkProblem({ ...ok, multiplier: 1.5 })).toBe('bad_multiplier')
    expect(stockLinkProblem({ ...ok, source: null })).toBe('source_missing')
  })
})
