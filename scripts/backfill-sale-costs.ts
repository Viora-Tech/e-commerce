#!/usr/bin/env bun
import { loadEnv } from '@commerce/config'
/**
 * Fills the product cost on order lines that sold before their variant had any cost
 * (`order_line.cost_at_sale_paise` null), from the variant's cost now, and marks them
 * `cost_estimated` (Profit says "cost filled in after the sale"). Lines that already have a
 * cost are never touched; gift cards never get one. New cost entries do this by themselves
 * (@commerce/core order/sale-cost-backfill.ts); this is the one-off for older orders, such as
 * #2532 on Waimers.
 *
 * Idempotent: a second run finds nothing to fill. Each store runs in its own transaction,
 * scoped to that store (row-level security).
 *
 *   bun scripts/backfill-sale-costs.ts                    # dry run: counts per store
 *   bun scripts/backfill-sale-costs.ts --apply            # writes the costs
 *   bun scripts/backfill-sale-costs.ts --apply --store <store id>
 */
import { backfillMissingSaleCosts } from '@commerce/core'
import { createDb, orderLine, store, variant, withStore } from '@commerce/db'
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'

async function main() {
  const env = loadEnv(process.env)
  const apply = process.argv.includes('--apply')
  const at = process.argv.indexOf('--store')
  const only = at > -1 ? process.argv[at + 1] : undefined
  const owner = createDb(env.DATABASE_URL_OWNER)
  const app = createDb(env.DATABASE_URL)

  const counts = await owner
    .select({ storeId: orderLine.storeId, lines: sql<number>`count(*)::int` })
    .from(orderLine)
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .where(
      and(
        isNull(orderLine.costAtSalePaise),
        eq(orderLine.giftCard, false),
        isNotNull(variant.costPaise),
        only ? eq(orderLine.storeId, only) : undefined,
      ),
    )
    .groupBy(orderLine.storeId)
  const names = new Map(
    (await owner.select({ id: store.id, slug: store.slug }).from(store)).map((s) => [s.id, s.slug]),
  )

  let total = 0
  for (const c of counts) {
    const label = `${names.get(c.storeId) ?? c.storeId} (${c.storeId})`
    if (!apply) {
      console.log(`backfill-sale-costs: ${label}: would fill ${c.lines} line(s)`)
      total += c.lines
      continue
    }
    const filled = await withStore(app, c.storeId, (tx) => backfillMissingSaleCosts(tx, c.storeId))
    console.log(`backfill-sale-costs: ${label}: filled ${filled} line(s)`)
    total += filled
  }
  console.log(`backfill-sale-costs: ${apply ? 'filled' : 'would fill'} ${total} line(s) in all.`)
  if (!apply && total > 0) console.log('backfill-sale-costs: dry run only; pass --apply to write.')

  await owner.$client.end()
  await app.$client.end()
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
