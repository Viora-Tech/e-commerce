import { cookies } from 'next/headers'

/*
 * Buy it now's cart (owner, 8 Dec 2026). Buy it now and the EMI sheet's "Buy with this plan"
 * check out one item in a cart of its own, never the shopper's cart (`wc_cart`). On the store's
 * own origin that checkout lives at `/checkout/now`, and its cart rides in this cookie, which
 * the browser sends only to `/checkout/now` (its Path): the cart page, the drawer's Checkout
 * and plain `/checkout` keep using the shopper's own cart, so an abandoned Buy it now can never
 * take over their next checkout. The checkout page and its server actions (which post to the
 * page's own address) read it first (`checkout-context.ts`).
 */

export const BUY_NOW_COOKIE = 'wc_buy_now'

/** The Buy it now checkout's address (before any market folder). */
export const BUY_NOW_PATH = '/checkout/now'

/** A day: long enough to come back from a payment page, short enough to tidy itself away. */
const BUY_NOW_MAX_AGE = 60 * 60 * 24

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The cookie paths: `/checkout/now`, and the market's folder's copy (`/ae/checkout/now`) when the
 * shopper browses one, since a market cookie may move the plain address into its folder. Pure.
 */
export function buyNowCookiePaths(marketPrefix: string | null | undefined): string[] {
  const prefix = (marketPrefix ?? '').replace(/\/+$/, '')
  const inFolder = /^\/[a-z0-9-]{1,40}$/i.test(prefix) ? `${prefix}${BUY_NOW_PATH}` : null
  return inFolder ? [BUY_NOW_PATH, inFolder] : [BUY_NOW_PATH]
}

/**
 * After an order: the shopper's own cart cookie is cleared only when it is the cart that was
 * just checked out. A Buy it now order leaves it as it was. Pure.
 */
export function clearsOwnCart(ownCartId: string | null, checkedOutCartId: string): boolean {
  return ownCartId !== null && ownCartId === checkedOutCartId
}

/** The Buy it now cart, on `/checkout/now` only; null elsewhere or for anything not our id. */
export async function readBuyNowCartId(): Promise<string | null> {
  const v = (await cookies()).get(BUY_NOW_COOKIE)?.value
  return v && UUID.test(v) ? v : null
}

const options = (path: string, secure: boolean) => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure,
  path,
  maxAge: BUY_NOW_MAX_AGE,
})

export async function writeBuyNowCartId(
  cartId: string,
  marketPrefix: string | null | undefined,
  secure: boolean,
): Promise<void> {
  const jar = await cookies()
  for (const path of buyNowCookiePaths(marketPrefix)) {
    jar.set(BUY_NOW_COOKIE, cartId, options(path, secure))
  }
}

export async function clearBuyNowCartId(marketPrefix: string | null | undefined): Promise<void> {
  const jar = await cookies()
  for (const path of buyNowCookiePaths(marketPrefix)) {
    jar.set(BUY_NOW_COOKIE, '', { httpOnly: true, sameSite: 'lax', path, maxAge: 0 })
  }
}
