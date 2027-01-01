/**
 * Parity for `/api/v1` (group `v1-read`, `src/next_routes/v1.rs`): the TS route handler
 * (`apps/admin/src/app/api/v1/[[...rest]]/route.ts`, imported and called in process) against
 * api-rs over HTTP, request by request, on two throwaway copies of the local parity database
 * (`<base>_v1_ts`, `<base>_v1_rs`, made from `<base>`, default `commerce_apirs`) with the same
 * made-up fixtures (access tokens, a staff member, a second store). Each case compares:
 *   - status, `content-type`, `retry-after` and the body bytes,
 *   - the `api_activity` rows the call added and the `api_grant` touch (`last_used_at` set or
 *     not, `last_ip`),
 *   - after a Rust hand-back: the Redis rate-limit count (api-rs takes its own hit out again).
 * A Rust hand-back (501 `x-api-rs: fallback`) is replayed through the TS route on the RS copy,
 * what the admin-spa server does, and counted, not failed. TS and api-rs keep their rate limits
 * in separate Redis databases (`/11`, `/12`; the keys this tool makes are deleted at the end).
 *
 *   cd apps/api-rs/tools
 *   PARCELS_WT=<this checkout> PARCELS_SPA=<installed checkout> \
 *     bun --no-env-file --preload ./v1_db/preload.ts ./v1_parity.ts setup   # make the copies
 *   (start api-rs on the RS copy: DATABASE_URL=postgres://app:app@localhost:5432/<base>_v1_rs,
 *    REDIS_URL=redis://127.0.0.1:6379/12, API_RS_ROUTES=v1-read, SETTINGS_SECRET and
 *    SETTINGS_SECRET_PREVIOUS as below, PORT=$API_RS port)
 *     ... ./v1_parity.ts run      # compare (API_RS, default http://127.0.0.1:4671)
 *     ... ./v1_parity.ts drop     # drop both copies and the Redis keys
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const WT = (process.env.PARCELS_WT ?? '').replace(/\\/g, '/')
const SPA = (process.env.PARCELS_SPA ?? '').replace(/\\/g, '/')
if (!WT || !SPA) throw new Error('PARCELS_WT and PARCELS_SPA must be set')
const MODE = process.argv[2] ?? 'run'
const BASE = process.env.V1_BASE_DB ?? 'commerce_apirs'
const TS_DB = `${BASE}_v1_ts`
const RS_DB = `${BASE}_v1_rs`
const PG = 'localhost:5432'
const ownerUrl = (db: string) => `postgres://postgres:postgres@${PG}/${db}`
const appUrl = (db: string) => `postgres://app:app@${PG}/${db}`
const REDIS_TS = process.env.PARITY_REDIS_TS ?? 'redis://127.0.0.1:6379/11'
const REDIS_RS = process.env.PARITY_REDIS_RS ?? 'redis://127.0.0.1:6379/12'
const RS = process.env.API_RS ?? 'http://127.0.0.1:4671'

const postgres = (await import(Bun.resolveSync('postgres', join(SPA, 'packages/db')))).default
const IORedis = (await import(Bun.resolveSync('ioredis', join(SPA, 'packages/queue')))).default

// ---- fixtures: made-up people and tokens, fixed ids so both copies match ----
const STORE_B = '0b0e8f0e-0000-4000-8000-0000000000b1'
const ORG_B = 'org_v1parity_b'
const STAFF = 'usr_v1parity_staff'
const GONE = 'usr_v1parity_gone'
const NOMEMBER = 'usr_v1parity_nomember'
const ALL_WRITE = {
  products: 'write',
  orders: 'write',
  customers: 'write',
  inventory: 'write',
  discounts: 'write',
  content: 'write',
  analytics: 'read',
  marketing: 'write',
  online_store: 'write',
  settings: 'write',
}
const ALL_READ = Object.fromEntries(Object.keys(ALL_WRITE).map((k) => [k, 'read']))
type GrantFx = {
  n: number
  name: string
  who: 'owner' | string
  store?: 'B'
  scopes: unknown
  kind?: 'oauth'
  revoked?: true
  expires?: number
  lastUsed?: number
  lastIp?: string
}
const G: Record<string, GrantFx> = {
  full: { n: 1, name: 'Sync script', who: 'owner', scopes: ALL_WRITE },
  orders: { n: 2, name: 'Orders reader', who: 'owner', scopes: { orders: 'read' } },
  products: { n: 3, name: 'Products reader', who: 'owner', scopes: { products: 'read' } },
  settings: { n: 4, name: 'Settings reader', who: 'owner', scopes: { settings: 'read' } },
  weird: { n: 5, name: 'Weird scopes', who: 'owner', scopes: { orders: 'x', products: '' } },
  arr: { n: 6, name: 'Array scopes', who: 'owner', scopes: [] },
  revoked: { n: 7, name: 'Revoked', who: 'owner', scopes: ALL_WRITE, revoked: true },
  expired: { n: 8, name: 'Expired', who: 'owner', scopes: ALL_WRITE, expires: -3600_000 },
  future: { n: 9, name: 'Expires later', who: 'owner', scopes: ALL_READ, expires: 3600_000 },
  gone: { n: 10, name: 'Left the team', who: GONE, scopes: ALL_WRITE },
  staff: { n: 11, name: 'Staff script', who: STAFF, scopes: ALL_WRITE },
  nomember: { n: 12, name: 'No org member', who: NOMEMBER, scopes: ALL_WRITE },
  b: { n: 13, name: 'Store B script', who: 'owner', store: 'B', scopes: ALL_WRITE },
  oauth: {
    n: 14,
    name: 'Claude',
    who: 'owner',
    scopes: ALL_READ,
    kind: 'oauth',
    expires: 3600_000,
  },
  recent: {
    n: 15,
    name: 'Used a moment ago',
    who: 'owner',
    scopes: ALL_READ,
    lastUsed: -10_000,
    lastIp: '9.9.x.x',
  },
  rate: { n: 16, name: 'Busy script', who: 'owner', scopes: ALL_READ },
  long: { n: 17, name: `Ünïcode naïve 名前 ${'x'.repeat(60)}`, who: 'owner', scopes: ALL_READ },
  stale: {
    n: 18,
    name: 'Used long ago',
    who: 'owner',
    scopes: ALL_READ,
    lastUsed: -120_000,
    lastIp: '8.8.x.x',
  },
  oauthw: {
    n: 19,
    name: 'Claude writer',
    who: 'owner',
    scopes: ALL_WRITE,
    kind: 'oauth',
    expires: 3600_000,
  },
}
const grantId = (g: GrantFx) => `0b0e8f0e-0000-4000-8000-${String(g.n).padStart(12, '0')}`
const tokenOf = (key: string, g: GrantFx) =>
  `${g.kind === 'oauth' ? 'kmo_' : 'kmc_live_'}v1parity_${key}_0123456789abcdef`
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

const SEED_DB = `${BASE}_v1_seed`

/** The fixtures, in one database. */
async function fixtures(db: string, opts: { coalesce: boolean }) {
  const sql = postgres(ownerUrl(db), { max: 1 })
  const [a] =
    await sql`select s.id, s.organization_id, sm.user_id from store s join store_member sm on sm.store_id = s.id join role r on r.id = sm.role_id and r.slug = 'owner' where s.id <> ${STORE_B} order by s.created_at limit 1`
  if (!a) throw new Error('no store with an owner in the base database')
  const now = Date.now()
  const base = Date.parse('2026-12-31T12:00:00.000Z')
  if (!opts.coalesce) {
    const staffRole = (
      await sql`select id from role where store_id = ${a.id} and slug = 'staff'`
    )[0]?.id
    const adminRole = (
      await sql`select id from role where store_id = ${a.id} and slug = 'admin'`
    )[0]?.id
    for (const [uid, name] of [
      [STAFF, 'V1 Staff'],
      [GONE, 'V1 Gone'],
      [NOMEMBER, 'V1 No member'],
    ]) {
      await sql`insert into "user" (id, name, email, email_verified) values (${uid}, ${name}, ${`${uid}@example.test`}, true)`
    }
    await sql`insert into member (id, organization_id, user_id, role) values ('mem_v1parity_staff', ${a.organization_id}, ${STAFF}, 'member'), ('mem_v1parity_gone', ${a.organization_id}, ${GONE}, 'member')`
    await sql`insert into store_member (id, store_id, user_id, role_id) values (gen_random_uuid(), ${a.id}, ${STAFF}, ${staffRole}), (gen_random_uuid(), ${a.id}, ${NOMEMBER}, ${adminRole})`
    // Store B: the same owner in a second store.
    await sql`insert into organization (id, name, slug) values (${ORG_B}, 'V1 parity B', 'v1-parity-b')`
    await sql`insert into store (id, slug, name, organization_id) values (${STORE_B}, 'v1-parity-b', 'V1 parity B', ${ORG_B})`
    await sql`insert into member (id, organization_id, user_id, role) values ('mem_v1parity_b', ${ORG_B}, ${a.user_id}, 'owner')`
    const [role] =
      await sql`insert into role (id, store_id, name, slug, is_system) values (gen_random_uuid(), ${STORE_B}, 'Owner', 'owner', true) returning id`
    await sql`insert into store_member (id, store_id, user_id, role_id) values (gen_random_uuid(), ${STORE_B}, ${a.user_id}, ${role?.id})`
    for (const [key, g] of Object.entries(G)) {
      const store = g.store === 'B' ? STORE_B : a.id
      const user = g.who === 'owner' ? a.user_id : g.who
      await sql`insert into api_grant (id, store_id, kind, name, user_id, scopes, hint, access_hash, access_expires_at, last_used_at, last_ip, revoked_at, created_at)
        values (${grantId(g)}, ${store}, ${g.kind ?? 'token'}, ${g.name}, ${user}, ${sql.json(g.scopes as never)}, ${'kmc_…cdef'}, ${sha(tokenOf(key, g))},
          ${g.expires === undefined ? null : new Date(now + g.expires)}, ${g.lastUsed === undefined ? null : new Date(now + g.lastUsed)}, ${g.lastIp ?? null},
          ${g.revoked ? new Date(base) : null}, ${new Date(base + g.n * 1000)})`
    }
  } else {
    // Warm-up leftovers out, then the coalescing rows: orders.tiles read 5 minutes ago (no new
    // row), orders.stats 11 minutes ago (a new one).
    await sql`delete from api_activity`
    for (const g of Object.values(G))
      await sql`update api_grant set last_used_at = ${g.lastUsed === undefined ? null : new Date(now + g.lastUsed)}, last_ip = ${g.lastIp ?? null} where id = ${grantId(g)}`
    await sql`insert into api_activity (id, store_id, grant_id, kind, tool, summary, detail, created_at) values
      (gen_random_uuid(), ${a.id}, ${grantId(G.full as GrantFx)}, 'read', 'orders.tiles', 'Sync script read orders', 'API · orders.tiles', ${new Date(now - 5 * 60_000)}),
      (gen_random_uuid(), ${a.id}, ${grantId(G.full as GrantFx)}, 'read', 'orders.stats', 'Sync script read orders', 'API · orders.stats', ${new Date(now - 11 * 60_000)})`
  }
  await sql.end()
}

