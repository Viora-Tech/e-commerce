import 'server-only'
import { settingsSecret } from '@commerce/config'
import { after } from 'next/server'
import { NONCE_HEADER } from '../csp'
import { HONO_FORWARD_HEADER, HONO_HOST_HEADER, honoForwardToken } from '../hono-island/route'
import { rustEnv } from '../storefront-rs/state'
import {
  compareShadow,
  type NextSide,
  type RustSide,
  SHADOW_EVENT,
  shadowRate,
  shadowSampled,
} from './shadow'

/**
 * Shadow mode's request and log line (`shadow.ts`). Off unless both `STOREFRONT_RS_SHADOW` (the
 * share of requests, `0.05`) and `STOREFRONT_RS_URL` are set. The Rust request runs in `after`,
 * once Next's answer has gone out, with its own timeout; it never touches the Rust breaker, the
 * response or anything the shopper sees.
 */

/** Rust may take longer here than on a live forward: nobody waits for it. */
const SHADOW_TIMEOUT_MS = 15_000

/** Request headers never passed on (the same set the live forward drops). */
const DROP = new Set([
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

let rate: number | null = null
const shadowShare = () => {
  rate ??= shadowRate(process.env.STOREFRONT_RS_SHADOW)
  return rate
}

/** Asks Rust for the same page; never throws. */
async function askRustPage(
  url: string,
  secret: string,
  h: Headers,
  path: string,
): Promise<RustSide> {
  const storeId = h.get('x-store-id') ?? ''
  const host = h.get('host') ?? ''
  const nonce = h.get(NONCE_HEADER) ?? ''
  const out = new Headers()
  h.forEach((value, name) => {
    if (!DROP.has(name)) out.set(name, value)
  })
  out.set(HONO_HOST_HEADER, host)
  out.set(HONO_FORWARD_HEADER, honoForwardToken(secret, { storeId, host, nonce }))
  try {
    const res = await fetch(`${url}${path}`, {
      headers: out,
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(SHADOW_TIMEOUT_MS),
    })
    return {
      status: res.status,
      skip: res.headers.get('x-plain-skip-reason'),
      html: await res.text(),
    }
  } catch (err) {
    const name = err instanceof Error || err instanceof DOMException ? err.name : ''
    return { error: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unreachable' }
  }
}

/**
 * Schedules the shadow comparison for one plain page request, when shadow mode is on and this
 * request is sampled. `h` are the request headers the proxy derived (store, host, path, nonce,
 * cookies, market), copied now because they are gone once the response is sent.
 */
export function shadowPlainPage(req: Request, h: Headers, next: NextSide): void {
  if (req.method !== 'GET') return
  const { url } = rustEnv()
  const secret = settingsSecret()
  if (!url || !secret || !shadowSampled(shadowShare(), Math.random())) return
  const headers = new Headers(h)
  const path = `${headers.get('x-pathname') ?? '/'}${new URL(req.url).search}`
  after(async () => {
    const started = performance.now()
    const rust = await askRustPage(url, secret, headers, path)
    const result = compareShadow(next, rust)
    console.info(
      JSON.stringify({
        event: SHADOW_EVENT,
        store: headers.get('x-store-id'),
        path,
        ...result,
        ms: Math.round(performance.now() - started),
      }),
    )
  })
}
