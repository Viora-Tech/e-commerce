import { loadEnv, settingsSecret } from '@commerce/config'
import {
  checkoutOriginFor,
  getCart,
  storefrontOriginFor,
  verifyRecoveryToken,
} from '@commerce/core'
import { after, type NextRequest, NextResponse } from 'next/server'
import { writeBuyNowCartId } from '@/lib/buy-now-cookie'
import { CART_COOKIE, readCartId } from '@/lib/cart-cookie'
import { checkoutHandoffTarget } from '@/lib/checkout-handoff'
import { MARKET_HEADERS } from '@/lib/markets'
import { redirectTo } from '@/lib/redirect'
import { withEvlog } from '@/lib/request-log'
import { inStore } from '@/lib/store-context'
import { type RecoverGo, routesShadowOn, shadowRecover } from '@/lib/storefront-rs/routes-shadow'

type Params = { params: Promise<{ storeId: string; token: string }> }

const CART_MAX_AGE = 60 * 60 * 24 * 30

/**
 * Restores an abandoned basket from a recovery email. The token is an HMAC
 * over the cart id and an expiry, so a guessed id opens nothing. A cart that
 * has already been bought sends the shopper to the storefront instead.
 *
 * A Buy it now cart (one item checked out on its own) whose shopper has another cart with
 * things in it opens as Buy it now does (`/checkout/now`, or the branded hand-off), so their
 * own cart stays as it is; otherwise the basket becomes their cart again.
 */
export const GET = withEvlog(async (request: NextRequest, { params }: Params) => {
  const { storeId, token } = await params
  // Step 9 shadow (off unless STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1): after the shopper has this
  // answer, Rust's plan for the same link is asked and the two choices compared. Changes nothing.
  const answer = (res: NextResponse, go: RecoverGo, cartId: string | null): NextResponse => {
    if (routesShadowOn()) {
      const location = res.headers.get('location')
      after(() => shadowRecover(storeId, request.headers, token, { go, cartId, location }))
    }
    return res
  }
  const verified = verifyRecoveryToken(token, settingsSecret())
  if (!verified.ok) return answer(redirectTo('/'), 'home', null)

  const own = await readCartId()
  const { recovered, ownCart } = await inStore(storeId, async (tx) => ({
    recovered: await getCart({ storeId, tx }, verified.cartId),
    ownCart: own && own !== verified.cartId ? await getCart({ storeId, tx }, own) : null,
  }))
  if (recovered?.status !== 'open' || recovered.lines.length === 0) {
    return answer(redirectTo('/'), 'home', null)
  }

  if (ownCart?.status === 'open' && ownCart.lines.length > 0) {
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
      const secure =
        request.headers.get('x-forwarded-proto') === 'https' ||
        process.env.NODE_ENV === 'production'
      await writeBuyNowCartId(verified.cartId, request.headers.get(MARKET_HEADERS.prefix), secure)
    }
    const target = checkoutHandoffTarget({
      storeId,
      cartId: verified.cartId,
      customerId: null,
      checkoutOrigin,
      storeOrigin,
      secret: settingsSecret(),
      buyNow: true,
    })
    return answer(
      target.startsWith('http') ? NextResponse.redirect(target, 307) : redirectTo(target),
      'buy-now',
      verified.cartId,
    )
  }

  const response = redirectTo('/checkout')
  response.cookies.set(CART_COOKIE, verified.cartId, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: CART_MAX_AGE,
  })
  return answer(response, 'checkout', verified.cartId)
})
