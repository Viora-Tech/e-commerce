/**
 * Parity for the store's MCP server (group `mcp`, `src/next_routes/mcp.rs`): the TS route
 * (`apps/admin/src/app/api/mcp/[store]/route.ts`, imported and called in process) against api-rs
 * over HTTP, request by request, on two throwaway copies of the local parity database
 * (`<base>_mcp_ts`, `<base>_mcp_rs`, made from `<base>`, default `commerce_apirs`) with the same
 * made-up fixtures (access and OAuth tokens, a staff member, a second store). Each case compares
 * status, the headers TS sets (`content-type`, `retry-after`, `www-authenticate`, `allow`, CORS),
 * the body bytes, the `api_activity` rows the call added, the `api_grant` touch and, after a
 * hand-back, the Redis rate count. A hand-back (501 `x-api-rs: fallback`) is replayed through
 * the TS route on the RS copy, what the admin-spa server does, and counted, not failed.
 *
 *   cd apps/api-rs/tools
 *   PARCELS_WT=<this checkout> PARCELS_SPA=<installed checkout> \
 *     bun --no-env-file --preload ./v1_db/preload.ts ./mcp_parity.ts setup   # make the copies
 *   (start api-rs on the RS copy: DATABASE_URL=postgres://app:app@localhost:5432/<base>_mcp_rs,
 *    REDIS_URL=redis://127.0.0.1:6379/14, API_RS_ROUTES=mcp, ADMIN_URL=http://localhost:3200,
 *    SETTINGS_SECRET / SETTINGS_SECRET_PREVIOUS as in tsEnv, PORT=$API_RS port)
 *     ... ./mcp_parity.ts run      # compare (API_RS, default http://127.0.0.1:4681)
 *     ... ./mcp_parity.ts drop     # drop the copies and the Redis keys
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const WT = (process.env.PARCELS_WT ?? '').replace(/\\/g, '/')
const SPA = (process.env.PARCELS_SPA ?? '').replace(/\\/g, '/')
if (!WT || !SPA) throw new Error('PARCELS_WT and PARCELS_SPA must be set')
const MODE = process.argv[2] ?? 'run'
const BASE = process.env.MCP_BASE_DB ?? 'commerce_apirs'
const TS_DB = `${BASE}_mcp_ts`
const RS_DB = `${BASE}_mcp_rs`
const SEED_DB = `${BASE}_mcp_seed`
const PG = 'localhost:5432'
const ownerUrl = (db: string) => `postgres://postgres:postgres@${PG}/${db}`
const appUrl = (db: string) => `postgres://app:app@${PG}/${db}`
const REDIS_TS = process.env.PARITY_REDIS_TS ?? 'redis://127.0.0.1:6379/13'
const REDIS_RS = process.env.PARITY_REDIS_RS ?? 'redis://127.0.0.1:6379/14'
const RS = process.env.API_RS ?? 'http://127.0.0.1:4681'

const postgres = (await import(Bun.resolveSync('postgres', join(SPA, 'packages/db')))).default
const IORedis = (await import(Bun.resolveSync('ioredis', join(SPA, 'packages/queue')))).default

// ---- fixtures: made-up people and tokens, fixed ids so both copies match ----
const STORE_B = '0c0e8f0e-0000-4000-8000-0000000000b1'
const ORG_B = 'org_mcpparity_b'
const STAFF = 'usr_mcpparity_staff'
const GONE = 'usr_mcpparity_gone'
const ALL_WRITE = { products: 'write', orders: 'write', customers: 'write', inventory: 'write', discounts: 'write', content: 'write', analytics: 'read', marketing: 'write', online_store: 'write', settings: 'write' }
const ALL_READ = Object.fromEntries(Object.keys(ALL_WRITE).map((k) => [k, 'read']))
type GrantFx = { n: number; name: string; who: 'owner' | string; store?: 'B'; scopes: unknown; kind?: 'oauth'; revoked?: true; expires?: number; lastUsed?: number; lastIp?: string }
const G: Record<string, GrantFx> = {
  full: { n: 1, name: 'Claude', who: 'owner', scopes: ALL_WRITE, kind: 'oauth', expires: 3600_000 },
  reads: { n: 2, name: 'Reader', who: 'owner', scopes: ALL_READ },
  orders: { n: 3, name: 'Orders reader', who: 'owner', scopes: { orders: 'read' } },
  analytics: { n: 4, name: 'Numbers only', who: 'owner', scopes: { analytics: 'read' } },
  weird: { n: 5, name: 'Weird scopes', who: 'owner', scopes: { orders: 'x', products: '', settings_x: 'write' } },
  arr: { n: 6, name: 'Array scopes', who: 'owner', scopes: [] },
  revoked: { n: 7, name: 'Revoked', who: 'owner', scopes: ALL_WRITE, revoked: true },
  expired: { n: 8, name: 'Expired', who: 'owner', scopes: ALL_WRITE, expires: -3600_000 },
  oauthOld: { n: 9, name: 'Old OAuth', who: 'owner', scopes: ALL_READ, kind: 'oauth', expires: -60_000 },
  gone: { n: 10, name: 'Left the team', who: GONE, scopes: ALL_WRITE },
  staff: { n: 11, name: 'Staff Cursor', who: STAFF, scopes: ALL_WRITE },
  b: { n: 13, name: 'Store B client', who: 'owner', store: 'B', scopes: ALL_WRITE },
  token: { n: 14, name: 'Script', who: 'owner', scopes: ALL_WRITE },
  rate: { n: 16, name: 'Busy client', who: 'owner', scopes: ALL_READ },
  long: { n: 17, name: `Ünïcode naïve 名前 ${'x'.repeat(60)}`, who: 'owner', scopes: ALL_READ },
  stale: { n: 18, name: 'Used long ago', who: 'owner', scopes: ALL_READ, lastUsed: -120_000, lastIp: '8.8.x.x' },
}
const grantId = (g: GrantFx) => `0c0e8f0e-0000-4000-8000-${String(g.n).padStart(12, '0')}`
const tokenOf = (key: string, g: GrantFx) => `${g.kind === 'oauth' ? 'kmo_' : 'kmc_live_'}mcpparity_${key}_0123456789abcdef`
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const tok = (key: keyof typeof G) => tokenOf(key, G[key] as GrantFx)

async function fixtures(db: string, opts: { reset: boolean }) {
  const sql = postgres(ownerUrl(db), { max: 1 })
  const [a] = await sql`select s.id, s.organization_id, sm.user_id from store s join store_member sm on sm.store_id = s.id join role r on r.id = sm.role_id and r.slug = 'owner' where s.id <> ${STORE_B} order by s.created_at limit 1`
  if (!a) throw new Error('no store with an owner in the base database')
  const now = Date.now()
  if (!opts.reset) {
    const staffRole = (await sql`select id from role where store_id = ${a.id} and slug = 'staff'`)[0]?.id
    for (const [uid, name] of [[STAFF, 'MCP Staff'], [GONE, 'MCP Gone']]) {
      await sql`insert into "user" (id, name, email, email_verified) values (${uid}, ${name}, ${`${uid}@example.test`}, true)`
    }
    await sql`insert into member (id, organization_id, user_id, role) values ('mem_mcpparity_staff', ${a.organization_id}, ${STAFF}, 'member'), ('mem_mcpparity_gone', ${a.organization_id}, ${GONE}, 'member')`
    await sql`insert into store_member (id, store_id, user_id, role_id) values (gen_random_uuid(), ${a.id}, ${STAFF}, ${staffRole})`
    await sql`insert into organization (id, name, slug) values (${ORG_B}, 'MCP parity B', 'mcp-parity-b')`
    await sql`insert into store (id, slug, name, organization_id) values (${STORE_B}, 'mcp-parity-b', 'MCP parity B', ${ORG_B})`
    await sql`insert into member (id, organization_id, user_id, role) values ('mem_mcpparity_b', ${ORG_B}, ${a.user_id}, 'owner')`
    const [role] = await sql`insert into role (id, store_id, name, slug, is_system) values (gen_random_uuid(), ${STORE_B}, 'Owner', 'owner', true) returning id`
    await sql`insert into store_member (id, store_id, user_id, role_id) values (gen_random_uuid(), ${STORE_B}, ${a.user_id}, ${role?.id})`
    for (const [key, g] of Object.entries(G)) {
      const store = g.store === 'B' ? STORE_B : a.id
      const user = g.who === 'owner' ? a.user_id : g.who
      await sql`insert into api_grant (id, store_id, kind, name, user_id, scopes, hint, access_hash, access_expires_at, last_used_at, last_ip, revoked_at, created_at)
        values (${grantId(g)}, ${store}, ${g.kind ?? 'token'}, ${g.name}, ${user}, ${sql.json(g.scopes as never)}, ${'kmc_…cdef'}, ${sha(tokenOf(key, g))},
          ${g.expires === undefined ? null : new Date(now + g.expires)}, ${g.lastUsed === undefined ? null : new Date(now + g.lastUsed)}, ${g.lastIp ?? null},
          ${g.revoked ? new Date(now - 1000) : null}, ${new Date(now - 86_400_000 + g.n * 1000)})`
    }
  } else {
    await sql`delete from api_activity`
    for (const g of Object.values(G))
      await sql`update api_grant set last_used_at = ${g.lastUsed === undefined ? null : new Date(now + g.lastUsed)}, last_ip = ${g.lastIp ?? null} where id = ${grantId(g)}`
  }
  await sql.end()
}

async function tsEnv(db: string) {
  process.env.DATABASE_URL = appUrl(db)
  process.env.DATABASE_URL_OWNER = ownerUrl(db)
  process.env.REDIS_URL = REDIS_TS
  process.env.AUTH_SECRET = 'api-rs-mcp-parity-secret-0123456789abcdef'
  process.env.ADMIN_URL = 'http://localhost:3200'
  process.env.SETTINGS_SECRET = 'dev-only-settings-secret'
  process.env.SETTINGS_SECRET_PREVIOUS = 'api-rs-parity-previous-key-0123456789'
  process.env.NODE_ENV = 'development'
  ;(await import(Bun.resolveSync('evlog', join(SPA, 'packages/api')))).initLogger({ enabled: false })
}
const tsRoute = async () => await import(`${WT}/apps/admin/src/app/api/mcp/[store]/route.ts`)

async function clearRedis(url: string) {
  const r = new IORedis(url, { maxRetriesPerRequest: 1 })
  const keys: string[] = await r.keys('ratelimit:api:*')
  if (keys.length) await r.del(...keys)
  r.disconnect()
  return keys.length
}

const listedReads = (): string[] => {
  // Only the `V1_READS` block: the file also lists the changes (`V1_WRITES`).
  const list = readFileSync(join(import.meta.dir, '../src/next_routes/v1_list.rs'), 'utf8')
  const block = list.slice(list.indexOf('pub const V1_READS'), list.indexOf('pub const V1_WRITES'))
  return [...block.matchAll(/^ {4}"([^"]+)",$/gm)].map((m) => m[1] as string)
}
const MCP = JSON.parse(readFileSync(join(import.meta.dir, '../src/next_routes/mcp.json'), 'utf8')) as {
  reads: { name: string }[]
  actions: { name: string }[]
  catalogue: { path: string; kind: string }[]
}

let slugA = ''
const rpcReq = (base: string, slug: string, token: string | null, body: string | undefined, method = 'POST', extra: Record<string, string> = {}) => {
  const h = new Headers({ 'content-type': 'application/json', ...extra })
  if (token !== null) h.set('authorization', token.startsWith('RAW:') ? token.slice(4) : `Bearer ${token}`)
  return new Request(`${base}/api/mcp/${slug}`, { method, headers: h, body: method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'DELETE' ? undefined : body })
}
const call = (name: string, args?: unknown, id: unknown = 1) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: args === undefined ? { name } : { name, arguments: args } })

async function setup() {
  const admin = postgres(ownerUrl('postgres'), { max: 1 })
  for (const db of [SEED_DB, TS_DB, RS_DB]) {
    await admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${db}' and pid <> pg_backend_pid()`)
    await admin.unsafe(`drop database if exists "${db}"`)
  }
  await admin.unsafe(`create database "${SEED_DB}" template "${BASE}"`)
  await fixtures(SEED_DB, { reset: false })
  await tsEnv(SEED_DB)
  const route = await tsRoute()
  const sql = postgres(ownerUrl(SEED_DB), { max: 1 })
  const [s] = await sql`select s.slug from store s where s.id <> ${STORE_B} order by s.created_at limit 1`
  await sql.end()
  // Warm: every runAction read and read tool once through TS, so first-read rows exist in both.
  let warmed = 0
  const bodies = [...listedReads().map((p) => call('runAction', { path: p })), ...MCP.reads.map((r) => call(r.name, {}))]
  for (const body of bodies) {
    try {
      const res = await route.POST(rpcReq('http://localhost:3200', s.slug, tok('full'), body), { params: Promise.resolve({ store: s.slug }) })
      await res.arrayBuffer()
    } catch {
      // A procedure that throws something other than an ORPCError: Next would answer 500.
    }
    if (++warmed % 100 === 0) await clearRedis(REDIS_TS)
  }
  await admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${SEED_DB}' and pid <> pg_backend_pid()`)
  await fixtures(SEED_DB, { reset: true })
  for (const db of [TS_DB, RS_DB]) await admin.unsafe(`create database "${db}" template "${SEED_DB}"`)
  await admin.unsafe(`drop database if exists "${SEED_DB}"`)
  await admin.end()
  await clearRedis(REDIS_TS)
  console.log(`made ${TS_DB} and ${RS_DB} (warmed with ${warmed} TS calls)`)
}

async function drop() {
  const admin = postgres(ownerUrl('postgres'), { max: 1 })
  for (const db of [SEED_DB, TS_DB, RS_DB]) {
    await admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${db}' and pid <> pg_backend_pid()`)
    await admin.unsafe(`drop database if exists "${db}"`)
  }
  await admin.end()
  for (const url of [REDIS_TS, REDIS_RS]) console.log(`${url}: deleted ${await clearRedis(url)} keys`)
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
const route = await tsRoute()
const dbTs = createDb(appUrl(TS_DB))
const dbRs = createDb(appUrl(RS_DB))
const redisTs = new IORedis(REDIS_TS, { maxRetriesPerRequest: null })
const redisRs = new IORedis(REDIS_RS, { maxRetriesPerRequest: null })
const sqlTs = postgres(ownerUrl(TS_DB), { max: 2 })
const sqlRs = postgres(ownerUrl(RS_DB), { max: 2 })
const g = globalThis as { __commerceDb?: unknown; __commerceRedis?: unknown }
const [storeA] = await sqlTs`select s.id, s.slug from store s where s.id <> ${STORE_B} order by s.created_at limit 1`
slugA = storeA?.slug as string
const A = storeA?.id as string

async function tsOn(side: 'ts' | 'rs', req: Request, slug: string): Promise<Response> {
  g.__commerceDb = side === 'ts' ? dbTs : dbRs
  g.__commerceRedis = side === 'ts' ? redisTs : redisRs
  const fn = route[req.method as 'POST'] ?? null
  if (!fn) return new Response(null, { status: 405 })
  try {
    return await fn(req, { params: Promise.resolve({ store: slug }) })
  } catch (err) {
    // Next answers an uncaught throw with a bare 500.
    return new Response(`<threw ${(err as Error)?.name}>`, { status: 500 })
  }
}

const health = await fetch(`${RS}/healthz`).then((r) => r.ok).catch(() => false)
if (!health) throw new Error(`api-rs is not answering at ${RS}`)

type Case = { label: string; body?: string; token?: string | null; slug?: string; method?: string; headers?: Record<string, string>; keepRate?: boolean }
type Seen = { status: number; headers: Record<string, string>; body: string }
const HEADERS = ['content-type', 'retry-after', 'www-authenticate', 'allow', 'access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers', 'access-control-expose-headers']
async function seen(r: Response): Promise<Seen> {
  const body = await r.text()
  const headers: Record<string, string> = {}
  for (const h of HEADERS) {
    const v = r.headers.get(h)
    if (v !== null) headers[h] = v
  }
  return { status: r.status, headers, body }
}
const activityRows = async (sql: typeof sqlTs) =>
  (await sql`select id, kind, grant_id, tool, summary, detail, ai_action_id from api_activity order by created_at, id`) as unknown as Record<string, unknown>[]
const grantRows = async (sql: typeof sqlTs) =>
  (await sql`select id, last_used_at, last_ip from api_grant order by id`) as unknown as { id: string; last_used_at: Date | null; last_ip: string | null }[]
const strip = (rows: Record<string, unknown>[]) => rows.map(({ id: _, ...rest }) => JSON.stringify(rest)).sort()

let pass = 0
let fail = 0
let timeMasked = 0
const handbacks = new Map<string, number>()
const diffs: string[] = []
const backDiffs: string[] = []
const DAY = 86_400_000
function masked(x: Seen): Seen {
  const now = Date.now()
  const body = x.body.replace(/\d{10}\.([0-9a-f-]{36})\.[A-Za-z0-9_-]{43}/g, '<time>.$1.<sig>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z/g, (iso) => {
    const t = Date.parse(iso)
    const ago = now - t
    if (!Number.isFinite(t) || ago < -10 * 60_000 || ago > 400 * DAY) return iso
    const days = Math.round(ago / DAY)
    return Math.abs(ago - days * DAY) < 10 * 60_000 ? `<now-${days}d>` : iso
  })
  return { ...x, body }
}
const typeFix = (x: Seen): Seen => (x.headers['content-type'] === 'application/json;charset=utf-8' ? { ...x, headers: { ...x.headers, 'content-type': 'application/json' } } : x)
function where(a: string, b: string): string {
  let k = 0
  while (k < a.length && k < b.length && a[k] === b[k]) k++
  return `at ${k}\n    ts …${a.slice(Math.max(0, k - 160), k + 240)}\n    rs …${b.slice(Math.max(0, k - 160), k + 240)}`
}
async function clearRate() {
  for (const r of [redisTs, redisRs]) {
    const keys: string[] = await r.keys('ratelimit:api:*')
    const drop = keys.filter((k) => k !== `ratelimit:api:${grantId(G.rate as GrantFx)}`)
    if (drop.length) await r.del(...drop)
  }
}
async function syncGrants() {
  for (const r of await grantRows(sqlTs)) await sqlRs`update api_grant set last_used_at = ${r.last_used_at}, last_ip = ${r.last_ip} where id = ${r.id}`
}
async function setMcp(value: unknown) {
  for (const sql of [sqlTs, sqlRs]) {
    if (value === undefined) await sql`update store set preferences = coalesce(preferences, '{}'::jsonb) - 'mcp' where id = ${A}`
    else await sql`update store set preferences = coalesce(preferences, '{}'::jsonb) || jsonb_build_object('mcp', ${sql.json(value as never)}::jsonb) where id = ${A}`
  }
}

async function compare(c: Case): Promise<{ ts: Seen; handedBack: string | null }> {
  if (!c.keepRate) await clearRate()
  await syncGrants()
  const slug = c.slug ?? slugA
  const token = c.token === undefined ? tok('full') : c.token
  const [aTs, aRs, gTs, gRs] = await Promise.all([activityRows(sqlTs), activityRows(sqlRs), grantRows(sqlTs), grantRows(sqlRs)])
  const ts = typeFix(await seen(await tsOn('ts', rpcReq('http://localhost:3200', slug, token, c.body, c.method, c.headers), slug)))
  const raw = await fetch(rpcReq(RS, encodeURIComponent(slug), token, c.body, c.method, c.headers))
  let handedBack: string | null = null
  let rs: Seen
  if (raw.status === 501 && raw.headers.get('x-api-rs') === 'fallback') {
    handedBack = raw.headers.get('x-api-rs-reason') ?? '?'
    await raw.text()
    rs = typeFix(await seen(await tsOn('rs', rpcReq('http://localhost:3200', slug, token, c.body, c.method, c.headers), slug)))
    const key = handedBack.replace(/runAction \S+: /, 'runAction <path>: ')
    handbacks.set(key, (handbacks.get(key) ?? 0) + 1)
  } else {
    rs = await seen(raw)
  }
  const problems: string[] = []
  const label = `${c.label}${handedBack ? ` [hand-back: ${handedBack}]` : ''}`
  if (JSON.stringify(ts) !== JSON.stringify(rs)) {
    const [mt, mr] = [masked(ts), masked(rs)]
    if (JSON.stringify(mt) === JSON.stringify(mr)) timeMasked++
    else if (handedBack) backDiffs.push(`${label}: TS on the two copies ${where(JSON.stringify(mt), JSON.stringify(mr))}`)
    else problems.push(`answer ${where(JSON.stringify(mt), JSON.stringify(mr))}`)
  }
  const [bTs, bRs, hTs, hRs] = await Promise.all([activityRows(sqlTs), activityRows(sqlRs), grantRows(sqlTs), grantRows(sqlRs)])
  const before = (rows: Record<string, unknown>[]) => new Set(rows.map((r) => r.id))
  const newTs = strip(bTs.filter((r) => !before(aTs).has(r.id)))
  const newRs = strip(bRs.filter((r) => !before(aRs).has(r.id)))
  if (JSON.stringify(newTs) !== JSON.stringify(newRs)) problems.push(`activity\n    ts ${newTs.join(' | ')}\n    rs ${newRs.join(' | ')}`)
  const touch = (pre: typeof gTs, post: typeof gTs) =>
    post.map((r, i) => `${r.id.slice(-2)}:${(r.last_used_at?.getTime() ?? 0) !== (pre[i]?.last_used_at?.getTime() ?? 0) ? 'touched' : '-'}:${r.last_ip}`).join(',')
  if (touch(gTs, hTs) !== touch(gRs, hRs)) problems.push(`grant touch\n    ts ${touch(gTs, hTs)}\n    rs ${touch(gRs, hRs)}`)
  if (handedBack !== null) {
    const counts = await Promise.all([redisTs, redisRs].map(async (r) => {
      const out: string[] = []
      for (const k of ((await r.keys('ratelimit:api:*')) as string[]).sort()) out.push(`${k}=${await r.zcard(k)}`)
      return out.join(',')
    }))
    if (counts[0] !== counts[1]) problems.push(`rate count after hand-back\n    ts ${counts[0]}\n    rs ${counts[1]}`)
  }
  if (problems.length) {
    fail++
    diffs.push(`DIFF ${label}\n  ${problems.join('\n  ')}`)
    console.log(`DIFF ${label}\n  ${problems.join('\n  ')}`)
  } else {
    pass++
    if (process.env.MCP_VERBOSE) console.log(`ok   ${label} ${ts.status}`)
  }
  return { ts, handedBack }
}
const rpc = (method: string, params?: unknown, id: unknown = 1) => JSON.stringify(params === undefined ? { jsonrpc: '2.0', id, method } : { jsonrpc: '2.0', id, method, params })

// 1. Transport and sign-in.
const init = rpc('initialize', { protocolVersion: '2025-06-18' })
for (const c of [
  { label: 'OPTIONS', method: 'OPTIONS' },
  { label: 'GET', method: 'GET' },
  { label: 'DELETE', method: 'DELETE' },
  { label: 'PUT', method: 'PUT', body: init },
  { label: 'no authorization', token: null, body: init },
  { label: 'Basic', token: 'RAW:Basic abc', body: init },
  { label: 'Bearer only', token: 'RAW:Bearer', body: init },
  { label: 'lowercase bearer two spaces', token: `RAW:bearer  ${tok('full')}`, body: init },
  { label: 'unknown kmo', token: 'kmo_nope', body: init },
  { label: 'other prefix', token: 'sk_live_x', body: init },
  { label: 'revoked', token: tok('revoked'), body: init },
  { label: 'expired access token', token: tok('expired'), body: init },
  { label: 'expired oauth token', token: tok('oauthOld'), body: init },
  { label: 'member left the team', token: tok('gone'), body: init },
  { label: 'store B token on store A', token: tok('b'), body: init },
  { label: 'store B token on its own store', token: tok('b'), slug: 'mcp-parity-b', body: init },
  { label: 'unknown slug', slug: 'nope-store', body: init },
  { label: 'slug in capitals', slug: slugA.toUpperCase(), body: init },
  { label: 'access token (kmc_live)', token: tok('token'), body: init },
  { label: 'staff', token: tok('staff'), body: init },
  { label: 'long unicode name', token: tok('long'), body: init },
  { label: 'touch with forwarded address', token: tok('stale'), headers: { 'x-forwarded-for': '13.233.41.7, 10.0.0.1' }, body: init },
] as Case[])
  await compare(c)

// 2. Bodies and JSON-RPC framing.
for (const c of [
  { label: 'not JSON', body: '{nope' },
  { label: 'empty body', body: '' },
  { label: 'BOM then JSON', body: `\uFEFF${rpc('ping')}` },
  { label: 'empty batch', body: '[]' },
  { label: '21 messages', body: JSON.stringify(Array.from({ length: 21 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'ping' }))) },
  { label: 'batch of reads', body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'initialize' }, { jsonrpc: '2.0', id: 'b', method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 3, method: 'tools/list' }, 5]) },
  { label: 'batch with tools/call', body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }, JSON.parse(call('searchActions', {}))]) },
  { label: 'notification only', body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) },
  { label: 'a response object', body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }) },
  { label: 'jsonrpc 1.0', body: JSON.stringify({ jsonrpc: '1.0', id: 1, method: 'ping' }) },
  { label: 'a number', body: '5' },
  { label: 'null', body: 'null' },
  { label: 'id null', body: rpc('ping', undefined, null) },
  { label: 'id string', body: rpc('ping', undefined, 'abc') },
  { label: 'id 1.0', body: '{"jsonrpc":"2.0","id":1.0,"method":"ping"}' },
  { label: 'id 1.5', body: '{"jsonrpc":"2.0","id":1.5,"method":"ping"}' },
  { label: 'id object', body: '{"jsonrpc":"2.0","id":{},"method":"ping"}' },
  { label: 'method too long', body: rpc('x'.repeat(101)) },
  { label: 'method 100 long', body: rpc('x'.repeat(100)) },
  { label: 'unknown method', body: rpc('tools/whatever') },
  { label: 'resources/list', body: rpc('resources/list') },
  { label: 'prompts/list', body: rpc('prompts/list') },
  { label: 'initialize old version', body: rpc('initialize', { protocolVersion: '2024-11-05' }) },
  { label: 'initialize unknown version', body: rpc('initialize', { protocolVersion: '1999-01-01' }) },
  { label: 'initialize params string', body: rpc('initialize', 'x') },
  { label: 'initialize no params', body: rpc('initialize') },
  { label: 'tools/call no params', body: rpc('tools/call') },
  { label: 'tools/call name number', body: rpc('tools/call', { name: 5 }) },
  { label: 'tools/call params array', body: rpc('tools/call', ['x']) },
  { label: 'tools/call name too long', body: rpc('tools/call', { name: 'x'.repeat(101) }) },
  { label: 'tools/call unknown tool', body: call('nope') },
  { label: 'tools/call constructor', body: call('constructor') },
] as Case[])
  await compare(c)

// 3. tools/list and the read and change tools, per grant and per store setting.
const grants: (keyof typeof G)[] = ['full', 'reads', 'orders', 'analytics', 'weird', 'arr', 'staff', 'token']
const settings: [string, unknown][] = [['default', undefined], ['changes off', { allowChanges: false }], ['customers on', { readCustomers: true }], ['broken', 'x'], ['partly broken', { allowChanges: 'no', readCustomers: true }]]
for (const [sl, sv] of settings) {
  await setMcp(sv)
  for (const k of grants) await compare({ label: `tools/list ${k} (${sl})`, token: tok(k), body: rpc('tools/list') })
  for (const k of ['full', 'orders'] as const) {
    await compare({ label: `customerDetails ${k} (${sl})`, token: tok(k), body: call('customerDetails', { email: 'a@example.test' }) })
    for (const a of MCP.actions) await compare({ label: `${a.name} ${k} (${sl})`, token: tok(k), body: call(a.name, {}) })
  }
}
await setMcp(undefined)
const readInputs: Record<string, unknown[]> = {
  salesSummary: [{ period: 'this_month' }, { period: 'last_month' }, { days: 30 }, { period: 'today' }, { period: 'yesterday' }, { from: '2026-11-01', to: '2026-11-30' }],
  topProducts: [{ days: 90 }, { limit: 3 }],
  pendingOrders: [{ limit: 3 }],
  abandonedCheckouts: [{ days: 30 }],
  lowStock: [{ limit: 5 }],
  slowMovers: [{ days: 60 }],
  orderRates: [{ period: 'this_year' }],
  findProducts: [{ search: 'pad' }, { search: 'zzzz' }],
  productDetails: [{ handle: 'nope' }],
  orderDetails: [{ number: 1001 }, { number: 999999 }],
  analyticsQuery: [{ query: 'FROM sales SHOW total_sales DURING last_month' }, { query: 'nonsense' }],
}
for (const r of MCP.reads) {
  for (const args of [undefined, {}, null, ...(readInputs[r.name] ?? []), { bad: true, limit: 'x' }]) {
    await compare({ label: `${r.name} ${JSON.stringify(args)}`, body: call(r.name, args) })
  }
  await compare({ label: `${r.name} as orders-only grant`, token: tok('orders'), body: call(r.name, {}) })
}

// 4. searchActions and describeAction.
for (const [label, args] of [
  ['no args', undefined], ['empty', {}], ['fulfil order', { query: 'fulfil order' }], ['refund', { query: 'refund' }], ['area orders', { query: 'list', area: 'orders' }],
  ['area only', { area: 'settings' }], ['bad area', { area: 'nope' }], ['spaces', { query: '  \u00a0 label \t' }], ['punctuation', { query: 'Orders.List!' }], ['long', { query: 'x'.repeat(201) }], ['number', { query: 5 }], ['array args', [1]],
] as [string, unknown][]) {
  for (const k of ['full', 'orders', 'weird', 'arr'] as const) await compare({ label: `searchActions ${label} (${k})`, token: tok(k), body: call('searchActions', args) })
}
for (const e of MCP.catalogue) await compare({ label: `describeAction ${e.path}`, body: call('describeAction', { path: e.path }) })
for (const [label, args] of [['unknown', { path: 'orders.nope' }], ['no path', {}], ['long', { path: 'x'.repeat(121) }]] as [string, unknown][])
  await compare({ label: `describeAction ${label}`, body: call('describeAction', args) })
await setMcp({ allowChanges: false })
for (const e of MCP.catalogue.filter((_, i) => i % 25 === 0)) {
  await compare({ label: `describeAction ${e.path} (changes off)`, body: call('describeAction', { path: e.path }) })
  await compare({ label: `describeAction ${e.path} (orders grant)`, token: tok('orders'), body: call('describeAction', { path: e.path }) })
}
await setMcp(undefined)

// 5. runAction.
const reads = listedReads()
const catalogued = new Set(MCP.catalogue.map((e) => e.path))
for (const path of reads.filter((p) => catalogued.has(p))) {
  await compare({ label: `runAction ${path}`, body: call('runAction', { path }) })
  await compare({ label: `runAction ${path} {}`, body: call('runAction', { path, input: {} }) })
}
const firstWrite = MCP.catalogue.find((e) => e.kind === 'write')?.path as string
const firstSensitive = MCP.catalogue.find((e) => e.kind === 'sensitive')?.path as string
for (const [label, args, token] of [
  ['unknown path', { path: 'orders.nope' }, 'full'],
  ['excluded namespace', { path: 'account.deleteAccount' }, 'full'],
  ['no area', { path: 'zzz.x' }, 'full'],
  ['constructor', { path: 'constructor' }, 'full'],
  ['too large', { path: 'orders.list', input: { search: 'x'.repeat(33_000) } }, 'full'],
  ['outside grant', { path: 'products.list' }, 'orders'],
  ['scopes array', { path: 'orders.list' }, 'arr'],
  ['odd scopes', { path: 'orders.list' }, 'weird'],
  ['write on a read grant', { path: firstWrite, input: {} }, 'reads'],
  ['write', { path: firstWrite, input: {} }, 'full'],
  ['sensitive', { path: firstSensitive, input: {} }, 'full'],
  ['input null', { path: 'orders.list', input: null }, 'full'],
  ['bad input', { path: 'orders.list', input: { perPage: 'x' } }, 'full'],
  ['not found', { path: 'orders.get', input: { id: '0c0e8f0e-0000-4000-8000-00000000dead' } }, 'full'],
  ['store B token on its store', { path: 'orders.list' }, 'b'],
  ['staff', { path: 'orders.list' }, 'staff'],
  ['no path', {}, 'full'],
] as [string, unknown, keyof typeof G][]) {
  await compare({ label: `runAction ${label}`, token: tok(token), slug: token === 'b' ? 'mcp-parity-b' : slugA, body: call('runAction', args) })
}
await setMcp({ allowChanges: false })
await compare({ label: 'runAction write (changes off)', body: call('runAction', { path: firstWrite, input: {} }) })
await compare({ label: 'runAction read (changes off)', body: call('runAction', { path: 'orders.list' }) })
await setMcp(undefined)

// 6. Rate limit.
const rateKey = `ratelimit:api:${grantId(G.rate as GrantFx)}`
const t0 = Date.now()
for (const r of [redisTs, redisRs]) {
  await r.del(rateKey)
  for (let i = 0; i < 120; i++) await r.zadd(rateKey, t0 - 30_500 + i, `${t0 - 30_500 + i}-seed${i}`)
  await r.pexpire(rateKey, 60_000)
}
await compare({ label: 'rate limit: 121st call', token: tok('rate'), body: rpc('ping'), keepRate: true })
for (const r of [redisTs, redisRs]) await r.del(rateKey)
await compare({ label: 'rate limit: after the window', token: tok('rate'), body: rpc('ping'), keepRate: true })
await compare({ label: 'rate count: hand-back after the hit', token: tok('rate'), body: '{nope', keepRate: true })

console.log(`\n${pass} same (${timeMasked} after masking times), ${fail} different`)
if (backDiffs.length) console.log(`\nTS against TS on the two copies, after a hand-back:\n${backDiffs.join('\n')}`)
console.log('hand-backs (replayed through TS on the RS copy):')
for (const [k, n] of [...handbacks].sort((a, b) => b[1] - a[1])) console.log(`  ${n}\t${k}`)
if (diffs.length) console.log(`\nDIFFS:\n${diffs.join('\n')}`)
await Promise.all([sqlTs.end(), sqlRs.end()])
redisTs.disconnect()
redisRs.disconnect()
process.exit(fail ? 1 : 0)