/**
 * One seed copy with the fixtures, warmed: every listed read called once through TS, so the rows
 * TS makes on first read (the primary market, the News blog, the main theme, the General shipping
 * profile ...) exist before the two copies are made and carry the same ids in both.
 */
async function setup() {
  const admin = postgres(ownerUrl('postgres'), { max: 1 })
  for (const db of [SEED_DB, TS_DB, RS_DB]) await admin.unsafe(`drop database if exists "${db}"`)
  await admin.unsafe(`create database "${SEED_DB}" template "${BASE}"`)
  await fixtures(SEED_DB, { coalesce: false })
  await tsEnv(SEED_DB)
  const { route } = await tsRoute()
  let warmed = 0
  for (const path of listedReads()) {
    for (const body of [undefined, JSON.stringify({ json: {} })]) {
      const res = await route.POST(
        new Request(`http://localhost:3200/api/v1/${path.replace(/\./g, '/')}`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${tokenOf('full', G.full as GrantFx)}`,
            'content-type': 'application/json',
          },
          body,
        }),
      )
      await res.arrayBuffer()
      warmed++
    }
    await clearRedis(REDIS_TS)
  }
  await admin.unsafe(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${SEED_DB}' and pid <> pg_backend_pid()`,
  )
  await fixtures(SEED_DB, { coalesce: true })
  for (const db of [TS_DB, RS_DB])
    await admin.unsafe(`create database "${db}" template "${SEED_DB}"`)
  await admin.unsafe(`drop database if exists "${SEED_DB}"`)
  await admin.end()
  await clearRedis(REDIS_TS)
  console.log(`made ${TS_DB} and ${RS_DB} (warmed with ${warmed} TS calls)`)
}

/** Every rate-limit key (the API's and the store limits TS's warm-up used up) and the queue
 *  markers TS leaves in this tool's Redis databases. */
async function clearRedis(url: string) {
  const r = new IORedis(url, { maxRetriesPerRequest: 1 })
  const keys: string[] = [...(await r.keys('ratelimit:*')), ...(await r.keys('bull:*'))]
  if (keys.length) await r.del(...keys)
  r.disconnect()
  return keys.length
}

function listedReads(): string[] {
  const list = readFileSync(join(import.meta.dir, '../src/next_routes/v1_list.rs'), 'utf8')
  const block = list.slice(list.indexOf('pub const V1_READS'), list.indexOf('pub const V1_WRITES'))
  return [...block.matchAll(/^ {4}"([^"]+)",$/gm)].map((m) => m[1] as string)
}

/** The TS admin's environment, made-up values, on one copy. */
async function tsEnv(db: string) {
  process.env.DATABASE_URL = appUrl(db)
  process.env.DATABASE_URL_OWNER = ownerUrl(db)
  process.env.REDIS_URL = REDIS_TS
  process.env.AUTH_SECRET = 'api-rs-v1-parity-secret-0123456789abcdef'
  process.env.ADMIN_URL = 'http://localhost:3200'
  process.env.SETTINGS_SECRET = 'dev-only-settings-secret'
  process.env.SETTINGS_SECRET_PREVIOUS = 'api-rs-parity-previous-key-0123456789'
  process.env.NODE_ENV = 'development'
  ;(await import(Bun.resolveSync('evlog', join(SPA, 'packages/api')))).initLogger({
    enabled: false,
  })
}

async function tsRoute() {
  const route = await import(`${WT}/apps/admin/src/app/api/v1/[[...rest]]/route.ts`)
  return { route }
}

async function drop() {
  const admin = postgres(ownerUrl('postgres'), { max: 1 })
  for (const db of [SEED_DB, TS_DB, RS_DB]) {
    await admin.unsafe(
      `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${db}' and pid <> pg_backend_pid()`,
    )
    await admin.unsafe(`drop database if exists "${db}"`)
  }
  await admin.end()
  for (const url of [REDIS_TS, REDIS_RS])
    console.log(`${url}: deleted ${await clearRedis(url)} keys`)
  console.log(`dropped ${TS_DB} and ${RS_DB}`)
}

if (MODE === 'setup') {
  await setup()
  process.exit(0)
}
if (MODE === 'drop') {
  await drop()
  process.exit(0)
}

// ---- run ----
await tsEnv(TS_DB)
const { createDb } = await import('../../../packages/db/src/client')
const { route } = await tsRoute()
const dbTs = createDb(appUrl(TS_DB))
const dbRs = createDb(appUrl(RS_DB))
const redisTs = new IORedis(REDIS_TS, { maxRetriesPerRequest: null })
const redisRs = new IORedis(REDIS_RS, { maxRetriesPerRequest: null })
const sqlTs = postgres(ownerUrl(TS_DB), { max: 2 })
const sqlRs = postgres(ownerUrl(RS_DB), { max: 2 })
const g = globalThis as { __commerceDb?: unknown; __commerceRedis?: unknown }

/** The TS route on one copy: the admin's db and shared Redis are globals (`lib/db.ts`, `sharedRedis`). */
async function tsOn(side: 'ts' | 'rs', req: Request): Promise<Response> {
  g.__commerceDb = side === 'ts' ? dbTs : dbRs
  g.__commerceRedis = side === 'ts' ? redisTs : redisRs
  const fn = req.method === 'GET' ? route.GET : route.POST
  return fn(req)
}

for (const url of [REDIS_TS, REDIS_RS]) await clearRedis(url)
const health = await fetch(`${RS}/healthz`)
  .then((r) => r.ok)
  .catch(() => false)
if (!health) throw new Error(`api-rs is not answering at ${RS}`)

const reads = listedReads()
const [storeA] =
  await sqlTs`select s.id from store s where s.id <> ${STORE_B} order by s.created_at limit 1`
const A = storeA?.id as string
const ids = {
  products: (await sqlTs`select id from product where store_id = ${A} order by id limit 3`).map(
    (r) => r.id as string,
  ),
  orders: (await sqlTs`select id from "order" where store_id = ${A} order by id limit 3`).map(
    (r) => r.id as string,
  ),
  customers: (await sqlTs`select id from customer where store_id = ${A} order by id limit 3`).map(
    (r) => r.id as string,
  ),
  collections: (
    await sqlTs`select id from collection where store_id = ${A} order by id limit 2`
  ).map((r) => r.id as string),
  discounts: (await sqlTs`select id from discount where store_id = ${A} order by id limit 2`).map(
    (r) => r.id as string,
  ),
  shipments: (await sqlTs`select id from shipment where store_id = ${A} order by id limit 2`).map(
    (r) => r.id as string,
  ),
}
const UNKNOWN = '0b0e8f0e-0000-4000-8000-00000000dead'

type Case = {
  label: string
  path: string
  method?: string
  token?: string | null
  auth?: string
  input?: unknown
  body?: string
  headers?: Record<string, string>
  keepRate?: boolean
  anyKeyOrder?: boolean
}
const tok = (key: keyof typeof G) => tokenOf(key, G[key] as GrantFx)
type Seen = { status: number; headers: Record<string, string>; body: string }
async function seen(r: Response): Promise<Seen> {
  const body = await r.text()
  const headers: Record<string, string> = {}
  for (const h of ['content-type', 'retry-after']) {
    const v = r.headers.get(h)
    if (v !== null) headers[h] = v
  }
  return { status: r.status, headers, body }
}
function request(c: Case, base: string): Request {
  const h = new Headers({ 'content-type': 'application/json', 'user-agent': 'v1-parity' })
  if (c.auth !== undefined) h.set('authorization', c.auth)
  else if (c.token !== null) h.set('authorization', `Bearer ${c.token ?? tok('full')}`)
  for (const [k, v] of Object.entries(c.headers ?? {})) h.set(k, v)
  const method = c.method ?? 'POST'
  const body =
    method === 'GET' || method === 'HEAD'
      ? undefined
      : (c.body ?? (c.input === undefined ? undefined : JSON.stringify({ json: c.input })))
  return new Request(`${base}/api/v1/${c.path}`, { method, headers: h, body })
}

const activityRows = async (sql: typeof sqlTs) =>
  (await sql`select id, kind, grant_id, tool, summary, detail, ai_action_id from api_activity order by created_at, id`) as unknown as Record<
    string,
    unknown
  >[]
const grantRows = async (sql: typeof sqlTs) =>
  (await sql`select id, last_used_at, last_ip from api_grant order by id`) as unknown as {
    id: string
    last_used_at: Date | null
    last_ip: string | null
  }[]
// The row's own id goes; an AI approval's id is new on each side (uuidv7), so only its presence counts.
const strip = (rows: Record<string, unknown>[]) =>
  rows
    .map(({ id: _, ai_action_id: ai, ...rest }) =>
      JSON.stringify({ ...rest, ai_action_id: ai ? '<new id>' : ai }),
    )
    .sort()

let pass = 0
let fail = 0
const handbacks = new Map<string, number>()
const diffs: string[] = []

async function clearRate() {
  for (const r of [redisTs, redisRs]) {
    // The store budgets too (`heavy('export')`): TS's replays of hand-backs spend them on one
    // side only, so each case starts with none spent on either.
    const keys: string[] = [
      ...(await r.keys('ratelimit:api:*')),
      ...(await r.keys('ratelimit:heavy:*')),
    ]
    const drop = keys.filter((k) => k !== `ratelimit:api:${grantId(G.rate as GrantFx)}`)
    if (drop.length) await r.del(...drop)
  }
}

const DAY = 86_400_000
/**
 * What may differ between two calls made a moment apart, masked only when the raw answers
 * differ: a time within ten minutes of now or of now minus whole days (`from` = now - 90 days),
 * a multipart boundary (random per answer), signed time tokens (thank-you links, theme
 * previews), ids made during the run (each copy makes its own). And Bun's
 * `Response.json` type (`application/json;charset=utf-8`; Node, which runs the admin, sends
 * `application/json`); a multipart body's type (Bun in process sets none).
 */
function masked(x: Seen): Seen {
  const now = Date.now()
  const body = x.body
    .replace(
      /-{2,}(?:WebKitFormBoundary|apirsFormBoundary|formdata-undici-)[A-Za-z0-9]+/g,
      '--<boundary>',
    )
    .replace(/\.\d{13}\.[A-Za-z0-9_-]{43}/g, '.<time>.<sig>')
    .replace(/\b\d{10}\.([0-9a-f-]{36})\.[A-Za-z0-9_-]{43}/g, '<time>.$1.<sig>')
    // A uuidv7 made during this run (its first 48 bits are the time): each copy makes its own.
    .replace(
      /\b([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}\b/g,
      (id, a: string, b: string) =>
        Math.abs(now - Number.parseInt(a + b, 16)) < 30 * 60_000 ? '<new id>' : id,
    )
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z/g, (iso) => {
      const t = Date.parse(iso)
      const ago = now - t
      if (!Number.isFinite(t) || ago < -10 * 60_000 || ago > 400 * DAY) return iso
      const days = Math.round(ago / DAY)
      return Math.abs(ago - days * DAY) < 10 * 60_000 ? `<now-${days}d>` : iso
    })
  const headers = { ...x.headers }
  if (body.startsWith('--<boundary>')) delete headers['content-type']
  return { ...x, headers, body }
}
const typeFix = (x: Seen): Seen =>
  x.headers['content-type'] === 'application/json;charset=utf-8'
    ? { ...x, headers: { ...x.headers, 'content-type': 'application/json' } }
    : x
function where(a: string, b: string): string {
  let k = 0
  while (k < a.length && k < b.length && a[k] === b[k]) k++
  return `at ${k}\n    ts …${a.slice(Math.max(0, k - 160), k + 240)}\n    rs …${b.slice(Math.max(0, k - 160), k + 240)}`
}

let timeMasked = 0
const backDiffs: string[] = []

/** Both copies go into a case with the same `last_used_at` / `last_ip` on every grant. */
async function syncGrants() {
  const rows = await grantRows(sqlTs)
  for (const r of rows)
    await sqlRs`update api_grant set last_used_at = ${r.last_used_at}, last_ip = ${r.last_ip} where id = ${r.id}`
}

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v as object)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, x]) => [k, sortKeys(x)]),
        )
      : v
