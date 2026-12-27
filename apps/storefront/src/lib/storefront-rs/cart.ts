import 'server-only'
import { settingsSecret } from '@commerce/config'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { askRustAction } from './action'
import { rustEnv } from './state'

/**
 * A theme's `/cart/add` done by the Rust server (`theme/cart-add`, the same answers as Next's:
 * Shopify's 422 shape, the refusal cookie, the 303 to `/cart`), while `STOREFRONT_RS_ACTIONS`
 * names `cart`. Null: Next adds it (Rust off, unreachable, slow or handing it back).
 */
export async function cartAddFromRust(req: Request): Promise<Response | null> {
  const { url, timeoutMs, actions } = rustEnv()
  if (!url || !actions.has('cart')) return null
  const h = await headers()
  // Read a copy: when Rust hands it back, Next's own route reads the original body.
  const body = await req.clone().arrayBuffer()
  const result = await askRustAction({
    url,
    timeoutMs,
    secret: settingsSecret(),
    storeId: h.get('x-store-id') ?? '',
    host: h.get('host') ?? '',
    action: 'theme/cart-add',
    method: 'POST',
    body,
    headers: h,
  })
  if (!result.response && result.reason) console.info(`[rust] cart-add to Next: ${result.reason}`)
  // As `addLineAction` does after an add: cached pages drawn with the old cart are redrawn.
  if (result.response && result.response.status < 400) revalidatePath('/', 'layout')
  return result.response
}
