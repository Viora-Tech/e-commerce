/** SOURCE OF TRUTH: the line an Add to cart announces before the cart answers — WHAT: `addingLine` turns the product page's product, variant and quantity into `CartAddingDetail` / WHY: the Cart drawer opens at the click with this line (owner, 31 Dec 2026), and every product page button must describe it the same way */
import type { CartAddingDetail } from './store-actions'
import type { ProductDetail } from './types'

type Variant = ProductDetail['variants'][number]

/**
 * The line being added: the variant's picture (else the product's first), its title only when
 * the product has several, and what it costs (`totalPaise`, a quantity break's, wins).
 */
export function addingLine(
  product: Pick<ProductDetail, 'title' | 'handle' | 'images' | 'variants'>,
  variant: Pick<Variant, 'id' | 'title' | 'pricePaise' | 'imageUrl'>,
  quantity: number,
  totalPaise?: number | null | undefined,
): CartAddingDetail {
  return {
    variantId: variant.id,
    title: product.title,
    variantTitle: product.variants.length > 1 ? variant.title : null,
    imageUrl: variant.imageUrl ?? product.images[0]?.url ?? null,
    handle: product.handle,
    quantity,
    linePaise: totalPaise ?? (variant.pricePaise === null ? null : variant.pricePaise * quantity),
  }
}
