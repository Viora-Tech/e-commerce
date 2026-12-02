/**
 * Opens every admin page in headless Chromium against a LOCAL production admin
 * (`next build` + `next start`, default http://localhost:3200) and records, per route:
 * HTTP status, server time (TTFB), load time, error boundary / 404 text, console errors,
 * page errors and failed (5xx) requests the page made.
 *
 * Usage (repo root, local stack only, never a live site):
 *   bun perf/admin-pages.ts [baseUrl] [--only=/orders,/products] [--out=perf/results/admin-pages.json]
 *
 * Sign-in: the dev OTP route is off in production builds, so the script inserts a session
 * row for SEED_OWNER_EMAIL into the local database (docker `main-postgres-1`) and signs the
 * cookie with AUTH_SECRET, exactly as Better Auth does. The email is never printed.
 *
 * Routes come from `apps/admin/src/app/**\/page.tsx` plus every page in the admin apps
 * registry (`apps/admin/src/apps/registry.ts`). Dynamic segments are filled with real ids
 * harvested from links on the pages visited before them, then from the database.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { chromium } from 'playwright'
import { createSession, dropSessions, lit, root, sql } from './local-session'

const args = process.argv.slice(2)
const base = (args.find((a) => !a.startsWith('--')) ?? 'http://localhost:3200').replace(/\/$/, '')
const only = args
  .find((a) => a.startsWith('--only='))
  ?.slice(7)
  .split(',')
  .filter(Boolean)
const outFile = join(
  root,
  args.find((a) => a.startsWith('--out='))?.slice(6) ?? 'perf/results/admin-pages.json',
)
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) {
  throw new Error('Local admin only (http://localhost:<port>)')
}

// --- routes ---------------------------------------------------------------------------------
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : n === 'page.tsx' ? [p] : []
  })
}
const appDir = join(root, 'apps/admin/src/app')
const pageRoutes = walk(appDir)
  .map((f) => {
    const rel = relative(appDir, dirname(f)).split(sep).join('/')
    return `/${rel}`.replace(/\/\([^)]*\)/g, '').replace(/\/$/, '')
  })
  .map((r) => r || '/')
  .filter((r) => !r.startsWith('/apps/[pluginId]') && r !== '/[...missing]')

// App pages: `id: { pages: { 'path': Component, ... } }` blocks in the registry.
const registry = readFileSync(join(root, 'apps/admin/src/apps/registry.ts'), 'utf8')
const appRoutes: string[] = []
for (const m of registry.matchAll(/^ {2}'?([a-z0-9-]+)'?: \{\n((?:.*\n)*?) {2}\},?$/gm)) {
  const pages = /pages: \{([^}]*)\}/.exec(m[2])
  if (!pages) continue
  for (const p of pages[1].matchAll(/^\s*(?:'([^']*)'|([a-z-]+)):/gm)) {
    const path = p[1] ?? p[2]
    appRoutes.push(`/apps/${m[1]}${path ? `/${path}` : ''}`)
  }
}

// Expected non-200s: dev-only tools and flow pages that need a token.
const expected: Record<string, string> = {
  '/dev/editor': 'dev only (404 in production)',
  '/dev/emails': 'dev only (404 in production)',
  '/dev/emails/[template]': 'dev only (404 in production)',
  '/oauth/authorize': 'needs OAuth query params',
  '/accept-invitation/[id]': 'needs an invitation token',
}

// DB fallbacks for ids no list page linked to (store-scoped).
function dbIds(storeId: string): Record<string, string> {
  const s = lit(storeId)
  const one = (q: string) => sql(q)[0]?.[0]
  const pick: Record<string, string | undefined> = {
    '/orders/[id]': one(
      `select id from "order" where store_id=${s} order by placed_at desc nulls last limit 1`,
    ),
    '/products/[id]': one(`select id from product where store_id=${s} limit 1`),
    '/customers/[id]': one(`select id from customer where store_id=${s} limit 1`),
    '/products/collections/[id]': one(`select id from collection where store_id=${s} limit 1`),
    '/discounts/[id]': one(`select id from discount where store_id=${s} limit 1`),
    '/orders/returns/[id]': one(`select id from return_request where store_id=${s} limit 1`),
    '/orders/shipments/[id]': one(`select id from shipment where store_id=${s} limit 1`),
    '/content/files/[id]': one(`select id from media where store_id=${s} limit 1`),
    '/content/menus/[id]': one(`select id from navigation_menu where store_id=${s} limit 1`),
    '/online-store/pages/[id]': one(`select id from page where store_id=${s} limit 1`),
    '/content/blog-posts/[id]': one(`select id from article where store_id=${s} limit 1`),
    '/settings/locations/[id]': one(`select id from location where store_id=${s} limit 1`),
    '/settings/staff/roles/[id]': one(`select id from role where store_id=${s} limit 1`),
    '/stock/suppliers/[id]': one(`select id from supplier where store_id=${s} limit 1`),
    '/stock/purchase-orders/[id]': one(`select id from purchase_order where store_id=${s} limit 1`),
    '/stock/transfers/[id]': one(`select id from transfer where store_id=${s} limit 1`),
    '/markets/[id]': one(`select id from market where store_id=${s} limit 1`),
    '/markets/catalogs/[id]': one(`select id from catalog where store_id=${s} limit 1`),
    '/markets/rollouts/[id]': one(`select id from rollout where store_id=${s} limit 1`),
    '/customers/segments/[id]': one(`select id from customer_segment where store_id=${s} limit 1`),
    '/customers/companies/[id]': one(`select id from company where store_id=${s} limit 1`),
    '/products/gift-cards/[id]': one(`select id from gift_card where store_id=${s} limit 1`),
    '/settings/domains/[id]': one(`select id from store_domain where store_id=${s} limit 1`),
    '/platform/stores/[id]': storeId,
    '/online-store/themes/[id]/code': one(`select id from theme where store_id=${s} limit 1`),
    '/online-store/themes/[id]/import': one(`select id from theme where store_id=${s} limit 1`),
    '/settings/shipping/profiles/[id]': one(
      `select id from shipping_profile where store_id=${s} limit 1`,
    ),
    '/settings/shipping/zones/[id]': one(
      `select id from shipping_zone where store_id=${s} limit 1`,
    ),
    '/settings/notifications/[messageId]': 'order_placed',
    '/apps/delivery-options/options/[id]': one(
      `select id from delivery_option where store_id=${s} limit 1`,
    ),
    '/apps/shopify-import/runs/[id]': one(
      `select id from shopify_import_run where store_id=${s} limit 1`,
    ),
    '/apps/search/recommendations/[productId]': one(
      `select id from product where store_id=${s} limit 1`,
    ),
  }
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(pick)) {
    if (!v) continue
    const segs = k.split('/')
    out[k] = segs.map((x) => (/^\[/.test(x) ? v : x)).join('/')
  }
  const [pv] = sql(`select product_id, id from variant where store_id=${s} limit 1`)
  if (pv) out['/products/[id]/variants/[variantId]'] = `/products/${pv[0]}/variants/${pv[1]}`
  const [qr] = sql(`select id from product where store_id=${s} limit 1`)
  if (qr) out['/apps/reviews/qr/[target]'] = `/apps/reviews/qr/product-${qr[0]}`
  return out
}

// --- run ------------------------------------------------------------------------------------
type Result = {
  route: string
  url: string
  status: number | null
  finalPath: string
  ttfbMs: number | null
  loadMs: number | null
  verdict: 'ok' | 'broken' | 'not-found' | 'missing-ok' | 'no-access' | 'redirect' | 'expected'
  markers: string[]
  consoleErrors: string[]
  pageErrors: string[]
  failedRequests: string[]
  note?: string
}

const ERROR_MARKERS = [
  'Something went wrong',
  'We could not load this',
  'Application error',
  'Internal Server Error',
  'Unhandled Runtime Error',
]
// Next's default and the admin's own not-found (`data/states.ts`). With a loading.tsx the page
// streams, so a notFound() still answers 200: the text is the only reliable sign.
const NOT_FOUND_MARKERS = ['This page could not be found', 'We could not find that page']
const NO_ACCESS_MARKER = 'You do not have access'

function patternRegex(route: string): RegExp {
  const src = route
    .split('/')
    .map((s) =>
      s.startsWith('[[...')
        ? '(?:/.*)?'
        : s.startsWith('[...')
          ? '/.+'
          : s.startsWith('[')
            ? '/[^/?#]+'
            : s
              ? `/${s}`
              : '',
    )
    .join('')
  return new RegExp(`^${src.replace(/\(\?:\/\.\*\)\?\/?/, '(?:/.*)?')}$`)
}

async function main() {
  if (args.includes('--list')) {
    for (const r of new Set([...pageRoutes, ...appRoutes])) console.log(r)
    return
  }
  const { cookie, storeId } = createSession()
  const browser = await chromium.launch()
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addCookies([
    { name: 'better-auth.session_token', value: cookie, url: base, httpOnly: true },
  ])
  const page = await context.newPage()
  const linkPool = new Set<string>()
  const results: Result[] = []
  // Every API call a page makes: replayed by perf/api-timing.ts for p50/p95.
  const apiCalls: {
    route: string
    method: string
    url: string
    body: string | null
    status: number
    ms: number
  }[] = []
  let currentRoute = ''
  page.on('requestfinished', async (req) => {
    const url = req.url()
    if (!url.startsWith(`${base}/api/`)) return
    const t = req.timing()
    const res = await req.response().catch(() => null)
    apiCalls.push({
      route: currentRoute,
      method: req.method(),
      url: url.replace(base, ''),
      body: req.postData(),
      status: res?.status() ?? 0,
      ms: Math.round(t.responseEnd >= 0 ? t.responseEnd - Math.max(0, t.requestStart) : -1),
    })
  })

  const allRoutes = [...new Set([...pageRoutes, ...appRoutes])].filter(
    (r) => !only || only.some((o) => r === o || r.startsWith(`${o}/`)),
  )
  const staticRoutes = allRoutes.filter((r) => !r.includes('['))
  const dynamicRoutes = allRoutes.filter((r) => r.includes('['))
  const staticSet = new Set(staticRoutes)

  async function visit(route: string, path: string): Promise<Result> {
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    const failedRequests: string[] = []
    const onConsole = (m: import('playwright').ConsoleMessage) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
    }
    const onError = (e: Error) => pageErrors.push(String(e.message).slice(0, 300))
    const onResponse = (r: import('playwright').Response) => {
      if (r.status() >= 500)
        failedRequests.push(`${r.status()} ${r.url().replace(base, '')}`.slice(0, 300))
    }
    currentRoute = route
    page.on('console', onConsole)
    page.on('pageerror', onError)
    page.on('response', onResponse)
    const t0 = Date.now()
    let status: number | null = null
    let ttfbMs: number | null = null
    let loadMs: number | null = null
    let note: string | undefined
    try {
      const res = await page.goto(base + path, { waitUntil: 'load', timeout: 60_000 })
      loadMs = Date.now() - t0
      status = res?.status() ?? null
      const timing = res?.request().timing()
      ttfbMs =
        timing && timing.responseStart >= 0
          ? Math.round(timing.responseStart - Math.max(0, timing.requestStart))
          : null
      await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {})
    } catch (e) {
      note = String((e as Error).message)
        .split('\n')[0]
        .slice(0, 200)
    }
    const finalPath = page.url().replace(base, '')
    let text = ''
    try {
      text = await page.evaluate(() => document.body?.innerText ?? '')
      const hrefs = await page.$$eval('a[href^="/"]', (as) =>
        as.map((a) => a.getAttribute('href') ?? ''),
      )
      for (const h of hrefs) linkPool.add(h.split(/[?#]/)[0])
    } catch {}
    page.off('console', onConsole)
    page.off('pageerror', onError)
    page.off('response', onResponse)
    const markers = [...ERROR_MARKERS, ...NOT_FOUND_MARKERS, NO_ACCESS_MARKER].filter((m) =>
      text.includes(m),
    )
    const samePath = finalPath.split(/[?#]/)[0] === path
    let verdict: Result['verdict'] = 'ok'
    if (expected[route]) verdict = 'expected'
    else if (
      note ||
      (status !== null && status >= 500) ||
      markers.some((m) => ERROR_MARKERS.includes(m)) ||
      pageErrors.length
    )
      verdict = 'broken'
    else if (status === 404 || markers.some((m) => NOT_FOUND_MARKERS.includes(m)))
      verdict = 'not-found'
    else if (markers.includes(NO_ACCESS_MARKER)) verdict = 'no-access'
    else if (!samePath) verdict = 'redirect'
    return {
      route,
      url: path,
      status,
      finalPath,
      ttfbMs,
      loadMs,
      verdict,
      markers,
      consoleErrors,
      pageErrors,
      failedRequests,
      note,
    }
  }

  // Warm-up so the first route does not carry the server's cold start.
  await page.goto(`${base}/`, { waitUntil: 'load', timeout: 120_000 }).catch(() => {})

  for (const route of staticRoutes) {
    let r = await visit(route, route)
    // A navigation that answered with no response (interrupted by a client redirect): once more.
    if (r.status === null && !r.note) r = await visit(route, route)
    results.push(r)
    console.log(
      `${r.verdict.padEnd(9)} ${String(r.status).padEnd(4)} ${String(r.ttfbMs).padStart(5)}ms ${String(r.loadMs).padStart(6)}ms ${route}${r.finalPath !== route ? ` -> ${r.finalPath}` : ''}`,
    )
  }

  const fallback = dbIds(storeId)
  // Parents first, so `/orders/[id]/edit` can reuse the id `/orders/[id]` resolved to.
  const resolved = new Map<string, string>()
  const depth = (r: string) => r.split('/').length
  const fromParent = (route: string): string | undefined => {
    const segs = route.split('/')
    for (let i = segs.length - 1; i > 1; i--) {
      const parent = segs.slice(0, i).join('/')
      const rest = segs.slice(i)
      const url = resolved.get(parent)
      if (url && !rest.some((x) => x.startsWith('['))) return [url, ...rest].join('/')
    }
    return undefined
  }
  for (const route of [...dynamicRoutes].sort((a, b) => depth(a) - depth(b))) {
    const re = patternRegex(route)
    const found = [...linkPool].find((h) => re.test(h) && !staticSet.has(h))
    const real = found ?? fallback[route] ?? fromParent(route)
    // No row of this kind in the local store: open it with an id that does not exist, which
    // must show the not-found state (not crash). Flow pages that need a token use `x`.
    const path = real ?? route.replace(/\[[^\]]+\]/g, () => (expected[route] ? 'x' : randomUUID()))
    if (real) resolved.set(route, real)
    const missingId = !real && !expected[route]
    const r = await visit(route, path)
    if (missingId) {
      r.note = 'no local data: opened with an id that does not exist (expects not-found)'
      if (r.verdict === 'not-found') r.verdict = 'missing-ok'
    }
    results.push(r)
    console.log(
      `${r.verdict.padEnd(9)} ${String(r.status).padEnd(4)} ${String(r.ttfbMs).padStart(5)}ms ${String(r.loadMs).padStart(6)}ms ${route} (${path})${r.finalPath !== path ? ` -> ${r.finalPath}` : ''}`,
    )
  }

  await browser.close()
  dropSessions()
  mkdirSync(dirname(outFile), { recursive: true })
  writeFileSync(outFile, JSON.stringify(results, null, 2))
  writeFileSync(outFile.replace(/\.json$/, '-api.json'), JSON.stringify(apiCalls, null, 2))
  const by = (v: string) => results.filter((r) => r.verdict === v).length
  console.log(
    `\n${results.length} routes: ok ${by('ok')}, broken ${by('broken')}, not-found ${by('not-found')}, no-access ${by('no-access')}, redirect ${by('redirect')}, missing-ok ${by('missing-ok')}, expected ${by('expected')}`,
  )
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
