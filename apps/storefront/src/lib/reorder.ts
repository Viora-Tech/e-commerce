import 'server-only'
import {
  addToCart,
  CommerceError,
  createCart,
  getCart,
  getCustomerOrder,
  reorderLines,
} from '@commerce/core'
import { revalidatePath } from 'next/cache'
import { readCartId, writeCartId } from './cart-cookie'
import { requestMarketId } from './market-catalog'
import { inStore } from './store-context'

/** How many left-out items the cart names before "and N more". */
const REORDER_SKIPPED_SHOWN = 5

/**
 * "Buy again" for the signed-in `customerId`: the order's still-available lines go in the cart
 * (the open one, else a new one), and the answer is where the shopper goes next: the cart, naming
 * what was left out, or back to the order when nothing could go in. Shared by the React button's
 * server action (`reorderAction`) and its plain-form twin (`POST /theme-actions/reorder`).
 */
export async function reorderToCart(
  storeId: string,
  customerId: string,
  number: number,
): Promise<string> {
  const existing = await readCartId()
  const result = await inStore(storeId, async (tx) => {
    const ctx = { storeId, tx }
    const lines = await reorderLines(ctx, customerId, number)
    if (lines.length === 0) return null
    const order = await getCustomerOrder(ctx, customerId, number)
    const current = existing ? await getCart(ctx, existing) : null
    const id = current?.status === 'open' ? (existing as string) : await createCart(ctx)
    // A line the store refuses today (out of stock, not sold in this market, hidden, over its
    // limit) stays out; the rest still go in, as Shopify's "Buy again" does.
    const marketId = await requestMarketId()
    const added = new Set<string>()
    for (const l of lines) {
      const ok = await addToCart(ctx, id, l.variantId, l.quantity, { marketId }).then(
        () => true,
        (err: unknown) => {
          if (err instanceof CommerceError) return false
          throw err
        },
      )
      if (ok) added.add(l.variantId)
    }
    if (added.size === 0) return null
    // The cart names what was left out, rather than leaving the shopper to spot it (#162).
    const skipped = (order?.lines ?? [])
      .filter((l) => !added.has(l.variantId))
      .map((l) => (l.variantTitle ? `${l.title} (${l.variantTitle})` : l.title))
    return { id, skipped }
  })
  const cartId = result?.id ?? null
  if (cartId && cartId !== existing) await writeCartId(cartId)
  revalidatePath('/', 'layout')
  if (!result) return `/account/orders/${number}?reorder=none`
  const query = new URLSearchParams()
  for (const title of result.skipped.slice(0, REORDER_SKIPPED_SHOWN)) query.append('skipped', title)
  if (result.skipped.length > REORDER_SKIPPED_SHOWN) {
    query.set('skipped_more', String(result.skipped.length - REORDER_SKIPPED_SHOWN))
  }
  return query.size > 0 ? `/cart?${query}` : '/cart'
}
