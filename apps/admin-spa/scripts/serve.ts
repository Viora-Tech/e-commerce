/**
 * Serves the built SPA (dist/) the way production would: static files, `index.html` for every
 * app address, and /api/* passed to the API server (today's admin on 3200 unless
 * ADMIN_API_URL says otherwise). Used for the side-by-side comparison and the memory/CPU
 * numbers; a real deploy can use any static host or reverse proxy instead.
 *
 * Usage: `bun run serve` (port 3300, or PORT=...).
 */
import { appendFile } from 'node:fs/promises'
import path from 'node:path'
import { injectEarlySession, injectShellData, isShellPath } from '../src/lib/shell-inline'
import { isPageLoad, prefetchShell } from '../src/lib/shell-prefetch'

// The own editor's field list is built from the section configs (admin's field-manifest.ts),
// which is marked `server-only`; that guard only matters inside Next, so it loads as empty here.
Bun.plugin({
  name: 'server-only-shim',
  setup(b) {
    b.onLoad({ filter: /server-only[\\/]index\.js$/ }, () => ({ contents: 'export {}', loader: 'js' }))
  },
})

const dist = path.resolve(import.meta.dir, '../dist')
const api = process.env.ADMIN_API_URL ?? 'http://localhost:3200'
const port = Number(process.env.PORT ?? 3300)
/** When the API is api-rs: where its hand-backs (501 + `x-api-rs: fallback`) are replayed (today's TS admin). */
const fallback = process.env.ADMIN_FALLBACK_URL
/** One line per hand-back (time, path, Rust's reason), so the frequent ones can be moved next. */
const fallbackLog = process.env.FALLBACK_LOG
const index = Bun.file(path.join(dist, 'index.html'))

/** How long a page load waits for the shell's data before it is sent without it. */
const SHELL_TIMEOUT_MS = Number(process.env.SHELL_PREFETCH_MS ?? 300)

/**
 * `index.html` for an app address. For a page load of an admin page the member's shell
 * (session, stores, sidebar counts) rides along inside it (src/lib/shell-prefetch.ts), so the
 * sidebar paints on the first frame; when that is slow or fails, or nobody is signed in, the
 * page goes as before plus an early session read. Such a page is one member's: never cached.
 */
async function page(req: Request, url: URL): Promise<Response> {
  if (!isShellPath(url.pathname) || !isPageLoad(req)) {
    return new Response(index, { headers: { 'cache-control': 'no-cache' } })
  }
  const [html, prefetched] = await Promise.all([
    indexHtml(),
    prefetchShell(req, { api, fallback, timeoutMs: SHELL_TIMEOUT_MS }),
  ])
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'private, no-store',
    vary: 'Cookie',
  })
  // The session read may renew the session cookie: passed on as the browser's own read would.
  for (const c of prefetched?.setCookies ?? []) headers.append('set-cookie', c)
  const body = prefetched ? injectShellData(html, prefetched.payload) : injectEarlySession(html)
  return new Response(body, { headers })
}

let indexText: Promise<string> | undefined
/** dist/index.html, read once (the build does not change under a running server). */
const indexHtml = () => (indexText ??= index.text())

/** Hashed build files never change: cached for a year. */
const IMMUTABLE = 'public, max-age=31536000, immutable'

Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url)
    if (url.pathname === '/api/own-editor/fields' && req.method === 'GET') return ownEditorFields(req, url)
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) {
      // Buffered once so a hand-back can be replayed with the same body.
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer()
      const send = (base: string) =>
        // Same-origin to the browser, so the API's own same-origin guard still holds.
        fetch(new URL(url.pathname + url.search, base), { method: req.method, headers: req.headers, body, redirect: 'manual' })
      if (fallback && url.pathname === '/api/rpc/__batch__' && req.method === 'POST') {
        return batch(req, url, body as ArrayBuffer)
      }
      let res = await send(api)
      if (fallback && res.status === 501 && res.headers.get('x-api-rs') === 'fallback') {
        const reason = (await res.text()).slice(0, 300).replace(/\s+/g, ' ')
        if (fallbackLog) await appendFile(fallbackLog, `${new Date().toISOString()}\t${url.pathname}\t${reason}\n`)
        res = await send(fallback)
      } else if (fallback && res.status === 404 && !url.pathname.startsWith('/api/rpc/')) {
        // A Next route handler api-rs does not serve (e.g. /api/own-editor/*): the TS admin answers.
        if (fallbackLog) await appendFile(fallbackLog, `${new Date().toISOString()}\t${url.pathname}\tnot served by api-rs (404)\n`)
        res = await send(fallback)
      }
      // fetch already unzipped the body: drop the encoding headers so the browser does not try.
      const headers = new Headers(res.headers)
      headers.delete('content-encoding')
      headers.delete('content-length')
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
    }
    const file = Bun.file(path.join(dist, path.normalize(url.pathname)))
    if (url.pathname !== '/' && (await file.exists())) {
      const hashed = url.pathname.startsWith('/assets/')
      return new Response(file, { headers: hashed ? { 'cache-control': IMMUTABLE } : {} })
    }
    return page(req, url)
  },
})
console.log(`admin-spa on http://localhost:${port} (API ${api})`)
// Warm the own editor's field list now, so the first editor open does not wait for it.
setTimeout(() => { manifest ??= import(path.resolve(import.meta.dir, '../../admin/src/lib/own-editor/field-manifest.ts')) }, 0)

