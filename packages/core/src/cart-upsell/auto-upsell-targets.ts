/** SOURCE OF TRUTH: the products the automatic upsells' discount covers — WHAT: at Publish, every product automatic mode can suggest from the merchant's own choices: the products' complementary and related picks, the approved AI picks, then the suggestion rules' target collections; active, not on the Never suggest list, at most 500 (`autoUpsellTargetIds`) / WHY: the discount is a stored automatic one (checkout prices it), so it needs its products fixed when written; the "same collection" fallback is left out, it would cover nearly the whole catalogue */
import {
  cartSuggestion,
  collectionProduct,
  product,
  productRecommendation,
  type StoreTx,
} from '@commerce/db'
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import { MAX_AUTO_UPSELL_TARGETS } from './auto-upsell-offer'
import type { CartUpsells } from './schemas'
import { neverSuggestIds } from './suggestion-never'

/** The covered product ids, best source first, each once. */
export async function autoUpsellTargetIds(
  tx: StoreTx,
  u: Pick<CartUpsells, 'rules'>,
): Promise<string[]> {
  const picks = await tx
    .select({ id: productRecommendation.recommendedId })
    .from(productRecommendation)
    .orderBy(asc(productRecommendation.position))
  const approved = await tx
    .select({ live: cartSuggestion.live })
    .from(cartSuggestion)
    .where(isNotNull(cartSuggestion.live))
  const ruleCollections = [...new Set(u.rules.flatMap((r) => r.targetCollectionIds))]
  const inRules = ruleCollections.length
    ? await tx
        .select({ id: collectionProduct.productId })
        .from(collectionProduct)
        .where(inArray(collectionProduct.collectionId, ruleCollections))
        .orderBy(asc(collectionProduct.position))
        .limit(MAX_AUTO_UPSELL_TARGETS * 2)
    : []
  const never = await neverSuggestIds(tx)
  const ordered = [
    ...picks.map((r) => r.id),
    ...approved.flatMap((r) => (r.live ?? []).map((p) => p.productId)),
    ...inRules.map((r) => r.id),
  ].filter((id) => !never.has(id))
  const unique = [...new Set(ordered)]
  if (unique.length === 0) return []
  const active = new Set(
    (
      await tx
        .select({ id: product.id })
        .from(product)
        .where(and(inArray(product.id, unique), eq(product.status, 'active')))
    ).map((r) => r.id),
  )
  return unique.filter((id) => active.has(id)).slice(0, MAX_AUTO_UPSELL_TARGETS)
}
