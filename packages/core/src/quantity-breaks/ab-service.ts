/** SOURCE OF TRUTH: Quantity breaks A/B test, stored — WHAT: start a deal's test (`startDealTest`), note a visitor's version once (`recordDealVisit`), each version's visitors, orders and revenue and the verdict (`dealTestResults`), and end it keeping A or B (`endDealTest`, the merchant's "Use the winner") / WHY: owner answers 23 Dec 2026: 50/50 by shopper, winner by revenue per visitor, never switched automatically */
import {
  newId,
  type QuantityBreakAbTest,
  quantityBreakAbVisit,
  quantityBreakDeal,
  type StoreTx,
} from '@commerce/db'
import { eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { type DealTestDetail, dealTestDetail } from './ab-results-detail'
import {
  type ArmStats,
  type DealAbVerdict,
  type DealArm,
  dealAbVerdict,
  perVisitor,
  revenueConfidence,
} from './ab-test'
import { type DealInput, dealTiers, type StartTestSchema } from './schemas'
import { type DealRecord, getDeal, saveDeal } from './service'

/** The deal has a test running already, or none to end. */
export class DealTestState extends CommerceError {
  constructor(id: string, storeId?: string) {
    super('DEAL_TEST_STATE', `Deal ${id} cannot do that with its test now`, { storeId })
  }
}

const touch = (ctx: StoreContext, id: string, abTest: QuantityBreakAbTest) =>
  ctx.tx
    .update(quantityBreakDeal)
    .set({ abTest, updatedAt: new Date() })
    .where(eq(quantityBreakDeal.id, id))

/** Start a 50/50 test of the deal as it is (A) against `b`. A new test is a new split. */
export async function startDealTest(
  ctx: StoreContext,
  id: string,
  input: z.infer<typeof StartTestSchema>,
): Promise<void> {
  const deal = await getDeal(ctx, id)
  if (deal.abTest?.status === 'running') throw new DealTestState(id, ctx.storeId)
  const b: QuantityBreakAbTest['b'] =
    input.b.kind === 'none'
      ? { kind: 'none' }
      : {
          kind: 'deal',
          tiers: input.b.tiers.map(({ quantity, method, value }) => ({ quantity, method, value })),
          gift: input.b.gift,
          addon: input.b.addon,
        }
  await touch(ctx, id, {
    id: newId(),
    status: 'running',
    startedAt: new Date().toISOString(),
    endedAt: null,
    metric: input.metric,
    b,
    kept: null,
  })
}

/** Note the version a visitor saw, once per test; a repeat changes nothing. */
export async function recordDealVisit(
  tx: StoreTx,
  storeId: string,
  v: { dealId: string; testId: string; visitorId: string; arm: DealArm },
): Promise<void> {
  await tx
    .insert(quantityBreakAbVisit)
    .values({ storeId, ...v })
    .onConflictDoNothing({
      target: [
        quantityBreakAbVisit.storeId,
        quantityBreakAbVisit.testId,
        quantityBreakAbVisit.visitorId,
      ],
    })
}

export type DealTestResults = {
  test: QuantityBreakAbTest
  a: ArmStats & { perVisitorPaise: number }
  b: ArmStats & { perVisitorPaise: number }
  verdict: DealAbVerdict
  /** 1 - p as a whole percent, for "92% sure it is not luck". */
  sure: number
  /** The chart by day and the tier table (Figma 1429:11163). */
  detail: DealTestDetail
}

const EMPTY: ArmStats = { visitors: 0, orders: 0, revenuePaise: 0, revenueSquares: 0 }

/**
 * Each version's visitors and what they bought after they first saw it: orders placed (open or
 * completed, never test orders) by the same visitor id since their first view, until the test ended.
 */
export async function dealTestResults(
  ctx: StoreContext,
  id: string,
): Promise<DealTestResults | null> {
  const deal = await getDeal(ctx, id)
  const test = deal.abTest
  if (!test) return null
  const until = test.endedAt ? new Date(test.endedAt) : new Date()
  const list = await ctx.tx.execute<ArmRow>(sql`
    with per as (
      select v.arm, v.visitor_id,
        count(o.id)::int as orders,
        coalesce(sum(o.total_paise), 0)::bigint as revenue
      from quantity_break_ab_visit v
      left join "order" o
        on o.store_id = v.store_id
        and o.visitor_id = v.visitor_id
        and o.placed_at >= v.created_at
        and o.placed_at <= ${until.toISOString()}::timestamptz
        and o.status in ('open', 'completed')
        and not o.is_test
      where v.store_id = ${ctx.storeId} and v.test_id = ${test.id}
      group by v.arm, v.visitor_id
    )
    select arm,
      count(*)::int as visitors,
      coalesce(sum(orders), 0)::int as orders,
      coalesce(sum(revenue), 0)::bigint as revenue,
      coalesce(sum((revenue / 100.0) ^ 2), 0)::float8 as squares
    from per group by arm
  `)
  const of = (arm: DealArm): ArmStats => {
    const r = list.find((x) => x.arm === arm)
    if (!r) return EMPTY
    return {
      visitors: Number(r.visitors),
      orders: Number(r.orders),
      revenuePaise: Number(r.revenue),
      revenueSquares: Number(r.squares),
    }
  }
  const a = of('a')
  const b = of('b')
  return {
    test,
    a: { ...a, perVisitorPaise: perVisitor(a) },
    b: { ...b, perVisitorPaise: perVisitor(b) },
    verdict: dealAbVerdict(a, b, test.metric),
    sure: revenueConfidence(a, b),
    detail: await dealTestDetail(ctx, {
      dealId: deal.id,
      discountId: deal.discountId,
      testId: test.id,
      until,
    }),
  }
}

type ArmRow = {
  arm: string
  visitors: number
  orders: number
  revenue: string | number
  squares: number
}

/** The deal's input with version B's money in place of A's. */
function versionBInput(deal: DealRecord, b: Extract<QuantityBreakAbTest['b'], { kind: 'deal' }>) {
  const texts = deal.tiers.map(({ quantity, name, label, badge }) => ({
    quantity,
    name,
    label,
    badge,
  }))
  const tiers = dealTiers(b.tiers, texts)
  const counts = tiers.map((t) => t.quantity)
  const input: DealInput = {
    name: deal.name,
    title: deal.title,
    appliesTo: deal.appliesTo,
    appliesToIds: deal.appliesToIds,
    together: deal.together,
    tiers,
    defaultQuantity: counts.includes(deal.defaultQuantity)
      ? deal.defaultQuantity
      : (counts[0] ?? 1),
    startsAt: deal.startsAt,
    endsAt: deal.endsAt,
    status: deal.state === 'paused' ? 'disabled' : 'active',
    gift: b.gift ? deal.gift : null,
    addon: b.addon ? deal.addon : null,
  }
  return input
}

/**
 * End the test. Keeping A leaves the deal as it is; keeping B makes B the deal for everyone (its
 * tiers and extras, or the deal paused when B was "no deal"). Only the merchant calls this.
 */
export async function endDealTest(ctx: StoreContext, id: string, keep: DealArm): Promise<void> {
  const deal = await getDeal(ctx, id)
  const test = deal.abTest
  if (test?.status !== 'running') throw new DealTestState(id, ctx.storeId)
  if (keep === 'b') {
    if (test.b.kind === 'none') {
      await saveDeal(ctx, { ...versionAInput(deal), status: 'disabled' }, id)
    } else {
      await saveDeal(ctx, versionBInput(deal, test.b), id)
    }
  }
  await touch(ctx, id, { ...test, status: 'ended', endedAt: new Date().toISOString(), kept: keep })
}

const versionAInput = (deal: DealRecord): DealInput => ({
  name: deal.name,
  title: deal.title,
  appliesTo: deal.appliesTo,
  appliesToIds: deal.appliesToIds,
  together: deal.together,
  tiers: deal.tiers,
  defaultQuantity: deal.defaultQuantity,
  startsAt: deal.startsAt,
  endsAt: deal.endsAt,
  status: 'active',
  gift: deal.gift,
  addon: deal.addon,
})
