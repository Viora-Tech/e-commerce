/**
 * Replays the admin API reads captured by perf/admin-pages.ts against a LOCAL production admin,
 * N times each, and prints p50/p95 per call.
 *
 *   bun perf/api-timing.ts [baseUrl] [--runs=10] [--top=40]
 *
 * The admin client batches calls (`/api/rpc/__batch__`); each batch is split into its calls and
 * every call is replayed on its own. Only reads are replayed: a call whose procedure name is
 * on the read list below (list, get, counts, stats...) and on no write list. Nothing is written.
 * Picks the slowest distinct calls from the crawl plus the ones the owner asked about (orders,
 * products, customers, search, home/analytics, inbox). Output: perf/results/api-timing.json.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createSession, dropSessions, root } from './local-session'

const args = process.argv.slice(2)
const base = (args.find((a) => !a.startsWith('--')) ?? 'http://localhost:3200').replace(/\/$/, '')
const flag = (n: string, d: string) => args.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d
const runs = Number(flag('runs', '10'))
const top = Number(flag('top', '40'))
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Local admin only')

type Captured = {
  route: string
  method: string
  url: string
  body: string | null
  status: number
  ms: number
}
type Call = { route: string; proc: string; path: string; body: string; ms: number }

const READ =
  /^(get|list|listIds|counts?|stats|overview|search|status|me|feed|trend|summary|facets|history|options|preview|insights|report|reports|top|query|settings|templates|catalogue|health|usage|wallets|current|view|shell|tiles|dashboard|home|sidebar|apps|bars|pickups|manifests|ndr|plans|profile|members|roles|sessions|activity|kpis|series|chart|funnel|cohorts|breakdown|live|[a-z]+(List|Counts|Stats|Summary|Overview|Report|Options|Status|Trend)|(by|for|list|get|count|recent|unread)[A-Z][A-Za-z]*)$/
const WRITE =
  /(create|update|save|delete|remove|set|add|apply|send|mark|record|upsert|start|cancel|book|import|refund|archive|publish|reset|toggle|enable|disable|install|seen|visit|dismiss|track|ack|run|retry|sync|connect|read$|generate|issue|email|upload|request|approve|reject|merge|split|pause|resume|duplicate|receive|close|edit|schedule|test)/i

const procOf = (url: string) =>
  new URL(url, base).pathname
    .replace(/^\/api\/rpc\//, '')
    .split('/')
    .join('.')

const captured: Captured[] = JSON.parse(
  readFileSync(join(root, 'perf/results/admin-pages-api.json'), 'utf8'),
)
const calls: Call[] = []
for (const c of captured) {
  if (!c.url.startsWith('/api/rpc/') || c.status >= 400) continue
  const items: { url: string; body: unknown }[] = c.url.includes('__batch__')
    ? JSON.parse(c.body ?? '[]')
    : [{ url: c.url, body: c.body ? JSON.parse(c.body) : {} }]
  for (const i of items) {
    const proc = procOf(i.url)
    const last = proc.split('.').at(-1) ?? ''
    if (!READ.test(last) || WRITE.test(last)) continue
    calls.push({
      route: c.route,
      proc,
      path: new URL(i.url, base).pathname,
      body: JSON.stringify(i.body ?? {}),
      ms: c.ms,
    })
  }
}
const byKey = new Map<string, Call>()
for (const c of calls) {
  const k = `${c.path} ${c.body}`
  const prev = byKey.get(k)
  if (!prev || c.ms > prev.ms) byKey.set(k, c)
}
// Reads the admin's server pages make directly (so the browser never sees them), with the
// filters and searches the owner asked about.
const explicit: [string, unknown][] = [
  ['orders.list', { page: 1, perPage: 50 }],
  ['orders.list', { page: 1, perPage: 50, view: 'unfulfilled' }],
  ['orders.list', { page: 1, perPage: 50, view: 'unpaid', paymentMethod: 'cod' }],
  ['orders.list', { page: 1, perPage: 50, search: 'ra' }],
  ['orders.list', { page: 1, perPage: 50, product: 'pad' }],
  ['orders.list', { page: 1, perPage: 50, destination: 'international' }],
  ['orders.list', { page: 20, perPage: 50 }],
  ['orders.listPage', { page: 1, perPage: 50 }],
  ['orders.stats', undefined],
  ['products.list', { page: 1, perPage: 50 }],
  ['products.list', { page: 1, perPage: 8, search: 'pad' }],
  ['customers.list', { page: 1, perPage: 50 }],
  ['customers.list', { page: 1, perPage: 8, search: 'ra' }],
  ['customers.overview', undefined],
  ['dashboard.summary', { mapRange: '24h' }],
  ['dashboard.summaryExtras', undefined],
  ['analytics.overview', { range: { key: '30d' } }],
  ['analytics.overview', { range: { key: '90d' } }],
  ['inbox.list', { view: 'open' }],
]
for (const [proc, input] of explicit) {
  const body = JSON.stringify(input === undefined ? {} : { json: input })
  const path = `/api/rpc/${proc.split('.').join('/')}`
  byKey.set(`${path} ${body}`, { route: '(explicit)', proc, path, body, ms: 0 })
}
const named = /^(orders|products|customers|search|dashboard|analytics|home|inbox)\./
const slowest = [...byKey.values()].sort((a, b) => b.ms - a.ms).slice(0, top)
const asked = [...byKey.values()].filter((c) => named.test(c.proc))
const picked = [...new Map([...slowest, ...asked].map((c) => [`${c.path} ${c.body}`, c])).values()]

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] ?? 0
}

async function main() {
  if (args.includes('--dry')) {
    for (const c of picked) console.log(c.ms, c.proc, c.body.slice(0, 80))
    return
  }
  const { cookie } = createSession()
  const headers = {
    cookie: `better-auth.session_token=${cookie}`,
    'content-type': 'application/json',
    origin: base,
  }
  const rows: {
    proc: string
    route: string
    input: string
    p50: number
    p95: number
    max: number
    status: number
  }[] = []
  for (const c of picked) {
    const once = () =>
      fetch(base + c.path, { method: 'POST', headers, body: c.body }).then(async (r) => {
        await r.arrayBuffer()
        return r.status
      })
    await once().catch(() => 0)
    const times: number[] = []
    let status = 0
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now()
      status = await once().catch(() => 0)
      times.push(performance.now() - t0)
    }
    const row = {
      proc: c.proc,
      route: c.route,
      input: c.body.slice(0, 160),
      p50: Math.round(pct(times, 50)),
      p95: Math.round(pct(times, 95)),
      max: Math.round(Math.max(...times)),
      status,
    }
    rows.push(row)
    console.log(
      `${String(row.p50).padStart(6)} ${String(row.p95).padStart(6)}  ${row.status}  ${row.proc}  (${row.route})`,
    )
  }
  dropSessions()
  rows.sort((a, b) => b.p50 - a.p50)
  writeFileSync(join(root, 'perf/results/api-timing.json'), JSON.stringify(rows, null, 2))
  console.log(
    `\n${calls.length} read calls captured, ${byKey.size} distinct, ${rows.length} replayed`,
  )
  console.log('10 slowest (p50 ms / p95 ms):')
  for (const r of rows.slice(0, 10)) console.log(`${r.p50} / ${r.p95}  ${r.proc}  (${r.route})`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