type Item = { index: number; status?: number; headers?: Record<string, string>; body?: unknown }

/**
 * A batch goes to api-rs as one buffered request; each item it hands back (status 501 +
 * `x-api-rs: fallback`) is replayed on its own against the TS admin, then the batch is answered
 * in the mode the client asked for (oRPC streaming = server-sent events, or buffered JSON).
 */
async function batch(req: Request, url: URL, body: ArrayBuffer): Promise<Response> {
  const mode = req.headers.get('x-orpc-batch') ?? 'streaming'
  const headers = new Headers(req.headers)
  headers.set('x-orpc-batch', 'buffered')
  headers.delete('content-length')
  const target = new URL(url.pathname + url.search, api)
  const res = await fetch(target, { method: 'POST', headers, body, redirect: 'manual' })
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) {
    // Whole batch refused (bad request or handed back as a whole): replay it on TS as sent.
    if (res.status === 501 && res.headers.get('x-api-rs') === 'fallback' && fallback) {
      if (fallbackLog) await appendFile(fallbackLog, `${new Date().toISOString()}\t${url.pathname}\twhole batch\n`)
      const again = await fetch(new URL(url.pathname + url.search, fallback), { method: 'POST', headers: req.headers, body, redirect: 'manual' })
      const h = new Headers(again.headers)
      h.delete('content-encoding')
      h.delete('content-length')
      return new Response(again.body, { status: again.status, headers: h })
    }
    const h = new Headers(res.headers)
    h.delete('content-encoding')
    h.delete('content-length')
    return new Response(res.body, { status: res.status, headers: h })
  }
  const sent = JSON.parse(new TextDecoder().decode(body)) as { url: string; method?: string; headers?: Record<string, string>; body?: unknown }[]
  const items = (await res.json()) as Item[]
  await Promise.all(
    items.map(async (item, i) => {
      if (item.status !== 501 || item.headers?.['x-api-rs'] !== 'fallback') return
      const orig = sent[item.index]
      if (!orig || !fallback) return
      const path = new URL(orig.url, url.origin)
      if (fallbackLog) await appendFile(fallbackLog, `${new Date().toISOString()}\t${path.pathname} (batch)\t${JSON.stringify(item.body).slice(0, 300)}\n`)
      const h = new Headers(req.headers)
      h.delete('x-orpc-batch')
      h.delete('content-length')
      h.set('content-type', 'application/json')
      for (const [k, v] of Object.entries(orig.headers ?? {})) h.set(k, String(v))
      const method = (orig.method ?? 'POST').toUpperCase()
      const r = await fetch(new URL(path.pathname + path.search, fallback), {
        method,
        headers: h,
        body: method === 'GET' ? undefined : JSON.stringify(orig.body ?? null),
        redirect: 'manual',
      })
      const text = await r.text()
      let parsed: unknown = text
      try {
        parsed = text ? JSON.parse(text) : undefined
      } catch {}
      items[i] = { index: item.index, status: r.status, body: parsed }
    }),
  )
  if (mode === 'buffered') return Response.json(items)
  let out = ': \n\n'
  for (const item of items) out += `event: message\ndata: ${JSON.stringify(item)}\n\n`
  return new Response(out, { headers: { 'content-type': 'text/event-stream' } })
}

const LIST = /^[a-z0-9-]{1,60}(,[a-z0-9-]{1,60}){0,40}$/
const listOf = (value: string | null) => (value && LIST.test(value) ? value.split(',') : [])
let manifest: Promise<{ fieldManifest: (apps: string[], packs: string[]) => string }> | undefined

/**
 * `/api/own-editor/fields` as the Next route answered it: signed-in members only (the session is
 * checked on the API server), JSON of the section fields for these apps and theme packs.
 */
async function ownEditorFields(req: Request, url: URL): Promise<Response> {
  const session = await fetch(new URL('/api/auth/get-session', api), { headers: req.headers })
  const signedIn = session.ok && (await session.text()).trim() !== 'null'
  if (!signedIn) return new Response('Unauthorized', { status: 401 })
  manifest ??= import(path.resolve(import.meta.dir, '../../admin/src/lib/own-editor/field-manifest.ts'))
  const body = (await manifest).fieldManifest(listOf(url.searchParams.get('apps')), listOf(url.searchParams.get('packs')))
  return new Response(body, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=3600' },
  })
}
