/**
 * The api-rs hook (Rust plan step 4, OFF by default): the admin's `/api/rpc` route may hand a
 * single call to the Rust admin API (`apps/api-rs`) and answers from TS whenever Rust does not.
 *
 * On only when BOTH are set on the admin:
 * - `API_RS_URL`: the Rust server (e.g. `http://127.0.0.1:4640`, never public);
 * - `API_RS_PATHS`: the procedures to try there, comma separated (`orders.list,orders.tiles`),
 *   each one api-rs lists at `GET /api/rpc-ported` and has passed `tools/parity.ts`.
 *
 * Rust's answer is used only when it says `x-api-rs: 1` (it answered, an error included);
 * `x-api-rs: fallback` (it would not answer exactly like TS), any other status, a network
 * error or `API_RS_TIMEOUT_MS` (default 1500) sends the same request to the TS handler. Batched
 * calls (`/api/rpc/__batch__`) and GETs always stay on TS. Rust checks the session cookie and
 * the member's permissions itself, so nothing extra is trusted here.
 */

type Env = { url: string | null; paths: ReadonlySet<string>; timeoutMs: number }

const DEFAULT_TIMEOUT_MS = 1500
/** Headers Rust needs: who is calling, and what the activity log records. */
const PASS = ['cookie', 'authorization', 'user-agent', 'x-forwarded-for', 'cf-connecting-ip', 'x-real-ip']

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

/**
 * Rust's response for this request, or the request to give the TS handler (rebuilt when its
 * body was read). With the hook off nothing is read and the request passes through untouched.
 */
export async function viaApiRs(
  request: Request,
  env: Env = apiRsEnv(),
  fetcher: typeof fetch = fetch,
): Promise<{ response: Response } | { request: Request }> {
  if (!env.url || env.paths.size === 0 || request.method !== 'POST') return { request }
  const path = procedurePath(new URL(request.url).pathname)
  if (!path || !env.paths.has(path)) return { request }
  const body = await request.arrayBuffer()
  const again = () => ({ request: new Request(request, { body }) })
  const headers = new Headers({ 'content-type': request.headers.get('content-type') ?? 'application/json' })
  for (const h of PASS) {
    const v = request.headers.get(h)
    if (v) headers.set(h, v)
  }
  try {
    const res = await fetcher(`${env.url}/api/rpc/${path.split('.').join('/')}`, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(env.timeoutMs),
    })
    if (res.headers.get('x-api-rs') !== '1') return again()
    const out = new Headers({ 'content-type': res.headers.get('content-type') ?? 'application/json' })
    out.set('x-api-rs', '1')
    return { response: new Response(await res.arrayBuffer(), { status: res.status, headers: out }) }
  } catch {
    return again()
  }
}