const sortedJson = (body: string) => {
  try {
    return JSON.stringify(sortKeys(JSON.parse(body)))
  } catch {
    return body
  }
}

async function compare(c: Case): Promise<{ ts: Seen; handedBack: string | null }> {
  if (!c.keepRate) await clearRate()
  await syncGrants()
  const [aTs, aRs, gTs, gRs] = await Promise.all([
    activityRows(sqlTs),
    activityRows(sqlRs),
    grantRows(sqlTs),
    grantRows(sqlRs),
  ])
  let ts = typeFix(await seen(await tsOn('ts', request(c, 'http://localhost:3200'))))
  const raw = await fetch(request(c, RS))
  let handedBack: string | null = null
  let rs: Seen
  if (raw.status === 501 && raw.headers.get('x-api-rs') === 'fallback') {
    handedBack = raw.headers.get('x-api-rs-reason') ?? '?'
    await raw.text()
    rs = typeFix(await seen(await tsOn('rs', request(c, 'http://localhost:3200'))))
    const key = handedBack.startsWith('v1: not ported') ? 'v1: not ported' : handedBack
    handbacks.set(key, (handbacks.get(key) ?? 0) + 1)
  } else {
    rs = await seen(raw)
  }
  if (c.anyKeyOrder) {
    // A table row sent back as it is: TS lists drizzle's declared columns, api-rs the table's
    // own column order (later migrations add at the end). Same keys and values is the same.
    ts = { ...ts, body: sortedJson(ts.body) }
    rs = { ...rs, body: sortedJson(rs.body) }
  }
  const problems: string[] = []
  const label = `${c.label}${handedBack ? ` [hand-back: ${handedBack}]` : ''}`
  if (JSON.stringify(ts) !== JSON.stringify(rs)) {
    const [mt, mr] = [masked(ts), masked(rs)]
    if (JSON.stringify(mt) === JSON.stringify(mr)) timeMasked++
    else if (handedBack)
      backDiffs.push(
        `${label}: TS on the two copies ${where(JSON.stringify(mt), JSON.stringify(mr))}`,
      )
    else problems.push(`answer ${where(JSON.stringify(mt), JSON.stringify(mr))}`)
  }
  const [bTs, bRs, hTs, hRs] = await Promise.all([
    activityRows(sqlTs),
    activityRows(sqlRs),
    grantRows(sqlTs),
    grantRows(sqlRs),
  ])
  const before = (rows: Record<string, unknown>[]) => new Set(rows.map((r) => r.id))
  const newTs = strip(bTs.filter((r) => !before(aTs).has(r.id)))
  const newRs = strip(bRs.filter((r) => !before(aRs).has(r.id)))
  if (JSON.stringify(newTs) !== JSON.stringify(newRs))
    problems.push(`activity\n    ts ${newTs.join(' | ')}\n    rs ${newRs.join(' | ')}`)
  const touch = (pre: typeof gTs, post: typeof gTs) =>
    post
      .map(
        (r, i) =>
          `${r.id}:${(r.last_used_at?.getTime() ?? 0) !== (pre[i]?.last_used_at?.getTime() ?? 0) ? 'touched' : '-'}:${r.last_ip}`,
      )
      .join(',')
  if (touch(gTs, hTs) !== touch(gRs, hRs))
    problems.push(`grant touch\n    ts ${touch(gTs, hTs)}\n    rs ${touch(gRs, hRs)}`)
  if (handedBack !== null) {
    // The hit api-rs counted before handing back is taken out: only TS's replay counts.
    const counts = await Promise.all(
      [redisTs, redisRs].map(async (r) => {
        const keys: string[] = await r.keys('ratelimit:api:*')
        const out: string[] = []
        for (const k of keys.sort()) out.push(`${k}=${await r.zcard(k)}`)
        return out.join(',')
      }),
    )
    if (counts[0] !== counts[1])
      problems.push(`rate count after hand-back\n    ts ${counts[0]}\n    rs ${counts[1]}`)
  }
  if (problems.length) {
    fail++
    diffs.push(`DIFF ${label}\n  ${problems.join('\n  ')}`)
    console.log(`DIFF ${label}\n  ${problems.join('\n  ')}`)
  } else {
    pass++
    if (process.env.V1_VERBOSE) console.log(`ok   ${label} ${ts.status}`)
  }
  return { ts, handedBack }
}

