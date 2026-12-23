import 'server-only'

import { loadEnv, settingsSecret } from '@commerce/config'
import {
  assertTierInStock,
  checkoutOriginFor,
  createBuyNowCart,
  type StoreContext,
  storefrontOriginFor,
} from '@commerce/core'
import { headers } from 'next/headers'
import { after } from 'next/server'
import { readAttribution } from './attribution-cookie'
import { writeBuyNowCartId } from './buy-now-cookie'
import { readCartId } from './cart-cookie'
import { cartRefusal, requestCartWords } from './cart-refusal'
import { checkoutHandoffTarget } from './checkout-handoff'
import { parseCheckoutPay } from './checkout-pay'
import { currentCustomer } from './customer-session'
import { discoveryVisitor, recordDiscoveryCartAdd } from './discovery-events'
import { requestMarketId } from './market-catalog'
import { MARKET_HEADERS } from './markets'
import { noteAbAddToCart } from './rollout-ab'
import { inStore } from './store-context'

export type BuyNowResult = { href: string } | { error: string }

/**
 * Buy it now, and the EMI sheet's "Buy with this plan" (`pay`): a cart of its own holding only
 * these lines (`createBuyNowCart`), and where checkout for it opens. The shopper's
 * own cart (`wc_cart`) is read for what the order should credit and never changed.
 *
 * - Same origin: the cart rides in `wc_buy_now`, sent only to `/checkout/now`.
 * - A branded checkout origin: the usual signed hand-off, naming this cart instead.
 *
 * `{ error }` is a refusal the shopper can act on, shown by the button like Add to cart's.
 */
export async function openBuyNow(
  storeId: string,
  lines: readonly { variantId: string; quantity: number }[],
  pay?: string | null,
  /**
   * A quantity break: refused whole when one of its lines is short; `then` adds its gift and
   * add-ons to the new cart in the same transaction (the server prices them).
   */
  {
    wholeTier = false,
    then,
  }: {
    wholeTier?: boolean
    then?: ((ctx: StoreContext, cartId: string) => Promise<void>) | undefined
  } = {},
): Promise<BuyNowResult> {
  const [first, ...more] = lines
  if (!first) throw new Error('Buy it now without a line')
  const [own, attribution, visitorId, marketId, me] = await Promise.all([
    readCartId(),
    readAttribution(),
    discoveryVisitor(storeId),
    requestMarketId(),
    currentCustomer(storeId),
  ])
  let cartId: string
  try {
    cartId = await inStore(storeId, async (tx) => {
      const ctx = { storeId, tx }
      const id = await createBuyNowCart(ctx, {
        ...first,
        more,
        marketId,
        fromCartId: own,
        attribution,
        visitorId,
      })
      if (wholeTier) await assertTierInStock(ctx, id, lines)
      if (then) await then(ctx, id)
      return id
    })
  } catch (err) {
    // A quantity break says these in its own words (`quantity-break-actions.ts`).
    const error = wholeTier ? null : cartRefusal(err, await requestCartWords())
    if (error) return { error }
    throw err
  }
  // Counted like the add to cart it used to be: A/B rollouts and Search & discovery.
  await noteAbAddToCart(storeId)
  if (visitorId) after(() => recordDiscoveryCartAdd(storeId, visitorId, first.variantId))

  const env = loadEnv(process.env)
  const { checkoutOrigin, storeOrigin } = await inStore(storeId, async (tx) => ({
    storeOrigin: await storefrontOriginFor(tx, storeId, env.STOREFRONT_URL),
    checkoutOrigin: await checkoutOriginFor(
      tx,
      storeId,
      env.CHECKOUT_SUBDOMAIN ?? null,
      env.STOREFRONT_URL,
    ),
  }))
  if (checkoutOrigin === storeOrigin) {
    const h = await headers()
    const secure = h.get('x-forwarded-proto') === 'https' || process.env.NODE_ENV === 'production'
    await writeBuyNowCartId(cartId, h.get(MARKET_HEADERS.prefix), secure)
  }
  const href = checkoutHandoffTarget({
    storeId,
    cartId,
    customerId: me?.id ?? null,
    checkoutOrigin,
    storeOrigin,
    secret: settingsSecret(),
    pay: parseCheckoutPay(pay),
    buyNow: true,
  })
  return { href }
}
