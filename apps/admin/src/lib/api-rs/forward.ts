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
 * other status, a network error or `API_RS_TIMEOUT_MS` (default 1500) runs the TS procedure, but
 * only for reads. A change (any path the action catalogue does not call a read) is never run again
 * in TS after it may have reached Rust: on a timeout or a network error the caller gets a 503 to
 * retry, since Rust may already have saved it or moved money. Changes wait longer for Rust
 * (`API_RS_WRITE_TIMEOUT_MS`, default 70000, past the 60 s gateway timeout). oRPC
 * itself then writes the answer, in the client's batch mode and with each call's own index, so a
 * batch that mixes Rust and TS answers looks exactly like an all-TS one. Rust checks the session
 * cookie and the member's permissions itself, so nothing extra is trusted here. Procedures that
 * answer a file (`FILE_PATHS`) and calls that send one (multipart form data, `sendForm`) go to
 * api-rs as single calls instead, since a batch cannot carry one.
 */

type Env = {
  url: string | null
  paths: ReadonlySet<string>
  timeoutMs: number
  writeTimeoutMs: number
  /** True for a read: safe to run again in TS. Unknown paths count as changes. */
  isRead: (path: string) => boolean
}
type Headers0 = Record<string, string | string[] | undefined>
/** What a root interceptor sees (oRPC's standard lazy request), the parts used here. */
type RootOptions = {
  request: { method: string; url: URL; headers: Headers0; body: () => Promise<unknown> }
  next: (options?: unknown) => Promise<unknown>
}
type Item = { url: string; method: string; headers: Record<string, string>; body: unknown }
/** Rust's answer; null where TS must answer; UNSURE when the call may have reached Rust. */
type Answer = { status: number; body: unknown } | null | typeof UNSURE
export const UNSURE = 'unsure' as const

const DEFAULT_TIMEOUT_MS = 1500
const DEFAULT_WRITE_TIMEOUT_MS = 70_000
const MAX_BATCH = 10
/** Headers Rust needs: who is calling, and what the activity log records. */
export const PASS = [
  'cookie',
  'authorization',
  'user-agent',
  'x-forwarded-for',
  'cf-connecting-ip',
  'x-real-ip',
]

let cached: Env | null = null