// V1_ONLY=writes runs only section 7 (the changes, group `v1-write`).
const ONLY_WRITES = process.env.V1_ONLY === 'writes'
// 1. Every listed read, with the full token and no input: which ones api-rs answers.
const answered: string[] = []
for (const path of ONLY_WRITES ? [] : reads) {
  const { handedBack } = await compare({
    label: `${path} (no input)`,
    path: path.replace(/\./g, '/'),
  })
  if (!handedBack?.startsWith('v1: not ported') && handedBack !== 'v1: api-rs has it as a write')
    answered.push(path)
}
console.log(`\n${answered.length} of ${reads.length} listed reads are ported in api-rs`)

// 2. Each ported read with `{}`, then with ids where it needs input.
const idKeys = [
  'id',
  'productId',
  'orderId',
  'customerId',
  'collectionId',
  'discountId',
  'shipmentId',
]
const idsFor = (path: string): string[] => {
  const ns = path.split('.')[0] as string
  const own = (ids as Record<string, string[]>)[ns] ?? []
  return [...own, UNKNOWN]
}
for (const path of answered) {
  const p = path.replace(/\./g, '/')
  const { ts } = await compare({ label: `${path} {}`, path: p, input: {} })
  if (ts.status !== 400) continue
  for (const k of idKeys) {
    // A probe through TS alone: its activity row (a read that succeeded) is taken out again so
    // the two copies stay the same.
    const pre = new Set((await activityRows(sqlTs)).map((r) => r.id))
    const [{ at }] = await sqlTs`select clock_timestamp() as at`
    const probe = await seen(
      await tsOn(
        'ts',
        request({ label: '', path: p, input: { [k]: UNKNOWN } }, 'http://localhost:3200'),
      ),
    )
    const added = (await activityRows(sqlTs))
      .filter((r) => !pre.has(r.id))
      .map((r) => r.id as string)
    if (added.length) await sqlTs`delete from api_activity where id = any(${added})`
    // A change's store activity row too (TS logs some calls with an unknown id as a change).
    await sqlTs`delete from store_activity where created_at >= ${at} and user_agent = 'v1-parity'`
    if (probe.status === 400) continue
    for (const id of idsFor(path))
      await compare({ label: `${path} {${k}: ${id.slice(-6)}}`, path: p, input: { [k]: id } })
    // The same ids through store B's token: another store's rows are not found.
    for (const id of idsFor(path).slice(0, 1))
      await compare({
        label: `${path} {${k}: ${id.slice(-6)}} [store B token]`,
        path: p,
        input: { [k]: id },
        token: tok('b'),
      })
    break
  }
}

