/** SOURCE OF TRUTH: Cart drawer editor helpers — WHAT: the preview's sample cart from store products, rupees to paise for the money inputs, the section patch helper and the draft's dirty check / WHY: the setup wizard and the editor share them */
import type { DrawerLine, DrawerUpsell } from '@commerce/blocks/cart-upsell'
import type { CartDrawerConfig } from '@commerce/core/cart-upsell'

/** How many store products the preview puts in the cart. */
export const SAMPLE_LINES = 2

/** The preview's cart: the first products with their first buyable variant, one of each. */
export function sampleLines(products: DrawerUpsell[]): DrawerLine[] {
  return products.slice(0, SAMPLE_LINES).flatMap((p, i) => {
    const v = p.variants.find((x) => x.available) ?? p.variants[0]
    if (!v) return []
    const quantity = i === 0 ? 2 : 1
    return [
      {
        id: `preview-${p.productId}`,
        variantId: v.id,
        productId: p.productId,
        handle: p.handle,
        title: p.title,
        variantTitle: v.title === 'Default' ? null : v.title,
        imageUrl: p.imageUrl,
        quantity,
        unitPricePaise: v.pricePaise,
        linePaise: v.pricePaise * quantity,
        compareAtPaise:
          p.compareAtPaise && p.compareAtPaise > v.pricePaise ? p.compareAtPaise : null,
        available: 10,
        variants: p.variants,
      },
    ]
  })
}

/** Whole rupees typed in an input as paise; null for an empty or bad entry. */
export function rupeesToPaise(text: string): number | null {
  const n = Number(text)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null
}

/** Paise as the rupees an input shows. */
export const paiseToRupees = (paise: number): string => String(paise / 100)

/** The draft as text, to tell a changed draft from the saved one. */
export const snapshot = (c: CartDrawerConfig): string => JSON.stringify(c)

export type ConfigPatch = (c: CartDrawerConfig) => CartDrawerConfig
