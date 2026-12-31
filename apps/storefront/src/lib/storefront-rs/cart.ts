import 'server-only'
import { settingsSecret } from '@commerce/config'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { writeCartId } from '../cart-cookie'
import { askRustAction, rustCartIdOf } from './action'
import { rustEnv } from './state'

/**
 * The theme actions the Rust server does while `STOREFRONT_RS_ACTIONS` names `cart`, and the
 * product page's PIN code check (`theme/delivery`) while it names `delivery`, and the Cart drawer &
 * upsells app's drawer data (`theme/cart-drawer`) while it names `drawer`.
 */
type RustCartAction =
  | 'theme/cart-add'
  | 'theme/break-add'
  | 'theme/buy-now'
  | 'theme/break-buy-now'
  | 'theme/cart'
  | 'theme/delivery'
  | 'theme/cart-drawer'

/** The `STOREFRONT_RS_ACTIONS` group that switches an action on. */
function rustGroupOf(action: RustCartAction): string {
  if (action === 'theme/delivery') return 'delivery'
  if (action === 'theme/cart-drawer') return 'drawer'
  return 'cart'
}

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
  if (!url || !actions.has(rustGroupOf(action))) return null
  const h = await headers()
  const method = action === 'theme/cart' || action === 'theme/cart-drawer' ? 'GET' : 'POST'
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

/**
 * The cart's server actions done by the Rust server while `STOREFRONT_RS_ACTIONS` names `cart`:
 * `addLineAction` (`cart/add-line`, `{}` or `{ error }` in the shopper's words) and
 * `setQuantityAction` (`cart/set-quantity`), Inbox's cart line for a browser that chatted
 * included (`wc_chat`, Rust's `actions/chat.rs`). A new cart's id is written with Next's own
 * cookie. Null: Next does it (Rust off, unreachable, slow, failing, handing it back, or a request
 * Rust refused before writing anything).
 */
export async function cartLineFromRust(
  action: 'cart/add-line' | 'cart/set-quantity',
  input: Record<string, unknown>,
): Promise<{ error?: string } | null> {
  const { url, timeoutMs, actions } = rustEnv()
  if (!url || !actions.has('cart')) return null
  const h = await headers()
  // The server action's own body is Next's; Rust reads this JSON.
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
    return null
  }
  if (res.status !== 200) {
    // A 400 (a request Rust could not read) wrote nothing: Next answers it as it always has.
    await res.body?.cancel().catch(() => undefined)
    return null
  }
  const cartId = rustCartIdOf(res.headers.getSetCookie())
  if (cartId) await writeCartId(cartId)
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null
  return typeof body?.error === 'string' ? { error: body.error } : {}
}
