import 'server-only'
import { settingsSecret } from '@commerce/config'
import { headers } from 'next/headers'
import type { CartDiscountView } from '../discount-view'
import type { CheckoutMethod } from '../payments'
import { askRustAction } from './action'
import { rustEnv } from './state'

/**
 * The checkout page's reads done by the Rust server while `STOREFRONT_RS_ACTIONS` names
 * `checkout`: the ways to pay (`checkout/methods`, `storeCheckoutMethods`) and the summary's
 * discount line (`checkout/discount`, `cartDiscountView`). Rust finds the checkout's cart from the
 * same cookies the page reads (Buy it now, the checkout session, the cart). Undefined: Next reads
 * it itself (Rust off, unreachable, slow, failing, or handing it back with `501` +
 * `x-rs-fallback`, such as a staff-only sandbox or a discount limited to customer segments).
 */
async function askCheckout(action: string, input: Record<string, unknown>): Promise<unknown> {
  const { url, timeoutMs, actions } = rustEnv()
  if (!url || !actions.has('checkout')) return undefined
  const h = await headers()
  const ask = new Headers(h)
  ask.set('content-type', 'application/json')
  const result = await askRustAction({
    url,
    timeoutMs,
    secret: settingsSecret(),
    storeId: h.get('x-store-id') ?? '',
    host: h.get('host') ?? '',
    action,
    method: 'POST',
    body: new TextEncoder().encode(JSON.stringify(input)).buffer as ArrayBuffer,
    headers: ask,
  })
  const res = result.response
  if (!res) {
    if (result.reason) console.info(`[rust] ${action} to Next: ${result.reason}`)
    return undefined
  }
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => undefined)
    return undefined
  }
  return res.json().catch(() => undefined)
}

/** `storeCheckoutMethods` from Rust; null: Next reads them. */
export async function checkoutMethodsFromRust(
  currency: string | null | undefined,
): Promise<CheckoutMethod[] | null> {
  const body = await askCheckout('checkout/methods', { currency: currency ?? null })
  return Array.isArray(body) ? (body as CheckoutMethod[]) : null
}

/** `cartDiscountView(cart, contact)` from Rust (null is an answer: no discount line); undefined: Next reads it. */
export async function discountViewFromRust(
  contact: { email: string | null; phone: string | null } | null,
): Promise<CartDiscountView | null | undefined> {
  const body = await askCheckout('checkout/discount', contact ? { contact } : {})
  if (body === null) return null
  return body && typeof body === 'object' ? (body as CartDiscountView) : undefined
}
