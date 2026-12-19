/** SOURCE OF TRUTH: the product the admin previews a deal on — WHAT: the first product a deal covers (or the newest one), with its options, variants and prices, in the tier cards' own shape / WHY: the deal editor draws the storefront's component with a real product's prices before anything is saved */
import type { BreakProduct } from '@commerce/blocks/quantity-breaks'
import {
  collectionProduct,
  product,
  productOption,
  productOptionValue,
  variant,
  variantOptionValue,
} from '@commerce/db'
import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import type { StoreContext } from '../context'
import type { DealInput } from './schemas'

export type DealPreview = { handle: string; product: BreakProduct }

const MAX_VARIANTS = 100

export async function dealPreview(
  ctx: StoreContext,
  scope: Pick<DealInput, 'appliesTo' | 'appliesToIds'>,
): Promise<DealPreview | null> {
  const picked =
    scope.appliesTo === 'all' || scope.appliesToIds.length === 0
      ? undefined
      : scope.appliesTo === 'products'
        ? inArray(product.id, scope.appliesToIds)
        : inArray(
            product.id,
            ctx.tx
              .select({ id: collectionProduct.productId })
              .from(collectionProduct)
              .where(inArray(collectionProduct.collectionId, scope.appliesToIds)),
          )
  const [p] = await ctx.tx
    .select({ id: product.id, title: product.title, handle: product.handle })
    .from(product)
    .innerJoin(variant, and(eq(variant.productId, product.id), isNotNull(variant.pricePaise)))
    .where(and(eq(product.status, 'active'), eq(product.isGiftCard, false), picked))
    .orderBy(desc(product.createdAt))
    .limit(1)
  if (!p) return null
  const [options, values, variants, links] = await Promise.all([
    ctx.tx
      .select({ id: productOption.id, name: productOption.name })
      .from(productOption)
      .where(eq(productOption.productId, p.id))
      .orderBy(productOption.position),
    ctx.tx
      .select({
        id: productOptionValue.id,
        value: productOptionValue.value,
        optionId: productOptionValue.optionId,
      })
      .from(productOptionValue)
      .innerJoin(productOption, eq(productOption.id, productOptionValue.optionId))
      .where(eq(productOption.productId, p.id))
      .orderBy(productOptionValue.position),
    ctx.tx
      .select({ id: variant.id, title: variant.title, pricePaise: variant.pricePaise })
      .from(variant)
      .where(
        and(
          eq(variant.productId, p.id),
          eq(variant.hiddenOnStore, false),
          isNull(variant.archivedAt),
          isNotNull(variant.pricePaise),
        ),
      )
      .orderBy(variant.position)
      .limit(MAX_VARIANTS),
    ctx.tx
      .select({
        variantId: variantOptionValue.variantId,
        valueId: variantOptionValue.optionValueId,
      })
      .from(variantOptionValue)
      .innerJoin(variant, eq(variant.id, variantOptionValue.variantId))
      .where(eq(variant.productId, p.id)),
  ])
  const optionsOf = options
    .map((o) => ({
      ...o,
      values: values.filter((v) => v.optionId === o.id).map(({ id, value }) => ({ id, value })),
    }))
    .filter((o) => o.values.length > 0)
  return {
    handle: p.handle,
    product: {
      id: p.id,
      title: p.title,
      options: optionsOf,
      // Stock is left out: the preview shows what the deal looks like, not what is left today.
      variants: variants.map((v) => ({
        id: v.id,
        title: v.title,
        pricePaise: v.pricePaise ?? 0,
        cap: null,
        purchasable: true,
        optionValueIds: links.filter((l) => l.variantId === v.id).map((l) => l.valueId),
      })),
    },
  }
}
