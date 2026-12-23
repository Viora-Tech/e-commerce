/** SOURCE OF TRUTH: Quantity breaks A/B test at checkout — WHAT: the store's automatic discounts with every deal under a running A/B test swapped for the cart visitor's version (`dealArmRules`: version B's tiers, or no discount at all for "no deal") / WHY: the cart, checkout and placeOrder all price through `resolveCartDiscount`, so a version B shopper pays exactly what their product page showed; stores with no test pay one cheap check */

import { cart, quantityBreakDeal } from '@commerce/db'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import type { DiscountRule } from '../discounts/evaluate'
import { dealArm } from './ab-test'

export async function dealArmRules(
  ctx: StoreContext,
  cartId: string,
  rules: DiscountRule[],
): Promise<DiscountRule[]> {
  // Only a deal's discount is tiered; the deal rows below say which tiered ones are under test.
  const deals = rules.filter((r) => (r.tiers?.length ?? 0) > 0)
  if (deals.length === 0) return rules
  const tested = await ctx.tx
    .select({ discountId: quantityBreakDeal.discountId, test: quantityBreakDeal.abTest })
    .from(quantityBreakDeal)
    .where(
      and(
        inArray(
          quantityBreakDeal.discountId,
          deals.map((d) => d.id),
        ),
        sql`${quantityBreakDeal.abTest}->>'status' = 'running'`,
      ),
    )
  if (tested.length === 0) return rules
  const [c] = await ctx.tx
    .select({ visitorId: cart.visitorId })
    .from(cart)
    .where(eq(cart.id, cartId))
  const byDiscount = new Map(tested.map((t) => [t.discountId, t.test]))
  return rules.flatMap((rule) => {
    const test = byDiscount.get(rule.id)
    if (!test || dealArm(test, c?.visitorId ?? null) !== 'b') return [rule]
    if (test.b.kind === 'none') return []
    return [{ ...rule, tiers: [...test.b.tiers].sort((a, b) => a.quantity - b.quantity) }]
  })
}
