/**
 * Storefront page timings against a LOCAL production storefront (default http://localhost:3100,
 * Host `localhost`, which the local database maps to the first store).
 *
 *   bun perf/storefront-pages.ts [baseUrl] --setup     puts one item in a cart (cookie saved in tmp)
 *   bun perf/storefront-pages.ts [baseUrl]             fetches each page once, prints
 *                                                      `strobe:metric <page>=<ms>` (for `strobe run`)
 *   bun perf/storefront-pages.ts [baseUrl] --browser   opens each page in Chromium: status,
 *                                                      console errors, page errors, load time
 *
 * Pages: home, collection, product, cart (with the item), checkout (with the item), search, page.
 * Handles come from the local database (docker `main-postgres-1`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const args = process.argv.slice(2)
const base = (args.find((a) => !a.startsWith('--')) ?? 'http://localhost:3100').replace(/\/$/, '')
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base))
  throw new Error('Local storefront only')
const cartFile = join(tmpdir(), 'koomerce-perf-storefront.json')

type Setup = { cookie: string; pages: Record<string, string> }

// Loaded only by --setup, so the timed mode runs under plain `node` too (strobe on Windows).
const db = () => import('./local-session.ts')

async function storeForLocalhost(): Promise<string> {
  const { sql } = await db()
  const [row] = sql(`select store_id from store_domain where hostname = 'localhost' limit 1`)
  if (!row) throw new Error('no store mapped to localhost in the local database')
  return row[0]
}

async function setup(): Promise<Setup> {
  const { lit, sql } = await db()
  const s = lit(await storeForLocalhost())
  const one = (q: string) => sql(q)[0]?.[0]
  const collection = one(
    `select handle from collection where store_id=${s} order by handle limit 1`,
  )
  const [product, variantId] =
    sql(
      `select p.handle, v.id from product p join variant v on v.product_id = p.id
     join inventory_level il on il.variant_id = v.id
     where p.store_id=${s} and p.status = 'active' and il.on_hand - il.reserved > 0
     order by p.handle limit 1`,
    )[0] ?? []
  const page = one(`select handle from page where store_id=${s} order by handle limit 1`)
  const word = (product ?? 'a').split('-')[0]
  const res = await fetch(`${base}/theme-actions/cart-add`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', origin: base },
    body: JSON.stringify({ id: variantId, quantity: 1 }),
  })
  const cookie = (res.headers.getSetCookie?.() ?? [])
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith('wc_cart='))
  if (!res.ok || !cookie) throw new Error(`cart-add failed: ${res.status} ${await res.text()}`)
  const pages: Record<string, string> = {
    home: '/',
    collection: `/collections/${collection}`,
    product: `/products/${product}`,
    cart: '/cart',
    checkout: '/checkout',
    search: `/search?q=${encodeURIComponent(word)}`,
    page: `/pages/${page}`,
  }
  const out = { cookie, pages }
  writeFileSync(cartFile, JSON.stringify(out))
  return out
}

function loadSetup(): Setup {
  if (!existsSync(cartFile)) throw new Error('run with --setup first')
  return JSON.parse(readFileSync(cartFile, 'utf8'))
}

const runsArg = Number(args.find((a) => a.startsWith('--runs='))?.slice(7) ?? '1')

async function timeOnce(cookie: string, path: string): Promise<number> {
  const t0 = performance.now()
  const res = await fetch(base + path, { headers: { cookie }, redirect: 'manual' })
  await res.arrayBuffer()
  if (res.status >= 400) console.error(`${path} -> ${res.status}`)
  return performance.now() - t0
}

/**
 * One pass prints `strobe:metric <page>=<ms>` (for `strobe run --base/--head`). With
 * `--runs=N` (for `strobe run -- <cmd>`, which takes the command's own numbers): one warm-up
 * pass, then N passes, and p50 / p95 per page.
 */
async function timings() {
  const { cookie, pages } = loadSetup()
  if (runsArg <= 1) {
    for (const [name, path] of Object.entries(pages)) {
      console.log(`strobe:metric ${name}=${(await timeOnce(cookie, path)).toFixed(1)}`)
    }
    return
  }
  for (const path of Object.values(pages)) await timeOnce(cookie, path)
  const all: Record<string, number[]> = {}
  for (let i = 0; i < runsArg; i++) {
    for (const [name, path] of Object.entries(pages)) {
      const ms = await timeOnce(cookie, path)
      all[name] = [...(all[name] ?? []), ms]
    }
  }
  const pct = (xs: number[], p: number) =>
    [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)] ??
    0
  const rows = Object.entries(all).map(([page, xs]) => ({
    page,
    path: pages[page],
    p50: Math.round(pct(xs, 50)),
    p95: Math.round(pct(xs, 95)),
    max: Math.round(Math.max(...xs)),
  }))
  for (const r of rows)
    console.log(
      `${r.page.padEnd(10)} p50 ${String(r.p50).padStart(4)} ms  p95 ${String(r.p95).padStart(4)} ms  ${r.path}`,
    )
  writeFileSync(
    join(process.cwd(), 'perf/results/storefront-timings.json'),
    JSON.stringify({ runs: runsArg, rows }, null, 2),
  )
}

async function browser() {
  const { chromium } = await import('playwright')
  const { cookie, pages } = loadSetup()
  const b = await chromium.launch()
  const ctx = await b.newContext()
  const [name, value] = cookie.split('=')
  await ctx.addCookies([{ name, value, url: base }])
  const page = await ctx.newPage()
  const results = []
  for (const [label, path] of Object.entries(pages)) {
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    const failed: string[] = []
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text().slice(0, 300)))
    page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 300)))
    page.on('response', (r) => r.status() >= 500 && failed.push(`${r.status()} ${r.url()}`))
    const t0 = Date.now()
    const res = await page
      .goto(base + path, { waitUntil: 'load', timeout: 60_000 })
      .catch(() => null)
    const loadMs = Date.now() - t0
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {})
    const text = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '')
    const broken = /Something went wrong|Application error|Internal Server Error/.test(text)
    results.push({
      label,
      path,
      status: res?.status() ?? null,
      loadMs,
      broken,
      consoleErrors,
      pageErrors,
      failed,
    })
    console.log(
      `${label.padEnd(10)} ${res?.status()} ${String(loadMs).padStart(6)}ms ${broken ? 'BROKEN ' : ''}console=${consoleErrors.length} pageErrors=${pageErrors.length} 5xx=${failed.length} ${path}`,
    )
    page.removeAllListeners('console')
    page.removeAllListeners('pageerror')
    page.removeAllListeners('response')
  }
  await b.close()
  writeFileSync(
    join(process.cwd(), 'perf/results/storefront-browser.json'),
    JSON.stringify(results, null, 2),
  )
}

const run = args.includes('--setup') ? setup : args.includes('--browser') ? browser : timings
run().catch((e) => {
  console.error(e)
  process.exit(1)
})
