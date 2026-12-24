/**
 * The api-rs hook (Rust plan step 4, OFF by default): the admin's `/api/rpc` route may hand
 * calls to the Rust admin API (`apps/api-rs`) and answers from TS whenever Rust does not.
 *
 * On only when BOTH are set on the admin:
 * - `API_RS_URL`: the Rust server (e.g. `http://127.0.0.1:4640`, never public);
 * - `API_RS_PATHS`: the procedures to try there, comma separated (`orders.list,orders.tiles`),
 *   each one api-rs lists at `GET /api/rpc-ported` and has passed `tools/parity.ts`.
 *
 * It is a root interceptor of the route's `RPCHandler`, after `BatchHandlerPlugin`, so it sees
 * every call on its own: a single call, or each item of a batch (`/api/rpc/__batch__`). Listed
 * calls made in the same tick go to api-rs together as one buffered batch; an item Rust answered
 * (`x-api-rs: 1`, an error included) is used as is, an item it marks `x-api-rs: fallback`, any
 * other status, a network error or `API_RS_TIMEOUT_MS` (default 1500) runs the TS procedure. oRPC
 * itself then writes the answer, in the client's batch mode and with each call's own index, so a
 * batch that mixes Rust and TS answers looks exactly like an all-TS one. Rust checks the session
 * cookie and the member's permissions itself, so nothing extra is trusted here.
 */

type Env = { url: string | null; paths: ReadonlySet<string>; timeoutMs: number }
type Headers0 = Record<string, string | string[] | undefined>
/** What a root interceptor sees (oRPC's standard lazy request), the parts used here. */
type RootOptions = {
  request: { method: string; url: URL; headers: Headers0; body: () => Promise<unknown> }
  next: (options?: unknown) => Promise<unknown>
}
type Item = { url: string; method: string; headers: Record<string, string>; body: unknown }
type Answer = { status: number; body: unknown } | null

const DEFAULT_TIMEOUT_MS = 1500
const MAX_BATCH = 10
/** Headers Rust needs: who is calling, and what the activity log records. */
export const PASS = ['cookie', 'authorization', 'user-agent', 'x-forwarded-for', 'cf-connecting-ip', 'x-real-ip']

let cached: Env | null = null

/** Reads the three variables once per process (tests pass their own). */
export function apiRsEnv(source: Record<string, string | undefined> = process.env): Env {
  if (cached && source === process.env) return cached
  const raw = source.API_RS_URL?.trim()
  let url: string | null = null
  if (raw) {
    try {
      const u = new URL(raw)
      if (u.protocol === 'http:' || u.protocol === 'https:') url = raw.replace(/\/+$/, '')
    } catch {
      url = null
    }
  }
  const paths = new Set(
    (source.API_RS_PATHS ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean),
  )
  const t = Number(source.API_RS_TIMEOUT_MS)
  const env = { url, paths, timeoutMs: Number.isFinite(t) && t > 0 ? t : DEFAULT_TIMEOUT_MS }
  if (source === process.env) cached = env
  return env
}

/** `orders.list` for `/api/rpc/orders/list`; null for the batch path or anything else. */
export function procedurePath(pathname: string, prefix = '/api/rpc'): string | null {
  if (!pathname.startsWith(`${prefix}/`)) return null
  const rest = pathname.slice(prefix.length + 1).replace(/\/+$/, '')
  if (!rest || rest === '__batch__' || !/^[A-Za-z0-9_/]+$/.test(rest)) return null
  return rest.split('/').join('.')
}

/** The forwarded headers, from oRPC's header record or a `Headers`. */
export function passHeaders(source: Headers0 | Headers): Record<string, string> {
  const out: Record<string, string> = {}
  for (const h of PASS) {
    const get = (source as { get?: unknown }).get
    const v = typeof get === 'function' ? (source as Headers).get(h) : (source as Headers0)[h]
    const s = Array.isArray(v) ? v.join(', ') : v
    if (s) out[h] = s
  }
  return out
}

/**
 * Sends `items` to api-rs as one buffered batch; one answer per item, null where TS must answer.
 */
export async function sendBatch(items: Item[], env: Env, fetcher: typeof fetch): Promise<Answer[]> {
  const none = items.map((): Answer => null)
  if (!env.url || items.length === 0) return none
  try {
    const res = await fetcher(`${env.url}/api/rpc/__batch__`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-orpc-batch': 'buffered', ...items[0]?.headers },
      // Same caller for every item (the coalescer groups by headers): sent once, outside.
      body: JSON.stringify(items.map(({ url, method, body }) => ({ url, method, body }))),
      signal: AbortSignal.timeout(env.timeoutMs),
    })
    if (res.headers.get('x-api-rs') !== '1' || res.status !== 207) return none
    const list = (await res.json()) as unknown
    if (!Array.isArray(list)) return none
    const out = [...none]
    for (const raw of list) {
      const it = raw as { index?: unknown; status?: number; headers?: Record<string, string>; body?: unknown }
      if (typeof it.index !== 'number' || it.index < 0 || it.index >= items.length) continue
      if (it.headers?.['x-api-rs'] === 'fallback') continue
      out[it.index] = { status: it.status ?? res.status, body: it.body }
    }
    return out
  } catch {
    return none
  }
}

type Waiting = { item: Item; resolve: (a: Answer) => void }

/** Listed calls made in the same tick with the same caller, sent to api-rs as one batch. */
function coalescer(env: Env, fetcher: typeof fetch) {
  const queues = new Map<string, Waiting[]>()
  const flush = (key: string) => {
    const all = queues.get(key) ?? []
    queues.delete(key)
    for (let i = 0; i < all.length; i += MAX_BATCH) {
      const chunk = all.slice(i, i + MAX_BATCH)
      void sendBatch(
        chunk.map((w) => w.item),
        env,
        fetcher,
      ).then((answers) => chunk.forEach((w, j) => w.resolve(answers[j] ?? null)))
    }
  }
  return (item: Item) =>
    new Promise<Answer>((resolve) => {
      const key = JSON.stringify(item.headers)
      const q = queues.get(key)
      if (q) return void q.push({ item, resolve })
      queues.set(key, [{ item, resolve }])
      setTimeout(() => flush(key), 0)
    })
}

/**
 * The root interceptor for the route's `RPCHandler` (`rootInterceptors: [apiRsInterceptor()]`).
 * With the hook off, or for a path not listed, it only calls `next()`.
 */
export function apiRsInterceptor(env: Env = apiRsEnv(), fetcher: typeof fetch = fetch) {
  const enqueue = coalescer(env, fetcher)
  return async (options: RootOptions): Promise<unknown> => {
    const { request } = options
    if (!env.url || env.paths.size === 0) return options.next()
    if (request.method !== 'POST' && request.method !== 'GET') return options.next()
    const path = procedurePath(request.url.pathname)
    if (!path || !env.paths.has(path)) return options.next()
    const body = request.method === 'GET' ? undefined : await request.body()
    // The TS procedure may still need the body: hand it a request that reads the same value.
    const again = () => options.next({ ...options, request: { ...request, body: () => Promise.resolve(body) } })
    const answer = await enqueue({
      url: request.url.href,
      method: request.method,
      headers: passHeaders(request.headers),
      body,
    })
    if (!answer) return again()
    return { matched: true, response: { status: answer.status, headers: { 'x-api-rs': '1' }, body: answer.body } }
  }
}
