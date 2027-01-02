import 'server-only'
import { settingsSecret } from '@commerce/config'
import { type PlacedAndPaid, type PlaceOrderInput, paymentRequestFor } from '@commerce/core'
import { order, payment } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { headers } from 'next/headers'
import { inStore } from '../store-context'
import { askRustAction } from './action'
import { paramsViewOf, startViewOf } from './gateway-start-view'
import { planInputOf } from './place-compare'
import {
  type DecisionAsk,
  decisionRows,
  moneyOfRow,
  type RsDecision,
  type TsDecision,
  tsRefusalOf,
} from './place-order-compare'
import { logRow } from './place-shadow'
import { rustEnv } from './state'

/*
 * The Pay press in shadow (Rust checkout step 11): with `STOREFRONT_RS_PLACE_ORDER_SHADOW=1` (and
 * `STOREFRONT_RS_URL`), checkout asks Rust's read-only decision (`checkout/place-decision`) for the
 * same input just before TS places the order. Once TS has placed it, replayed the cart's order or
 * refused it, `after()` compares the two and writes rows to the hand-back log (`rust_handback`,
 * service `storefront-rs`, path `place-order` and `place-order:<field>`).
 *
 * Next still places every order and starts every payment; Rust only reads (one snapshot, always
 * rolled back) and never calls a gateway. The ask runs on its own with a timeout, every failure is
 * swallowed, and nothing the shopper waits for waits on it. Rows carry outcomes, error codes,
 * figures in paise and the way to pay only: no name, phone, email, address or note.
 *
 * It also compares what the gateway was asked when TS started the payment: after the start, the
 * request is rebuilt read only from the attempt TS recorded (core `paymentRequestFor`, the same
 * builder `startPaymentAttempt` sends) and put through each covered adapter's own pure builder;
 * Rust answers the same masked views (gateway_start.rs). Nothing calls a gateway, and no key or
 * saved gateway setting is read on either side.
 *
 * Asked BEFORE placing for the same reason as the place-plan shadow (place-shadow.ts): afterwards
 * Rust would find the cart converted and the stock held.
 */

/** What TS's start was given besides the order (kept in memory, never logged). */
type StartContext = { shopperIp: string | undefined; chargesPresentment: boolean }

/** Rust's answer, and what TS's start was given. */
export type PlaceOrderShadowAsk = DecisionAsk & { startContext: StartContext }

/** The decision reads a few dozen rows; past this it is not worth waiting for. */
const DECISION_TIMEOUT_MS = 4000

/** `STOREFRONT_RS_PLACE_ORDER_SHADOW=1` with a Rust server configured. */
export function placeOrderShadowOn(): boolean {
  return process.env.STOREFRONT_RS_PLACE_ORDER_SHADOW?.trim() === '1' && !!rustEnv().url
}

/**
 * Ask for the decision now, without waiting: call it just before `placeOrderMaybeRust`. Never
 * throws; null when the shadow is off.
 */
export function startPlaceOrderShadow(input: PlaceOrderInput): Promise<PlaceOrderShadowAsk> | null {
  if (!placeOrderShadowOn()) return null
  const startContext: StartContext = {
    shopperIp: input.shopperIp,
    chargesPresentment: input.paymentProvider.chargesPresentment === true,
  }
  const ask = (async (): Promise<DecisionAsk> => {
    const { url } = rustEnv()
    const h = await headers()
    const out = new Headers(h)
    out.set('content-type', 'application/json')
    const result = await askRustAction({
      url,
      timeoutMs: DECISION_TIMEOUT_MS,
      secret: settingsSecret(),
      storeId: h.get('x-store-id') ?? '',
      host: h.get('host') ?? '',
      action: 'checkout/place-decision',
      method: 'POST',
      // The shopper's IP for the gateway start (`shopperIp ?? order.tracking.ip`): Rust answers
      // only whether it is there and looks like an address.
      body: new TextEncoder().encode(
        JSON.stringify({ ...planInputOf(input), shopperIp: input.shopperIp ?? null }),
      ).buffer as ArrayBuffer,
      headers: out,
    })
    if (!result.response) return { decision: null, fallback: result.reason ?? 'no answer' }
    const decision = (await result.response.json().catch(() => null)) as RsDecision | null
    return { decision, fallback: decision ? null : 'answer not JSON' }
  })().catch(
    (err: unknown): DecisionAsk => ({
      decision: null,
      fallback: `ask failed: ${err instanceof Error ? err.name : 'unknown'}`,
    }),
  )
  return ask.then((got) => ({ ...got, startContext }))
}

/** What TS did: the rows it wrote for a placed order, the replayed order, or the refusal. */
async function tsDecisionOf(
  storeId: string,
  done: { placed: PlacedAndPaid } | { refused: unknown },
  startContext: StartContext,
): Promise<TsDecision | null> {
  if ('refused' in done) {
    const refusal = tsRefusalOf(done.refused)
    return refusal ? { outcome: 'refused', refusal } : { outcome: 'error' }
  }
  const placed = done.placed
  if (placed.replayed) return { outcome: 'replay', orderId: placed.orderId }
  const read = await inStore(storeId, async (tx) => {
    const [o] = await tx
      .select({
        status: order.status,
        subtotalPaise: order.subtotalPaise,
        discountPaise: order.discountPaise,
        shippingPaise: order.shippingPaise,
        paymentAdjustmentPaise: order.paymentAdjustmentPaise,
        taxPaise: order.taxPaise,
        taxBreakdown: order.taxBreakdown,
        totalPaise: order.totalPaise,
        paymentMethod: order.paymentMethod,
      })
      .from(order)
      .where(eq(order.id, placed.orderId))
    if (!o) return null
    const [p] = placed.attemptId
      ? await tx.select().from(payment).where(eq(payment.id, placed.attemptId))
      : []
    return { o, p }
  })
  if (!read) return null
  const { o, p } = read
  // What the start sent for this attempt (the first try: a fallback's own attempt is another
  // row), rebuilt read only in its own transaction. A failure leaves the start out of the compare.
  const request = p
    ? await inStore(storeId, (tx) => paymentRequestFor({ storeId, tx }, p, startContext)).catch(
        () => null,
      )
    : null
  return {
    outcome: o.status === 'draft' ? 'draft' : 'order',
    money: moneyOfRow(o),
    paymentMethod: o.paymentMethod ?? '',
    reuse: placed.resumedDraft === true,
    gateway: p
      ? {
          provider: p.provider,
          amountPaise: p.amountPaise,
          start: request ? startViewOf(p.provider, request) : null,
          params: request ? paramsViewOf(p.provider, request) : null,
        }
      : null,
  }
}

/**
 * After TS answered the Pay press (run it in `after()`): wait for Rust's decision, compare and
 * log. Never throws.
 */
export async function finishPlaceOrderShadow(
  ask: Promise<PlaceOrderShadowAsk> | null,
  storeId: string,
  done: { placed: PlacedAndPaid } | { refused: unknown },
): Promise<void> {
  if (!ask) return
  try {
    const got = await ask
    const ts = await tsDecisionOf(storeId, done, got.startContext)
    const rows: [string, string][] = ts
      ? decisionRows(got, ts)
      : [['place-order', 'order not found']]
    for (const [path, reason] of rows) await logRow(path, reason)
  } catch (err) {
    // The error's name only: a message may quote the shopper's input.
    console.warn('[rust] place-order shadow failed', err instanceof Error ? err.name : 'unknown')
  }
}