/** Reads the three variables once per process (tests pass their own). */
export function apiRsEnv(
  source: Record<string, string | undefined> = process.env,
  isRead: (path: string) => boolean = () => false,
): Env {
  if (cached && source === process.env && cached.isRead === isRead) return cached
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
  const w = Number(source.API_RS_WRITE_TIMEOUT_MS)
  const env = {
    url,
    paths,
    timeoutMs: Number.isFinite(t) && t > 0 ? t : DEFAULT_TIMEOUT_MS,
    writeTimeoutMs: Number.isFinite(w) && w > 0 ? w : DEFAULT_WRITE_TIMEOUT_MS,
    isRead,
  }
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
export async function sendBatch(
  items: Item[],
  env: Env,
  fetcher: typeof fetch,
  timeoutMs: number = env.timeoutMs,
): Promise<Answer[]> {
  const none = items.map((): Answer => null)
  if (!env.url || items.length === 0) return none
  try {
    const res = await fetcher(`${env.url}/api/rpc/__batch__`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-orpc-batch': 'buffered',
        ...items[0]?.headers,
      },
      // Same caller for every item (the coalescer groups by headers): sent once, outside.
      body: JSON.stringify(items.map(({ url, method, body }) => ({ url, method, body }))),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (res.headers.get('x-api-rs') !== '1' || res.status !== 207) return none
    const list = (await res.json()) as unknown
    if (!Array.isArray(list)) return none
    const out = [...none]
    for (const raw of list) {
      const it = raw as {
        index?: unknown
        status?: number
        headers?: Record<string, string>
        body?: unknown
      }
      if (typeof it.index !== 'number' || it.index < 0 || it.index >= items.length) continue
      if (it.headers?.['x-api-rs'] === 'fallback') continue
      out[it.index] = { status: it.status ?? res.status, body: it.body }
    }
    return out
  } catch {
    // Timed out or cut off: Rust may have run these calls. Callers decide per call.
    return items.map((): Answer => UNSURE)
  }
}

/**
 * Procedures that answer a `File` (CSV/JSON downloads). oRPC cannot put a file in a batch, and
 * api-rs hands a file inside a batch back to TS, so these go to api-rs one call at a time and
 * its multipart answer is passed on as the same `FormData` TS would send.
 */
export const FILE_PATHS: ReadonlySet<string> = new Set([
  'gstInvoices.returns.gstr1Json',
  'gstInvoices.returns.gstr1Csv',
  'gstInvoices.returns.gstr3b',
  'redirects.exportCsv',
  'backInStock.signups.export',
])

/** A file is built before it is sent, so it gets longer than a page read before TS takes over. */
const FILE_TIMEOUT_FACTOR = 4

/**
 * Sends one call to api-rs on its own (`POST /api/rpc/<path>`); null where TS must answer
 * (`x-api-rs: fallback`, any non-api-rs answer, a network error or the timeout).
 */
export async function sendSingle(
  path: string,
  item: Item,
  env: Env,
  fetcher: typeof fetch,
): Promise<Answer> {
  if (!env.url) return null
  try {
    const res = await fetcher(`${env.url}/api/rpc/${path.split('.').join('/')}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...item.headers },
      body: item.body === undefined ? undefined : JSON.stringify(item.body),
      signal: AbortSignal.timeout(env.timeoutMs * FILE_TIMEOUT_FACTOR),
    })
    if (res.headers.get('x-api-rs') !== '1') return null
    const type = res.headers.get('content-type') ?? ''
    if (type.startsWith('multipart/form-data'))
      return { status: res.status, body: await res.formData() }
    if (type.includes('json')) return { status: res.status, body: await res.json() }
    return null
  } catch {
    return UNSURE
  }
}

/**
 * Procedures that answer an event stream (oRPC event iterator): Ask AI (`ai.assistant`). They go
 * to api-rs one call at a time; its `text/event-stream` answer is handed to oRPC as an iterator
 * of the same encoded values, so oRPC writes the stream exactly as it does for TS. Asking may
 * count an AI call and save proposals, so it is a change: once sent, never run again in TS.
 */
export const STREAM_PATHS: ReadonlySet<string> = new Set(['ai.assistant'])

/** A whole answer is built before api-rs sends it (several model calls): wait longer. */
const STREAM_TIMEOUT_FACTOR = 3

/** oRPC's event stream (`event: message` per value, `event: done` at the end) as an iterator. */
export async function* eventValues(text: string): AsyncGenerator<unknown, unknown> {
  for (const block of text.split('\n\n')) {
    let event = 'message'
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
    }
    if (data.length === 0) continue
    const value = JSON.parse(data.join('\n')) as unknown
    if (event === 'done') return value
    if (event === 'message') yield value
  }
  return undefined
}

/** One streamed call to api-rs; null where TS must answer, UNSURE once it may have reached Rust. */
export async function sendStream(
  path: string,
  item: Item,
  env: Env,
  fetcher: typeof fetch,
): Promise<Answer> {
  if (!env.url) return null
  try {
    const res = await fetcher(`${env.url}/api/rpc/${path.split('.').join('/')}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...item.headers },
      body: item.body === undefined ? undefined : JSON.stringify(item.body),
      signal: AbortSignal.timeout(env.writeTimeoutMs * STREAM_TIMEOUT_FACTOR),
    })
    if (res.headers.get('x-api-rs') !== '1') return null
    const type = res.headers.get('content-type') ?? ''
    if (type.includes('json')) return { status: res.status, body: await res.json() }
    if (type.startsWith('text/event-stream'))
      return { status: res.status, body: eventValues(await res.text()) }
    return UNSURE
  } catch {
    return UNSURE
  }
}

/**
 * A call that sends a file (`purchaseDocuments.upload`): oRPC posts it as multipart form data,
 * which a JSON batch cannot carry, so it goes to api-rs on its own as the same form. It is a
 * change: once it may have reached Rust, it never runs again in TS.
 */
