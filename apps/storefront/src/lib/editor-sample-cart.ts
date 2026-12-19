import 'server-only'
import { type CartView, cartPreviewProducts } from '@commerce/core'
import { product, variant } from '@commerce/db'
import { and, desc, eq, exists, isNotNull } from 'drizzle-orm'
import { headers } from 'next/headers'
import { requestCart } from './request-cart'
import { inStore } from './store-context'

/** Lines the sample cart holds: enough to see spacing between lines without a long page. */
const SAMPLE_LINES = 3

/** Newest products looked at, to find some in stock with a picture. */
const CANDIDATES = 24

/** A sample line's id; never a real one (those are UUIDs), so no cart action can act on it. */
const SAMPLE_LINE = 'sample-'

/** Whether a line id is one of the editor's sample lines. */
export const isSampleLine = (lineId: string): boolean => lineId.startsWith(SAMPLE_LINE)

type PreviewProduct = Awaited<ReturnType<typeof cartPreviewProducts>>[number]

/**
 * The sample cart over these products, in their order but in stock first, then with a picture.
 * A sold out one still makes a line when there is nothing better: the lines are only a picture.
 */
export function sampleCartOf(products: PreviewProduct[]): CartView | null {
  const lines = products
    .flatMap((p) => {
      const stocked = p.variants.find((x) => x.available && !x.preorder)
      const v = stocked ?? p.variants[0]
      return v ? [{ p, v, rank: (stocked ? 2 : 0) + (p.imageUrl ? 1 : 0) }] : []
    })
    .sort((a, b) => b.rank - a.rank)
    .slice(0, SAMPLE_LINES)
    .map(({ p, v }, i) => ({
      id: `${SAMPLE_LINE}${i}`,
      variantId: v.id,
      productId: p.productId,
      productHandle: p.handle,
      productTitle: p.title,
      variantTitle: v.title,
      quantity: 1,
      unitPricePaise: v.pricePaise,
      linePaise: v.pricePaise,
      available: 99,
      imageUrl: p.imageUrl,
      giftCard: false,
      requiresShipping: true,
      preorder: false,
    }))
  if (lines.length === 0) return null
  return {
    id: 'sample',
    status: 'open',
    lines,
    itemCount: lines.length,
    subtotalPaise: lines.reduce((n, l) => n + l.linePaise, 0),
    discountCode: null,
  }
}

/**
 * The cart the theme editor's canvas shows while the merchant's own cart is empty: a few of the
 * store's newest products, so the cart page and cart drawer can be designed with lines in them.
 * Read only, never saved. Null outside the canvas: the proxy alone sets `x-theme-design-mode`,
 * and never for the storefront or a shared preview link (`proxy.ts`). Null too when the cart has
 * items, or the store has no product to show.
 */
export async function editorSampleCart(storeId: string): Promise<CartView | null> {
  if ((await headers()).get('x-theme-design-mode') !== '1') return null
  const own = await requestCart(storeId)
  if (own?.status === 'open' && own.lines.length > 0) return null
  return inStore(storeId, async (tx) => {
    const rows = await tx
      .select({ id: product.id })
      .from(product)
      .where(
        and(
          eq(product.status, 'active'),
          eq(product.isGiftCard, false),
          eq(product.isSystemTest, false),
          exists(
            tx
              .select({ id: variant.id })
              .from(variant)
              .where(and(eq(variant.productId, product.id), isNotNull(variant.pricePaise))),
          ),
        ),
      )
      .orderBy(desc(product.createdAt))
      .limit(CANDIDATES)
    // An empty list would mean "the newest few" to the reader, gift cards among them.
    if (rows.length === 0) return null
    return sampleCartOf(
      await cartPreviewProducts(
        { storeId, tx },
        rows.map((r) => r.id),
      ),
    )
  })
}
