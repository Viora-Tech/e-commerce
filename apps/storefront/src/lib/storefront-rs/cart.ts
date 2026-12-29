import 'server-only'
import { settingsSecret } from '@commerce/config'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { askRustAction } from './action'
import { rustEnv } from './state'

/** The theme actions the Rust server does while `STOREFRONT_RS_ACTIONS` names `cart`. */
type RustCartAction =
  | 'theme/cart-add'
  | 'theme/break-add'
  | 'theme/buy-now'
  | 'theme/break-buy-now'
  | 'theme/cart'

/** The ones that put something in the shopper's own cart (cached pages show the old one). */
const ADDS: ReadonlySet<RustCartAction> = new Set(['theme/cart-add', 'theme/break-add'])

/**
 * A theme action done by the Rust server (`apps/storefront-rs/src/actions`, the same answers as
 * Next's: Shopify's 422 shape, the refusal cookie, the 303 to `/cart`, Buy it now's `{ href }`
 * and its `wc_buy_now` cookie, the tier card's `{ error }`), while `STOREFRONT_RS_ACTIONS` names
 * `cart`. Null: Next does it (Rust off, unreachable, slow or handing it back).
 */
export async function cartActionFromRust(
  req: Request,
  action: RustCartAction,
): Promise<Response | null> {
  const { url, timeoutMs, actions } = rustEnv()
  if (!url || !actions.has('cart')) return null
  const h = await headers()
  const method = action === 'theme/cart' ? 'GET' : 'POST'
  // Read a copy: when Rust hands it back, Next's own route reads the original body.
  const body = method === 'POST' ? await req.clone().arrayBuffer() : null
  const result = await askRustAction({
    url,
    timeoutMs,
    secret: settingsSecret(),
    storeId: h.get('x-store-id') ?? '',
    host: h.get('host') ?? '',
    action,
    method,
    body,
    headers: h,
  })
  if (!result.response && result.reason) console.info(`[rust] ${action} to Next: ${result.reason}`)
  // As `addLineAction` / `addBreakAction` do after an add: cached pages drawn with the old cart
  // are redrawn.
  if (ADDS.has(action) && result.response && result.response.status < 400) {
    revalidatePath('/', 'layout')
  }
  return result.response
}

/** A theme's `/cart/add` done by the Rust server (`theme/cart-add`). */
export function cartAddFromRust(req: Request): Promise<Response | null> {
  return cartActionFromRust(req, 'theme/cart-add')
}