// 3. Pages and filters on the main lists.
const lists: [string, unknown[]][] = [
  [
    'orders.list',
    [
      { page: 2, perPage: 5 },
      { perPage: 1 },
      { search: 'a' },
      { status: 'open' },
      { perPage: 1000 },
      { page: 0 },
    ],
  ],
  ['orders.listPage', [{ page: 2, perPage: 5 }, { status: 'completed' }]],
  [
    'products.list',
    [
      { page: 2, perPage: 10 },
      { search: 'pad' },
      { status: 'active' },
      { stock: 'out' },
      { ids: ids.products },
      { status: 'gone' },
    ],
  ],
  [
    'customers.list',
    [
      { page: 2, perPage: 5 },
      { search: 'a' },
      { sort: 'spent' },
      { segment: 'new' },
      { stateCode: 'MAH' },
    ],
  ],
  ['inventory.list', [{ page: 2, perPage: 5 }, { search: 'a' }]],
  ['collections.list', [{ page: 1, perPage: 2 }, { search: 'a' }]],
  ['discounts.list', [{ page: 1, perPage: 2 }, { status: 'active' }]],
]
for (const [path, inputs] of lists) {
  if (!answered.includes(path)) continue
  for (const input of inputs)
    await compare({
      label: `${path} ${JSON.stringify(input)}`,
      path: path.replace(/\./g, '/'),
      input,
    })
}

