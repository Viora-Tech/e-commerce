import { settingsSecret } from '@commerce/config'
import {
  checkoutBackPath,
  confirmClientPayment,
  orderViewToken,
  thankYouPath,
} from '@commerce/core'
import { order, payment } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { eq } from 'drizzle-orm'
import { after, type NextRequest, type NextResponse } from 'next/server'
import { nudgeOutbox } from '@/lib/outbox'
import { storeStartedPaymentProviders } from '@/lib/payments'
import { clientIp, rateLimited } from '@/lib/rate-limit'
import { redirectTo } from '@/lib/redirect'
import { withEvlog } from '@/lib/request-log'
import { BACK_QUERY, WAIT_QUERY } from '@/lib/returned-payment'
import { inStore } from '@/lib/store-context'
import { routesShadowOn, shadowReturn } from '@/lib/storefront-rs/routes-shadow'

type Params = { params: Promise<{ storeId: string; provider: string }> }

/** A shopper comes back once or twice; a burst from one address is not a shopper. */
const RETURN_IP_RULE = { limit: 30, windowMs: 60_000 }

/** Bigger posts are not a gateway's return. */
const MAX_BODY_CHARS = 64_000

/**
 * The gateway's fields: the query string, then a form or JSON body over it. `raw` is the body as
 * read (cut to its cap), kept for the Rust shadow compare (step 9), which reads it the same way.
 */
async function returnFields(
  request: NextRequest,
): Promise<{ fields: Record<string, string>; raw: string }> {
  const out: Record<string, string> = {}
  for (const [k, v] of request.nextUrl.searchParams) out[k] = v
  if (request.method !== 'POST') return { fields: out, raw: '' }
  const raw = (await request.text().catch(() => '')).slice(0, MAX_BODY_CHARS)
  const type = request.headers.get('content-type') ?? ''
  if (type.includes('application/json')) {
    try {
      const body: unknown = JSON.parse(raw)
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        for (const [k, v] of Object.entries(body)) {
          if (v !== null && typeof v !== 'object') out[k] = String(v)
        }
      }
    } catch {
      // Not JSON after all: nothing more to read.
    }
    return { fields: out, raw }
  }
  for (const [k, v] of new URLSearchParams(raw)) out[k] = v
  return { fields: out, raw }
}

/**
 * GET or POST /checkout/return/<provider>: a redirect gateway (Snapmint) sends the shopper back
 * here. The post only says which attempt it is about; the gateway's own status API decides what
 * is recorded (`confirm`). A return the gateway signed opens the order page with a fresh view
 * token; an unsigned one opens it only for the browser that placed the order (its cookie).
 * Not paid: on to checkout to choose again (`/checkout/back`), never to a "Pay now" that leads
 * back to the gateway that just turned them away (owner, 20 Dec 2026).
 */
async function handleReturn(request: NextRequest, { params }: Params) {
  const { storeId, provider: providerId } = await params
  const limit = await rateLimited('payment-return:ip', clientIp(request.headers), RETURN_IP_RULE)
  if (!limit.ok) return redirectTo('/', 303)
  const { fields, raw } = await returnFields(request)
  let confirmFailed = false
  // Step 9 shadow (off unless STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1): after the shopper has this
  // answer, Rust's plan is asked for the same return and the two redirects compared. Changes nothing.
  const answer = (res: NextResponse): NextResponse => {
    if (routesShadowOn()) {
      const location = res.headers.get('location')
      after(() =>
        shadowReturn(
          storeId,
          request.headers,
          {
            provider: providerId,
            method: request.method,
            query: request.nextUrl.search,
            contentType: request.headers.get('content-type') ?? '',
            body: raw,
          },
          { location, confirmFailed },
        ),
      )
    }
    return res
  }

  const outcome = await inStore(storeId, async (tx) => {
    const providers = await storeStartedPaymentProviders(tx, storeId)
    const provider = providers.find((p) => p.id === providerId)
    const ret = provider?.parseReturn?.(fields)
    if (!provider || !ret) return null
    const [attempt] = await tx
      .select({ orderId: payment.orderId })
      .from(payment)
      .where(eq(payment.providerRef, ret.providerRef))
    if (!attempt) return null
    const applied = await confirmClientPayment(
      { storeId, tx },
      provider,
      ret.providerRef,
      fields,
    ).catch((err: unknown) => {
      // The gateway's status API is down: the webhook or the unpaid-order check records it later.
      logger.warn('payment return could not be confirmed', { storeId, providerId, error: err })
      confirmFailed = true
      return null
    })
    // Read after the capture: a paid checkout draft has just become a numbered order.
    const [o] = await tx
      .select({ id: order.id, number: order.number })
      .from(order)
      .where(eq(order.id, attempt.orderId))
    const status = applied?.payment.status
    return o
      ? {
          order: o,
          verified: ret.verified,
          captured: !!applied?.becameCaptured,
          paid: status === 'captured' || status === 'authorized' || status === 'refunded',
          // Signed as paid, not confirmed yet: the order page waits for it.
          waiting: ret.succeeded === true,
        }
      : null
  })

  if (!outcome) return answer(redirectTo('/', 303))
  if (outcome.captured) await nudgeOutbox(storeId)
  const { order: o } = outcome
  if (!outcome.verified) {
    const page = `/checkout/thank-you/${o.number < 0 ? `D${-o.number}` : o.number}`
    return answer(redirectTo(outcome.paid ? page : `${page}?${BACK_QUERY}=1`, 303))
  }
  // The proxy moves `?t=` into the order page's cookie before the page renders.
  const token = orderViewToken(o.id, settingsSecret())
  if (!outcome.paid && !outcome.waiting) {
    return answer(redirectTo(checkoutBackPath(o.number, token), 303))
  }
  const page = thankYouPath(o.number, token)
  return answer(redirectTo(outcome.paid ? page : `${page}&${WAIT_QUERY}=1`, 303))
}

export const GET = withEvlog(handleReturn)
export const POST = withEvlog(handleReturn)
