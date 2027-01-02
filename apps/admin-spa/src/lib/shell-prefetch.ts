/**
 * Server side of the inlined shell (scripts/serve.ts): for a page load, read the same three
 * things the browser's `shellQuery()` reads (session, stores, `store.shell` + `store.origin`)
 * with the member's cookie, all at once, and give up after a short wait. null means "send the
 * page as before": signed out, no cookie, an error, or too slow. The browser then reads them itself.
 */

import type { Session, StoreOption } from './session'
import { INLINE_SHELL_VERSION, type InlineShell, type RpcBody } from './shell-inline'

export type PrefetchOptions = {
  /** Where /api/* is answered (api-rs or the TS admin). */
  api: string
  /** api-rs hand-backs (501 + `x-api-rs: fallback`) are replayed here, as the /api proxy does. */
  fallback?: string
  timeoutMs?: number
  fetch?: typeof fetch
}

export type Prefetched = { payload: InlineShell; setCookies: string[] }

/** Headers passed on from the page request: the member's cookie and who is asking, nothing else. */
const PASSED = [
  'cookie',
  'user-agent',
  'accept-language',
  'host',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
]

/** A top-level page load (not a fetch, frame or prefetch), by the browser's own Sec-Fetch headers. */
export function isPageLoad(req: Request): boolean {
  if (req.method !== 'GET') return false
  const dest = req.headers.get('sec-fetch-dest')
  const mode = req.headers.get('sec-fetch-mode')
  const purpose = req.headers.get('sec-purpose') ?? req.headers.get('purpose')
  return (
    (dest === null || dest === 'document') && (mode === null || mode === 'navigate') && !purpose
  )
}

export async function prefetchShell(req: Request, o: PrefetchOptions): Promise<Prefetched | null> {
  const cookie = req.headers.get('cookie')
  // No cookie, nobody signed in: nothing to read.
  if (!cookie) return null
  const f = o.fetch ?? fetch
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(null)
    }, o.timeoutMs ?? 300)
  })
  const base = new Headers()
  for (const name of PASSED) {
    const v = req.headers.get(name)
    if (v) base.set(name, v)
  }
  base.set('accept', 'application/json')

  const send = async (pathname: string, init: RequestInit) => {
    const go = (origin: string) =>
      f(new URL(pathname, origin), { ...init, signal: controller.signal, redirect: 'manual' })
    let res = await go(o.api)
    const handedBack = res.status === 501 && res.headers.get('x-api-rs') === 'fallback'
    const notServed = res.status === 404 && !pathname.startsWith('/api/rpc/')
    if (o.fallback && (handedBack || notServed)) {
      await res.body?.cancel().catch(() => undefined)
      res = await go(o.fallback)
    }
    return res
  }
  const get = (pathname: string) => send(pathname, { method: 'GET', headers: base })
  // A no-input oRPC call, as RPCLink sends it (`{}` body, JSON).
  const rpc = (pathname: string) => {
    const headers = new Headers(base)
    headers.set('content-type', 'application/json')
    return send(pathname, { method: 'POST', headers, body: '{}' })
  }
  const json = async (res: Response) => (res.ok ? ((await res.json()) as unknown) : undefined)

  const work = (async (): Promise<Prefetched | null> => {
    const [sessionRes, storesRes, shellRes, originRes] = await Promise.all([
      get('/api/auth/get-session'),
      get('/api/auth/organization/list'),
      // Started with the session (no wait for the active store); dropped below without one.
      rpc('/api/rpc/store/shell').catch(() => null),
      rpc('/api/rpc/store/origin').catch(() => null),
    ])
    const setCookies = [sessionRes, storesRes].flatMap((r) => r.headers.getSetCookie?.() ?? [])
    const rawSession = (await json(sessionRes)) as
      | { user?: Session['user']; session?: Record<string, unknown> }
      | null
      | undefined
    if (!rawSession?.user?.id) return null
    const orgs = (await json(storesRes)) as StoreOption[] | undefined
    if (!Array.isArray(orgs)) return null
    const activeId =
      typeof rawSession.session?.activeOrganizationId === 'string'
        ? rawSession.session.activeOrganizationId
        : null
    const u = rawSession.user
    const session: Session = {
      user: { id: u.id, name: u.name, email: u.email, image: u.image ?? null },
      // Never the session token: only what the admin reads.
      session: {
        id: typeof rawSession.session?.id === 'string' ? rawSession.session.id : '',
        activeOrganizationId: activeId,
      },
    }
    let shell: RpcBody | null = null
    let storefrontUrl = ''
    if (activeId) {
      const s = shellRes
        ? ((await json(shellRes).catch(() => undefined)) as RpcBody | undefined)
        : undefined
      shell =
        s && typeof s === 'object' && 'json' in s
          ? { json: s.json, ...(s.meta ? { meta: s.meta } : {}) }
          : null
      const origin = originRes
        ? ((await json(originRes).catch(() => undefined)) as RpcBody | undefined)
        : undefined
      storefrontUrl = typeof origin?.json === 'string' ? origin.json : ''
    } else {
      await Promise.all(
        [shellRes?.body?.cancel(), originRes?.body?.cancel()].map((p) => p?.catch(() => undefined)),
      )
    }
    const payload: InlineShell = {
      v: INLINE_SHELL_VERSION,
      session,
      stores: orgs.map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
      shell,
      storefrontUrl,
    }
    return { payload, setCookies }
  })().catch(() => null)

  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
  }
}
