import { loadEnv, settingsSecret } from '@commerce/config'
import {
  checkoutOriginFor,
  leaveUnpaidPayment,
  orderViewToken,
  storefrontOriginFor,
  thankYouPath,
} from '@commerce/core'
import { order } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { after, type NextRequest, NextResponse } from 'next/server'
import { writeBuyNowCartId } from '@/lib/buy-now-cookie'
import { checkoutHandoffTarget } from '@/lib/checkout-handoff'
import { currentCustomer } from '@/lib/customer-session'
import { db } from '@/lib/db'
import { MARKET_HEADERS } from '@/lib/markets'
import { accessibleOrderId } from '@/lib/order-access'
import { orderPageToken } from '@/lib/order-view-cookie'
import { nudgeOutbox } from '@/lib/outbox'
import { storeStartedPaymentProviders } from '@/lib/payments'
import { clientIp, rateLimited } from '@/lib/rate-limit'
import { redirectTo } from '@/lib/redirect'
import { withEvlog } from '@/lib/request-log'
import { inStore } from '@/lib/store-context'
import { type BackLeft, routesShadowOn, shadowBack } from '@/lib/storefront-rs/routes-shadow'

type Params = { params: Promise<{ storeId: string; number: string }> }

/** Each visit asks the gateways; a shopper comes back a few times, a burst is not a shopper. */
const BACK_IP_RULE = { limit: 20, windowMs: 60_000 }

/**
 * GET /checkout/back/<number>: from an unpaid payment (Snapmint's page, a closed Razorpay window,
 * the order page) back to checkout on the same order, which says what happened and offers the
 * other ways to pay (owner, 20 Dec 2026). The gateway is asked first (`leaveUnpaidPayment`): a
 * paid order, or one that cannot be checked out again, goes to its order page. Only for whoever
 * may see the order (its signed token, or its owner), as every order page.
 *
 * The cart opens the way a Buy it now cart does (`/checkout/now`), so a new basket the shopper
 * has started since stays as it is.
 */
export const GET = withEvlog(async (request: NextRequest, { params }: Params) => {
  const { storeId, number } = await params
  // Step 9 shadow (off unless STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1): after the shopper has this
  // answer, Rust's plan for the same visit is asked and the two redirects compared. Changes nothing.
  const answer = (res: NextResponse, left: BackLeft, limited: boolean): NextResponse => {
    if (routesShadowOn()) {
      const location = res.headers.get('location')
      const query = request.nextUrl.search
      after(() =>
        shadowBack(storeId, request.headers, { number, query }, { location, left, limited }),
      )
    }
    return res
  }
  const token = await orderPageToken(request.nextUrl.searchParams.get('t') ?? undefined)
  const orderId = await accessibleOrderId(storeId, number, token)
  if (!orderId) return answer(redirectTo('/', 303), null, false)
  const env = loadEnv(process.env)
  const secret = settingsSecret()

  const limit = await rateLimited('payment-back:ip', clientIp(request.headers), BACK_IP_RULE)
  const left = limit.ok
    ? await leaveUnpaidPayment(
        db(),
        storeId,
        orderId,
        await inStore(storeId, (tx) => storeStartedPaymentProviders(tx, storeId)),
      )
    : null
  if (left?.kind === 'paid' && left.becameCaptured) await nudgeOutbox(storeId)
  if (left?.kind !== 'reopen') {
    // Read now: a paid checkout draft has just become a numbered order.
    const [o] = await inStore(storeId, (tx) =>
      tx.select({ number: order.number }).from(order).where(eq(order.id, orderId)),
    )
    return answer(
      redirectTo(o ? thankYouPath(o.number, orderViewToken(orderId, secret)) : '/', 303),
      left?.kind ?? null,
      !limit.ok,
    )
  }

  const { checkoutOrigin, storeOrigin } = await inStore(storeId, async (tx) => ({
    storeOrigin: await storefrontOriginFor(tx, storeId, env.STOREFRONT_URL),
    checkoutOrigin: await checkoutOriginFor(
      tx,
      storeId,
      env.CHECKOUT_SUBDOMAIN ?? null,
      env.STOREFRONT_URL,
    ),
  }))
  const target = checkoutHandoffTarget({
    storeId,
    cartId: left.cartId,
    customerId: (await currentCustomer(storeId))?.id ?? null,
    checkoutOrigin,
    storeOrigin,
    secret,
    buyNow: true,
  })
  if (target.startsWith('http')) return answer(NextResponse.redirect(target, 303), 'reopen', false)
  const secure =
    request.headers.get('x-forwarded-proto') === 'https' || process.env.NODE_ENV === 'production'
  await writeBuyNowCartId(left.cartId, request.headers.get(MARKET_HEADERS.prefix), secure)
  // The typed details are still in this tab, so checkout opens where the shopper left it.
  return answer(redirectTo(`${target}?step=payment`, 303), 'reopen', false)
})
