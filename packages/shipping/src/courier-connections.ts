/** SOURCE OF TRUTH: kept-open courier connections — WHAT: `courierLookupFetch`, a fetch for
 * courier price and PIN code lookups that keeps its connections open between calls, and
 * `openCourierConnections`, which opens them before they are needed (a shopper reaching
 * checkout) / WHY: Node's own fetch drops an idle connection after about 4 s, so nearly every
 * checkout quote paid for new ones: one Delhivery quote asks 9 things at once, 0.9 to 1 s on new
 * connections and about 0.3 s on open ones (measured 15 Dec 2026, docs/handoff/changes/
 * 2026-12-15-courier-quotes-keep-alive.md).
 *
 * Lookups only. A booking, cancel or pickup keeps plain `fetch`: a lookup whose kept connection
 * turns out to be closed is asked once more, and a booking asked twice could book twice.
 * Node only: Bun (the worker) keeps its fetch connections open by itself, so it uses `fetch`.
 */
import { Agent as HttpAgent, request as httpRequest, type IncomingMessage } from 'node:http'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'

/**
 * How long an idle connection is kept. Delhivery closes its side after exactly 180 s (measured
 * 15 Dec 2026), so ours goes first: a request never lands on a connection about to be closed. A
 * courier that closes earlier just drops out of the pool.
 */
const IDLE_MS = 170_000
/** Idle connections kept per courier: a Delhivery quote uses 9, a cart in two parcels 18. */
const MAX_IDLE = 20
/** Opening early again within this time does nothing: the connections are still warm. */
const REOPEN_AFTER_MS = 30_000
const OPEN_TIMEOUT_MS = 6_000

type Pool = { http: HttpAgent; https: HttpsAgent; openedAt: Map<string, number> }

/**
 * One pool per process. On `globalThis` because Next bundles the checkout page and its server
 * actions apart, each with its own copy of this module: the page opens what the action uses.
 */
const POOL = Symbol.for('commerce.courier-connections')
function pool(): Pool {
  const host = globalThis as { [POOL]?: Pool }
  if (!host[POOL]) {
    const options = { keepAlive: true, timeout: IDLE_MS, maxFreeSockets: MAX_IDLE }
    host[POOL] = {
      http: new HttpAgent(options),
      https: new HttpsAgent(options),
      openedAt: new Map(),
    }
  }
  return host[POOL]
}

const DECODERS: Record<string, (body: Buffer) => Buffer> = {
  gzip: gunzipSync,
  br: brotliDecompressSync,
  deflate: inflateSync,
}

function toResponse(res: IncomingMessage, raw: Buffer): Response {
  const headers = new Headers()
  for (const [name, value] of Object.entries(res.headers)) {
    for (const v of Array.isArray(value) ? value : [value]) if (v) headers.append(name, v)
  }
  const decode = DECODERS[headers.get('content-encoding') ?? '']
  const body = raw.length && decode ? decode(raw) : raw
  if (decode) {
    headers.delete('content-encoding')
    headers.delete('content-length')
  }
  return new Response(body.length ? new Uint8Array(body) : null, {
    status: res.statusCode ?? 502,
    headers,
  })
}

/** The connection failed under a request sent on a kept one: the courier had closed it. */
class KeptConnectionClosed extends Error {}

function send(url: URL, init: RequestInit, kept: boolean): Promise<Response> {
  const secure = url.protocol === 'https:'
  return new Promise((resolve, reject) => {
    const signal = init.signal ?? null
    if (signal?.aborted) return reject(signal.reason)
    const headers = new Headers(init.headers)
    // What fetch sends too; some firewalls turn away a request without one.
    if (!headers.has('user-agent')) headers.set('user-agent', 'node')
    if (!headers.has('accept-encoding')) headers.set('accept-encoding', 'gzip, deflate')
    const body = typeof init.body === 'string' ? Buffer.from(init.body) : null
    if (body) headers.set('content-length', String(body.length))
    const agent = secure ? pool().https : pool().http
    const req = (secure ? httpsRequest : httpRequest)(url, {
      method: init.method ?? 'GET',
      headers: Object.fromEntries(headers),
      agent: kept ? agent : false,
    })
    const onAbort = () => {
      reject(signal?.reason)
      req.destroy()
    }
    const done = () => signal?.removeEventListener('abort', onAbort)
    signal?.addEventListener('abort', onAbort, { once: true })
    req.on('error', (error) => {
      done()
      reject(req.reusedSocket ? new KeptConnectionClosed(error.message, { cause: error }) : error)
    })
    req.on('response', (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('error', (error) => {
        done()
        reject(error)
      })
      res.on('end', () => {
        done()
        try {
          resolve(toResponse(res, Buffer.concat(chunks)))
        } catch (error) {
          reject(error)
        }
      })
    })
    req.end(body ?? undefined)
  })
}

/**
 * `fetch` on kept-open connections, for a courier lookup that changes nothing (prices, PIN code,
 * transit days) and takes a text body or none. The caller's `signal` still ends it, the second
 * ask included. Never pass it to a call that books, cancels or schedules.
 */
export const courierLookupFetch = (async (
  input: Request | URL | string,
  init: RequestInit = {},
) => {
  if (process.versions.bun || input instanceof Request) return fetch(input, init)
  const url = new URL(input)
  try {
    return await send(url, init, true)
  } catch (error) {
    if (!(error instanceof KeptConnectionClosed)) throw error
    // Its neighbours in the pool are likely closed too: a connection of its own.
    return send(url, init, false)
  }
  // Bun's own `fetch` type also asks for `preconnect`, which no courier call uses.
}) as typeof fetch

/**
 * Open `count` connections to a courier (or keep the open ones from going idle) before a quote
 * needs them, with an empty request that carries no credentials. Never throws.
 */
export async function openCourierConnections(baseUrl: string, count: number): Promise<void> {
  if (process.versions.bun) return
  const { openedAt } = pool()
  const { origin } = new URL(baseUrl)
  if (Date.now() - (openedAt.get(origin) ?? 0) < REOPEN_AFTER_MS) return
  openedAt.set(origin, Date.now())
  const asked = await Promise.allSettled(
    Array.from({ length: count }, () =>
      courierLookupFetch(`${origin}/`, {
        method: 'HEAD',
        signal: AbortSignal.timeout(OPEN_TIMEOUT_MS),
      }),
    ),
  )
  // None opened: the next shopper tries again at once.
  if (asked.every((a) => a.status === 'rejected')) openedAt.delete(origin)
}
