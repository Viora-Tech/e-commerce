/** SOURCE OF TRUTH: Quantity breaks A/B test — WHAT: the visitor's version stays put, version B prices as set, and the winner math / WHY: owner answers 23 Dec 2026 (50/50, same shopper same version, revenue per visitor, merchant switches) */
import { describe, expect, it } from 'vitest'
import { type ArmStats, dealAbVerdict, dealArm, dealVersion, perVisitor, revenueZ } from './ab-test'

const running = { id: '0193f1c2-0000-7000-8000-000000000001', status: 'running' as const }

describe('dealArm', () => {
  it('gives the same visitor the same version every time', () => {
    const first = dealArm(running, 'visitor-1')
    for (let i = 0; i < 20; i++) expect(dealArm(running, 'visitor-1')).toBe(first)
  })

  it('splits about 50/50', () => {
    let b = 0
    for (let i = 0; i < 4000; i++) if (dealArm(running, `v-${i}`) === 'b') b++
    expect(b / 4000).toBeGreaterThan(0.46)
    expect(b / 4000).toBeLessThan(0.54)
  })

  it('leaves out visitors with no id, crawlers and ended tests', () => {
    expect(dealArm(running, null)).toBeNull()
    expect(dealArm(running, 'v', true)).toBeNull()
    expect(dealArm({ ...running, status: 'ended' }, 'v')).toBeNull()
  })
})

describe('dealVersion', () => {
  const a = {
    live: true,
    tiers: [{ quantity: 2, method: 'percent' as const, value: 1000 }],
    gift: null,
    addon: null,
  }
  it('B as "no deal" turns the deal off for B only', () => {
    const test = { status: 'running' as const, b: { kind: 'none' as const } }
    expect(dealVersion(a, test, 'b').live).toBe(false)
    expect(dealVersion(a, test, 'a')).toBe(a)
  })
  it('B with other tiers prices by them', () => {
    const tiers = [{ quantity: 2, method: 'percent' as const, value: 1200 }]
    const test = {
      status: 'running' as const,
      b: { kind: 'deal' as const, tiers, gift: false, addon: false },
    }
    expect(dealVersion(a, test, 'b').tiers).toEqual(tiers)
  })
})

describe('dealAbVerdict', () => {
  // Revenue per visitor spread: n visitors, `buyers` of them spent `each` rupees.
  const arm = (visitors: number, buyers: number, each: number): ArmStats => ({
    visitors,
    orders: buyers,
    revenuePaise: buyers * each * 100,
    revenueSquares: buyers * each * each,
  })

  it('names nobody before 100 visitors a version', () => {
    expect(dealAbVerdict(arm(50, 5, 1000), arm(50, 9, 1000))).toEqual({ kind: 'not_enough' })
  })

  it('a big gap with many visitors is confident', () => {
    const v = dealAbVerdict(arm(2000, 100, 1000), arm(2000, 180, 1000))
    expect(v).toMatchObject({ kind: 'ahead', arm: 'b', confident: true })
    if (v.kind === 'ahead') expect(v.lift).toBeCloseTo(0.8)
  })

  it('a small gap is a leader, not a confident one', () => {
    const v = dealAbVerdict(arm(600, 38, 1200), arm(600, 40, 1200))
    expect(v).toMatchObject({ kind: 'ahead', arm: 'b', confident: false })
  })

  it('per visitor and the z have the right sign', () => {
    expect(perVisitor(arm(100, 10, 1000))).toBe(10_000)
    expect(revenueZ(arm(500, 20, 1000), arm(500, 40, 1000))).toBeGreaterThan(0)
  })

  it('orders per visitor uses the conversion test', () => {
    const v = dealAbVerdict(arm(2000, 100, 1000), arm(2000, 180, 500), 'orders')
    expect(v).toMatchObject({ kind: 'ahead', arm: 'b', confident: true })
  })
})
