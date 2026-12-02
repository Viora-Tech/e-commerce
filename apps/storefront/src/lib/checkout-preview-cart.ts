import 'server-only'
import type { CartView } from '@commerce/core'
import { productFirstImages } from '@commerce/core'
import { product, type StoreTx, variant } from '@commerce/db'
import { and, asc, eq, isNotNull } from 'drizzle-orm'

/** Lines the checkout editor's preview shows: enough to fill the order summary. */
const SAMPLE_LINES = 2

/** A price for a store with no priced product yet, so the summary still reads like a real one. */
const FALLBACK_PRICE_PAISE = 99_900

/**
 * The order the checkout editor's preview (`/checkout-preview`) shows: the store's first active
 * products with a price, as cart lines, never saved anywhere. A store with no product yet gets
 * one made-up line, so the merchant still sees the whole checkout.
 */
export async function checkoutPreviewCart(tx: StoreTx, storeId: string): Promise<CartView> {
  const rows = await tx
    .select({
      variantId: variant.id,
      productId: product.id,
      productHandle: product.handle,
      productTitle: product.title,
      variantTitle: variant.title,
      pricePaise: variant.pricePaise,
      requiresShipping: variant.requiresShipping,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .where(
      and(
        eq(product.status, 'active'),
        eq(product.isGiftCard, false),
        eq(product.isSystemTest, false),
        isNotNull(variant.pricePaise),
      ),
    )
    .orderBy(asc(product.createdAt), asc(variant.id))
    .limit(SAMPLE_LINES * 4)
  // One line per product, the first priced variant of each.
  const picked = rows
    .filter((r, i) => rows.findIndex((x) => x.productId === r.productId) === i)
    .slice(0, SAMPLE_LINES)
  const images = await productFirstImages(
    { storeId, tx },
    picked.map((r) => r.productId),
  )
  const lines = picked.map((r, i) => {
    const unit = r.pricePaise ?? FALLBACK_PRICE_PAISE
    return {
      id: `preview-${i.toString()}`,
      variantId: r.variantId,
      productId: r.productId,
      productHandle: r.productHandle,
      productTitle: r.productTitle,
      variantTitle: r.variantTitle,
      quantity: 1,
      unitPricePaise: unit,
      linePaise: unit,
      available: 99,
      imageUrl: images.get(r.productId) ?? null,
      giftCard: false,
      requiresShipping: r.requiresShipping,
      preorder: false,
    }
  })
  const sample = lines.length
    ? lines
    : [
        {
          id: 'preview-0',
          variantId: 'preview',
          productHandle: 'preview',
          productTitle: 'Sample product',
          variantTitle: 'Default',
          quantity: 1,
          unitPricePaise: FALLBACK_PRICE_PAISE,
          linePaise: FALLBACK_PRICE_PAISE,
          available: 99,
          imageUrl: null,
          giftCard: false,
          requiresShipping: true,
          preorder: false,
        },
      ]
  return {
    id: 'checkout-preview',
    status: 'open',
    lines: sample,
    itemCount: sample.reduce((n, l) => n + l.quantity, 0),
    subtotalPaise: sample.reduce((n, l) => n + l.linePaise, 0),
    discountCode: null,
  }
}