// 4. Who may call: tokens, scopes, roles, stores.
const authPaths = ONLY_WRITES
  ? []
  : ['orders/list', 'products/get', 'settings/get', 'orders/tiles'].filter((p) =>
      answered.includes(p.replace('/', '.')),
    )
const pinput = (p: string) => (p === 'products/get' ? { id: ids.products[0] } : {})
for (const p of authPaths) {
  const auth: Case[] = [
    { label: 'no authorization', path: p, token: null },
    { label: 'Basic', path: p, auth: 'Basic abc' },
    { label: 'Bearer only', path: p, auth: 'Bearer' },
    { label: 'lowercase bearer, two spaces', path: p, auth: `bearer  ${tok('full')}` },
    { label: 'trailing junk', path: p, auth: `Bearer ${tok('full')} x` },
    { label: 'other prefix', path: p, auth: 'Bearer sk_live_abc' },
    { label: 'unknown kmc_live', path: p, auth: 'Bearer kmc_live_nope' },
    { label: 'unknown kmo', path: p, auth: 'Bearer kmo_nope' },
    { label: 'revoked', path: p, token: tok('revoked') },
    { label: 'expired', path: p, token: tok('expired') },
    { label: 'expires later', path: p, token: tok('future') },
    { label: 'member left the team', path: p, token: tok('gone') },
    { label: 'not an org member', path: p, token: tok('nomember') },
    { label: 'orders only', path: p, token: tok('orders') },
    { label: 'products only', path: p, token: tok('products') },
    { label: 'settings only', path: p, token: tok('settings') },
    { label: 'odd scope values', path: p, token: tok('weird') },
    { label: 'scopes array', path: p, token: tok('arr') },
    { label: 'staff role', path: p, token: tok('staff') },
    { label: 'store B', path: p, token: tok('b') },
    { label: 'oauth access token', path: p, token: tok('oauth') },
    { label: 'used a moment ago (no touch)', path: p, token: tok('recent') },
    {
      label: 'used long ago (touch)',
      path: p,
      token: tok('stale'),
      headers: { 'x-forwarded-for': '13.233.41.7, 10.0.0.1' },
    },
    { label: 'long unicode name', path: p, token: tok('long') },
    {
      label: 'cookie is ignored',
      path: p,
      headers: { cookie: 'better-auth.session_token=abc.def' },
    },
  ]
  for (const c of auth) await compare({ ...c, label: `${p} ${c.label}`, input: pinput(p) })
}
// last_ip: forwarded headers (each on a grant that will touch: reset its last_used_at first).
for (const [label, headers] of [
  ['x-forwarded-for v4', { 'x-forwarded-for': '13.233.41.7' }],
  ['x-forwarded-for v6', { 'x-forwarded-for': '2001:db8::1, 1.1.1.1' }],
  ['x-real-ip only', { 'x-real-ip': '49.36.1.2' }],
  ['empty forwarded, real ip', { 'x-forwarded-for': ' ', 'x-real-ip': '49.36.1.3' }],
  ['garbage', { 'x-forwarded-for': 'nonsense' }],
  ['no address', {}],
] as [string, Record<string, string>][]) {
  if (ONLY_WRITES) break
  for (const sql of [sqlTs, sqlRs])
    await sql`update api_grant set last_used_at = null where id = ${grantId(G.stale as GrantFx)}`
  await compare({
    label: `last_ip ${label}`,
    path: 'orders/tiles',
    token: tok('stale'),
    headers,
    input: {},
  })
}

// 5. Paths, methods and bodies api-rs leaves to TS (each answered by the replay).
for (const c of [
  { label: 'GET', path: 'orders/list', method: 'GET' },
  { label: 'PUT', path: 'orders/list', method: 'PUT' },
  { label: 'trailing slash', path: 'orders/list/' },
  { label: 'unknown procedure', path: 'orders/nope', input: {} },
  { label: 'a write', path: 'orders/addNote', input: {} },
  { label: 'refused for tokens', path: 'apiAccess/createToken', input: {} },
  { label: 'encoded slash', path: 'orders%2Flist', input: {} },
  { label: 'batch', path: '__batch__', input: [] },
  { label: 'body not JSON', path: 'orders/tiles', body: '{nope' },
  {
    label: 'input meta',
    path: 'orders/tiles',
    body: JSON.stringify({ json: {}, meta: [[1, 'x']] }),
  },
  { label: 'empty body', path: 'orders/tiles', body: '' },
  { label: 'json null', path: 'orders/tiles', body: JSON.stringify({ json: null }) },
] as Case[]) {
  if (ONLY_WRITES) break
  await compare(c)
}

