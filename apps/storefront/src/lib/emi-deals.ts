import 'server-only'
import type { EmiDeals } from '@commerce/blocks'
import { activeDeliveryConfig, productShippingHintFor } from '@commerce/core'
import { collectionProduct, discount, type StoreTx } from '@commerce/db'
import {
  type DealDiscountRow,
  dealDiscountsFor,
  dealsOrNull,
  type EmiDealsSettings,
} from '@commerce/plugin-emi/offer'
import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { storeRead } from './store-cache'

/*
 * The EMI & offers app's Offers card on the product page (9 Dec 2026): what each offer kind the
 * merchant turned on has for this product. Amounts are worked out in the browser for the
 * selected variant (`dealItems` in `@commerce/blocks`); this only reads the store.
 */

/**
 * The discounts that could show: the merchant's own automatic discounts that are on, and the codes
 * the merchant picked in the app (never any other code). `dealDiscountsFor` then keeps the ones
 * in date and for this product.
 */
async function candidateDiscounts(tx: StoreTx, codeIds: readonly string[]) {
  const automatic = and(
    eq(discount.kind, 'automatic'),
    eq(discount.status, 'active'),
    isNull(discount.managedBy),
  )
  const picked =
    codeIds.length > 0 ? and(eq(discount.kind, 'code'), inArray(discount.id, [...codeIds])) : null
  const rows = await tx
    .select()
    .from(discount)
    .where(picked ? or(automatic, picked) : automatic)
  return rows satisfies DealDiscountRow[]
}

async function productCollections(tx: StoreTx, productId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: collectionProduct.collectionId })
    .from(collectionProduct)
    .where(eq(collectionProduct.productId, productId))
  return rows.map((r) => r.id)
}

/**
 * The free-shipping line's facts for the product, as the cart works them out
 * (`cartShippingHint`): with the Delivery options app on, shipping is priced per courier at
 * checkout, so nothing is promised (null).
 */
async function shippingHint(tx: StoreTx, storeId: string, productId: string) {
  if (await activeDeliveryConfig(tx, storeId)) return null
  return productShippingHintFor(tx, productId)
}

/**
 * The Offers card's data for one product, or null when no kind is on or nothing applies.
 * `upiDiscount`: the store's UPI discount the page already read (null abroad or when none).
 */
export async function productEmiDeals(
  storeId: string,
  productId: string,
  settings: EmiDealsSettings | null | undefined,
  upiDiscount: { type: 'fixed' | 'percent'; value: number } | null,
): Promise<EmiDeals | null> {
  if (!settings) return null
  const { payment, discounts, freeShipping, codeIds } = settings
  if (!payment && !discounts && !freeShipping) return null
  const read = await storeRead(
    storeId,
    `emi-deals|${productId}|${codeIds.join(',')}`,
    async (tx) => ({
      rows: discounts ? await candidateDiscounts(tx, codeIds) : [],
      collectionIds: discounts ? await productCollections(tx, productId) : [],
      shipping: freeShipping ? await shippingHint(tx, storeId, productId) : null,
    }),
  )
  return dealsOrNull({
    upi:
      payment && upiDiscount && upiDiscount.value < 0
        ? { type: upiDiscount.type, value: upiDiscount.value }
        : null,
    bankOffers: payment ? settings.bankOffers : [],
    // Filtered on every request, not in the cache: a discount that ends drops off at once.
    discounts: dealDiscountsFor(read.rows, {
      productId,
      collectionIds: read.collectionIds,
      codeIds,
      now: new Date(),
    }),
    shipping: read.shipping,
  })
}
