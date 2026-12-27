/**
 * Opens every SPA route in headless Chrome (the SPA build on 3300) and the same address in the
 * Next admin (3200), and records per route: console errors, failed API requests, whether the
 * SPA showed its error, not-found or "not moved yet" state, both page headings, and a
 * screenshot of each. Writes `<out>/sweep.json` and `<out>/sweep.md` (a table).
 *
 * Read-only: it only navigates. Pages that may call a partner's API on load (Meta, Google,
 * WhatsApp, couriers, payment gateways, apps) are skipped and listed. Sign-in uses a cookie
 * header passed in SWEEP_COOKIE (made by the caller); the script never signs in itself.
 *
 * Usage: SWEEP_COOKIE='name=value; …' bun scripts/route-sweep.ts <out dir> [--spa-only] [--only <regex>]
 *   [--urls <file.json>]  (route → address for `$param` routes whose list page links nothing)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const playwrightPath = path.resolve(
  import.meta.dir,
  '../../../node_modules/.bun/playwright-core@1.63.0/node_modules/playwright-core',
)
const { chromium } = (await import(playwrightPath)) as typeof import('playwright-core')

const SPA = 'http://localhost:3300'
const NEXT = 'http://localhost:3200'
const out = path.resolve(process.argv[2] ?? 'sweep')
const spaOnly = process.argv.includes('--spa-only')
const onlyAt = process.argv.indexOf('--only')
const only = onlyAt > 0 ? new RegExp(process.argv[onlyAt + 1] ?? '') : null
const urlsAt = process.argv.indexOf('--urls')
const fixedUrls: Record<string, string> =
  urlsAt > 0 ? JSON.parse(readFileSync(process.argv[urlsAt + 1] ?? '', 'utf8')) : {}
const cookie = process.env.SWEEP_COOKIE ?? ''
if (!cookie) throw new Error('SWEEP_COOKIE is not set')

/** Addresses that may reach a partner's API when opened; not visited. */
const PARTNER =
  /social|meta|google|search-console|whatsapp|inbox|payments|couriers?|\/apps\/\$pluginId|merchant-center|agentic/

/** Every page route the SPA has, from the generated route tree. */
function spaRoutes(): string[] {
  const tree = readFileSync(path.resolve(import.meta.dir, '../src/routeTree.gen.ts'), 'utf8')
  const block = tree.slice(tree.indexOf('interface FileRoutesByFullPath'))
  const list = [...block.slice(0, block.indexOf('}')).matchAll(/^\s+'([^']+)':/gm)].map((m) => m[1])
  return list.filter((r): r is string => !!r && r !== '/$' && r !== '/login')
}

type Row = {
  route: string
  url: string | null
  skipped?: string
  spa?: Visit
  next?: Visit
}

type Visit = {
  state: 'ok' | 'error' | 'not-found' | 'not-moved' | 'timeout'
  heading: string
  consoleErrors: string[]
  failedRequests: string[]
  ms: number
  screenshot: string
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.addCookies(
  cookie.split('; ').flatMap((pair) => {
    const at = pair.indexOf('=')
    if (at < 1) return []
    return [{ name: pair.slice(0, at), value: pair.slice(at + 1), domain: 'localhost', path: '/' }]
  }),
)
const page = await context.newPage()

/** Opens one address and reads what a person would see. */
async function visit(base: string, url: string, shot: string): Promise<Visit> {
  const consoleErrors: string[] = []
  const failedRequests: string[] = []
  const onConsole = (m: import('playwright-core').ConsoleMessage) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
  }
  const onResponse = (r: import('playwright-core').Response) => {
    if (r.status() >= 400 && r.url().includes('/api/'))
      failedRequests.push(`${r.status()} ${r.url().replace(base, '')}`)
  }
  const onFailed = (r: import('playwright-core').Request) => {
    if (r.url().includes('/api/')) failedRequests.push(`failed ${r.url().replace(base, '')}`)
  }
  page.on('console', onConsole)
  page.on('response', onResponse)
  page.on('requestfailed', onFailed)
  const started = Date.now()
  let state: Visit['state'] = 'ok'
  try {
    await page.goto(base + url, { waitUntil: 'networkidle', timeout: 60_000 })
    await page.waitForTimeout(800)
  } catch {
    state = 'timeout'
  }
  const ms = Date.now() - started
  const text = await page.evaluate(() => document.body.innerText).catch(() => '')
  const heading = await page
    .evaluate(() => document.querySelector('main h1, h1')?.textContent?.trim() ?? '')
    .catch(() => '')
  if (state === 'ok') {
    if (/has not moved yet/i.test(text)) state = 'not-moved'
    else if (/Something went wrong|Could not load this page/i.test(text)) state = 'error'
    else if (/Page not found/i.test(text)) state = 'not-found'
  }
  await page.screenshot({ path: shot, type: 'jpeg', quality: 55 }).catch(() => undefined)
  page.off('console', onConsole)
  page.off('response', onResponse)
  page.off('requestfailed', onFailed)
  return { state, heading, consoleErrors, failedRequests, ms, screenshot: path.basename(shot) }
}

