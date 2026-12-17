/** SOURCE OF TRUTH: the Quantity breaks app bar — WHAT: "3 deals live" in the app's bar and the number of deals beside its Deals page in the sidebar / WHY: read on every admin page (one statement), so it counts deals only; the money they brought in is on the app's own pages */
import { discount, quantityBreakDeal } from '@commerce/db'
import type { AppBarContext, AppBarSummary } from '@commerce/plugins'
import { eq, sql } from 'drizzle-orm'

export async function quantityBreaksAppBar({
  tx,
  can,
}: Pick<AppBarContext, 'tx' | 'can'>): Promise<AppBarSummary | null> {
  if (!can('discounts.read')) return null
  const [row] = await tx
    .select({
      deals: sql<number>`count(*)::int`,
      live: sql<number>`(count(*) filter (where ${discount.status} = 'active'
        and (${discount.startsAt} is null or ${discount.startsAt} <= now())
        and (${discount.endsAt} is null or ${discount.endsAt} > now())))::int`,
    })
    .from(quantityBreakDeal)
    .innerJoin(discount, eq(discount.id, quantityBreakDeal.discountId))
  const deals = Number(row?.deals ?? 0)
  const live = Number(row?.live ?? 0)
  return {
    statusPill: {
      label: live === 0 ? 'No deal live' : `${live} ${live === 1 ? 'deal' : 'deals'} live`,
      tone: live > 0 ? 'success' : 'neutral',
    },
    pageCounts: { deals },
  }
}