export async function sendForm(
  path: string,
  item: Item & { body: FormData },
  env: Env,
  fetcher: typeof fetch,
): Promise<Answer> {
  if (!env.url) return null
  try {
    const res = await fetcher(`${env.url}/api/rpc/${path.split('.').join('/')}`, {
      method: 'POST',
      // No content-type: fetch writes the form's own boundary.
      headers: item.headers,
      body: item.body,
      signal: AbortSignal.timeout(env.writeTimeoutMs),
    })
    if (res.headers.get('x-api-rs') !== '1') return null
    if ((res.headers.get('content-type') ?? '').includes('json'))
      return { status: res.status, body: await res.json() }
    return UNSURE
  } catch (e) {
    return refused(e) ? null : UNSURE
  }
}

type Waiting = { item: Item; write: boolean; resolve: (a: Answer) => void }

/** Listed calls made in the same tick with the same caller, sent to api-rs as one batch. */
function coalescer(env: Env, fetcher: typeof fetch) {
  const queues = new Map<string, Waiting[]>()
  const flush = (key: string) => {
    const all = queues.get(key) ?? []
    queues.delete(key)
    for (let i = 0; i < all.length; i += MAX_BATCH) {
      const chunk = all.slice(i, i + MAX_BATCH)
      const write = chunk[0]?.write ?? true
      void sendBatch(
        chunk.map((w) => w.item),
        env,
        fetcher,
        write ? env.writeTimeoutMs : env.timeoutMs,
      ).then((answers) => chunk.forEach((w, j) => w.resolve(answers[j] ?? null)))
    }
  }
  return (item: Item, write: boolean) =>
    new Promise<Answer>((resolve) => {
      // Reads and changes go in separate batches: they wait for Rust for different times.
      const key = `${write ? 'w' : 'r'}${JSON.stringify(item.headers)}`
      const q = queues.get(key)
      if (q) return void q.push({ item, write, resolve })
      queues.set(key, [{ item, write, resolve }])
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
    const again = () =>
      options.next({ ...options, request: { ...request, body: () => Promise.resolve(body) } })
    const item = {
      url: request.url.href,
      method: request.method,
      headers: passHeaders(request.headers),
      body,
    }
    const write = !env.isRead(path)
    const form = request.method === 'POST' && body instanceof FormData ? body : null
    const answer = form
      ? await sendForm(path, { ...item, body: form }, env, fetcher)
      : request.method === 'POST' && STREAM_PATHS.has(path)
        ? await sendStream(path, item, env, fetcher)
        : request.method === 'POST' && FILE_PATHS.has(path)
          ? await sendSingle(path, item, env, fetcher)
          : await enqueue(item, write)
    if (answer === UNSURE)
      return write || form || STREAM_PATHS.has(path)
        ? { matched: true, response: unsure() }
        : again()
    if (!answer) return again()
    return {
      matched: true,
      response: { status: answer.status, headers: { 'x-api-rs': '1' }, body: answer.body },
    }
  }
}

/** The message a change gets when it may have reached Rust but no answer came back. */
export const UNSURE_MESSAGE =
  'The server took too long to answer. Check whether the change was saved before trying again.'

/** The oRPC error answer for an unsure change: never run it again in TS. */
function unsure() {
  return {
    status: 503,
    headers: { 'x-api-rs': 'unsure' },
    body: {
      json: { defined: false, code: 'SERVICE_UNAVAILABLE', status: 503, message: UNSURE_MESSAGE },
      meta: [],
    },
  }
}

// ---- Sign-in: `/api/auth/*` to api-rs (`apps/api-rs/src/ba`) ----

type AuthEnv = { url: string | null; timeoutMs: number; writeTimeoutMs: number }

/**
 * On only when `API_RS_URL` is set AND `API_RS_AUTH=1`. Timeouts as for `/api/rpc`
 * (`API_RS_TIMEOUT_MS` for reads, `API_RS_WRITE_TIMEOUT_MS` for anything that may change state).
 */
export function apiRsAuthEnv(source: Record<string, string | undefined> = process.env): AuthEnv {
  const base = apiRsEnv(source)
  const on = ['1', 'true', 'on', 'yes'].includes((source.API_RS_AUTH ?? '').trim().toLowerCase())
  return {
    url: on ? base.url : null,
    timeoutMs: base.timeoutMs,
    writeTimeoutMs: base.writeTimeoutMs,
  }
}

/**
 * Reads that change nothing: the only auth requests TS may run again after they may have reached
 * Rust (a timeout). Everything else (sign-in, codes, passkey verify, sign-out, Google callback,
 * challenges) gets the unsure answer instead.
 */
const AUTH_READS: ReadonlySet<string> = new Set([
  '/get-session',
  '/organization/list',
  '/passkey/list-user-passkeys',
])

/** Request headers Rust reads: the caller, origin checks (Fetch Metadata too) and the body type. */
const AUTH_PASS = [
  ...PASS,
  'origin',
  'referer',
  'content-type',
  'accept',
  'sec-fetch-site',
  'sec-fetch-mode',
  'sec-fetch-dest',
]

/** Hop-by-hop or rewritten by `fetch`: never copied onto the answer. */
const DROP = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection'])

export type AuthForward =
  /** Rust's answer, to send as is. */
  | { kind: 'rust'; response: Response }
  /** TS answers; `limitsCounted`: Rust already counted the admin route's own limits. */
  | { kind: 'ts'; limitsCounted: boolean }
  /** It may have reached Rust and changes state: never run again in TS. */
  | { kind: 'unsure'; response: Response }

/** The path after `/api/auth` (`/get-session`). */
export function authPath(pathname: string): string {
  const i = pathname.indexOf('/api/auth')
  return i < 0 ? pathname : pathname.slice(i + '/api/auth'.length) || '/'
}

function timedOut(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name
  return name === 'TimeoutError' || name === 'AbortError'
}

/** Nothing reached Rust (the connection was refused): safe for TS to answer. */
function refused(e: unknown): boolean {
  const code =
    (e as { cause?: { code?: string }; code?: string } | null)?.cause?.code ??
    (e as { code?: string } | null)?.code
  return code === 'ECONNREFUSED' || code === 'ConnectionRefused'
}

/**
 * Tries Rust for one `/api/auth/*` request. `body` is the raw body already read (the caller keeps
 * the original request for TS). Cookies, `Set-Cookie` (each one) and redirects pass through as
 * Rust sent them.
 */
export async function forwardAuth(
  request: Request,
  body: string | null,
  env: AuthEnv = apiRsAuthEnv(),
  fetcher: typeof fetch = fetch,
): Promise<AuthForward> {
  if (!env.url) return { kind: 'ts', limitsCounted: false }
  const url = new URL(request.url)
  const path = authPath(url.pathname)
  const read = request.method === 'GET' && AUTH_READS.has(path)
  const headers: Record<string, string> = {}
  for (const h of AUTH_PASS) {
    const v = request.headers.get(h)
    if (v) headers[h] = v
  }
  let res: Response
  try {
    res = await fetcher(`${env.url}/api/auth${path}${url.search}`, {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : (body ?? undefined),
      redirect: 'manual',
      signal: AbortSignal.timeout(read ? env.timeoutMs : env.writeTimeoutMs),
    })
  } catch (e) {
    if (read || (refused(e) && !timedOut(e))) return { kind: 'ts', limitsCounted: false }
    return { kind: 'unsure', response: authUnsure() }
  }
  const tag = res.headers.get('x-api-rs')
  if (tag === 'fallback') {
    await res.body?.cancel()
    return { kind: 'ts', limitsCounted: res.headers.get('x-api-rs-limits') === 'counted' }
  }
  // Not api-rs at all (a proxy page): Rust never ran it.
  if (tag !== '1') {
    await res.body?.cancel()
    return { kind: 'ts', limitsCounted: false }
  }
  const out = new Headers()
  res.headers.forEach((v, k) => {
    if (k !== 'set-cookie' && !DROP.has(k)) out.set(k, v)
  })
  for (const c of res.headers.getSetCookie()) out.append('set-cookie', c)
  const bytes = res.status === 204 || res.status === 304 ? null : await res.arrayBuffer()
  return {
    kind: 'rust',
    response: new Response(bytes, { status: res.status, statusText: res.statusText, headers: out }),
  }
}

/** The answer for a sign-in step that may have reached Rust without an answer back. */
function authUnsure(): Response {
  return Response.json(
    { message: UNSURE_MESSAGE, code: 'SERVICE_UNAVAILABLE' },
    { status: 503, headers: { 'x-api-rs': 'unsure', 'cache-control': 'no-store' } },
  )
}