// 6. Rate limit: 120 calls in the window already (seeded in both Redis databases), then one more.
if (!ONLY_WRITES) {
  const rateKey = `ratelimit:api:${grantId(G.rate as GrantFx)}`
  const t0 = Date.now()
  for (const r of [redisTs, redisRs]) {
    await r.del(rateKey)
    for (let i = 0; i < 120; i++)
      await r.zadd(rateKey, t0 - 30_500 + i, `${t0 - 30_500 + i}-seed${i}`)
    await r.pexpire(rateKey, 60_000)
  }
  await compare({
    label: 'rate limit: 121st call',
    path: 'orders/tiles',
    token: tok('rate'),
    input: {},
    keepRate: true,
  })
  await compare({
    label: 'rate limit: 122nd call',
    path: 'orders/tiles',
    token: tok('rate'),
    input: {},
    keepRate: true,
  })
  for (const r of [redisTs, redisRs]) await r.del(rateKey)
  await compare({
    label: 'rate limit: after the window',
    path: 'orders/tiles',
    token: tok('rate'),
    input: {},
    keepRate: true,
  })
  // A hand-back after the hit (body not JSON): api-rs takes its hit out, the replay counts once.
  await compare({
    label: 'rate count: hand-back after the hit',
    path: 'orders/tiles',
    token: tok('rate'),
    body: '{nope',
    keepRate: true,
  })
}

// 7. Changes (group `v1-write`): `apiTokenRefusal`'s 403s, which writes api-rs runs, then real
// changes compared with a full database diff (every public table hashed on both copies; a table
// that moved on either is compared row by row, new uuidv7 ids and fresh times masked).
const SKIP_T = new Set(['session', 'verification', 'rate_limit', 'rust_handback'])
const tables = (
  (await sqlTs`select tablename from pg_tables where schemaname = 'public' order by tablename`) as unknown as {
    tablename: string
  }[]
)
  .map((t) => t.tablename)
  .filter((t) => !SKIP_T.has(t))
const hashSql = tables
  .map(
    (t) =>
      `select '${t}' as t, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as h from "${t}" x`,
  )
  .join(' union all ')
const hashes = async (sql: typeof sqlTs) =>
  new Map(
    ((await sql.unsafe(hashSql)) as unknown as { t: string; h: string }[]).map((r) => [r.t, r.h]),
  )
// Random (v4) ids, e.g. `gen_random_uuid()` defaults such as variant_price_history, differ on each side
// (the harness's fixed ids, `…-0000-4000-8000-…`, are kept).
const UUID4 =
  /"(?![0-9a-f]{8}-0000-4000-8000-)[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"/g
const rowText = (j: unknown) =>
  masked({
    status: 0,
    headers: {},
    body: JSON.stringify(j)
      .replace(UUID4, '"<uuid4>"')
      .replace(
        /(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?)\+00:00/g,
        (_m, t: string) => `${t.length > 23 ? t.slice(0, 23) : t}Z`,
      ),
  }).body
const rowsOf = async (sql: typeof sqlTs, t: string) =>
  ((await sql.unsafe(`select row_to_json(x) as j from "${t}" x`)) as unknown as { j: unknown }[])
    .map((r) => rowText(r.j))
    .sort()
let lastTs = await hashes(sqlTs)
let lastRs = await hashes(sqlRs)
async function dbDiff(): Promise<string | null> {
  const [ht, hr] = await Promise.all([hashes(sqlTs), hashes(sqlRs)])
  const touched = tables.filter((t) => ht.get(t) !== lastTs.get(t) || hr.get(t) !== lastRs.get(t))
  lastTs = ht
  lastRs = hr
  for (const t of touched) {
    if (t === 'api_grant' || t === 'api_activity') continue // compared by compare()
    const [x, y] = await Promise.all([rowsOf(sqlTs, t), rowsOf(sqlRs, t)])
    if (JSON.stringify(x) === JSON.stringify(y)) continue
    const onlyTs = x.filter((r) => !y.includes(r))
    const onlyRs = y.filter((r) => !x.includes(r))
    return `${t}: ts ${x.length} rows, rs ${y.length}; only ts ${onlyTs.slice(0, 2).join(' ').slice(0, 600)} | only rs ${onlyRs.slice(0, 2).join(' ').slice(0, 600)}`
  }
  return null
}
let writesRun = 0
async function change(c: Case) {
  const before = fail
  const { ts, handedBack } = await compare({ ...c, anyKeyOrder: true })
  const d = await dbDiff()
  if (d) {
    if (fail === before) {
      fail++
      pass--
    }
    diffs.push(`DIFF ${c.label} (database)\n  ${d}`)
    console.log(`DIFF ${c.label} (database)\n  ${d}`)
  }
  if (!handedBack) writesRun++
  if (process.env.V1_VERBOSE)
    console.log(`     ${c.label}: ${ts.status} ${handedBack ? `hand-back ${handedBack}` : 'rust'}`)
  return { ts, handedBack }
}
const listedWrites = (() => {
  const list = readFileSync(join(import.meta.dir, '../src/next_routes/v1_list.rs'), 'utf8')
  const block = list.slice(
    list.indexOf('pub const V1_WRITES'),
    list.indexOf('pub const V1_REFUSED'),
  )
  return [...block.matchAll(/^ {4}"([^"]+)",$/gm)].map((m) => m[1] as string)
})()
// 7a. Refused for tokens: 403 before the token is read (GET and POST), others to TS.
for (const c of [
  { label: 'refused: staff.invite', path: 'staff/invite', input: {} },
  { label: 'refused: staff.invite, no token', path: 'staff/invite', token: null, input: {} },
  { label: 'refused: staff.invite GET', path: 'staff/invite', method: 'GET' },
  { label: 'refused: staff.invite PUT', path: 'staff/invite', method: 'PUT' },
  { label: 'refused: apiAccess.createToken', path: 'apiAccess/createToken', input: {} },
  { label: 'refused: account.profile (excluded)', path: 'account/profile', input: {} },
  { label: 'refused: trailing slash', path: 'staff/invite/', input: {} },
] as Case[])
  await change(c)
