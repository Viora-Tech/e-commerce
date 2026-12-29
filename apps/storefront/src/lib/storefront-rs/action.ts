import { randomUUID } from 'node:crypto'
import { HONO_FORWARD_HEADER, HONO_HOST_HEADER, honoForwardToken } from '../hono-island/route'

/**
 * A shopper action (a cart add...) asked of the Rust server (`apps/storefront-rs/src/actions`),
 * while `STOREFRONT_RS_ACTIONS` names it. No Next imports, so it is tested with a stub `fetch`.
 *
 * Rust's answer goes to the shopper as it is, cookies included (the cart cookie). Null means Next
 * does the action itself: Rust is off, unreachable, slow, failed (5xx), or handed it back with
 * `501` + `x-rs-fallback` (a piece it has not ported, such as Inbox's cart line messages).
 */

/** Request headers never passed on: hop-by-hop, compression, our own signature headers. */
const DROP_REQUEST = new Set([
  'connection',
  'content-length',
  'transfer-encoding',
  'accept-encoding',
  'keep-alive',
  'upgrade',
  'host',
  HONO_FORWARD_HEADER,
  HONO_HOST_HEADER,
])

/** Response headers never passed back (fetch already decoded the body; cookies go one by one). */
const DROP_RESPONSE = new Set([
  'set-cookie',
  'connection',
  'content-length',
  'content-encoding',
  'transfer-encoding',
  'keep-alive',
])

export type RustActionAsk = {
  url: string | null
  timeoutMs: number
  secret: string
  storeId: string
  host: string
  /** The Rust action, e.g. `theme/cart-add` (served at `/rs/actions/<action>`). */
  action: string
  method: 'GET' | 'POST'
  body: ArrayBuffer | null
  headers: Headers
  fetchImpl?: typeof fetch
}

/** Rust's answer for the shopper and why it was not used (`x-rust-fallback`). */
export type RustActionResult = { response: Response | null; reason: string | null }

/** `STOREFRONT_RS_ACTIONS`: which action groups Rust does (`cart`), comma separated. */
export function rustActionGroups(raw: string | undefined): ReadonlySet<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((g) => g.trim().toLowerCase())
      .filter(Boolean),
  )
}

export async function askRustAction(ask: RustActionAsk): Promise<RustActionResult> {
  const { url, secret, storeId, host } = ask
  if (!url || !secret || !storeId || !host) return { response: null, reason: 'not-configured' }
  const out = new Headers()
  ask.headers.forEach((value, name) => {
    if (!DROP_REQUEST.has(name)) out.set(name, value)
  })
  out.set(HONO_HOST_HEADER, host)
  const nonce = randomUUID().replaceAll('-', '')
  out.set(HONO_FORWARD_HEADER, honoForwardToken(secret, { storeId, host, nonce }))
  const abort = new AbortController()
  const timer = setTimeout(
    () => abort.abort(new DOMException('timeout', 'TimeoutError')),
    ask.timeoutMs,
  )
  let res: Response
  try {
    res = await (ask.fetchImpl ?? fetch)(`${url}/rs/actions/${ask.action}`, {
      method: ask.method,
      headers: out,
      body: ask.method === 'POST' ? ask.body : null,
      cache: 'no-store',
      redirect: 'manual',
      signal: abort.signal,
    })
  } catch (err) {
    const name = err instanceof Error || err instanceof DOMException ? err.name : ''
    return {
      response: null,
      reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unreachable',
    }
  } finally {
    clearTimeout(timer)
  }
  if (res.status === 501 || res.status >= 500 || res.status === 403 || res.status === 404) {
    await res.body?.cancel().catch(() => undefined)
    return { response: null, reason: res.headers.get('x-rs-fallback') ?? `status-${res.status}` }
  }
  const headers = new Headers()
  res.headers.forEach((value, name) => {
    if (!DROP_RESPONSE.has(name)) headers.append(name, value)
  })
  for (const cookie of res.headers.getSetCookie()) headers.append('set-cookie', cookie)
  headers.set('x-storefront-render', 'rust')
  return { response: new Response(res.body, { status: res.status, headers }), reason: null }
}

const CART_ID = /^wc_cart=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12});/i

/** The cart id Rust's answer sets (`wc_cart=<uuid>; ...`), for a server action to write itself. */
export function rustCartIdOf(setCookies: readonly string[]): string | null {
  for (const c of setCookies) {
    const id = CART_ID.exec(c)?.[1]
    if (id) return id
  }
  return null
}
