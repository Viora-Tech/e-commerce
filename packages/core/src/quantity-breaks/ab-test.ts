/** SOURCE OF TRUTH: Quantity breaks A/B test, the rules — WHAT: which version of a deal a visitor gets (`dealArm`: 50/50, the same answer for the same visitor id every time), the deal as that version prices it (`dealVersion`), and the winner by revenue (or orders) per visitor with a "confident" mark (`dealAbVerdict`) / WHY: owner answers 23 Dec 2026; the product page, the cart and checkout read the same arm from the same visitor id, so version B is charged exactly as it was shown, and the merchant picks the winner, never the code */
import type { QuantityBreakAbTest } from '@commerce/db'
import type { QuantityTier } from '@commerce/money'
import { AB_MIN_CONVERSIONS, AB_MIN_VISITORS, abVerdict, assignArm } from '../rollouts/ab'
import type { DealAddon, DealGift } from './schemas'

export type DealArm = 'a' | 'b'

/** Version B's share of visitors (owner: 50/50). */
const B_SPLIT = 50

/**
 * The version a visitor gets while the deal's test runs. The visitor id (`wc_vid`, a year long,
 * analytics yes only) hashed with the test's id: the same shopper keeps the same version on every
 * visit for as long as the test runs (well past the 30 days asked for), on every server, with no
 * cookie of its own. No visitor id (no yes to analytics), a crawler or no running test: A, and not
 * counted.
 */
export function dealArm(
  test: Pick<QuantityBreakAbTest, 'id' | 'status'> | null | undefined,
  visitorId: string | null | undefined,
  bot = false,
): DealArm | null {
  if (test?.status !== 'running') return null
  const arm = assignArm({
    rolloutId: test.id,
    visitorId: visitorId ?? null,
    traffic: 100,
    split: B_SPLIT,
    bot,
  })
  return arm === null ? null : arm === 'treatment' ? 'b' : 'a'
}

/** A deal's money as one version prices it. */
export type DealVersion = {
  /** False: version B is "no deal", so no tiers, no gift and no add-on. */
  live: boolean
  tiers: QuantityTier[]
  gift: DealGift | null
  addon: DealAddon | null
}

/** The deal as `arm` gets it; A (or no arm) is the deal as saved. */
export function dealVersion(
  a: DealVersion,
  test: Pick<QuantityBreakAbTest, 'status' | 'b'> | null | undefined,
  arm: DealArm | null,
): DealVersion {
  if (arm !== 'b' || test?.status !== 'running') return a
  if (test.b.kind === 'none') return { live: false, tiers: [], gift: null, addon: null }
  return {
    live: a.live,
    tiers: [...test.b.tiers].sort((x, y) => x.quantity - y.quantity),
    gift: test.b.gift ? a.gift : null,
    addon: test.b.addon ? a.addon : null,
  }
}

/** One version's numbers in a test. */
export type ArmStats = {
  visitors: number
  orders: number
  /** Revenue from those visitors' orders, in paise. */
  revenuePaise: number
  /** The sum over visitors of (their revenue in rupees) squared: the spread of revenue per visitor. */
  revenueSquares: number
}

export type DealAbVerdict =
  | { kind: 'not_enough' }
  | { kind: 'no_difference'; lift: number }
  | { kind: 'ahead'; arm: DealArm; lift: number; confident: boolean }

/** Revenue per visitor in paise; 0 with no visitors. */
export const perVisitor = (s: ArmStats): number =>
  s.visitors > 0 ? Math.round(s.revenuePaise / s.visitors) : 0

/** Two-sided p-value of a standard normal z. */
function twoSidedP(z: number): number {
  // Abramowitz and Stegun 26.2.17, error under 7.5e-8.
  const x = Math.abs(z)
  const t = 1 / (1 + 0.2316419 * x)
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2)
  const tail =
    d *
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return Math.min(1, 2 * tail)
}

/** Welch's z for "B earns more per visitor than A", on per-visitor revenue (zeros included). */
export function revenueZ(a: ArmStats, b: ArmStats): number {
  const stats = (s: ArmStats) => {
    const n = s.visitors
    const mean = s.revenuePaise / 100 / n
    const variance = n > 1 ? Math.max(0, (s.revenueSquares - n * mean * mean) / (n - 1)) : 0
    return { n, mean, variance }
  }
  if (a.visitors < 2 || b.visitors < 2) return 0
  const x = stats(a)
  const y = stats(b)
  const se = Math.sqrt(x.variance / x.n + y.variance / y.n)
  return se === 0 ? 0 : (y.mean - x.mean) / se
}

/**
 * The leader and how sure we are. Revenue per visitor: Welch's two-sample z-test on each visitor's
 * revenue (unequal variances, normal approximation, fine at 100+ visitors a version), two-sided;
 * "confident" at p < 0.05, i.e. 95%. Orders per visitor: the pooled two-proportion z-test the
 * store's A/B rollouts use (`rollouts/ab.ts`). Nothing is named before 100 visitors a version
 * and 10 orders in all. `lift` is B against A (0.18 = B earns 18% more).
 */
export function dealAbVerdict(
  a: ArmStats,
  b: ArmStats,
  metric: 'revenue' | 'orders' = 'revenue',
): DealAbVerdict {
  if (
    a.visitors < AB_MIN_VISITORS ||
    b.visitors < AB_MIN_VISITORS ||
    a.orders + b.orders < AB_MIN_CONVERSIONS
  ) {
    return { kind: 'not_enough' }
  }
  if (metric === 'orders') {
    const ra = a.orders / a.visitors
    const rb = b.orders / b.visitors
    const lift = ra > 0 ? rb / ra - 1 : 0
    const v = abVerdict(
      { visitors: a.visitors, conversions: a.orders },
      { visitors: b.visitors, conversions: b.orders },
    )
    if (v.kind !== 'ahead') {
      if (ra === rb) return { kind: 'no_difference', lift }
      return { kind: 'ahead', arm: rb > ra ? 'b' : 'a', lift, confident: false }
    }
    return {
      kind: 'ahead',
      arm: v.arm === 'treatment' ? 'b' : 'a',
      lift,
      confident: v.confidence >= 95,
    }
  }
  const pa = a.revenuePaise / a.visitors
  const pb = b.revenuePaise / b.visitors
  const lift = pa > 0 ? pb / pa - 1 : 0
  if (pa === pb) return { kind: 'no_difference', lift }
  const confident = twoSidedP(revenueZ(a, b)) < 0.05
  return { kind: 'ahead', arm: pb > pa ? 'b' : 'a', lift, confident }
}

/** How sure, as a whole percent (1 - p), for "92% sure it is not luck". */
export function revenueConfidence(a: ArmStats, b: ArmStats): number {
  if (a.visitors < 2 || b.visitors < 2) return 0
  return Math.round((1 - twoSidedP(revenueZ(a, b))) * 100)
}
