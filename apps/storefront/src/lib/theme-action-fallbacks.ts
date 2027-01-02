import 'server-only'
import { notifyMeAction } from './back-in-stock-actions'
import { sameOrigin } from './same-origin-json'
import { estimateDeliveryAction } from './shipping-actions'

/**
 * Next's answers for the product page's two script calls that every drawer of the page posts (the
 * plain page, the Rust page and the Hono island): the PIN code check (`estimateDeliveryAction`)
 * and back in stock's Notify me (`notifyMeAction`), as JSON. The theme-actions route asks the Rust
 * server first (`delivery` / `theme` in `STOREFRONT_RS_ACTIONS`); these answer when it does not.
 * The endpoint names keep their island-era spelling: pages and `apps/storefront-rs` post them.
 * Same origin only (`sameOrigin`).
 */
export const FALLBACK_ACTIONS = {
  /** `estimateDeliveryAction(pincode)`. */
  delivery: 'island-delivery',
  /** `notifyMeAction(variantId, state, form)`. */
  notify: 'island-notify',
} as const

type Body = Record<string, unknown>

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

/** The answer for a fallback action, or null when `action` is not one. */
export async function themeActionFallback(
  req: Request,
  action: string,
): Promise<Response | null> {
  const known = (Object.values(FALLBACK_ACTIONS) as string[]).includes(action)
  if (!known) return null
  if (!sameOrigin(req)) return new Response('Forbidden', { status: 403 })
  const body = ((await req.json().catch(() => null)) ?? {}) as Body
  if (action === FALLBACK_ACTIONS.delivery) {
    return Response.json(await estimateDeliveryAction(str(body.pincode, 12)))
  }
  const form = new FormData()
  if (typeof body.email === 'string') form.set('email', str(body.email, 320))
  if (typeof body.phone === 'string') form.set('phone', str(body.phone, 32))
  return Response.json(await notifyMeAction(str(body.variantId, 64), { status: 'idle' }, form))
}
