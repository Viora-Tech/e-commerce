import { HONO_FORWARD_HEADER, HONO_HOST_HEADER, honoForwardToken } from '../hono-island/route'
import { RUST_RENDER, type RustAnswer, type RustVerdict, rustVerdict } from './route'

/**
 * One request to the Rust server and the verdict on its answer. No Next imports, so it is tested
 * with a stub `fetch`; `./forward.ts` feeds it the request headers the proxy derived.
 *
 * Signed like the Hono forward (`x-hono-forward`: the outer nonce, HMAC'd with the settings secret
 * for this store and host), with the shopper's host in `x-hono-host` because fetch sets its own.
 */

/** Request headers never passed on: hop-by-hop, compression, our own signature headers. */
const DROP_REQUEST = new Set([
  'connection',
  'content-length',
  'transfer-encoding',
  'accept-encoding',
  'keep-alive',
  'upgrade',
  'content-security-policy',
  'content-security-policy-report-only',
  'host',
  HONO_FORWARD_HEADER,
  HONO_HOST_HEADER,
])

/** Response headers never passed back (fetch already decoded the body). */
const DROP_RESPONSE = new Set([
  'set-cookie',
  'connection',
  'content-length',
  'content-encoding',
  'transfer-encoding',
  'keep-alive',
])

export type RustAsk = {
  url: string | null
  timeoutMs: number
  secret: string
  storeId: string
  /** The shopper's host. */
  host: string
  /** The outer response's CSP nonce. */
  nonce: string
  method: string
  /** The store-relative path and query to ask for (`/products.json?limit=5`). */
  path: string
  /** The headers the proxy derived for this request. */
  headers: Headers
  fetchImpl?: typeof fetch
}

/** Rust's answer ready for the shopper (null unless used) and the verdict on it. */
export type RustResult = { response: Response | null; verdict: RustVerdict }

/** Asks Rust; any trouble ends in a verdict that sends the request to Next instead. */
export async function askRust(ask: RustAsk): Promise<RustResult> {
  const { url, secret, storeId, host, nonce } = ask
  if (!url || !secret || !storeId || !host || !nonce) {
    return { response: null, verdict: { use: false, reason: 'not-configured', failure: false } }
  }
  const out = new Headers()
  ask.headers.forEach((value, name) => {
    if (!DROP_REQUEST.has(name)) out.set(name, value)
  })
  out.set(HONO_HOST_HEADER, host)
  out.set(HONO_FORWARD_HEADER, honoForwardToken(secret, { storeId, host, nonce }))
  // The timeout covers the answer's head only: a feed may take longer to stream.
  const abort = new AbortController()
  const timer = setTimeout(
    () => abort.abort(new DOMException('timeout', 'TimeoutError')),
    ask.timeoutMs,
  )
  let res: Response | null = null
  let answer: RustAnswer
  try {
    res = await (ask.fetchImpl ?? fetch)(`${url}${ask.path}`, {
      method: ask.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: out,
      cache: 'no-store',
      redirect: 'manual',
      signal: abort.signal,
    })
    answer = {
      status: res.status,
      render: res.headers.get('x-storefront-render'),
      skip: res.headers.get('x-plain-skip-reason'),
    }
  } catch (err) {
    const name = err instanceof Error || err instanceof DOMException ? err.name : ''
    answer = { error: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unreachable' }
  } finally {
    clearTimeout(timer)
  }
  const verdict = rustVerdict(answer)
  if (!verdict.use || !res) {
    // Read and drop the body, so the connection goes back to the pool.
    await res?.body?.cancel().catch(() => undefined)
    return { response: null, verdict }
  }
  const headers = new Headers()
  res.headers.forEach((value, name) => {
    if (!DROP_RESPONSE.has(name)) headers.append(name, value)
  })
  headers.set('x-storefront-render', RUST_RENDER)
  const body = ask.method === 'HEAD' ? null : res.body
  return { response: new Response(body, { status: res.status, headers }), verdict }
}
