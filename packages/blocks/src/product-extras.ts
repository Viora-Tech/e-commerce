/**
 * SOURCE OF TRUTH KEYWORDS: accessories tick list, product extras, addWithExtras
 * WHAT:  The accessories a shopper ticked for the product they are looking at, and the add to
 *        cart that takes them along: the product first, then one of each ticked item, through the
 *        storefront's own add to cart.
 * WHY:   The tick list sits in a tab, in another section than the buy box and the floating bar
 *        (each section is its own tree), so what is ticked is kept here for the page. Nothing
 *        is added on a tick: it travels with Add to cart, and the ticks clear after it.
 * WHERE: Ticked in `components/blocks-kit/product-page/kit-add-ons.tsx`; taken along by the
 *        Blocks Buy buttons and `components/sticky-atc.tsx`. With nothing ticked the add is
 *        exactly the storefront's.
 */
import { type AddToCart, trackCommerce } from './store-actions'

export type ProductExtra = { productId: string; variantId: string; pricePaise: number | null }

/** Ticked items by the product they were ticked for, then by accessory. */
const ticked = new Map<string, Map<string, ProductExtra>>()
/** Told after an add which accessories the cart refused, by accessory, with its reason. */
type TakenListener = (refused: ReadonlyMap<string, string>) => void
const listeners = new Set<TakenListener>()

/** Ticks (or, with null, clears) one accessory of `forProduct`. */
export function setExtra(forProduct: string, accessoryId: string, extra: ProductExtra | null) {
  const own = ticked.get(forProduct) ?? new Map<string, ProductExtra>()
  if (extra) own.set(accessoryId, extra)
  else own.delete(accessoryId)
  ticked.set(forProduct, own)
}

export const extrasOf = (forProduct: string): ProductExtra[] => [
  ...(ticked.get(forProduct)?.values() ?? []),
]

/** Calls `listener` after the ticked items went into the cart; returns the unsubscribe. */
export function onExtrasTaken(listener: TakenListener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * The storefront's add to cart with the ticked accessories after it. A refused product adds
 * nothing else; an accessory the cart refuses stays ticked, with the reason beside it, and the
 * product stays added.
 */
export function addWithExtras(forProduct: string, addToCart: AddToCart): AddToCart {
  return async (variantId, quantity) => {
    const refused = await addToCart(variantId, quantity)
    const extras = extrasOf(forProduct)
    if (refused || extras.length === 0) return refused
    const left = new Map<string, string>()
    for (const extra of extras) {
      const no = await addToCart(extra.variantId, 1).catch(() => ({ error: '' }))
      if (no) {
        left.set(extra.productId, no.error)
        continue
      }
      ticked.get(forProduct)?.delete(extra.productId)
      trackCommerce({
        name: 'AddToCart',
        productId: extra.productId,
        variantId: extra.variantId,
        valuePaise: extra.pricePaise ?? 0,
        numItems: 1,
      })
    }
    for (const listener of listeners) listener(left)
    return undefined
  }
}
