/** SOURCE OF TRUTH: product page offers for one product — WHAT: the frequently bought together row and the quantity breaks a product's page shows (`productOffersView`), each item and tier priced on the server by the checkout's evaluator, and the check an "Add all" or a tier's Add goes through (`offerAddLines`: only the offer's own products, at the tier's quantity) / WHY: the product page shows what checkout will charge, and the browser only ever sends ids */
import type { BundleItem, ProductOffersData, QuantityBreakData } from '@commerce/blocks/cart-upsell'
import type { StoreContext } from '../context'
import { breakPrices, bundlePrice } from './offers'
import { productCards } from './product-cards'
import type { CartDrawerConfig } from './schemas'

/**
 * The offers on `productId`'s page; null when it has none. In stock only: a pre-order's line may
 * be priced by its campaign, not at the list price the offer's total is worked out from.
 */
export async function productOffersView(
  ctx: StoreContext,
  config: CartDrawerConfig,
  productId: string,
): Promise<ProductOffersData | null> {
  const po = config.productOffers
  const bundle = po.bundles.find((b) => b.productId === productId && b.itemIds.length > 0)
  const offer = po.breaks.find((o) => o.productIds.includes(productId))
  if (!bundle && !offer) return null
  const ids = [productId, ...(bundle?.itemIds ?? [])]
  const cards = new Map((await productCards(ctx, ids)).map((c) => [c.productId, c]))
  let bundleData: ProductOffersData['bundle'] = null
  if (bundle) {
    const items: BundleItem[] = ids.flatMap((id) => {
      const c = cards.get(id)
      const v = c?.variants.find((x) => x.available)
      return c && v
        ? [
            {
              productId: c.productId,
              handle: c.handle,
              title: c.title,
              imageUrl: c.imageUrl,
              variantId: v.id,
              variantTitle: v.title === 'Default' ? null : v.title,
              unitPricePaise: v.pricePaise,
              main: c.productId === productId,
            },
          ]
        : []
    })
    if (items.length >= 2 && items.some((i) => i.main)) {
      const price = bundlePrice(bundle, items)
      bundleData = { id: bundle.id, title: bundle.title, items, ...price }
    }
  }
  let breaks: QuantityBreakData | null = null
  const main = cards.get(productId)
  if (offer && main) {
    breaks = {
      id: offer.id,
      title: offer.title,
      variants: main.variants
        .filter((v) => v.available)
        .map((v) => ({
          id: v.id,
          title: v.title,
          tiers: breakPrices(offer, { productId, variantId: v.id, unitPricePaise: v.pricePaise }),
        })),
    }
    if (breaks.variants.length === 0) breaks = null
  }
  if (!bundleData && !breaks) return null
  return { productId, bundle: bundleData, breaks }
}

export type OfferAddRequest =
  | { kind: 'bundle'; offerId: string; productId: string; variantIds: string[] }
  | {
      kind: 'quantity_break'
      offerId: string
      productId: string
      variantId: string
      quantity: number
    }

export type OfferAddLine = {
  productId: string
  variantId: string
  quantity: number
  unitPricePaise: number
}

/**
 * The lines an offer add puts in the cart, checked against the live offer: a bundle adds only
 * its own items (any of them, one each), a quantity break only a variant of the product at one
 * of the tier quantities. Null when the request does not match the offer.
 */
export async function offerAddLines(
  ctx: StoreContext,
  config: CartDrawerConfig,
  req: OfferAddRequest,
): Promise<OfferAddLine[] | null> {
  const view = await productOffersView(ctx, config, req.productId)
  if (!view) return null
  if (req.kind === 'bundle') {
    const b = view.bundle
    if (!b || b.id !== req.offerId) return null
    const wanted = new Set(req.variantIds)
    const lines = b.items
      .filter((i) => wanted.has(i.variantId))
      .map((i) => ({
        productId: i.productId,
        variantId: i.variantId,
        quantity: 1,
        unitPricePaise: i.unitPricePaise,
      }))
    return lines.length > 0 && lines.length === wanted.size ? lines : null
  }
  const q = view.breaks
  if (!q || q.id !== req.offerId) return null
  const v = q.variants.find((x) => x.id === req.variantId)
  const tier = v?.tiers.find((t) => t.quantity === req.quantity)
  if (!v || !tier) return null
  return [
    {
      productId: req.productId,
      variantId: v.id,
      quantity: tier.quantity,
      unitPricePaise: Math.round(tier.fullPaise / tier.quantity),
    },
  ]
}