/** Real ids for `$param` segments: the first matching link on the parent list page. */
const sample = new Map<string, string>()
async function fill(route: string): Promise<string | null> {
  const fixed = fixedUrls[route]
  if (fixed) return fixed
  const parts = route.split('/')
  let url = ''
  for (const part of parts.slice(1)) {
    if (!part.startsWith('$')) {
      url += `/${part}`
      continue
    }
    const key = `${url}/${part}`
    if (!sample.has(key)) {
      await page
        .goto(SPA + url, { waitUntil: 'networkidle', timeout: 60_000 })
        .catch(() => undefined)
      const prefix = `${url}/`
      const found = await page
        .evaluate((p) => {
          const statics = new Set(['new', 'edit', 'settings', 'storage', 'blogs', 'redirects'])
          const segs: string[] = []
          for (const a of document.querySelectorAll('a[href]')) {
            const href = a.getAttribute('href') ?? ''
            if (!href.startsWith(p)) continue
            const seg = href.slice(p.length).split(/[/?#]/)[0] ?? ''
            if (seg && !statics.has(seg)) segs.push(seg)
          }
          // A record id (has a digit, 8+ characters) beats a sibling page's name in the nav.
          return segs.find((s) => /\d/.test(s) && s.length >= 8) ?? segs[0] ?? null
        }, prefix)
        .catch(() => null)
      if (!found) return null
      sample.set(key, found)
    }
    url += `/${sample.get(key)}`
  }
  return url || '/'
}

mkdirSync(path.join(out, 'spa'), { recursive: true })
mkdirSync(path.join(out, 'next'), { recursive: true })
const rows: Row[] = []
for (const route of spaRoutes()) {
  if (only && !only.test(route)) continue
  if (PARTNER.test(route)) {
    rows.push({ route, url: null, skipped: 'may call a partner API on load' })
    continue
  }
  const url = await fill(route)
  if (!url) {
    rows.push({ route, url: null, skipped: 'no record to open (empty list)' })
    continue
  }
  const slug = route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home'
  const row: Row = { route, url }
  row.spa = await visit(SPA, url, path.join(out, 'spa', `${slug}.jpg`))
  if (!spaOnly) row.next = await visit(NEXT, url, path.join(out, 'next', `${slug}.jpg`))
  rows.push(row)
  console.log(
    `${row.spa.state.padEnd(9)} ${String(row.spa.ms).padStart(6)}ms ${url}` +
      (row.spa.consoleErrors.length ? ` console:${row.spa.consoleErrors.length}` : '') +
      (row.spa.failedRequests.length ? ` failed:${row.spa.failedRequests.length}` : '') +
      (row.next && row.next.heading !== row.spa.heading
        ? ` heading: "${row.spa.heading}" vs "${row.next.heading}"`
        : ''),
  )
}
await browser.close()

writeFileSync(path.join(out, 'sweep.json'), JSON.stringify(rows, null, 2))
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 120)
const md = [
  '| Route | Address | SPA | Console errors | Failed API calls | SPA heading | Next heading |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map((r) =>
    r.skipped
      ? `| \`${r.route}\` | | skipped: ${r.skipped} | | | | |`
      : `| \`${r.route}\` | \`${r.url}\` | ${r.spa?.state} | ${cell(r.spa?.consoleErrors.join(' / ') ?? '')} | ${cell(r.spa?.failedRequests.join(', ') ?? '')} | ${cell(r.spa?.heading ?? '')} | ${cell(r.next?.heading ?? '')} |`,
  ),
].join('\n')
writeFileSync(path.join(out, 'sweep.md'), `${md}\n`)
const visited = rows.filter((r) => r.spa)
const clean = visited.filter(
  (r) => r.spa?.state === 'ok' && !r.spa.consoleErrors.length && !r.spa.failedRequests.length,
)
console.log(
  `visited ${visited.length}, clean ${clean.length}, skipped ${rows.length - visited.length}`,
)
