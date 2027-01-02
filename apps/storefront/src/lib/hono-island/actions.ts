import 'server-only'
import { buyNowAction } from '../buy-now-actions'
import { addLineAction } from '../cart-actions'
import { sameOrigin } from '../same-origin-json'
import { themeActionFallback } from '../theme-action-fallbacks'
import { ISLAND_ACTIONS } from './names'

/**
 * The buy box island's calls on a Hono product page, answered with the very server actions the
 * Next product page passes to `ProductView` (`addLineAction`, `buyNowAction`), as JSON. Its
 * delivery check and Notify me (`island-delivery`, `island-notify`) are shared with the plain
 * and Rust pages and live in `../theme-action-fallbacks.ts`. Same origin only: the body must be
 * JSON (a cross-site page cannot send that without a preflight this route never answers) and a
 * present `Origin` must be this host, as Next checks for its server actions.
 */

type Body = Record<string, unknown>

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

/** The answer for an island action, or null when `action` is not one (the route answers 404). */
export async function islandAction(req: Request, action: string): Promise<Response | null> {
  if (action !== ISLAND_ACTIONS.add && action !== ISLAND_ACTIONS.buyNow) {
    return themeActionFallback(req, action)
  }
  if (!sameOrigin(req)) return new Response('Forbidden', { status: 403 })
  const body = ((await req.json().catch(() => null)) ?? {}) as Body
  const variantId = str(body.variantId, 64)
  if (!variantId) return Response.json({ error: 'invalid' }, { status: 422 })
  const quantity = Math.min(99, Math.max(1, Math.floor(Number(body.quantity) || 1)))
  if (action === ISLAND_ACTIONS.add) {
    // `{ error }` is a refusal the shopper can act on; undefined is done (sent as `{}`).
    return Response.json((await addLineAction(variantId, quantity)) ?? {})
  }
  const pay = typeof body.pay === 'string' ? str(body.pay, 32) : null
  return Response.json(await buyNowAction(variantId, quantity, pay))
}