// 7b. Every listed change with a body that is not JSON: api-rs hands back after the hit (TS: 400,
// nothing written); the hand-back reason says which ones api-rs would run.
const portedWrites: string[] = []
for (const path of listedWrites) {
  const { handedBack } = await change({
    label: `${path} (bad body)`,
    path: path.replace(/\./g, '/'),
    body: '{nope',
  })
  if (
    handedBack &&
    !handedBack.startsWith('v1: not ported') &&
    !handedBack.startsWith('v1: api-rs has it as a read')
  )
    portedWrites.push(path)
}
console.log(
  `\n${portedWrites.length} of ${listedWrites.length} listed changes are ported as writes in api-rs`,
)
// 7c. Real changes.
const [cust] = ids.customers
const [ord] = ids.orders
const [p1, p2] = ids.products
const realWrites: Case[] = [
  {
    label: 'redirects.save new',
    path: 'redirects/save',
    input: { path: ' /V1-Old//x/?utm=1 ', target: 'products/v1-new' },
  },
  {
    label: 'redirects.save same path again',
    path: 'redirects/save',
    input: { path: '/v1-old/x', target: '/y' },
  },
  {
    label: 'redirects.save absolute (zod)',
    path: 'redirects/save',
    input: { path: 'https://x.com/a', target: '/b' },
  },
  { label: 'blog.createBlog', path: 'blog/createBlog', input: { title: 'V1 News' } },
  { label: 'blog.createBlog again (-2)', path: 'blog/createBlog', input: { title: 'V1 News' } },
  {
    label: 'pages.create',
    path: 'pages/create',
    input: { handle: 'v1-about', title: ' About us ' },
  },
  {
    label: 'pages.create taken handle',
    path: 'pages/create',
    input: { handle: 'v1-about', title: 'Again' },
  },
  {
    label: 'customers.addNote',
    path: 'customers/addNote',
    input: { customerId: cust, body: ' Called about the order ' },
  },
  {
    label: 'customers.addNote unknown',
    path: 'customers/addNote',
    input: { customerId: UNKNOWN, body: 'x' },
  },
  {
    label: 'customers.addNote store B token',
    path: 'customers/addNote',
    token: tok('b'),
    input: { customerId: cust, body: 'x' },
  },
  {
    label: 'orders.addNote',
    path: 'orders/addNote',
    input: { orderId: ord, body: 'Packed twice' },
  },
  {
    label: 'orders.addNote oauth token (mcp source)',
    path: 'orders/addNote',
    token: tok('oauthw'),
    input: { orderId: ord, body: 'From Claude' },
  },
  {
    label: 'orders.addNote read-only oauth token',
    path: 'orders/addNote',
    token: tok('oauth'),
    input: { orderId: ord, body: 'x' },
  },
  {
    label: 'orders.addNote orders-read token',
    path: 'orders/addNote',
    token: tok('orders'),
    input: { orderId: ord, body: 'x' },
  },
  {
    label: 'orders.addNote staff role',
    path: 'orders/addNote',
    token: tok('staff'),
    input: { orderId: ord, body: 'Staff note' },
  },
  {
    label: 'orders.addNote long unicode name',
    path: 'orders/addNote',
    token: tok('long'),
    input: { orderId: ord, body: 'x' },
  },
  {
    label: 'collections.create',
    path: 'collections/create',
    input: {
      title: ' V1 new ',
      kind: 'manual',
      description: 'plain text',
      productIds: [p2, p1].filter(Boolean),
    },
  },
  {
    label: 'discounts.create',
    path: 'discounts/create',
    input: { title: ' V1 sale ', kind: 'code', code: ' v1-25 ', method: 'percent', value: 1500 },
  },
  {
    label: 'discounts.create taken code',
    path: 'discounts/create',
    input: { title: 'Again', kind: 'code', code: 'v1-25', method: 'percent', value: 1500 },
  },
  {
    label: 'products.bulk add tag',
    path: 'products/bulk',
    input: { ids: [p1, p2].filter(Boolean), action: { kind: 'addTag', tag: ' V1 ' } },
  },
  {
    label: 'products.save new',
    path: 'products/save',
    input: { title: ' V1 mug ', variants: [{ optionValues: [], pricePaise: 29900 }] },
  },
  {
    label: 'products.save products-read token',
    path: 'products/save',
    token: tok('products'),
    input: { title: 'x', variants: [{ optionValues: [], pricePaise: 1 }] },
  },
  {
    label: 'products.save cookie ignored',
    path: 'products/save',
    headers: { cookie: 'better-auth.session_token=abc.def', 'x-forwarded-for': '13.233.41.7' },
    input: { title: 'V1 cap', variants: [{ optionValues: [], pricePaise: 100 }] },
  },
]
for (const c of realWrites) await change(c)
// 7d. A role that ticks "Needs approval" (the staff role, one tick): api-rs hands back, TS may queue.
const [staffRole] =
  (await sqlTs`select r.id, r.store_id from role r where r.store_id = ${A} and r.slug = 'staff'`) as unknown as {
    id: string
    store_id: string
  }[]
if (staffRole) {
  for (const sql of [sqlTs, sqlRs])
    await sql`insert into role_approval (id, store_id, role_id, permission) values ('0b0e8f0e-0000-4000-8000-0000000a0001', ${A}, ${staffRole.id}, 'orders.write')`
  await dbDiff()
  await change({
    label: 'orders.addNote staff role with approval tick',
    path: 'orders/addNote',
    token: tok('staff'),
    input: { orderId: ord, body: 'Needs approval' },
  })
  await change({
    label: 'customers.addNote staff role with another tick',
    path: 'customers/addNote',
    token: tok('staff'),
    input: { customerId: cust, body: 'x' },
  })
  for (const sql of [sqlTs, sqlRs])
    await sql`delete from role_approval where id = '0b0e8f0e-0000-4000-8000-0000000a0001'`
  await dbDiff()
}
console.log(`changes api-rs ran itself: ${writesRun}`)

console.log(`\n${pass} same (${timeMasked} after masking times/boundaries), ${fail} different`)
if (backDiffs.length)
  console.log(
    `\nTS against TS on the two copies, after a hand-back (not api-rs answers):\n${backDiffs.join('\n')}`,
  )
console.log('hand-backs (replayed through TS on the RS copy):')
for (const [k, n] of [...handbacks].sort((a, b) => b[1] - a[1])) console.log(`  ${n}\t${k}`)
if (diffs.length) console.log(`\nDIFFS:\n${diffs.join('\n')}`)
await Promise.all([sqlTs.end(), sqlRs.end()])
redisTs.disconnect()
redisRs.disconnect()
process.exit(fail ? 1 : 0)
