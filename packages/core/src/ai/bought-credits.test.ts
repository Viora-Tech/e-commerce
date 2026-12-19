/** SOURCE OF TRUTH: bought AI credits tests — WHAT: credits a shop buys last until the last one is used / WHY: a shop that buys 100 gets 100, not 50 */
import { aiMonth, PLAN_QUOTAS } from '@commerce/ai'
import { aiSettings, aiUsage, createDb, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { admitAiCall, aiAllowanceLeft } from './quota'
import { recordAiUsage } from './usage'

/* Bought AI credits last until the last one is used: a shop that buys 100 gets 100, not 50. */

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(() => resetDb(owner))
afterAll(() => Promise.all([owner.$client.end(), app.$client.end()]))

it('spends every bought credit once the month credits are used', async () => {
  const month = aiMonth()
  const [s] = await owner.insert(store).values({ slug: 'a', name: 'A' }).returning()
  const storeId = s?.id as string
  await owner.insert(aiSettings).values({ storeId, plan: 'starter', extraCreditMillis: 100_000 })
  // The whole monthly allowance is used already.
  await owner.insert(aiUsage).values({
    storeId,
    month,
    feature: 'bulkWriter',
    creditMillis: PLAN_QUOTAS.starter.credits * 1000,
  })
  let before = 100
  for (;;) {
    const step = await withStore(app, storeId, async (tx) => {
      const ctx = { storeId, tx }
      const admitted = await admitAiCall(ctx, 'bulkWriter')
      if (admitted.ok) {
        await recordAiUsage(ctx, {
          month,
          feature: 'bulkWriter',
          tier: 'strong',
          outputTokens: 2_000,
        })
      }
      return { ok: admitted.ok, left: (await aiAllowanceLeft(ctx))?.credits ?? -1 }
    })
    if (!step.ok) break
    // Each call takes its own cost once, and nothing more.
    expect(step.left).toBeLessThan(before)
    before = step.left
  }
  expect(before).toBe(0)
  const [row] = await owner.select().from(aiSettings)
  expect(row?.extraCreditMillis).toBe(0)
})
