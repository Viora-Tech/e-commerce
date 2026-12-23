import { describe, expect, it } from 'vitest'
import { runningPerVisitor, tierShares } from './ab-results-detail'

describe('A/B results detail', () => {
  it('keeps running revenue per visitor for every day, gaps filled', () => {
    const days = runningPerVisitor([
      { arm: 'a', day: '2026-12-15', visitors: 2, revenue: 0 },
      { arm: 'b', day: '2026-12-15', visitors: 1, revenue: 0 },
      { arm: 'a', day: '2026-12-15', visitors: 0, revenue: 10_000 },
      { arm: 'b', day: '2026-12-17', visitors: 1, revenue: 30_000 },
    ])
    expect(days).toEqual([
      { day: '2026-12-15', a: 5_000, b: 0 },
      { day: '2026-12-16', a: 5_000, b: 0 },
      { day: '2026-12-17', a: 5_000, b: 15_000 },
    ])
    expect(runningPerVisitor([])).toEqual([])
  })

  it("shares each tier and the add-on among a version's orders", () => {
    const r = tierShares([
      { arm: 'a', tier: 0, addon: false },
      { arm: 'a', tier: 3, addon: true },
      { arm: 'b', tier: 2, addon: false },
    ])
    expect(r.tiers).toEqual([
      { quantity: 0, a: 0.5, b: 0 },
      { quantity: 2, a: 0, b: 1 },
      { quantity: 3, a: 0.5, b: 0 },
    ])
    expect(r.addon).toEqual({ a: 0.5, b: 0 })
  })
})
