/**
 * Serves the built Solid admin (same script as apps/admin-spa/scripts/serve.ts) (dist/) the way production would: static files, `index.html` for every
 * app address, and /api/* passed to the API server (today's admin on 3200 unless
 * ADMIN_API_URL says otherwise). Used for the side-by-side comparison and the memory/CPU
 * numbers; a real deploy can use any static host or reverse proxy instead.
 *
 * Usage: `bun run serve` (port 3400, or PORT=...).
 */
import path from 'node:path'

const dist = process.env.DIST ?? path.resolve(import.meta.dir, '../dist')
const api = process.env.ADMIN_API_URL ?? 'http://localhost:3200'
const port = Number(process.env.PORT ?? 3400)
const index = Bun.file(path.join(dist, 'index.html'))

/** Hashed build files never change: cached for a year. */
const IMMUTABLE = 'public, max-age=31536000, immutable'

Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url)
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) {
      const target = new URL(url.pathname + url.search, api)
      // Same-origin to the browser, so the API's own same-origin guard still holds.
      // Better Auth checks Origin against the API's own address (the Vite dev proxy does the same).
      const headers = new Headers(req.headers)
      if (headers.has('origin')) headers.set('origin', new URL(api).origin)
      const res = await fetch(target, {
        method: req.method,
        headers,
        body: req.body,
        redirect: 'manual',
      })
      // fetch already unzipped the body: drop the encoding headers so the browser does not try.
      const out = new Headers(res.headers)
      out.delete('content-encoding')
      out.delete('content-length')
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out })
    }
    const file = Bun.file(path.join(dist, path.normalize(url.pathname)))
    if (url.pathname !== '/' && (await file.exists())) {
      const hashed = url.pathname.startsWith('/assets/')
      return new Response(file, { headers: hashed ? { 'cache-control': IMMUTABLE } : {} })
    }
    return new Response(index, { headers: { 'cache-control': 'no-cache' } })
  },
})
console.log(`admin-solid on http://localhost:${port} (API ${api})`)
