import { describe, expect, it } from 'vitest'
import {
  type PaybackVariantFacts,
  paybackStatus,
  productPayback,
  variantPutIn,
} from '../src/services/reports/payback-calc'

const NOW = new Date('2026-12-04T12:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000)

function facts(over: Partial<PaybackVariantFacts>): PaybackVariantFacts {
  return {
    variantId: 'v1',
    productId: 'p1',
    title: 'Mouse',
    costPaise: 1000_00,
    receivedUnits: 0,
    receivedCostPaise: 0,
    receivedCostEstimated: false,
    soldUnits: 0,
    onHand: 0,
    backPaise: 0,
    profitPaise: 0,
    lastSoldAt: null,
    ...over,
  }
}

describe('variantPutIn', () => {
  it('uses received units at landed cost when the variant was bought on a purchase order', () => {
    expect(
      variantPutIn(facts({ receivedUnits: 10, receivedCostPaise: 9000_00, soldUnits: 4 })),
    ).toEqual({ putInPaise: 9000_00, estimated: false })
  })

  it('carries the unlanded flag from the purchase order lines', () => {
    expect(
      variantPutIn(
        facts({ receivedUnits: 2, receivedCostPaise: 1500_00, receivedCostEstimated: true }),
      ),
    ).toEqual({ putInPaise: 1500_00, estimated: true })
  })

  it('falls back to (sold + on hand) × variant cost and marks it estimated', () => {
    expect(variantPutIn(facts({ soldUnits: 3, onHand: 2, costPaise: 500_00 }))).toEqual({
      putInPaise: 2500_00,
      estimated: true,
    })
  })

  it('puts in nothing for a variant never bought, sold or stocked', () => {
    expect(variantPutIn(facts({}))).toEqual({ putInPaise: 0, estimated: false })
  })

  it('counts an unknown variant cost as zero', () => {
    expect(variantPutIn(facts({ soldUnits: 3, costPaise: null }))).toEqual({
      putInPaise: 0,
      estimated: true,
    })
  })
})

describe('paybackStatus', () => {
  it('is paid back at 100% and above, even with stock left and no recent sale', () => {
    expect(
      paybackStatus({ payback: 1, left: 5, lastSoldAt: daysAgo(90), profitPaise: 0 }, NOW),
    ).toBe('paid')
    expect(
      paybackStatus({ payback: 1.4, left: 0, lastSoldAt: null, profitPaise: 100_00 }, NOW),
    ).toBe('paid')
  })

  it('is slow with stock left and no sale in the last 30 days', () => {
    expect(
      paybackStatus({ payback: 0.4, left: 3, lastSoldAt: daysAgo(31), profitPaise: 0 }, NOW),
    ).toBe('slow')
    expect(paybackStatus({ payback: null, left: 3, lastSoldAt: null, profitPaise: 0 }, NOW)).toBe(
      'slow',
    )
  })

  it('is neither when it sold recently or nothing is left', () => {
    expect(
      paybackStatus({ payback: 0.4, left: 3, lastSoldAt: daysAgo(29), profitPaise: 0 }, NOW),
    ).toBeNull()
    expect(
      paybackStatus({ payback: 0.4, left: 0, lastSoldAt: daysAgo(200), profitPaise: 0 }, NOW),
    ).toBeNull()
  })
})

describe('selling at a loss', () => {
  it('is never paid back while profit so far is below 0, even with Back ≥ Put in', () => {
    expect(
      paybackStatus({ payback: 1.2, left: 0, lastSoldAt: daysAgo(2), profitPaise: -1 }, NOW),
    ).toBeNull()
    expect(
      paybackStatus({ payback: 1.2, left: 4, lastSoldAt: daysAgo(60), profitPaise: -500_00 }, NOW),
    ).toBe('slow')
  })

  it('marks the row as a loss, counts it under Loss and not under Paid back', () => {
    const { rows, summary } = productPayback(
      [
        facts({
          receivedUnits: 10,
          receivedCostPaise: 10000_00,
          soldUnits: 10,
          backPaise: 11000_00,
          profitPaise: -2000_00,
          lastSoldAt: daysAgo(1),
        }),
        facts({
          variantId: 'v2',
          productId: 'p2',
          title: 'Pad',
          receivedUnits: 5,
          receivedCostPaise: 5000_00,
          soldUnits: 2,
          onHand: 3,
          backPaise: 1000_00,
          profitPaise: -100_00,
          lastSoldAt: daysAgo(45),
        }),
        facts({
          variantId: 'v3',
          productId: 'p3',
          title: 'Keyboard',
          receivedUnits: 1,
          receivedCostPaise: 1000_00,
          soldUnits: 1,
          backPaise: 1500_00,
          profitPaise: 500_00,
          lastSoldAt: daysAgo(1),
        }),
      ],
      NOW,
    )
    const by = new Map(rows.map((r) => [r.productId, r]))
    expect(by.get('p1')).toMatchObject({ status: null, loss: true })
    expect(by.get('p2')).toMatchObject({ status: 'slow', loss: true })
    expect(by.get('p3')).toMatchObject({ status: 'paid', loss: false })
    expect(summary).toMatchObject({ paidProducts: 1, slowProducts: 1, lossProducts: 2 })
  })

  it('never marks a no-cost product as a loss', () => {
    const { rows, summary } = productPayback(
      [facts({ costPaise: null, soldUnits: 1, backPaise: -50_00, profitPaise: -50_00 })],
      NOW,
    )
    expect(rows[0]).toMatchObject({ status: 'noCost', loss: false })
    expect(summary.lossProducts).toBe(0)
  })
})

describe('productPayback', () => {
  it('sums variants into one product row and divides back by put in', () => {
    const { rows, summary } = productPayback(
      [
        facts({
          variantId: 'v1',
          receivedUnits: 10,
          receivedCostPaise: 10000_00,
          soldUnits: 8,
          onHand: 2,
          backPaise: 9000_00,
          profitPaise: 1000_00,
          lastSoldAt: daysAgo(40),
        }),
        facts({
          variantId: 'v2',
          receivedUnits: 5,
          receivedCostPaise: 5000_00,
          soldUnits: 5,
          backPaise: 7000_00,
          profitPaise: 2000_00,
          lastSoldAt: daysAgo(2),
        }),
      ],
      NOW,
    )
    expect(rows).toHaveLength(1)
    const [row] = rows
    expect(row).toMatchObject({
      productId: 'p1',
      bought: 15,
      sold: 13,
      left: 2,
      putInPaise: 15000_00,
      backPaise: 16000_00,
      profitPaise: 3000_00,
      status: 'paid',
      estimated: false,
      unsoldPaise: 2000_00,
    })
    expect(row?.payback).toBeCloseTo(16 / 15)
    expect(row?.lastSoldAt).toEqual(daysAgo(2))
    expect(summary).toMatchObject({
      investedPaise: 15000_00,
      backPaise: 16000_00,
      paidBack: true,
      unsoldStockPaise: 2000_00,
      products: 1,
      paidProducts: 1,
    })
  })

  it('marks the whole business not yet paid back below 100% and orders by money put in', () => {
    const { rows, summary } = productPayback(
      [
        facts({
          productId: 'small',
          title: 'Pad',
          receivedUnits: 4,
          receivedCostPaise: 2000_00,
          soldUnits: 1,
          onHand: 3,
          backPaise: 700_00,
          lastSoldAt: daysAgo(60),
        }),
        facts({
          productId: 'big',
          title: 'Keyboard',
          costPaise: 3000_00,
          soldUnits: 2,
          onHand: 1,
          backPaise: 5000_00,
          lastSoldAt: daysAgo(1),
        }),
        facts({ productId: 'none', title: 'Never stocked' }),
      ],
      NOW,
    )
    expect(rows.map((r) => r.productId)).toEqual(['big', 'small'])
    expect(rows[0]).toMatchObject({ putInPaise: 9000_00, estimated: true, status: null })
    expect(rows[1]).toMatchObject({ putInPaise: 2000_00, status: 'slow' })
    expect(summary.investedPaise).toBe(11000_00)
    expect(summary.backPaise).toBe(5700_00)
    expect(summary.payback).toBeCloseTo(5700 / 11000)
    expect(summary.paidBack).toBe(false)
    expect(summary).toMatchObject({ slowProducts: 1, estimatedProducts: 1 })
  })

  it('shows a product with no cost at all as No cost and leaves it out of every total', () => {
    const { rows, summary } = productPayback(
      [
        facts({
          productId: 'costed',
          title: 'Pad',
          receivedUnits: 4,
          receivedCostPaise: 2000_00,
          soldUnits: 2,
          onHand: 2,
          backPaise: 1500_00,
          profitPaise: 500_00,
          lastSoldAt: daysAgo(1),
        }),
        facts({
          productId: 'free',
          title: 'Sample',
          costPaise: null,
          soldUnits: 5,
          onHand: 3,
          backPaise: 9000_00,
          profitPaise: 9000_00,
          lastSoldAt: daysAgo(1),
        }),
        facts({
          productId: 'zero',
          title: 'Zero cost',
          costPaise: 0,
          soldUnits: 1,
          backPaise: 100_00,
        }),
      ],
      NOW,
    )
    const free = rows.find((r) => r.productId === 'free')
    expect(free).toMatchObject({
      noCost: true,
      status: 'noCost',
      payback: null,
      putInPaise: 0,
      estimated: false,
      sold: 5,
      left: 3,
    })
    expect(rows.find((r) => r.productId === 'zero')).toMatchObject({ status: 'noCost' })
    expect(summary).toMatchObject({
      investedPaise: 2000_00,
      backPaise: 1500_00,
      unsoldStockPaise: 2000_00,
      products: 1,
      noCostProducts: 2,
      slowProducts: 0,
      paidProducts: 0,
    })
    expect(summary.payback).toBeCloseTo(0.75)
  })

  it('counts only the costed variants of a partly costed product and marks it estimated', () => {
    const { rows, summary } = productPayback(
      [
        facts({
          variantId: 'black',
          receivedUnits: 10,
          receivedCostPaise: 10000_00,
          soldUnits: 6,
          onHand: 4,
          backPaise: 8000_00,
          profitPaise: 2000_00,
          lastSoldAt: daysAgo(3),
        }),
        facts({
          variantId: 'white',
          costPaise: null,
          soldUnits: 4,
          onHand: 1,
          backPaise: 6000_00,
          profitPaise: 6000_00,
          lastSoldAt: daysAgo(1),
        }),
        facts({ variantId: 'never', costPaise: null }),
      ],
      NOW,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      noCost: false,
      estimated: true,
      sold: 10,
      left: 5,
      putInPaise: 10000_00,
      backPaise: 8000_00,
      profitPaise: 2000_00,
      unsoldPaise: 4000_00,
      status: null,
      lastSoldAt: daysAgo(1),
    })
    expect(rows[0]?.payback).toBeCloseTo(0.8)
    expect(summary).toMatchObject({
      investedPaise: 10000_00,
      backPaise: 8000_00,
      noCostProducts: 0,
      estimatedProducts: 1,
    })
  })

  it('does not mark a costed product estimated for a no-cost variant that never moved', () => {
    const { rows } = productPayback(
      [
        facts({ variantId: 'a', receivedUnits: 2, receivedCostPaise: 1000_00, onHand: 2 }),
        facts({ variantId: 'b', costPaise: null }),
      ],
      NOW,
    )
    expect(rows[0]).toMatchObject({ estimated: false, noCost: false })
  })

  it('leaves payback empty when nothing was put in', () => {
    const { summary } = productPayback(
      [facts({ costPaise: null, soldUnits: 1, backPaise: 300_00, lastSoldAt: daysAgo(1) })],
      NOW,
    )
    expect(summary.payback).toBeNull()
    expect(summary.paidBack).toBe(false)
    expect(summary.backPaise).toBe(0)
  })
})
