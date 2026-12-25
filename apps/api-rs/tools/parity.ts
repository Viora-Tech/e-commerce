/**
 * Parity harness for api-rs: calls each ported procedure through the real TS router (`call`,
 * with Better Auth checking the same cookie) and through api-rs over HTTP, on the same database,
 * and compares the oRPC wire bodies (`{json, meta}`; errors `{defined, code, status, message,
 * data}`). Also checks allowed/denied per role and the simple writes row by row.
 *
 *   cd packages/api && bun ../../apps/api-rs/tools/parity.ts
 *
 * Env: PARITY_DB (app login, default the local commerce_apirs copy), PARITY_OWNER_DB (owner
 * login for setup), API_RS (default http://127.0.0.1:4640), AUTH_SECRET (must match api-rs).
 * Setup writes (sessions, temporary members and a role, a mobile session) are removed at the
 * end; the write checks put every touched row back.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createMerchantAuth } from '../../../packages/auth/src/index'
import { encryptCustomerPhone } from '../../../packages/core/src/customers/phone-crypto'
import { encryptSecret } from '../../../packages/core/src/secrets'
import { apiRsEnv, apiRsInterceptor } from '../../admin/src/lib/api-rs/forward'
import { callViaApiRs } from '../../admin/src/lib/api-rs/call'
import { createDb } from '../../../packages/db/src/client'
import { procedureAt } from '../../../packages/api/src/mcp/action-catalogue'
import { appRouter } from '../../../packages/api/src/routers/_app'

// The tools folder has no node_modules of its own: load the packages packages/api uses.
const API_DIR = join(import.meta.dir, '../../../packages/api')
const from = (spec: string) => import(Bun.resolveSync(spec, API_DIR))
const { StandardRPCJsonSerializer } = await from('@orpc/client/standard')
const { call, ORPCError } = await from('@orpc/server')
const { RPCHandler } = await from('@orpc/server/fetch')
const { BatchHandlerPlugin } = await from('@orpc/server/plugins')
// One wide log event per procedure call is noise here (the API tests turn it off the same way).
;(await from('evlog')).initLogger({ enabled: false })
const postgres = (await import(Bun.resolveSync('postgres', join(API_DIR, '../db')))).default

// SETTINGS_SECRET (customer phones): as the TS test/dev setup has it (its public development
// default when unset; never printed), and a previous key so the rotation path is checked.
// API_RS_BIN: start api-rs here with the same keys (else it must already run with them).
process.env.SETTINGS_SECRET ||= 'dev-only-settings-secret'
process.env.SETTINGS_SECRET_PREVIOUS ||= 'api-rs-parity-previous-key-0123456789'
const APP_URL = process.env.PARITY_DB ?? 'postgres://app:app@localhost:5432/commerce_apirs'
const OWNER_URL =
  process.env.PARITY_OWNER_DB ?? 'postgres://postgres:postgres@localhost:5432/commerce_apirs'
const RS = process.env.API_RS ?? 'http://127.0.0.1:4640'
// `settingsSecret()` validates the whole env: give it this run's URLs (nothing connects to Redis).
process.env.DATABASE_URL ||= APP_URL
process.env.DATABASE_URL_OWNER ||= OWNER_URL
process.env.REDIS_URL ||= 'redis://127.0.0.1:6379'
const SECRET = process.env.AUTH_SECRET ?? 'api-rs-parity-secret-0123456789abcdef'

let rsProc: ReturnType<typeof Bun.spawn> | null = null
if (process.env.API_RS_BIN) {
  rsProc = Bun.spawn([process.env.API_RS_BIN], {
    env: { ...process.env, DATABASE_URL: APP_URL, AUTH_SECRET: SECRET, PORT: new URL(RS).port || '4640' },
    stdout: 'ignore',
    stderr: 'inherit',
  })
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${RS}/healthz`).then((r) => r.ok).catch(() => false)) break
    await Bun.sleep(100)
  }
}

const db = createDb(APP_URL)
// Visitor counts (dashboard.summary/charts/analytics) read from the local Dragonfly through the
// same functions the admin host wires in (`lib/api.ts`).
const IORedis = (await import(Bun.resolveSync('ioredis', join(API_DIR, '../queue')))).default
const redis = new IORedis(process.env.REDIS_URL as string, { maxRetriesPerRequest: 1 })
const { liveVisitors, dailyVisitors } = await import('../../../packages/queue/src/visitors')
const visitors = {
  live: (storeId: string) => liveVisitors(redis, storeId),
  daily: (storeId: string, days: string[]) => dailyVisitors(redis, storeId, days),
}
const owner = postgres(OWNER_URL, { max: 2 })
const auth = createMerchantAuth({
  db,
  baseURL: 'http://localhost:3200',
  secret: SECRET,
  sendOtp: async () => undefined,
})
const serializer = new StandardRPCJsonSerializer()

const cleanup: (() => Promise<unknown>)[] = []
/** better-call `signCookieValue`: `<token>.<base64 HMAC-SHA256>`, URL-encoded. */
const sign = (token: string) =>
  encodeURIComponent(`${token}.${createHmac('sha256', SECRET).update(token).digest('base64')}`)

type Who = { label: string; headers: Headers }

async function sessionFor(userId: string, orgId: string, label: string): Promise<Who> {
  const token = randomBytes(24).toString('base64url')
  const id = `parity_${randomBytes(8).toString('hex')}`
  await owner`insert into session (id, expires_at, token, user_id, active_organization_id)
    values (${id}, now() + interval '7 days' - interval '1 hour', ${token}, ${userId}, ${orgId})`
  cleanup.push(() => owner`delete from session where id = ${id}`)
  const headers = new Headers({
    cookie: `better-auth.session_token=${sign(token)}`,
    'user-agent': 'api-rs-parity/1.0',
    'x-forwarded-for': '203.0.113.7, 10.0.0.1',
  })
  return { label, headers }
}

/** The wire body TS sends: `meta` left out when empty (StandardRPCSerializer). */
const ser = (value: unknown) => {
  const [json, meta] = serializer.serialize(value)
  return meta.length ? { json, meta } : { json }
}

const noLimit = { hit: async (_k: string, _w: number, now: number) => ({ count: 1, oldestMs: now }) }

async function tsCall(path: string, input: unknown, who: Who) {
  const proc = procedureAt(appRouter, path)
  if (!proc) throw new Error(`no procedure ${path}`)
  try {
    const out = await call(proc, input, {
      // `heavy()` budgets: TS's in-process store would refuse after 30 exports; Rust's Redis
      // budget is reset per case by the sections that call those procedures.
      context: { db, auth, headers: who.headers, visitors, notifications: { add: async () => undefined }, rateLimit: noLimit },
      path: path.split('.'),
    } as never)
    // A File result: sent as oRPC sends it (form data through a real Response) and read back.
    const [fjson, fmeta, fmaps, blobs] = serializer.serialize(out) as [unknown, unknown[], unknown[], Blob[]]
    if (blobs.length) {
      const form = new FormData()
      form.set('data', JSON.stringify({ json: fjson, meta: fmeta.length ? fmeta : undefined, maps: fmaps }))
      blobs.forEach((b, i) => form.set(String(i), b))
      return { status: 200, body: await readForm(await new Response(form).formData()) }
    }
    return { status: 200, body: ser(out) }
  } catch (e) {
    if (e instanceof ORPCError) {
      return { status: e.status, body: { json: JSON.parse(JSON.stringify(e.toJSON())) } }
    }
    return { status: 500, body: { error: String(e) } }
  }
}

async function rsCall(path: string, input: unknown, who: Who) {
  const res = await fetch(`${RS}/api/rpc/${path.replaceAll('.', '/')}`, {
    method: 'POST',
    headers: { ...Object.fromEntries(who.headers), 'content-type': 'application/json' },
    body: JSON.stringify(input === undefined ? {} : { json: input, meta: [] }),
  })
  if ((res.headers.get('content-type') ?? '').startsWith('multipart/form-data') && res.headers.get('x-api-rs') === '1') {
    return { status: res.status, body: await readForm(await res.formData()) }
  }
  const text = await res.text()
  if (res.headers.get('x-api-rs') === 'fallback') return { status: res.status, fallback: text }
  return { status: res.status, body: JSON.parse(text) }
}

/** A form-data answer as `{json, meta, maps, files}`: every file's name, type and bytes (base64). */
async function readForm(fd: FormData) {
  const data = JSON.parse(String(fd.get('data'))) as { json: unknown; meta?: unknown; maps: unknown[] }
  const files = await Promise.all(
    data.maps.map(async (_m, i) => {
      const f = fd.get(String(i)) as File | null
      return f ? { name: f.name, type: f.type, bytes: Buffer.from(await f.arrayBuffer()).toString('base64') } : null
    }),
  )
  return { json: data.json, ...(data.meta ? { meta: data.meta } : {}), maps: data.maps, files }
}

const canon = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canon)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v as object)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, x]) => [k, canon(x)]),
        )
      : v
const sortMeta = (m: unknown) =>
  Array.isArray(m) ? m.map((x) => JSON.stringify(x)).sort() : m

function firstDiff(a: unknown, b: unknown, at = ''): string | null {
  if (JSON.stringify(a) === JSON.stringify(b)) return null
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)])
    for (const k of keys) {
      const d = firstDiff((a as never)[k], (b as never)[k], `${at}.${k}`)
      if (d) return d
    }
  }
  return `${at || '(root)'}: ts=${JSON.stringify(a)?.slice(0, 160)} rs=${JSON.stringify(b)?.slice(0, 160)}`
}

/**
 * A signed order link (`?t=<id>.<expiry ms>.<mac>`) carries the call's own clock: each side's
 * token is checked against SETTINGS_SECRET (purpose order-view) and replaced by `<valid>` or
 * `<invalid>`, so the rest of the link is still compared byte for byte.
 */
function signedLinks(body: unknown): unknown {
  const text = JSON.stringify(body)
  if (!text?.includes('?t=') && !text?.includes('/checkout/recover/')) return body
  const secret = process.env.SETTINGS_SECRET ?? ''
  return JSON.parse(
    text.replace(/\/checkout\/recover\/([0-9a-f-]{36})\.(\d{13})\.([A-Za-z0-9_-]{43})/g, (_, id: string, exp: string, mac: string) => {
      const want = createHmac('sha256', secret).update(`recovery:${id}.${exp}`).digest('base64url')
      const fresh = Math.abs(Number(exp) - Date.now() - 7 * 86_400_000) < 600_000
      return `/checkout/recover/${id}.${want === mac && fresh ? '<valid>' : '<invalid>'}`
    }).replace(/\?t=([0-9a-f-]{36})\.(\d{13})\.([A-Za-z0-9_-]{43})/g, (_, id: string, exp: string, mac: string) => {
      const want = createHmac('sha256', secret).update(`order-view:${id}.${exp}`).digest('base64url')
      const fresh = Number(exp) > Date.now() + 9 * 365 * 86_400_000
      return `?t=${id}.${want === mac && fresh ? '<valid>' : '<invalid>'}`
    }),
  )
}

type Result = { name: string; ok: boolean; note: string }
const results: Result[] = []

/**
 * Values a read takes from its own clock (`new Date()`): the same on both sides only to the
 * millisecond, so the sweep masks them when both are within a minute of now.
 */
const nowish = (v: unknown) => typeof v === 'string' && Math.abs(Date.parse(v) - Date.now()) < 60_000
const sweepClock = new Map<string, (j: unknown) => unknown>([
  ['seo.health', (j) => (j && typeof j === 'object' && nowish((j as { checkedAt?: unknown }).checkedAt) ? { ...j, checkedAt: '<now>' } : j)],
  ['store.health', (j) => (j && typeof j === 'object' && nowish((j as { checkedAt?: unknown }).checkedAt) ? { ...j, checkedAt: '<now>' } : j)],
  ['analytics.query', (j) => (j && typeof j === 'object' && typeof (j as { ms?: unknown }).ms === 'number' ? { ...j, ms: 0 } : j)],
  [
    'gstInvoices.queue.list',
    (j) => {
      const rows = (j as { rows?: { defaultDate?: unknown }[] } | null)?.rows
      return Array.isArray(rows) ? { ...(j as object), rows: rows.map((r) => (nowish(r.defaultDate) ? { ...r, defaultDate: '<now>' } : r)) } : j
    },
  ],
])
const unclock = (path: string, j: unknown) => sweepClock.get(path)?.(j) ?? j

async function compare(name: string, path: string, input: unknown, who: Who, norm: (json: unknown) => unknown = (j) => j) {
  const [t, r] = await Promise.all([tsCall(path, input, who), rsCall(path, input, who)])
  if ('fallback' in r) {
    // An input the schema refuses: api-rs hands it to TS, which answers with its own error.
    // '(hands back)': a valid input Rust leaves to TS on purpose (a case it does not build).
    const expected = (name.includes('(falls back)') && t.status === 400) || (name.includes('(hands back)') && t.status < 500)
    results.push({ name, ok: expected, note: `api-rs fell back: ${r.fallback}; ts ${t.status}` })
    return
  }
  const tb = signedLinks(t.body) as { json?: unknown; meta?: unknown }
  const rb = signedLinks(r.body) as { json?: unknown; meta?: unknown }
  const sameStatus = t.status === r.status
  const fileParts = (b: unknown) => ({ maps: (b as { maps?: unknown }).maps, files: (b as { files?: unknown }).files })
  const d = firstDiff(canon(norm(tb.json)), canon(norm(rb.json))) ?? firstDiff(canon(fileParts(t.body)), canon(fileParts(r.body)))
  // PARITY_SHOW=<words>[:<key>]: print TS's answer (or one top-level key of it) for matching cases.
  const [showName, showKey] = (process.env.PARITY_SHOW ?? '').split(':')
  if (showName && name.includes(showName)) {
    const j = tb.json as Record<string, unknown> | undefined
    console.log(`SHOW ${name}: ${JSON.stringify(showKey ? j?.[showKey] : j).slice(0, Number(process.env.PARITY_SHOW_MAX ?? 1500))}`)
  }
  const sameMeta = JSON.stringify(sortMeta(tb.meta)) === JSON.stringify(sortMeta(rb.meta))
  const ok = sameStatus && !d && sameMeta && t.status < 500
  results.push({
    name,
    ok,
    note: ok
      ? `${t.status}`
      : `status ts=${t.status} rs=${r.status}; ${d ?? ''}${sameMeta ? '' : ' meta differs'}`,
  })
}

async function main() {
  const [st] = await owner`select id, organization_id from store where slug = 'waimers'`
  if (!st) throw new Error('no waimers store in this database')
  const storeId = st.id as string
  const orgId = st.organization_id as string
  const [own] =
    await owner`select user_id from member where organization_id = ${orgId} and role = 'owner' limit 1`
  const ownerWho = await sessionFor(own?.user_id as string, orgId, 'owner')

  // Temporary members for each role, and a limited custom role with an approval tick.
  const roles = await owner`select id, slug from role where store_id = ${storeId}`
  const [limited] = await owner`insert into role (id, store_id, name, slug, is_system)
    values (gen_random_uuid(), ${storeId}, 'Parity limited', 'parity-limited', false) returning id`
  cleanup.push(() => owner`delete from role where id = ${limited?.id}`)
  await owner`insert into role_permission (id, store_id, role_id, permission) values
    (gen_random_uuid(), ${storeId}, ${limited?.id}, 'products.read'), (gen_random_uuid(), ${storeId}, ${limited?.id}, 'customers.read'),
    (gen_random_uuid(), ${storeId}, ${limited?.id}, 'orders.read'), (gen_random_uuid(), ${storeId}, ${limited?.id}, 'orders.write'),
    (gen_random_uuid(), ${storeId}, ${limited?.id}, 'not.a_permission')`
  await owner`insert into role_approval (id, store_id, role_id, permission) values (gen_random_uuid(), ${storeId}, ${limited?.id}, 'orders.write')`
  cleanup.push(() => owner`delete from role_permission where role_id = ${limited?.id}`)
  cleanup.push(() => owner`delete from role_approval where role_id = ${limited?.id}`)
  const people: Who[] = [ownerWho]
  for (const r of [...roles.filter((x) => x.slug !== 'owner'), { id: limited?.id, slug: 'parity-limited' }]) {
    const uid = `usr_parity_${r.slug}_${randomBytes(4).toString('hex')}`
    await owner`insert into "user" (id, name, email, email_verified) values (${uid}, ${`Parity ${r.slug}`}, ${`${uid}@parity.test`}, true)`
    await owner`insert into member (id, organization_id, user_id, role) values (${`mem_${uid}`}, ${orgId}, ${uid}, 'member')`
    await owner`insert into store_member (id, store_id, user_id, role_id) values (gen_random_uuid(), ${storeId}, ${uid}, ${r.id})`
    cleanup.push(() => owner`delete from "user" where id = ${uid}`)
    cleanup.push(() => owner`delete from member where user_id = ${uid}`)
    cleanup.push(() => owner`delete from store_member where user_id = ${uid}`)
    people.push(await sessionFor(uid, orgId, r.slug as string))
  }
  // Someone signed in with no store picked, and no session at all.
  const noOrg = await sessionFor(own?.user_id as string, orgId, 'no-store')
  await owner`update session set active_organization_id = null where token = ${decodeURIComponent((noOrg.headers.get('cookie') ?? '').split('=')[1] ?? '').split('.')[0]}`
  const anon: Who = { label: 'anonymous', headers: new Headers() }
  const forged: Who = {
    label: 'bad-signature',
    headers: new Headers({ cookie: 'better-auth.session_token=abc.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA%3D' }),
  }
  // The phone app: a mobile session whose access token is fresh.
  const access = `kmm_at_${randomBytes(32).toString('base64url')}`
  const msId = `ms_parity_${randomBytes(4).toString('hex')}`
  await owner`insert into mobile_session (id, user_id, active_organization_id, access_token_hash, access_expires_at, expires_at, created_at, last_used_at, reauthenticated_at)
    values (${msId}, ${own?.user_id}, ${orgId}, ${createHash('sha256').update(access).digest('hex')}, now() + interval '10 minutes', now() + interval '60 days', now(), now(), now())`
  cleanup.push(() => owner`delete from mobile_session where id = ${msId}`)
  const phone: Who = { label: 'phone-app', headers: new Headers({ authorization: `Bearer ${access}` }) }

  const [anOrder] = await owner`select id from "order" where store_id = ${storeId} and status <> 'draft' order by placed_at desc limit 1`
  const [aCollection] = await owner`select id from collection where store_id = ${storeId} limit 1`
  const [aProduct] = await owner`select id from product where store_id = ${storeId} limit 1`

  const listInputs: [string, unknown][] = (sharedListInputs = [
    ['default', {}],
    ['page 2 of 10', { page: 2, perPage: 10 }],
    ['unpaid tab', { view: 'unpaid' }],
    ['unfulfilled tab', { view: 'unfulfilled' }],
    ['archived tab', { view: 'archived' }],
    ['cancelled tab', { view: 'cancelled' }],
    ['completed tab', { view: 'completed' }],
    ['pending upi tab', { view: 'pending_upi' }],
    ['balance due tab', { view: 'balance_due' }],
    ['not finished tab', { view: 'payment_not_finished' }],
    ['search name', { search: 'a' }],
    ['search number', { search: '#1001' }],
    ['search phone', { search: '98765 43210' }],
    ['search like chars', { search: '50%_\\' }],
    ['status open', { status: 'open' }],
    ['payment filters', { paymentStatus: ['paid', 'unpaid'], paymentPending: true }],
    ['fulfilment + hold', { fulfillmentStatus: ['unfulfilled', 'delivered'], onHold: false }],
    ['on hold', { onHold: true }],
    ['dates', { placedFrom: '2026-01-01T00:00:00.000Z', placedTo: '2026-12-31T00:00:00Z' }],
    ['cod', { paymentMethod: 'cod' }],
    ['prepaid abroad', { paymentMethod: 'prepaid', destination: 'international' }],
    ['india', { destination: 'india' }],
    ['courier', { courier: 'delhivery' }],
    ['product text', { product: 'pad' }],
    ['tags', { tags: ['vip', 'test'] }],
    ['channels', { channels: ['direct', 'untracked', 'paid_search'] }],
    ['totals', { totalMinPaise: 100, totalMaxPaise: 50_000_00 }],
    ['discount codes', { discountCodes: ['welcome10'] }],
    ['returns', { returnStatus: ['none', 'requested', 'done'] }],
    ['collections', { collectionIds: [aCollection?.id ?? '01a291d0-7db4-7741-8351-91fff6736828'] }],
    ['products', { productIds: [aProduct?.id ?? '01a291d0-7db4-7741-8351-91fff6736828'] }],
    ['not products', { productIds: [aProduct?.id ?? '01a291d0-7db4-7741-8351-91fff6736828'], excludeProducts: true }],
    ['bad input (falls back)', { perPage: 1000 }],
  ])

  // PARITY_ONLY=dashboard,orderGet: just those sections (quicker while porting).
  const only = (process.env.PARITY_ONLY ?? '').split(',').filter(Boolean)
  const want = (k: string) => only.length === 0 || only.includes(k)
  if (want('dashboard')) await dashboardChecks(ownerWho, [...people.slice(1), phone, anon], storeId)
  if (only.length) {
    for (const k of only) if (extraSections[k]) await extraSections[k](ownerWho, storeId, people)
    return report()
  }
  // Reads, as the owner and via the phone app.
  const reads: [string, unknown][] = [
    ['orders.stats', undefined],
    ['orders.tabCounts', undefined],
    ['orders.tiles', undefined],
    ['orders.toShipCount', undefined],
    ['orders.couriers', undefined],
    ['orders.facets', undefined],
    ['orders.linePeek', { id: anOrder?.id }],
    ['orders.linePeek', { id: '01a291d0-7db4-7741-8351-91fff6736828' }],
    ['products.stats', undefined],
    ['products.facets', undefined],
    ['customers.stats', undefined],
    ['customers.tags', undefined],
    ['inventory.locations', undefined],
    ['dashboard.tiles', undefined],
    ['dashboard.todos', undefined],
    ['dashboard.summaryExtras', undefined],
  ]
  // Facet fixtures: names that sort differently byte-wise and by ICU, accents, case, digits,
  // blank and padded option names. Removed at the end.
  const fx = [
    ['zebra', 'Mouse pad', ['Zed', 'alpha', 'Éclair']],
    ['Apple', 'mouse', ['éclair', 'eclair', '10']],
    ['apple', '', ['2', 'B', 'a']],
    ['Éclair', null, []],
    ['10 Ten', 'Keyboard', ['_x', '-y']],
  ] as const
  const fxIds: string[] = []
  for (const [i, [vendor, type, tags]] of fx.entries()) {
    const [p] = await owner`insert into product (id, store_id, handle, title, vendor, product_type, tags)
      values (gen_random_uuid(), ${storeId}, ${`parity-facet-${i}-${randomBytes(3).toString('hex')}`}, ${`Parity facet ${i}`}, ${vendor}, ${type}, ${tags as unknown as string[]}) returning id`
    fxIds.push(p?.id as string)
    const names = ['  Colour ', 'colour', ' ', 'Size'][i % 4] as string
    const [o] = await owner`insert into product_option (id, store_id, product_id, name) values (gen_random_uuid(), ${storeId}, ${p?.id}, ${names}) returning id`
    for (const [j, v] of [' Red', 'red', 'RED ', '', `V${i}`].entries())
      await owner`insert into product_option_value (id, store_id, option_id, value, position) values (gen_random_uuid(), ${storeId}, ${o?.id}, ${v}, ${j})`
  }
  // One cleanup, children first.
  cleanup.push(async () => {
    await owner`delete from variant_component where variant_id in (select id from variant where product_id = any(${fxIds}))`
    await owner`delete from variant_option_value where variant_id in (select id from variant where product_id = any(${fxIds}))`
    // New variants get stock rows from a trigger.
    await owner`delete from inventory_level where variant_id in (select id from variant where product_id = any(${fxIds}))`
    await owner`delete from variant where product_id = any(${fxIds})`
    await owner`delete from product_option_value where option_id in (select id from product_option where product_id = any(${fxIds}))`
    await owner`delete from product_option where product_id = any(${fxIds})`
    await owner`delete from product where id = any(${fxIds})`
  })
  // Variants on the first two: a bundle made from a real variant and from the other fixture, a
  // deleted component, a pre-order override, option links (products.get).
  const [realVariant] = await owner`select id from variant where store_id = ${storeId} and product_id <> all(${fxIds}) limit 1`
  const vIds: string[] = []
  for (const [k, [pid, title, over]] of ([
    [fxIds[0], 'Default Title', { enabled: false, limit: 3 }],
    [fxIds[0], ' Red / XL', { limit: null }],
    [fxIds[1], 'default', null],
  ] as const).entries()) {
    const [v] = await owner`insert into variant (id, store_id, product_id, title, price_paise, position, preorder_override)
      values (gen_random_uuid(), ${storeId}, ${pid}, ${title}, ${1000 * (k + 1)}, ${k}, ${over === null ? null : owner.json(over)}) returning id`
    vIds.push(v?.id as string)
  }
  const optVals = await owner`select v.id from product_option_value v join product_option o on o.id = v.option_id where o.product_id = ${fxIds[0]} order by v.position`
  await owner`insert into variant_option_value (id, store_id, variant_id, option_value_id) values
    (gen_random_uuid(), ${storeId}, ${vIds[1]}, ${optVals[4]?.id}), (gen_random_uuid(), ${storeId}, ${vIds[0]}, ${optVals[0]?.id})`
  await owner`insert into variant_component (id, store_id, variant_id, component_variant_id, quantity) values
    (gen_random_uuid(), ${storeId}, ${vIds[0]}, ${realVariant?.id}, 2), (gen_random_uuid(), ${storeId}, ${vIds[0]}, ${vIds[2]}, 1),
    (gen_random_uuid(), ${storeId}, ${vIds[1]}, null, 3)`
  for (const [p, input] of reads) await compare(`${p} ${JSON.stringify(input) ?? ''} [owner]`, p, input, ownerWho)
  for (const [label, input] of listInputs) {
    await compare(`orders.list ${label}`, 'orders.list', input, ownerWho)
    await compare(`orders.listPage ${label}`, 'orders.listPage', input, ownerWho)
    await compare(`orders.ids ${label}`, 'orders.ids', input, ownerWho)
  }
  const productInputs: [string, unknown][] = [
    ['default', {}],
    ['page 2 of 10', { page: 2, perPage: 10 }],
    ['empty search', { search: '  ' }],
    ['search', { search: 'pad' }],
    ['status', { status: 'active' }],
    ['vendor + type', { vendor: 'Wooting', productType: 'Keyboard' }],
    ['tag', { tag: 'new' }],
    ['many', { vendors: ['Wooting', ''], productTypes: ['Mouse'], tags: ['a', 'b'] }],
    ['collections', { collectionIds: [aCollection?.id ?? '01a291d0-7db4-7741-8351-91fff6736828'] }],
    ['price', { priceMinPaise: 1000, priceMaxPaise: 900000 }],
    ['price min only', { priceMinPaise: 500000 }],
    ['created', { createdFrom: '2026-01-01T00:00:00Z', createdTo: '2026-12-31T00:00:00.000Z' }],
    ['ids', { ids: [aProduct?.id ?? '01a291d0-7db4-7741-8351-91fff6736828'] }],
    ['ids empty', { ids: [] }],
    ['stock in', { stock: 'in' }],
    ['stock low', { stock: 'low' }],
    ['stock out', { stock: 'out' }],
    ['missing weight', { missing: 'weight' }],
    ['missing box', { missing: 'box' }],
    ['missing image', { missing: 'image' }],
    ['missing price', { missing: 'price' }],
    ['bad input (falls back)', { status: 'gone' }],
  ]
  for (const [label, input] of productInputs)
    await compare(`products.list ${label}`, 'products.list', input, ownerWho)
  await compare('orders.list empty search', 'orders.list', { search: '' }, ownerWho)
  await compare('orders.list [phone-app]', 'orders.list', {}, phone)
  await compare('orders.stats [phone-app]', 'orders.stats', undefined, phone)

  // Allowed / denied per role, and the no-session cases.
  const guardPaths = ['orders.list', 'orders.tiles', 'products.stats', 'products.list', 'customers.stats', 'customers.tags', 'inventory.locations', 'dashboard.tiles', 'dashboard.todos', 'customers.list', 'products.facets']
  for (const who of [...people.slice(1), noOrg, anon, forged])
    for (const p of guardPaths) await compare(`${p} [${who.label}]`, p, p.endsWith('.list') ? {} : undefined, who)

  const custIds = await customerChecks(ownerWho, storeId)
  if (!process.env.PARITY_SKIP_WRITES) await editChecks(ownerWho, people.find((p) => p.label === 'parity-limited') as Who, storeId, custIds, fxIds)
  await batchChecks(ownerWho, anon, anOrder?.id as string)
  await hookChecks(ownerWho, phone, anOrder?.id as string)

  // The local working DB gets reads only (PARITY_SKIP_WRITES=1); writes run on the copy.
  if (!process.env.PARITY_SKIP_WRITES) await writes(ownerWho, people.find((p) => p.label === 'parity-limited') as Who, storeId)

  if (process.env.PARITY_LOAD) await load(Number(process.env.PARITY_LOAD), ownerWho)
  for (const k of Object.keys(extraSections)) await extraSections[k]?.(ownerWho, storeId, people)
  report()
}

/** Sections added after the first runs (orders.get, ...), keyed for PARITY_ONLY. */
const extraSections: Record<string, (who: Who, storeId: string, people: Who[]) => Promise<void>> = {}
Object.assign(extraSections, (await import('./parity_b')).sectionsB({ owner, cleanup, compare, redis }))

function report() {
  const failed = results.filter((r) => !r.ok)
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  ${r.ok ? '' : r.note}`)
  console.log(`\n${results.length - failed.length}/${results.length} match`)
  process.exitCode = failed.length ? 1 : 0
}

/** Fixture customers with every kind of stored phone, then customers.list / get compared. */
async function customerChecks(who: Who, storeId: string) {
  const secret = process.env.SETTINGS_SECRET as string
  const prev = process.env.SETTINGS_SECRET_PREVIOUS as string
  const v2 = encryptCustomerPhone('+91 98765 43210', secret)
  const old = encryptCustomerPhone('9811122233', prev)
  const v1 = encryptSecret('9000000001', secret).replace(/^v2\.[0-9a-f]{8}\./, 'v1.')
  const wrong = encryptCustomerPhone('9000000002', 'some-other-key')
  const rows: [string, string | null, string | null, string, string | null][] = [
    ['Parity Asha', v2.cipher, v2.index, 'MH', '27AAAAA0000A1Z5'],
    ['Parity Old Key', old.cipher, old.index, 'DL', null],
    ['parity v1', v1, null, 'mh', null],
    ['Parity Wrong', wrong.cipher, wrong.index, 'KA', ' '],
    ['Parity Plain', '98100 00000', null, 'TN', null],
    ['Parity None', null, null, 'GJ', null],
  ]
  const ids: string[] = []
  for (const [i, [name, phone, index, state, gstin]] of rows.entries()) {
    const [r] = await owner`insert into customer (id, store_id, name, email, phone, phone_index, default_address, tags, gstin, accepts_sms, created_at)
      values (gen_random_uuid(), ${storeId}, ${name}, ${`p${i}@parity.test`}, ${phone}, ${index},
        ${owner.json(i === 5 ? { city: `City ${i}`, stateCode: state, phone: '98765 43210' } : { city: `City ${i}`, stateCode: state })}, ${['parity-cust', i % 2 ? 'odd' : 'even']}, ${gstin}, ${i % 2 === 0},
        now() - ${`${i} days`}::interval) returning id`
    ids.push(r?.id as string)
  }
  cleanup.push(() => owner`delete from customer where id = any(${ids})`)
  const cases: [string, unknown][] = [
    ['default', {}],
    ['page 2 of 5', { page: 2, perPage: 5 }],
    ['fixtures', { tag: 'parity-cust' }],
    ['ids', { ids }],
    ['ids empty', { ids: [] }],
    ['search name', { search: 'parity' }],
    ['search phone digits', { search: '98765-43210' }],
    ['search phone full (match)', { search: '+91-98765-43210' }],
    ['search phone old key (no match)', { search: '9811122233' }],
    ['search short digits', { search: '987' }],
    ['search like chars', { search: '%_' }],
    ['segment new', { segment: 'new' }],
    ['segment returning', { segment: 'returning' }],
    ['segment subscribed', { segment: 'subscribed' }],
    ['state', { stateCode: 'mh' }],
    ['states', { stateCodes: ['MH', 'dl'] }],
    ['tags any', { tags: ['odd', 'vip'] }],
    ['business', { business: true }],
    ['not business', { business: false, tag: 'parity-cust' }],
    ['spent range', { minSpentPaise: 0, maxSpentPaise: 100000000 }],
    ['orders range', { minOrders: 1, maxOrders: 50 }],
    ['marketing + sms + whatsapp', { acceptsMarketing: false, acceptsSms: true, acceptsWhatsapp: false }],
    ['created', { createdFrom: '2026-01-01T00:00:00Z', createdTo: '2027-12-31T00:00:00.000Z' }],
    ['last order', { lastOrderFrom: '2026-01-01T00:00:00Z', lastOrderTo: '2027-01-01T00:00:00Z' }],
    ['sort name', { sort: 'name' }],
    ['sort orders', { sort: 'orders' }],
    ['sort spent', { sort: 'spent' }],
    ['bad input (falls back)', { stateCode: 'MAH' }],
    ['bad input huge spend (falls back)', { minSpentPaise: 1.5 }],
  ]
  for (const [label, input] of cases) await compare(`customers.list ${label}`, 'customers.list', input, who)
  // The phones really were decrypted (not both sides null): v2, previous key, v1, wrong key, plain.
  const seen = await rsCall('customers.list', { ids, sort: 'name' }, who)
  const phones = Object.fromEntries(
    ((seen as { body?: { json?: { items?: { name: string; phone: string | null }[] } } }).body?.json?.items ?? []).map(
      (c) => [c.name, c.phone],
    ),
  )
  const want = { 'Parity Asha': '+91 98765 43210', 'Parity Old Key': '9811122233', 'parity v1': '9000000001', 'Parity Wrong': null, 'Parity Plain': '98100 00000', 'Parity None': null }
  const d = firstDiff(canon(want), canon(phones))
  results.push({ name: 'customers.list phones decrypted (v2, previous key, v1, wrong key, plain)', ok: !d, note: d ?? '' })
  // customers.get: every customer of the store (fixtures included), and an unknown id.
  const all = await owner`select id from customer where store_id = ${storeId} order by created_at`
  const prods = await owner`select id from product where store_id = ${storeId} order by created_at`
  for (const p of prods) await compare(`products.get ${String(p.id).slice(0, 8)}`, 'products.get', { id: p.id }, who)
  await compare('products.get unknown', 'products.get', { id: '01a291d0-7db4-7741-8351-91fff6736828' }, who)
  for (const c of all) await compare(`customers.get ${String(c.id).slice(0, 8)}`, 'customers.get', { id: c.id }, who)
  await compare('customers.get unknown', 'customers.get', { id: '01a291d0-7db4-7741-8351-91fff6736828' }, who)
  await compare('customers.get bad id (falls back)', 'customers.get', { id: 'nope' }, who)
  const none = await rsCall('customers.get', { id: ids[5] }, who)
  const sug = (none as { body?: { json?: { phoneSuggestion?: { takenBy?: string } } } }).body?.json?.phoneSuggestion
  results.push({ name: 'customers.get phone suggestion taken by the v2 customer', ok: sug?.takenBy === ids[0], note: JSON.stringify(sug) })
  return ids
}

/**
 * customers.update / products.update: the same call through TS then Rust on the same row, the
 * row put back in between; output, the row, the outbox events and the activity row compared
 * (`updated_at` is the call's own clock, so it is masked).
 */
async function editChecks(who: Who, limited: Who, storeId: string, custIds: string[], prodIds: string[]) {
  const snapshot = async (table: string, id: string) => (await owner`select row_to_json(t) as j from ${owner(table)} t where id = ${id}`)[0]?.j
  const restore = async (table: string, id: string, j: Record<string, unknown> | undefined) => {
    if (!j) return
    const cols = Object.keys(j).filter((k) => k !== 'id')
    await owner.unsafe(
      `update "${table}" t set (${cols.map((c) => `"${c}"`).join(', ')}) = (select ${cols.map((c) => `r."${c}"`).join(', ')} from json_populate_record(null::"${table}", $1::json) r) where t.id = $2`,
      [j as never, id],
    )
  }
  const effects = async (since: Date) => ({
    outbox: await owner`select type, payload from outbox_event where store_id = ${storeId} and created_at >= ${since} order by type`,
    activity: await owner`select actor_user_id, actor_name, actor_email, source, action, area, resource_type, resource_id, summary, changes, ip, user_agent
      from store_activity where store_id = ${storeId} and created_at >= ${since} and user_agent = 'api-rs-parity/1.0' order by created_at`,
  })
  const clear = async (since: Date) => {
    await owner`delete from outbox_event where store_id = ${storeId} and created_at >= ${since}`
    await owner`delete from store_activity where store_id = ${storeId} and created_at >= ${since} and user_agent = 'api-rs-parity/1.0'`
  }
  const mask = (b: unknown) => {
    const j = (b as { json?: Record<string, unknown> | null } | undefined)?.json
    return j && typeof j === 'object' ? { ...(b as object), json: { ...j, updatedAt: '<now>' } } : b
  }
  const maskRow = (r: Record<string, unknown> | undefined) => (r ? { ...r, updated_at: '<now>', phone: r.phone && String(r.phone).startsWith('v2.') ? '<cipher>' : r.phone } : r)
  async function one(name: string, path: string, table: string, id: string, input: unknown, expectFallback = false) {
    const before = await snapshot(table, id)
    if (expectFallback) {
      // Rust only: TS would write history that cannot be removed (the privacy audit trail is
      // append-only), and a fallback means TS answers anyway.
      const since0 = new Date(Date.now() - 1000)
      const r0 = await rsCall(path, input, who)
      const after = await snapshot(table, id)
      const fx = await effects(since0)
      await restore(table, id, before)
      await clear(since0)
      const same = JSON.stringify(after) === JSON.stringify(before) && fx.outbox.length === 0 && fx.activity.length === 0
      results.push({ name: `${name} (falls back, nothing written)`, ok: 'fallback' in r0 && same, note: JSON.stringify(r0).slice(0, 200) })
      return
    }
    let since = new Date(Date.now() - 1000)
    const t = await tsCall(path, input, who)
    const tRow = await snapshot(table, id)
    const tFx = await effects(since)
    await restore(table, id, before)
    await clear(since)
    since = new Date(Date.now() - 1000)
    const r = await rsCall(path, input, who)
    const rRow = await snapshot(table, id)
    const rFx = await effects(since)
    await restore(table, id, before)
    await clear(since)
    if ('fallback' in r) {
      const same = JSON.stringify(rRow) === JSON.stringify(before) && rFx.outbox.length === 0 && rFx.activity.length === 0
      results.push({ name: `${name} (falls back)`, ok: expectFallback && same, note: `rust fell back: ${r.fallback}; ts ${t.status}; nothing written: ${same}` })
      return
    }
    if (expectFallback) {
      results.push({ name, ok: false, note: `expected a fallback, rust answered ${r.status}` })
      return
    }
    pushWrite(`${name} output`, mask(t.body), mask(r.body))
    pushWrite(`${name} row`, maskRow(tRow), maskRow(rRow))
    pushWrite(`${name} outbox events`, tFx.outbox, rFx.outbox)
    pushWrite(`${name} activity row`, tFx.activity, rFx.activity)
  }
  const [c0, c1, c2] = custIds
  await one('customers.update name, note, tags, business name', 'customers.update', 'customer', c0 as string, { id: c0, name: '  Asha K ', note: ' VIP ', tags: ['parity-cust', ' New '], businessName: '' })
  await one('customers.update email, clear phone + gstin', 'customers.update', 'customer', c1 as string, { id: c1, email: 'Parity.New@Parity.Test', phone: null, gstin: '  ', businessName: ' Asha Traders ' })
  await one('customers.update same tags (no tags event)', 'customers.update', 'customer', c2 as string, { id: c2, tags: ['PARITY-CUST', 'even'], name: null })
  await one('customers.update unknown customer', 'customers.update', 'customer', '01a291d0-7db4-7741-8351-91fff6736828', { id: '01a291d0-7db4-7741-8351-91fff6736828', note: 'x' })
  // Consent, a real GSTIN, handle changes and the automatic-collection re-sync write rows that
  // cannot be put back here (the privacy trail is append-only): write_parity.ts checks them on
  // two throwaway copies. A GSTIN that fails the check writes nothing, so it stays here.
  await one('customers.update taken email', 'customers.update', 'customer', c0 as string, { id: c0, email: 'p1@parity.test' }, true)
  await one('customers.update gstin shape refused', 'customers.update', 'customer', c0 as string, { id: c0, gstin: 'ABC123' })
  await one('customers.update gstin state refused', 'customers.update', 'customer', c0 as string, { id: c0, gstin: '25AAAAA0000A1Z5' })
  await one('customers.update new phone', 'customers.update', 'customer', c0 as string, { id: c0, phone: '98765 00000' }, true)
  await one('customers.update bad email', 'customers.update', 'customer', c0 as string, { id: c0, email: 'not-an-email' }, true)
  const [p0, p1] = prodIds
  const [h1] = await owner`select handle from product where id = ${p1}`
  await one('products.update status to active (published)', 'products.update', 'product', p1 as string, { id: p1, status: 'active' })
  await one('products.update serials, same handle', 'products.update', 'product', p1 as string, { id: p1, trackSerials: true, handle: ` ${h1?.handle} ` })
  await one('products.update archive', 'products.update', 'product', p0 as string, { id: p0, status: 'archived' })
  await one('products.update unknown product', 'products.update', 'product', '01a291d0-7db4-7741-8351-91fff6736828', { id: '01a291d0-7db4-7741-8351-91fff6736828', status: 'draft' })
  await one('products.update bad handle', 'products.update', 'product', p0 as string, { id: p0, handle: 'Bad Handle' }, true)
  // With no automatic collections the name, vendor and type edits are Rust's too.
  const autos = await owner`select id from collection where store_id = ${storeId} and kind = 'automatic'`
  const autoIds = autos.map((a) => a.id as string)
  await owner`update collection set kind = 'manual' where id = any(${autoIds})`
  try {
    await one('products.update title, vendor, type (no automatic collections)', 'products.update', 'product', p0 as string, { id: p0, title: '  Parity renamed ', vendor: null, productType: ' Pads ' })
  } finally {
    await owner`update collection set kind = 'automatic' where id = any(${autoIds})`
  }
  // The limited role ticks orders.write only: customers.update needs customers.write it lacks.
  const denied = await rsCall('customers.update', { id: c0, note: 'x' }, limited)
  const deniedTs = await tsCall('customers.update', { id: c0, note: 'x' }, limited)
  pushWrite('customers.update [parity-limited] refused like TS', deniedTs.body, 'fallback' in denied ? denied : denied.body)
}

type BatchItem = { index: number; status?: number; headers?: Record<string, string>; body: unknown }

/** The same batch through TS's RPCHandler + BatchHandlerPlugin and api-rs's `__batch__`. */
async function batchSides(items: { path: string; input?: unknown; get?: boolean }[], who: Who, mode: 'buffered' | 'streaming') {
  const body = items.map((it) => {
    const url = `http://admin.test/api/rpc/${it.path.replaceAll('.', '/')}`
    const payload = it.input === undefined ? {} : { json: it.input, meta: [] }
    return it.get
      ? { method: 'GET', url: `${url}?data=${encodeURIComponent(JSON.stringify(payload))}` }
      : { url, body: payload }
  })
  const headers = { ...Object.fromEntries(who.headers), 'content-type': 'application/json', 'x-orpc-batch': mode }
  const handler = new RPCHandler(appRouter, { plugins: [new BatchHandlerPlugin()] })
  const req = new Request('http://admin.test/api/rpc/__batch__', { method: 'POST', headers, body: JSON.stringify(body) })
  const { response } = await handler.handle(req, {
    prefix: '/api/rpc',
    context: { db, auth, headers: who.headers, visitors, notifications: { add: async () => undefined } },
  })
  const res = await fetch(`${RS}/api/rpc/__batch__`, { method: 'POST', headers, body: JSON.stringify(body) })
  const read = async (r: Response): Promise<{ status: number; type: string; items: BatchItem[] }> => {
    const type = r.headers.get('content-type') ?? ''
    const text = await r.text()
    const list: BatchItem[] = type.startsWith('text/event-stream')
      ? text
          .split('\n\n')
          .filter((b) => b.includes('event: message'))
          .map((b) => JSON.parse(b.split('\n').find((l) => l.startsWith('data: '))?.slice(6) ?? 'null'))
      : JSON.parse(text)
    return { status: r.status, type: type.split(';')[0] ?? '', items: list.sort((a, b) => a.index - b.index) }
  }
  return { ts: await read(response as Response), rs: await read(res) }
}

async function batchChecks(who: Who, anon: Who, orderId: string) {
  const ported = [
    { path: 'orders.tiles' },
    { path: 'orders.list', input: { page: 1, perPage: 5 } },
    { path: 'products.stats' },
    { path: 'orders.linePeek', input: { id: orderId } },
    { path: 'customers.tags', get: true },
  ]
  for (const mode of ['buffered', 'streaming'] as const) {
    for (const [label, items, as] of [
      ['ported reads', ported, who],
      ['ported reads anonymous', ported, anon],
    ] as const) {
      const { ts, rs } = await batchSides(items, as, mode)
      const strip = (x: { items: BatchItem[] }) => x.items.map(({ headers: _h, ...rest }) => ({ ...rest, body: normMeta(rest.body) }))
      const d =
        ts.status !== rs.status || ts.type !== rs.type
          ? `outer ts=${ts.status} ${ts.type} rs=${rs.status} ${rs.type}`
          : firstDiff(canon(strip(ts)), canon(strip(rs)))
      results.push({ name: `batch ${mode}: ${label} (${items.length})`, ok: !d, note: d ?? '' })
    }
    // A mixed batch: api-rs answers the ported items and marks the others as fallbacks.
    const mixed = [{ path: 'orders.tiles' }, { path: 'automations.templates' }, { path: 'orders.list', input: { perPage: 1000 } }]
    const { ts, rs } = await batchSides(mixed, who, mode)
    const fb = rs.items.map((i) => i.headers?.['x-api-rs'] === 'fallback')
    const same = firstDiff(canon(normMeta(ts.items[0]?.body)), canon(normMeta(rs.items[0]?.body)))
    results.push({
      name: `batch ${mode}: mixed (ported + unported + refused input)`,
      ok: !same && JSON.stringify(fb) === '[false,true,true]' && rs.items.every((i) => i.status !== undefined),
      note: `${same ?? ''} fallbacks=${JSON.stringify(fb)}`,
    })
  }
}

/**
 * End to end through the admin's own pieces (without Next): the route's RPCHandler with
 * BatchHandlerPlugin, once plain (all TS) and once with the api-rs interceptor turned on for
 * every ported path; the same batches must give the same answers, and the ported items must
 * really have come from Rust. Then the server-side call() wrapper against the in-process call.
 */
async function hookChecks(who: Who, phone: Who, orderId: string) {
  const ported = (await (await fetch(`${RS}/api/rpc-ported`)).json()) as string[]
  const reads = ported.filter((p) => !['orders.addNote', 'orders.setTags'].includes(p))
  const env = apiRsEnv({ API_RS_URL: RS, API_RS_PATHS: reads.join(',') })
  const context = (h: Headers) => ({ db, auth, headers: h, notifications: { add: async () => undefined } })
  const plain = new RPCHandler(appRouter, { plugins: [new BatchHandlerPlugin()] })
  const hooked = new RPCHandler(appRouter, { plugins: [new BatchHandlerPlugin()], rootInterceptors: [apiRsInterceptor(env)] })
  const items = [
    { path: 'orders.tiles' },
    { path: 'automations.templates' }, // not ported: TS
    { path: 'orders.list', input: { perPage: 5 } },
    { path: 'customers.list', input: { perPage: 5 } },
    { path: 'orders.list', input: { perPage: 1000 } }, // refused input: Rust falls back
    { path: 'products.facets' },
    { path: 'orders.linePeek', input: { id: orderId } },
    { path: 'dashboard.todos' },
  ]
  for (const [label, as] of [['owner', who], ['phone app', phone]] as const) {
    for (const mode of ['buffered', 'streaming'] as const) {
      const body = JSON.stringify(
        items.map((it) => ({ url: `http://admin.test/api/rpc/${it.path.replaceAll('.', '/')}`, body: it.input === undefined ? {} : { json: it.input } })),
      )
      const headers = { ...Object.fromEntries(as.headers), 'content-type': 'application/json', 'x-orpc-batch': mode }
      const go = async (h: typeof plain) => {
        const { response } = await h.handle(new Request('http://admin.test/api/rpc/__batch__', { method: 'POST', headers, body }), {
          prefix: '/api/rpc',
          context: context(as.headers),
        })
        const text = await (response as Response).text()
        const list: BatchItem[] =
          mode === 'buffered'
            ? JSON.parse(text)
            : text.split('\n\n').filter((b) => b.includes('event: message')).map((b) => JSON.parse(b.split('data: ')[1] ?? 'null'))
        return { status: (response as Response).status, items: list.sort((a, b) => a.index - b.index) }
      }
      const [t, r] = [await go(plain), await go(hooked)]
      const fromRust = r.items.map((i) => i.headers?.['x-api-rs'] === '1')
      const strip = (x: { items: BatchItem[] }) => x.items.map(({ headers: _h, ...rest }) => ({ ...rest, body: normMeta(rest.body) }))
      const d = t.status !== r.status ? `outer ${t.status} vs ${r.status}` : firstDiff(canon(strip(t)), canon(strip(r)))
      const want = JSON.stringify([true, false, true, true, false, true, true, true])
      results.push({
        name: `hook end to end: ${mode} batch of ${items.length} [${label}] same answers, ported ones from Rust`,
        ok: !d && JSON.stringify(fromRust) === want,
        note: `${d ?? ''} fromRust=${JSON.stringify(fromRust)}`,
      })
    }
    // A single (not batched) call through the hook.
    const single = async (h: typeof plain) => {
      const { response } = await h.handle(
        new Request('http://admin.test/api/rpc/customers/list', {
          method: 'POST',
          headers: { ...Object.fromEntries(as.headers), 'content-type': 'application/json' },
          body: JSON.stringify({ json: { perPage: 3 } }),
        }),
        { prefix: '/api/rpc', context: context(as.headers) },
      )
      return { status: (response as Response).status, rust: (response as Response).headers.get('x-api-rs'), body: await (response as Response).json() }
    }
    const [t, r] = [await single(plain), await single(hooked)]
    const d = firstDiff(canon(normMeta(t.body)), canon(normMeta(r.body)))
    results.push({ name: `hook end to end: single call [${label}]`, ok: !d && t.status === r.status && r.rust === '1', note: `${d ?? ''} x-api-rs=${r.rust}` })
  }
  // Server-side call(): api-rs answer deserialised (Dates back as Date) equals the in-process call.
  for (const [path, input] of [['orders.list', { perPage: 5 }], ['customers.get', { id: (await owner`select id from customer limit 1`)[0]?.id }], ['products.facets', undefined], ['orders.tiles', undefined]] as const) {
    const proc = procedureAt(appRouter, path) as object
    const viaRs = await callViaApiRs(appRouter, proc, input, who.headers, env)
    const inProc = await call(proc, input, { context: context(who.headers), path: path.split('.') } as never)
    const d = firstDiff(canon(ser(inProc)), canon(ser(viaRs?.output)))
    results.push({ name: `server call() via api-rs: ${path}`, ok: viaRs !== undefined && !d, note: d ?? (viaRs ? '' : 'fell back') })
  }
}

const normMeta = (b: unknown) =>
  b && typeof b === 'object' && 'meta' in b ? { ...(b as object), meta: sortMeta((b as { meta: unknown }).meta) } : b

/** PARITY_LOAD=n: n calls of a few reads, 10 at a time, TS `call()` in-process vs api-rs over HTTP. */
async function load(n: number, who: Who) {
  for (const [path, input] of [
    ['orders.list', {}],
    ['orders.tiles', undefined],
    ['products.list', {}],
  ] as const) {
    for (const side of ['ts', 'rs'] as const) {
      const run = side === 'ts' ? tsCall : rsCall
      const started = performance.now()
      for (let i = 0; i < n; i += 10)
        await Promise.all(Array.from({ length: Math.min(10, n - i) }, () => run(path, input, who)))
      const secs = (performance.now() - started) / 1000
      console.log(`load ${path} ${side}: ${n} calls in ${secs.toFixed(2)} s = ${(n / secs).toFixed(0)} calls/s`)
    }
  }
}

/** `orders.addNote` and `orders.setTags`, TS then Rust on the same order, rows compared. */
async function writes(who: Who, limited: Who, storeId: string) {
  const [o] = await owner`select id, tags, updated_at::text as at from "order" where store_id = ${storeId} and status <> 'draft' order by placed_at desc limit 1`
  const orderId = o?.id as string
  const tags = o?.tags as string[]
  /* setTags bumps updated_at through the touch trigger: put the exact old value back. */
  cleanup.push(() =>
    owner.begin(async (q) => {
      await q`set local session_replication_role = replica`
      await q`update "order" set updated_at = (${o?.at as string}::text)::timestamptz where id = ${orderId}`
    }),
  )
  const activity = async (since: Date) =>
    owner`select actor_user_id, actor_name, actor_email, source, action, area, resource_type, resource_id, summary, changes, ip, user_agent
          from store_activity where store_id = ${storeId} and created_at >= ${since} order by created_at`
  const dropActivity = (since: Date) =>
    owner`delete from store_activity where store_id = ${storeId} and created_at >= ${since} and user_agent = 'api-rs-parity/1.0'`

  // setTags
  const input = { id: orderId, tags: ['  parity-a ', 'b'] }
  // `updated_at` is set by a trigger at write time, so it differs between the two runs.
  const strip = (b: unknown) => {
    const j = (b as { json?: Record<string, unknown> } | undefined)?.json
    return j ? { ...(b as object), json: { ...j, updatedAt: '<trigger time>' } } : b
  }
  let since = new Date(Date.now() - 1000)
  const t = await tsCall('orders.setTags', input, who)
  const tRows = await owner`select tags from "order" where id = ${orderId}`
  const tAct = await activity(since)
  await owner`update "order" set tags = ${tags} where id = ${orderId}`
  await dropActivity(since)
  since = new Date(Date.now() - 1000)
  const r = await rsCall('orders.setTags', input, who)
  const rRows = await owner`select tags from "order" where id = ${orderId}`
  const rAct = await activity(since)
  await owner`update "order" set tags = ${tags} where id = ${orderId}`
  await dropActivity(since)
  pushWrite('orders.setTags output', strip(t.body), 'fallback' in r ? r : strip(r.body))
  pushWrite('orders.setTags order row', tRows, rRows)
  if (process.env.PARITY_DEBUG) console.log(JSON.stringify({ tAct, rAct }, null, 1))
  pushWrite('orders.setTags activity row', tAct, rAct)

  // addNote
  const noteInput = { orderId, body: '  Parity note: call a@b.com ' }
  const notes = async (s: Date) =>
    owner`select order_id, body, author from order_note where order_id = ${orderId} and created_at >= ${s}`
  since = new Date(Date.now() - 1000)
  const tn = await tsCall('orders.addNote', noteInput, who)
  const tNotes = await notes(since)
  const tNAct = await activity(since)
  await owner`delete from order_note where order_id = ${orderId} and created_at >= ${since}`
  await dropActivity(since)
  since = new Date(Date.now() - 1000)
  const rn = await rsCall('orders.addNote', noteInput, who)
  const rNotes = await notes(since)
  const rNAct = await activity(since)
  await owner`delete from order_note where order_id = ${orderId} and created_at >= ${since}`
  await dropActivity(since)
  const noVolatile = (b: { json?: Record<string, unknown> } | undefined) =>
    b?.json ? { ...b, json: { ...b.json, id: '<id>', createdAt: '<at>' } } : b
  pushWrite('orders.addNote output', noVolatile(tn.body as never), 'fallback' in rn ? rn : noVolatile(rn.body))
  pushWrite('orders.addNote note row', tNotes, rNotes)
  pushWrite('orders.addNote activity row', tNAct, rNAct)
  // A missing order: null, and still one activity row.
  await compareWrite('orders.addNote unknown order', { orderId: '01a291d0-7db4-7741-8351-91fff6736828', body: 'x' }, who, storeId)
  // The limited role ticks orders.write for approval: TS queues it, api-rs must fall back.
  const q = await rsCall('orders.setTags', input, limited)
  results.push({
    name: 'orders.setTags [parity-limited, needs approval] falls back',
    ok: 'fallback' in q,
    note: JSON.stringify(q).slice(0, 200),
  })
}

async function compareWrite(name: string, input: unknown, who: Who, storeId: string) {
  let since = new Date(Date.now() - 1000)
  const t = await tsCall('orders.addNote', input, who)
  const tA = await owner`select action, resource_id, summary, changes from store_activity where store_id = ${storeId} and created_at >= ${since}`
  await owner`delete from store_activity where store_id = ${storeId} and created_at >= ${since} and user_agent = 'api-rs-parity/1.0'`
  since = new Date(Date.now() - 1000)
  const r = await rsCall('orders.addNote', input, who)
  const rA = await owner`select action, resource_id, summary, changes from store_activity where store_id = ${storeId} and created_at >= ${since}`
  await owner`delete from store_activity where store_id = ${storeId} and created_at >= ${since} and user_agent = 'api-rs-parity/1.0'`
  pushWrite(`${name} output`, t.body, 'fallback' in r ? r : r.body)
  pushWrite(`${name} activity row`, tA, rA)
}

function pushWrite(name: string, a: unknown, b: unknown) {
  // Meta entries say which paths are dates; their order follows key order, which may differ.
  const norm = (x: unknown) =>
    x && typeof x === 'object' && 'meta' in x ? { ...(x as object), meta: sortMeta((x as { meta: unknown }).meta) } : x
  a = norm(a)
  b = norm(b)
  const plain = (x: unknown) => (x === undefined ? null : JSON.parse(JSON.stringify(x)))
  const d = firstDiff(canon(plain(a)), canon(plain(b)))
  results.push({ name, ok: !d, note: d ?? '' })
}

/**
 * dashboard.summary / charts / analytics with visitor counts. Test keys go only where no key is
 * yet (past minutes of the live window, old days), so the local counts are never changed; each
 * is deleted at the end. One key of the wrong type checks the error path (TS reads it as 0).
 */
async function dashboardChecks(who: Who, others: Who[], storeId: string) {
  const minute = Math.floor(Date.now() / 60_000)
  const made: string[] = []
  cleanup.push(async () => { if (made.length) await redis.del(...made) })
  const day = (d: number) => new Date(Date.now() + 5.5 * 3_600_000 - d * 86_400_000).toISOString().slice(0, 10)
  const put = async (key: string, ids: string[]) => {
    if (await redis.exists(key)) return
    made.push(key)
    await redis.pfadd(key, ...ids)
    await redis.expire(key, 3600)
  }
  for (let m = 2; m < 28; m += 3) await put(`{visitors}:${storeId}:${minute - m}`, Array.from({ length: m }, (_, i) => `apirs-parity-${i}`))
  for (const d of [3, 9, 15, 40, 70, 100, 170])
    await put(`{visitors}:${storeId}:d:${day(d)}`, Array.from({ length: d % 13 + 1 }, (_, i) => `apirs-parity-d${i}`))
  const wrong = `{visitors}:${storeId}:d:${day(50)}`
  if (!(await redis.exists(wrong))) {
    made.push(wrong)
    await redis.set(wrong, 'not-a-hll', 'EX', 3600)
  }
  await compare('dashboard.summary default', 'dashboard.summary', undefined, who)
  for (const r of ['1h', '24h', '7d']) await compare(`dashboard.summary map ${r}`, 'dashboard.summary', { mapRange: r }, who)
  await compare('dashboard.summary bad map (falls back)', 'dashboard.summary', { mapRange: '2d' }, who)
  for (const r of [7, 30, 90]) await compare(`dashboard.charts ${r}`, 'dashboard.charts', { range: r }, who)
  await compare('dashboard.charts default', 'dashboard.charts', {}, who)
  await compare('dashboard.charts bad (falls back)', 'dashboard.charts', { range: 14 }, who)
  const t = day(0)
  for (const [label, input] of [
    ['today', { from: t, to: t }],
    ['yesterday', { from: day(1), to: day(1), compare: 'year' }],
    ['7 days', { from: day(6), to: t }],
    ['30 days none', { from: day(29), to: t, compare: 'none' }],
    ['90 days year', { from: day(89), to: t, compare: 'year' }],
    ['past month', { from: '2026-11-01', to: '2026-11-30' }],
    ['leap day year', { from: '2028-02-29', to: '2028-03-02', compare: 'year' }],
    ['reversed', { from: t, to: day(5) }],
    ['huge', { from: '2020-01-01', to: t }],
    ['bad date (falls back)', { from: '2026-13-01', to: t }],
  ] as [string, unknown][])
    await compare(`dashboard.analytics ${label}`, 'dashboard.analytics', input, who)
  for (const o of others) {
    await compare(`dashboard.summary [${o.label}]`, 'dashboard.summary', undefined, o)
    await compare(`dashboard.charts [${o.label}]`, 'dashboard.charts', { range: 7 }, o)
  }
}

let sharedListInputs: [string, unknown][] = []

/**
 * orders.listPage on its own (PARITY_ONLY=orderListPage): every list filter set, every role and
 * the phone app, then the app actions under changed store settings: no apps installed, couriers
 * switched on (with and without the app installed), a broken shipping blob (TS reads no
 * couriers), gst-invoices and reviews installed. The store row is restored exactly after.
 */
extraSections.orderListPage = async (who, storeId, people) => {
  for (const [label, input] of sharedListInputs) await compare(`orders.listPage ${label}`, 'orders.listPage', input, who)
  await compare('orders.listPage status completed', 'orders.listPage', { status: 'completed' }, who)
  for (const p of people.slice(1)) await compare(`orders.listPage [${p.label}]`, 'orders.listPage', {}, p)
  const [before] = await owner`select apps, shipping from store where id = ${storeId}`
  cleanup.push(async () => {
    await owner`update store set apps = ${before?.apps === null ? null : owner.json(before?.apps)}, shipping = ${before?.shipping === null ? null : owner.json(before?.shipping)} where id = ${storeId}`
  })
  const ship = (before?.shipping ?? {}) as Record<string, unknown>
  const apps = (before?.apps ?? {}) as Record<string, unknown>
  const variants: [string, unknown, unknown][] = [
    ['no apps', { installed: [] }, ship],
    ['couriers on, not installed', { installed: [] }, { ...ship, enabled: ['delhivery', 'shiprocket', 'fake'] }],
    ['couriers on + gst + reviews', { ...apps, installed: ['delhivery', 'gst-invoices', 'reviews'] }, { ...ship, enabled: ['rapidshyp', 'delhivery'] }],
    ['installed, courier off', { ...apps, installed: ['shipway', 'gst-invoices'] }, { ...ship, enabled: [] }],
    ['broken shipping', { ...apps, installed: ['delhivery', 'reviews'] }, { ...ship, enabled: ['delhivery'], routing: { maxParcels: 9 } }],
    ['broken apps', { installed: 'all' }, { ...ship, enabled: ['delhivery'] }],
  ]
  for (const [label, a, sh] of variants) {
    await owner`update store set apps = ${owner.json(a as never)}, shipping = ${owner.json(sh as never)} where id = ${storeId}`
    const t = await tsCall('orders.listPage', { perPage: 1 }, who)
    const groups = ((t.body as { json?: { appActions?: { actions: unknown[] }[] } }).json?.appActions ?? []).map((g) => g.actions.length).join('+') || 'none'
    await compare(`orders.listPage apps: ${label} (TS groups ${groups})`, 'orders.listPage', { perPage: 1 }, who)
    for (const p of people.slice(1)) await compare(`orders.listPage apps: ${label} [${p.label}]`, 'orders.listPage', { perPage: 1 }, p)
  }
}

/**
 * products.getPage (PARITY_ONLY=productGetPage): every product, "Add product" (no id), an unknown
 * id, every role, then shipping boxes (saved, broken settings) and the AI switch (store toggle
 * off). The store row and ai_settings are restored exactly after.
 */
extraSections.productGetPage = async (who, storeId, people) => {
  const all = await owner`select id from product where store_id = ${storeId} order by created_at`
  for (const p of all) await compare(`products.getPage ${p.id.slice(-6)}`, 'products.getPage', { id: p.id }, who)
  await compare('products.getPage add product', 'products.getPage', {}, who)
  await compare('products.getPage unknown', 'products.getPage', { id: storeId }, who)
  await compare('products.getPage bad id (falls back)', 'products.getPage', { id: 'x' }, who)
  for (const p of people.slice(1)) await compare(`products.getPage [${p.label}]`, 'products.getPage', { id: all[0]?.id }, p)
  const [before] = await owner`select shipping from store where id = ${storeId}`
  const [aiBefore] = await owner`select to_jsonb(a) as row from ai_settings a where store_id = ${storeId}`
  cleanup.push(async () => {
    await owner`update store set shipping = ${before?.shipping === null ? null : owner.json(before?.shipping)} where id = ${storeId}`
    await owner`delete from ai_settings where store_id = ${storeId}`
    if (aiBefore) await owner`insert into ai_settings select * from jsonb_populate_record(null::ai_settings, ${owner.json(aiBefore.row)})`
  })
  const ship = (before?.shipping ?? {}) as Record<string, unknown>
  const box = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, lengthCm: 20, widthCm: 15.5, heightCm: 4, weightGrams: 120, ...extra })
  const variants: [string, unknown][] = [
    ['boxes', { ...ship, boxPresets: [box('a', 'Small'), box('b', 'Pad tube', { kind: 'soft_package', isDefault: true, costPaise: 1500, extra: 1 })] }],
    ['broken box', { ...ship, boxPresets: [box('a', '')] }],
  ]
  for (const [label, sh] of variants) {
    await owner`update store set shipping = ${owner.json(sh as never)} where id = ${storeId}`
    await compare(`products.getPage ${label}`, 'products.getPage', {}, who)
    for (const p of people.slice(1)) await compare(`products.getPage ${label} [${p.label}]`, 'products.getPage', {}, p)
  }
  for (const features of [{ productWriter: false }, { productWriter: true, askStore: false }, null]) {
    await owner`delete from ai_settings where store_id = ${storeId}`
    if (features) await owner`insert into ai_settings (id, store_id, features) values (gen_random_uuid(), ${storeId}, ${owner.json(features)})`
    const t = await tsCall('products.getPage', {}, who)
    const ai = (t.body as { json?: { aiWriter?: boolean } }).json?.aiWriter
    await compare(`products.getPage ai ${JSON.stringify(features)} (TS ${ai})`, 'products.getPage', {}, who)
    for (const p of people.slice(1)) await compare(`products.getPage ai ${JSON.stringify(features)} [${p.label}]`, 'products.getPage', {}, p)
  }
}

/**
 * inventory.stats / facets / list (PARITY_ONLY=inventory): every location, every filter and
 * sort, both groupings, paging, every role; then fixtures (a variant with stock in the low
 * band, one out, a recent and a stale stock change, a variant with its own image) removed after.
 */
extraSections.inventory = async (who, storeId, people) => {
  const locs = await owner`select id from location where store_id = ${storeId}`
  const [aCollection] = await owner`select id from collection where store_id = ${storeId} limit 1`
  const [someTag] = await owner`select unnest(tags) as t from product where store_id = ${storeId} limit 1`
  const [someVendor] = await owner`select vendor from product where store_id = ${storeId} and vendor <> '' limit 1`
  const run = async (tag: string) => {
    await compare(`inventory.facets ${tag}`, 'inventory.facets', undefined, who)
    for (const l of locs) {
      const loc = l.id as string
      await compare(`inventory.stats ${tag}`, 'inventory.stats', { locationId: loc }, who)
      const inputs: [string, Record<string, unknown>][] = [
        ['default', {}],
        ['page 2 of 5', { page: 2, perPage: 5 }],
        ['by product', { group: 'product' }],
        ['by product page 2', { group: 'product', page: 2, perPage: 3 }],
        ['by product none', { group: 'product', search: 'zzzz-nothing' }],
        ['search', { search: ' pad ' }],
        ['search like chars', { search: '50%_' }],
        ['stock all', { stock: 'all' }],
        ['stock in', { stock: 'in' }],
        ['stock low', { stock: 'low' }],
        ['stock out', { stock: 'out', sort: 'available_desc' }],
        ['vendor', { vendor: someVendor?.vendor ?? 'x', productType: '' }],
        ['vendor padded', { vendor: ` ${someVendor?.vendor ?? 'x'}` }],
        ['many', { vendors: [someVendor?.vendor ?? 'x', ''], productTypes: ['Mouse', 'Keyboard'], tags: [someTag?.t ?? 'x'] }],
        ['collections', { collectionIds: [aCollection?.id ?? storeId] }],
        ['status', { productStatus: ['draft'] }],
        ['changed 1d', { changed: '1d' }],
        ['changed 7d', { changed: '7d', group: 'product' }],
        ['changed stale', { changed: 'stale' }],
        ['sort asc', { sort: 'available_asc', perPage: 250 }],
        ['sort product', { sort: 'product' }],
        ['bad (falls back)', { perPage: 251 }],
      ]
      for (const [label, input] of inputs) await compare(`inventory.list ${label} ${tag}`, 'inventory.list', { locationId: loc, ...input }, who)
    }
    await compare(`inventory.list unknown location ${tag}`, 'inventory.list', { locationId: storeId }, who)
    await compare(`inventory.stats bad (falls back) ${tag}`, 'inventory.stats', { locationId: 'x' }, who)
  }
  await run('[real]')
  for (const p of people.slice(1)) {
    await compare(`inventory.stats [${p.label}]`, 'inventory.stats', { locationId: locs[0]?.id }, p)
    await compare(`inventory.list [${p.label}]`, 'inventory.list', { locationId: locs[0]?.id }, p)
    await compare(`inventory.facets [${p.label}]`, 'inventory.facets', undefined, p)
  }
  // Fixtures: three variants on a new product, stock levels and stock changes.
  const loc = locs[0]?.id as string
  const [p] = await owner`insert into product (id, store_id, handle, title, vendor, product_type, tags, status)
    values (gen_random_uuid(), ${storeId}, ${`parity-inv-${randomBytes(3).toString('hex')}`}, 'Parity stock', '  Spaced ', 'Mouse', ${['', 'parity']}, 'draft') returning id`
  const pid = p?.id as string
  const [m] = await owner`insert into media (id, store_id, url) values (gen_random_uuid(), ${storeId}, 'https://example.test/own.jpg') returning id`.catch(() => [undefined])
  const vids: string[] = []
  for (const [k, title] of ['Low', 'Out', 'Lots'].entries()) {
    const [v] = await owner`insert into variant (id, store_id, product_id, title, sku, price_paise, cost_paise, position, media_id)
      values (gen_random_uuid(), ${storeId}, ${pid}, ${title}, ${`PAR-${k}`}, 1000, ${k === 1 ? null : 400}, ${k}, ${k === 0 ? (m?.id ?? null) : null}) returning id`
    vids.push(v?.id as string)
  }
  cleanup.push(async () => {
    await owner`delete from inventory_adjustment where variant_id = any(${vids})`
    await owner`delete from inventory_level where variant_id = any(${vids})`
    await owner`delete from variant where id = any(${vids})`
    await owner`delete from product where id = ${pid}`
    if (m?.id) await owner`delete from media where id = ${m.id}`
  })
  const level = async (v: string, onHand: number, reserved: number) => {
    await owner`insert into inventory_level (id, store_id, variant_id, location_id, on_hand, reserved, incoming)
      values (gen_random_uuid(), ${storeId}, ${v}, ${loc}, ${onHand}, ${reserved}, 2)
      on conflict (variant_id, location_id) do update set on_hand = excluded.on_hand, reserved = excluded.reserved, incoming = 2`
  }
  await level(vids[0] as string, 4, 1)
  await level(vids[1] as string, 1, 3)
  await level(vids[2] as string, 500, 0)
  await owner`insert into inventory_adjustment (id, store_id, variant_id, location_id, delta, reason) values
    (gen_random_uuid(), ${storeId}, ${vids[0]}, ${loc}, 3, 'correction'),
    (gen_random_uuid(), ${storeId}, ${vids[1]}, null, -1, 'correction')`
  await owner`insert into inventory_adjustment (id, store_id, variant_id, location_id, delta, reason, created_at) values
    (gen_random_uuid(), ${storeId}, ${vids[2]}, ${loc}, 5, 'correction', now() - interval '120 days')`
  await run('[fixtures]')
}

/**
 * analytics.live and analytics.bigSaleDays (PARITY_ONLY=analytics): real data, then today's
 * fixtures (orders with a name, only an email, nothing, a replacement, a test order, a
 * cancelled one; carts with and without an email, one at the same instant as an order, an old
 * open cart), every role. Removed after.
 */
extraSections.analytics = async (who, storeId, people) => {
  const both = async (tag: string) => {
    await compare(`analytics.live ${tag}`, 'analytics.live', undefined, who)
    await compare(`analytics.bigSaleDays ${tag}`, 'analytics.bigSaleDays', undefined, who)
  }
  await both('[real]')
  for (const p of people.slice(1)) {
    await compare(`analytics.live [${p.label}]`, 'analytics.live', undefined, p)
    await compare(`analytics.bigSaleDays [${p.label}]`, 'analytics.bigSaleDays', undefined, p)
  }
  const [src] = await owner`select id from "order" where store_id = ${storeId} and status <> 'draft' and customer_id is not null order by placed_at desc limit 1`
  if (!src) return
  const made: string[] = []
  const carts: string[] = []
  cleanup.push(async () => {
    if (made.length) {
      await owner`delete from order_line where order_id = any(${made})`
      await owner`delete from "order" where id = any(${made})`
    }
    if (carts.length) await owner`delete from cart where id = any(${carts})`
  })
  const at = new Date(Date.now() - 10 * 60_000)
  let n = 980000
  const clone = async (patch: Record<string, unknown>) => {
    n += 1
    const [row] = await owner`insert into "order" select (jsonb_populate_record(null::"order", to_jsonb(o) || ${owner.json(patch as never)}::jsonb || jsonb_build_object('id', gen_random_uuid(), 'number', ${n}::int, 'draft_number', null))).* from "order" o where o.id = ${src.id} returning id`
    made.push(row?.id as string)
  }
  await clone({ placed_at: at.toISOString(), is_test: false })
  await clone({ placed_at: new Date(at.getTime() - 60_000).toISOString(), customer_id: null, email: 'only@parity.test', is_test: false })
  await clone({ placed_at: new Date(at.getTime() - 120_000).toISOString(), customer_id: null, email: null, is_test: false })
  await clone({ placed_at: new Date(at.getTime() - 180_000).toISOString(), carried_over_paise: 100000000, is_test: false })
  await clone({ placed_at: new Date(at.getTime() - 240_000).toISOString(), carried_over_paise: 1, is_test: false })
  await clone({ placed_at: new Date(at.getTime() - 300_000).toISOString(), is_test: true })
  await clone({ placed_at: new Date(at.getTime() - 360_000).toISOString(), status: 'cancelled' })
  for (const [k, c] of [
    { email: 'cart@parity.test', created: at, updated: new Date() },
    { email: null, created: new Date(at.getTime() - 30_000), updated: new Date(at.getTime() - 30_000) },
    { email: 'old@parity.test', created: new Date(Date.now() - 3 * 86_400_000), updated: new Date(Date.now() - 2 * 3_600_000) },
  ].entries()) {
    const [row] = await owner`insert into cart (id, store_id, status, email, created_at, updated_at) values (gen_random_uuid(), ${storeId}, ${k === 2 ? 'open' : 'open'}, ${c.email}, ${c.created}, ${c.updated}) returning id`
    carts.push(row?.id as string)
  }
  await both('[fixtures]')
  // A busy day: more than 12 events.
  for (let k = 0; k < 14; k++) {
    const [row] = await owner`insert into cart (id, store_id, email, created_at) values (gen_random_uuid(), ${storeId}, ${`c${k}@parity.test`}, ${new Date(at.getTime() - k * 1000)}) returning id`
    carts.push(row?.id as string)
  }
  await both('[busy]')
}

/** api-rs must hand this to TS (a branch kept on TS on purpose), and TS must answer it. */
async function compareFallback(name: string, path: string, input: unknown, who: Who, reason: string) {
  const [t, r] = await Promise.all([tsCall(path, input, who), rsCall(path, input, who)])
  const ok = 'fallback' in r && String(r.fallback).includes(reason) && t.status === 200
  results.push({ name, ok, note: ok ? 'falls back' : `ts ${t.status}; rs ${'fallback' in r ? r.fallback : r.status}` })
}

/**
 * orders.get: every order of the store, then fixture orders cloned from a real one (pre-order
 * with a balance, refunds + gateway events + notes + messages, store credit + gift card, COD,
 * imported, replacement, parcels with a hold, booked shipments in every state and courier, a
 * shared box, a missed pickup, courier pending orders, another market, a separate billing
 * address, a custom item line), and the two branches that stay on TS (split parcels, a
 * foreign-currency payment). Every fixture row is deleted at the end.
 */
extraSections.orderGet = async (who, storeId, people) => {
  const all = await owner`select id from "order" where store_id = ${storeId} order by placed_at`
  for (const o of all) await compare(`orders.get ${o.id.slice(-6)}`, 'orders.get', { id: o.id }, who)
  await compare('orders.get unknown', 'orders.get', { id: '01a291d0-7db4-7741-8351-91fff6736828' }, who)
  await compare('orders.get bad id (falls back)', 'orders.get', { id: 'nope' }, who)
  for (const p of [...people.slice(1)]) await compare(`orders.get [${p.label}]`, 'orders.get', { id: all.at(-1)?.id }, p)

  const [src] = await owner`select o.id, o.total_paise from "order" o where o.store_id = ${storeId} and o.status <> 'draft'
    and exists (select 1 from order_line l where l.order_id = o.id) and o.shipping_address_id is not null order by o.placed_at desc limit 1`
  if (!src) return
  const made = { orders: [] as string[], addresses: [] as string[], markets: [] as string[], pickups: [] as string[], products: [] as string[] }
  cleanup.push(async () => {
    const o = made.orders
    if (o.length) {
      await owner`delete from payment_event where event_id like 'parity-%'`
      await owner`delete from refund where order_id = any(${o})`
      await owner`delete from payment where order_id = any(${o})`
      await owner`delete from notification where order_id = any(${o})`
      await owner`delete from order_note where order_id = any(${o})`
      await owner`delete from courier_order where order_id = any(${o})`
      await owner`delete from shipment_shared_order where order_id = any(${o}) or shipment_id in (select id from shipment where order_id = any(${o}))`
      await owner`delete from shipment where order_id = any(${o})`
      await owner`delete from fulfillment_order_line where fulfillment_order_id in (select id from fulfillment_order where order_id = any(${o}))`
      await owner`delete from fulfillment_order where order_id = any(${o})`
      await owner`delete from order_line where order_id = any(${o})`
      await owner`delete from "order" where id = any(${o})`
    }
    if (made.pickups.length) await owner`delete from shipment_pickup where id = any(${made.pickups})`
    if (made.addresses.length) await owner`delete from address where id = any(${made.addresses})`
    if (made.markets.length) await owner`delete from market where id = any(${made.markets})`
    if (made.products.length) {
      await owner`delete from inventory_level where variant_id in (select id from variant where product_id = any(${made.products}))`
      await owner`delete from variant where product_id = any(${made.products})`
      await owner`delete from product where id = any(${made.products})`
    }
  })
  let n = 990000
  /** A copy of the source order (and its lines) with `patch` applied; returns the new id. */
  const clone = async (patch: Record<string, unknown>, linePatch: Record<string, unknown> = {}) => {
    n += 1
    const [row] = await owner`insert into "order" select (jsonb_populate_record(null::"order", to_jsonb(o) || ${owner.json(patch)}::jsonb || jsonb_build_object('id', gen_random_uuid(), 'number', ${n}::int, 'draft_number', null))).* from "order" o where o.id = ${src.id} returning id`
    const id = row?.id as string
    made.orders.push(id)
    await owner`insert into order_line select (jsonb_populate_record(null::order_line, to_jsonb(l) || ${owner.json(linePatch)}::jsonb || jsonb_build_object('id', gen_random_uuid(), 'order_id', ${id}::uuid))).* from order_line l where l.order_id = ${src.id}`
    return id
  }
  const day = 86_400_000
  const iso = (ms: number) => new Date(Date.now() + ms).toISOString()
  const cases: [string, string][] = []

  cases.push(['pre-order with balance', await clone({ balance_due_paise: 50_000, balance_paid_at: null, payment_status: 'partially_paid' }, { preorder: true, preorder_ship_date: iso(10 * day) })])

  const money = await clone({ payment_status: 'partially_refunded', customer_note: 'Leave at the gate' })
  const [pay] = await owner`insert into payment (id, store_id, order_id, provider, provider_ref, provider_payment_id, amount_paise, status, created_at)
    values (gen_random_uuid(), ${storeId}, ${money}, 'razorpay', 'order_PARITY1', 'pay_PARITY1', ${src.total_paise}, 'captured', now() - interval '2 hours') returning id`
  await owner`insert into payment (id, store_id, order_id, provider, provider_ref, amount_paise, status, created_at)
    values (gen_random_uuid(), ${storeId}, ${money}, 'razorpay', 'order_PARITY2', 500, 'failed', now() - interval '3 hours')`
  await owner`insert into refund (id, store_id, order_id, payment_id, amount_paise, status, created_at) values
    (gen_random_uuid(), ${storeId}, ${money}, ${pay?.id}, 10000, 'processed', now() - interval '1 hour'),
    (gen_random_uuid(), ${storeId}, ${money}, ${pay?.id}, 999, 'failed', now() - interval '30 minutes')`
  await owner`insert into payment_event (id, store_id, provider, type, event_id, payload, received_at) values
    (gen_random_uuid(), ${storeId}, 'razorpay', 'payment.captured', 'parity-1', ${owner.json({ payload: { payment: { entity: { id: 'pay_PARITY1' } } } })}, now() - interval '2 hours'),
    (gen_random_uuid(), ${storeId}, 'razorpay', 'payment.failed', 'parity-2', ${owner.json({ order_id: 'order_PARITY2' })}, now() - interval '3 hours'),
    (gen_random_uuid(), ${storeId}, 'razorpay', 'payment.captured', 'parity-3', ${owner.json({ id: 'pay_PARITY1' })}, now() - interval '5 days')`
  await owner`insert into order_note (id, store_id, order_id, body, author, created_at) values
    (gen_random_uuid(), ${storeId}, ${money}, 'Second', 'Parity', now()), (gen_random_uuid(), ${storeId}, ${money}, 'First', 'Parity', now() - interval '1 day')`
  await owner`insert into notification (id, store_id, order_id, channel, template, "to", status) values (gen_random_uuid(), ${storeId}, ${money}, 'email', 'order_confirmation', 'a@parity.test', 'sent')`
  cases.push(['refunds, events, notes, messages', money])

  const tender = await clone({ payment_method: 'store_credit' })
  await owner`insert into payment (id, store_id, order_id, provider, provider_ref, amount_paise, status) values
    (gen_random_uuid(), ${storeId}, ${tender}, 'store_credit', 'sc_PARITY', 1000, 'captured'),
    (gen_random_uuid(), ${storeId}, ${tender}, 'gift_card', '', 2000, 'captured'),
    (gen_random_uuid(), ${storeId}, ${tender}, 'razorpay', 'order_PARITY3', 3000, 'pending')`
  cases.push(['store credit + gift card', tender])

  const cod = await clone({ payment_method: 'cod', payment_status: 'unpaid', checkout_paid_at: null })
  await owner`insert into payment (id, store_id, order_id, provider, provider_ref, amount_paise, status, currency) values (gen_random_uuid(), ${storeId}, ${cod}, 'cod', 'cod_PARITY', ${src.total_paise}, 'pending', 'INR')`
  cases.push(['cash on delivery', cod])
  cases.push(['imported', await clone({ imported_from: 'shopify' })])
  cases.push(['replacement', await clone({ carried_over_paise: src.total_paise })])
  cases.push(['cancelled', await clone({ status: 'cancelled', cancelled_at: iso(-day) })])
  cases.push(['delivered', await clone({ delivered_at: iso(-day), fulfillment_status: 'delivered' })])

  const [mk] = await owner`insert into market (id, store_id, handle, name, currency, is_primary) values (gen_random_uuid(), ${storeId}, ${`parity-mk-${n}`}, 'Parity abroad', 'USD', false) returning id`
  made.markets.push(mk?.id as string)
  const [bill] = await owner`insert into address select (jsonb_populate_record(null::address, to_jsonb(a) || jsonb_build_object('id', gen_random_uuid(), 'city', 'Billing City'))).* from address a where a.id = (select shipping_address_id from "order" where id = ${src.id}) returning id`
  made.addresses.push(bill?.id as string)
  cases.push(['market + billing address', await clone({ market_id: mk?.id, billing_address_id: bill?.id })])

  let [custom] = await owner`select v.id from variant v join product p on p.id = v.product_id where p.store_id = ${storeId} and p.handle = '__custom-item' limit 1`
  if (!custom) {
    const [p] = await owner`insert into product (id, store_id, handle, title, status) values (gen_random_uuid(), ${storeId}, '__custom-item', 'Custom item', 'draft') returning id`
    made.products.push(p?.id as string)
    ;[custom] = await owner`insert into variant (id, store_id, product_id, title, price_paise, position) values (gen_random_uuid(), ${storeId}, ${p?.id}, 'Default Title', 100, 0) returning id`
  }
  cases.push(['custom item line', await clone({}, { variant_id: custom?.id, sku: 'CUSTOM-1' })])

  const [loc] = await owner`select id from location where store_id = ${storeId} limit 1`
  const parcelOrder = async (patch: Record<string, unknown>, parcels: { status: string; packed: boolean; held?: boolean }[]) => {
    const id = await clone(patch)
    const lines = await owner`select id, quantity from order_line where order_id = ${id}`
    const ids: string[] = []
    for (const [k, p] of parcels.entries()) {
      const [fo] = await owner`insert into fulfillment_order (id, store_id, order_id, location_id, position, status, held_at, hold_reason, hold_code, held_by, delivery_estimate)
        values (gen_random_uuid(), ${storeId}, ${id}, ${loc?.id}, ${k + 1}, ${p.status}, ${p.held ? new Date(Date.now() - day) : null}, ${p.held ? 'Waiting for the customer' : null}, ${p.held ? 'customer' : null}, ${p.held ? 'Parity' : null}, ${owner.json({ earliest: '2026-12-28', latest: '2026-12-30' })}) returning id`
      ids.push(fo?.id as string)
      for (const l of lines)
        await owner`insert into fulfillment_order_line (id, store_id, fulfillment_order_id, order_line_id, quantity, fulfilled_quantity) values (gen_random_uuid(), ${storeId}, ${fo?.id}, ${l.id}, ${l.quantity}, ${p.packed ? l.quantity : 0})`
    }
    return { id, parcels: ids }
  }
  const held = await parcelOrder({}, [{ status: 'open', packed: false, held: true }, { status: 'cancelled', packed: false }])
  cases.push(['held parcel + cancelled parcel', held.id])
  const packed = await parcelOrder({}, [{ status: 'fulfilled', packed: true }])
  cases.push(['packed, no tracking', packed.id])

  const booked = await parcelOrder({ shipping: { delivery: { parcels: [{ locationId: loc?.id, courier: 'delhivery' }] } } }, [{ status: 'fulfilled', packed: true }])
  const [pk] = await owner`insert into shipment_pickup (id, store_id, provider, scheduled_for, time_from, status) values (gen_random_uuid(), ${storeId}, 'delhivery', (now() - interval '2 days')::date, '10:00', 'scheduled') returning id`
  made.pickups.push(pk?.id as string)
  const [sh] = await owner`insert into shipment (id, store_id, order_id, fulfillment_order_id, provider, waybill, status, label_url, pickup_id, courier_charge_paise, insurance_paise, weight_grams, charged_weight_grams, booked_charge_paise, billed_charge_paise)
    values (gen_random_uuid(), ${storeId}, ${booked.id}, ${booked.parcels[0]}, 'delhivery', 'PARITY-AWB-1', 'created', 'https://track.delhivery.com/api/p/packing_slip?wbns=1', ${pk?.id}, 8000, 1500, 500, 1000, 8000, 9500) returning id`
  await owner`insert into courier_order (id, store_id, order_id, provider, status, error) values
    (gen_random_uuid(), ${storeId}, ${booked.id}, 'shiprocket', 'failed', 'Pincode not serviceable'), (gen_random_uuid(), ${storeId}, ${booked.id}, 'delhivery', 'pushed', null)`
  const rider = await clone({})
  await owner`insert into shipment_shared_order (id, store_id, shipment_id, order_id) values (gen_random_uuid(), ${storeId}, ${sh?.id}, ${rider})`
  cases.push(['booked + courier orders', booked.id])
  cases.push(['same box as another order', rider])
  for (const [label, id] of cases) await compare(`orders.get fixture ${label}`, 'orders.get', { id }, who)

  for (const provider of ['delhivery', 'rapidshyp', 'shiprocket', 'fake', 'Blue Dart', 'fedex'])
    for (const status of ['created', 'picked_up', 'in_transit', 'delivered', 'rto', 'cancelled']) {
      await owner`update shipment set provider = ${provider}, status = ${status}, label_url = ${provider === 'fake' ? null : 'https://example.test/label.pdf'}, pickup_id = ${status === 'created' && provider !== 'fake' ? pk?.id : null} where id = ${sh?.id}`
      await compare(`orders.get shipment ${provider} ${status}`, 'orders.get', { id: booked.id }, who)
    }

  const split = await parcelOrder({}, [{ status: 'open', packed: false }, { status: 'on_hold', packed: false }])
  await compare('orders.get split parcels', 'orders.get', { id: split.id }, who)
  const together = await parcelOrder({}, [{ status: 'open', packed: false }, { status: 'open', packed: false }, { status: 'cancelled', packed: false }])
  await compare('orders.get split parcels, both open', 'orders.get', { id: together.id }, who)
  await owner`update fulfillment_order set customer_told_at = now() - interval '1 day' where id = ${together.parcels[1]}`
  await owner`update order_line set preorder = true, preorder_ship_date = '2027-01-10T10:00:00Z' where order_id = ${together.id}`
  await compare('orders.get split parcels, pre-order lines, customer told', 'orders.get', { id: together.id }, who)
  const routes = await parcelOrder({}, [{ status: 'open', packed: false }, { status: 'on_hold', packed: false }])
  await owner`update "order" set shipping = ${owner.json({ delivery: { parcels: [{ fulfillmentOrderId: routes.parcels[0], locationId: loc?.id, route: { key: 'delhivery:surface' } }, { fulfillmentOrderId: routes.parcels[1], locationId: loc?.id, route: { key: 'delhivery:express' } }] } } as never)} where id = ${routes.id}`
  await compare('orders.get split parcels, different couriers', 'orders.get', { id: routes.id }, who)
  const shippedPart = await parcelOrder({}, [{ status: 'fulfilled', packed: true }, { status: 'open', packed: false }])
  await owner`insert into shipment (id, store_id, order_id, fulfillment_order_id, provider, waybill, status, service_label, tracking_url, tracking)
    values (gen_random_uuid(), ${storeId}, ${shippedPart.id}, ${shippedPart.parcels[0]}, 'delhivery', 'PARITY-PART-1', 'in_transit', 'Delhivery Surface', 'https://example.test/t/1', ${owner.json({ expectedDate: '2026-12-29', events: [] })}),
    (gen_random_uuid(), ${storeId}, ${shippedPart.id}, ${shippedPart.parcels[1]}, 'rapidshyp', 'PARITY-PART-2', 'cancelled', null, null, null)`
  await compare('orders.get split parcels, one shipped', 'orders.get', { id: shippedPart.id }, who)
  // Shipments › To book over the same fixtures: parts, a shipped part, held and pre-order parcels.
  await compare('shipments.readyToShip with parcel fixtures', 'shipments.readyToShip', { perPage: 100 }, who)
  await owner`update fulfillment_order_line set quantity = 999 where fulfillment_order_id = any(${together.parcels})`
  await compare('orders.get split parcels, pre-order short of stock', 'orders.get', { id: together.id }, who)
  await compare('shipments.readyToShip pre-order short of stock', 'shipments.readyToShip', { perPage: 100 }, who)
  await owner`update order_line set preorder = false where order_id = ${together.id}`
  await compare('orders.get split parcels, short of stock', 'orders.get', { id: together.id }, who)
  const packedPart = await parcelOrder({}, [{ status: 'open', packed: true }, { status: 'open', packed: false }])
  await compare('orders.get split parcels, one packed by hand', 'orders.get', { id: packedPart.id }, who)
  await compare('shipments.readyToShip short of stock, packed by hand', 'shipments.readyToShip', { perPage: 100 }, who)
  await compare('shipments.readyToShip page 2 of 5', 'shipments.readyToShip', { page: 2, perPage: 5 }, who)
  const foreign = await clone({})
  await owner`insert into payment (id, store_id, order_id, provider, provider_ref, amount_paise, status, currency) values (gen_random_uuid(), ${storeId}, ${foreign}, 'stripe', 'pi_PARITY', 5000, 'captured', 'USD')`
  await compare('orders.get foreign payment, gateway has not said', 'orders.get', { id: foreign }, who)
  const foreignPays: [string, string][] = [
    ['razorpay, settled with fee and GST', `'razorpay', 'pay_P1', 120000, 'captured', 'USD', 9890000, 2950, 450, '{"kind":"card","cardType":"credit","network":"visa","international":true}'`],
    ['razorpay, fee without GST split', `'razorpay', 'pay_P2', 8000, 'refunded', 'eur', 760000, 1770, null, null`],
    ['stripe card rate (no fee yet)', `'stripe', 'pi_P3', 4500, 'captured', 'GBP', null, null, null, '{"kind":"card","cardType":"debit","network":"mastercard"}'`],
    ['razorpay fee from the rate card', `'razorpay', 'pay_P6', 123457, 'captured', 'USD', 10234567, null, null, '{"kind":"card","cardType":"credit","network":"visa","international":true}'`],
    ['cashfree upi, rate card, not settled', `'cashfree', 'cf_P7', 99999, 'captured', 'SGD', null, null, null, '{"kind":"upi"}'`],
    ['cod in another currency', `'cod', 'cod_P4', 3000, 'captured', 'AED', null, null, null, null`],
    ['failed one left alone', `'razorpay', 'pay_P5', 3000, 'failed', 'USD', null, null, null, null`],
  ]
  for (const [label, values] of foreignPays) {
    const oid = await clone({})
    await owner.unsafe(`insert into payment (id, store_id, order_id, provider, provider_ref, amount_paise, status, currency, settled_base_paise, fee_paise, fee_tax_paise, method_detail) values (gen_random_uuid(), $1, $2, ${values})`, [storeId, oid])
    await compare(`orders.get foreign payment, ${label}`, 'orders.get', { id: oid }, who)
  }
}

/** Rows of `table` for this store, put back exactly (delete + re-insert from their JSON) at cleanup. */
async function keepRows(table: string, storeId: string) {
  const rows = await owner.unsafe(`select to_jsonb(t) as j from "${table}" t where t.store_id = $1`, [storeId])
  cleanup.push(async () => {
    await owner.unsafe(`delete from "${table}" where store_id = $1`, [storeId])
    for (const r of rows) await owner.unsafe(`insert into "${table}" select * from jsonb_populate_record(null::"${table}", $1::jsonb)`, [r.j])
  })
}

/**
 * A second, empty store (its own organisation, owner role with every permission, the same
 * owner user): for "empty store" cases. Everything is deleted at cleanup.
 */
async function emptyStore(ownerUserId: string): Promise<{ storeId: string; orgId: string; who: Who }> {
  const tag = randomBytes(4).toString('hex')
  const orgId = `org_parity_${tag}`
  await owner`insert into organization (id, name, slug) values (${orgId}, 'Parity empty', ${`parity-empty-${tag}`})`
  const [s] = await owner`insert into store (id, slug, name, organization_id) values (gen_random_uuid(), ${`parity-empty-${tag}`}, 'Parity empty', ${orgId}) returning id`
  const storeId = s?.id as string
  await owner`insert into member (id, organization_id, user_id, role) values (${`mem_parity_${tag}`}, ${orgId}, ${ownerUserId}, 'owner')`
  const [role] = await owner`insert into role (id, store_id, name, slug, is_system) values (gen_random_uuid(), ${storeId}, 'Owner', 'owner', true) returning id`
  await owner`insert into role_permission (id, store_id, role_id, permission)
    select gen_random_uuid(), ${storeId}, ${role?.id}, rp.permission from role_permission rp join role r on r.id = rp.role_id where r.slug = 'owner' and r.store_id <> ${storeId}`
  await owner`insert into store_member (id, store_id, user_id, role_id) values (gen_random_uuid(), ${storeId}, ${ownerUserId}, ${role?.id})`
  cleanup.push(async () => {
    for (const t of ['store_plan', 'store_member', 'role_permission', 'role', 'app_installation', 'store_activity'])
      await owner.unsafe(`delete from "${t}" where store_id = $1`, [storeId])
    await owner`delete from member where organization_id = ${orgId}`
    await owner`delete from store where id = ${storeId}`
    await owner`delete from organization where id = ${orgId}`
  })
  return { storeId, orgId, who: await sessionFor(ownerUserId, orgId, 'empty-store owner') }
}

/**
 * store.shell (PARITY_ONLY=shell): real data for every role, then fixtures: apps installed with
 * app bars (GST, Back in stock, Delivery options, three couriers), app history with an error and
 * an installer, last-used reads, a stored file, couriers on/off, a notification channel and a
 * storage connection, gateway test keys, plans and bought apps, Inbox counts, Approvals rows,
 * drafts seen and unseen, sidebar pins, a theme logo, a warranty claim; then the fallbacks (no
 * plan row yet, a set-up app with saved settings) and an empty second store. All restored.
 */
extraSections.shell = async (who, storeId, people) => {
  const sh = (tag: string, w: Who = who, input: unknown = { freshCounts: true }) =>
    compare(`store.shell ${tag}`, 'store.shell', input, w)
  await sh('[owner]', who, undefined)
  await sh('[owner, cached]', who, undefined)
  await sh('[owner, fresh]')
  for (const p of people.slice(1)) await sh(`[${p.label}]`, p)
  await sh('bad input (falls back)', who, { freshCounts: 'yes' })

  const [own] = await owner`select m.user_id from member m join store s on s.organization_id = m.organization_id where s.id = ${storeId} and m.role = 'owner' limit 1`
  const ownerId = own?.user_id as string
  const [st] = await owner`select to_jsonb(s) as j from store s where s.id = ${storeId}`
  cleanup.push(() => owner`update store s set apps = r.apps, payments = r.payments, shipping = r.shipping, notifications = r.notifications, storage = r.storage, gstin = r.gstin
    from jsonb_populate_record(null::store, ${st?.j}::jsonb) r where s.id = ${storeId}`)
  for (const t of ['store_plan', 'store_member', 'app_installation', 'app_purchase']) await keepRows(t, storeId)
  const themes = await owner`select id, role, settings from theme where store_id = ${storeId}`
  cleanup.push(async () => {
    for (const t of themes) await owner`update theme set role = ${t.role}, settings = ${owner.json(t.settings)} where id = ${t.id}`
  })
  const made: Record<string, string[]> = {}
  const track = (table: string, id: string) => {
    made[table] ??= []
    made[table].push(id)
  }
  cleanup.push(async () => {
    for (const t of ['ai_action', 'inbox_conversation', 'back_in_stock_signup', 'contact_message', 'review', 'media', 'shipment', 'delivery_route_rule', 'delivery_option', 'return_request', 'draft_seen_x', 'order_line', 'order'])
      if (made[t]?.length) {
        if (t === 'order_line') await owner`delete from order_line where order_id = any(${made.order ?? []})`
        else if (t === 'draft_seen_x') await owner`delete from draft_seen where order_id = any(${made.order ?? []})`
        else await owner.unsafe(`delete from "${t}" where id = any($1)`, [made[t]])
      }
  })

  // Apps, settings and connections.
  const apps = { installed: ['gst-invoices', 'quantity-breaks', 'back-in-stock', 'delivery-options', 'delhivery', 'rapidshyp', 'shipway', 'forms', 'reviews', 'inbox', 'r2'], settings: { core: { themePacks: ['zero-drift'] } } }
  await owner`update store set apps = ${owner.json(apps)}, gstin = '06AAAAA0000A1Z5',
    shipping = ${owner.json({ enabled: ['delhivery', 'shiprocket', 'rapidshyp'], inactive: ['shiprocket'] })},
    notifications = ${owner.json({ enabled: ['whatsapp'], providers: {} })},
    storage = ${owner.json({ enabled: ['r2'], providers: {}, migration: null })},
    payments = ${owner.json({ enabled: ['cod', 'razorpay'], providers: { razorpay: { keyId: 'rzp_test_parity' } } })}
    where id = ${storeId}`
  await sh('apps + connections')
  await owner`update store set payments = ${owner.json({ enabled: ['cod', 'razorpay'], providers: { razorpay: { keyId: 'rzp_live_parity' } }, methods: [{ id: 'upi', on: true }], adjustments: { cod: { type: 'fixed', value: 5000 } } })} where id = ${storeId}`
  await sh('live keys')
  await owner`update store set payments = ${owner.json({ enabled: ['razorpay'], providers: { razorpay: { keyId: 'rzp_test_parity' } }, expireUnpaidAfterMinutes: -5 })} where id = ${storeId}`
  await sh('broken payments blob')
  await owner`update store set payments = ${owner.json({ enabled: ['cashfree'], inactive: { cashfree: ['cashfree'] }, providers: { cashfree: { mode: 'sandbox' } } })},
    notifications = ${owner.json({ enabled: ['whatsapp'], off: 'x' })}, storage = ${owner.json({ enabled: ['r2'], migration: { status: 'running' } })} where id = ${storeId}`
  await sh('switched-off gateway, broken channel blobs')

  // History, activity, app bar data.
  for (const [plugin, err, by, act, at] of [
    ['back-in-stock', 'job stalled more than allowable limit', ownerId, 'Sent 3 emails', new Date(Date.now() - 86_400_000)],
    ['forms', null, 'usr_gone', 'Got a form message', new Date(Date.now() + 1000)],
    ['reviews', 'Bad key', null, null, null],
    ['delhivery', null, ownerId, 'Booked', new Date(Date.now() - 5 * 86_400_000)],
  ] as const) {
    await owner`delete from app_installation where store_id = ${storeId} and plugin_id = ${plugin}`
    await owner`insert into app_installation (id, store_id, plugin_id, installed_at, installed_by, last_activity, last_activity_at, last_error)
      values (gen_random_uuid(), ${storeId}, ${plugin}, now() - interval '10 days', ${by}, ${act}, ${at}, ${err})`
  }
  const [v] = await owner`select v.id, v.product_id from variant v where v.store_id = ${storeId} limit 2`
  const vs = await owner`select v.id, v.product_id from variant v where v.store_id = ${storeId} limit 2`
  for (const [k, x] of [vs[0], vs[0], vs[1] ?? v].entries()) {
    const [r] = await owner`insert into back_in_stock_signup (id, store_id, variant_id, product_id, unsubscribe_token, status, email)
      values (gen_random_uuid(), ${storeId}, ${x?.id}, ${x?.product_id}, ${`parity-${k}-${randomBytes(4).toString('hex')}`}, ${k === 2 ? 'pending_confirmation' : 'confirmed'}, ${`b${k}@parity.test`}) returning id`
    track('back_in_stock_signup', r?.id)
  }
  const [cm] = await owner`insert into contact_message (id, store_id, created_at) values (gen_random_uuid(), ${storeId}, now() - interval '1 hour') returning id`
  track('contact_message', cm?.id)
  const [rv] = await owner`insert into review (id, store_id, rating, created_at) values (gen_random_uuid(), ${storeId}, 5, now() - interval '2 hours') returning id`
  track('review', rv?.id)
  const [md] = await owner`insert into media (id, store_id, url, provider, created_at) values (gen_random_uuid(), ${storeId}, 'https://x.test/a.png', 'r2', now() - interval '3 hours') returning id`
  track('media', md?.id)
  const [ord] = await owner`select id from "order" where store_id = ${storeId} and status <> 'draft' order by placed_at desc limit 1`
  for (const [prov, status, age] of [['rapidshyp', 'in_transit', '1 hour'], ['rapidshyp', 'out_for_delivery', '2 hours'], ['delhivery', 'delivered', '5 days']] as const) {
    const [r] = await owner.unsafe(`insert into shipment (id, store_id, order_id, provider, waybill, status, updated_at) values (gen_random_uuid(), $1, $2, $3, $4, $5, now() - interval '${age}') returning id`, [storeId, ord?.id, prov, `PARITY-${randomBytes(3).toString('hex')}`, status])
    track('shipment', r?.id)
  }
  for (const name of ['Standard', 'Express']) {
    const [r] = await owner`insert into delivery_option (id, store_id, name) values (gen_random_uuid(), ${storeId}, ${name}) returning id`
    track('delivery_option', r?.id)
  }
  const [rr] = await owner`insert into delivery_route_rule (id, store_id, name) values (gen_random_uuid(), ${storeId}, 'Pads') returning id`
  track('delivery_route_rule', rr?.id)
  await sh('history, activity, app bars')
  for (const p of people.slice(1)) await sh(`app bars [${p.label}]`, p)
  await sh('app bars cached', who, undefined)

  // Inbox, approvals, claims, drafts, pins, logo.
  for (const [status, needs, mine, unread] of [['open', true, false, 0], ['open', false, true, 2], ['open', false, false, 0], ['closed', false, false, 1], ['blocked', false, false, 0]] as const) {
    const [r] = await owner`insert into inbox_conversation (id, store_id, status, needs_human, assignee_user_id, unread_staff) values (gen_random_uuid(), ${storeId}, ${status}, ${needs}, ${mine ? ownerId : null}, ${unread}) returning id`
    track('inbox_conversation', r?.id)
  }
  const other = `usr_parity_other_${randomBytes(3).toString('hex')}`
  const exp = new Date(Date.now() + 3_600_000)
  for (const a of [
    { user: ownerId, needs: false, source: 'mcp', status: 'proposed', perm: null, raw: { a: 1 } },
    { user: other, needs: true, source: 'admin', status: 'proposed', perm: 'orders.write', raw: { b: 1, a: [1, { d: 2, c: 3 }] } },
    { user: other, needs: true, source: 'admin', status: 'proposed', perm: 'orders.write', raw: { a: [1, { c: 3, d: 2 }], b: 1 } },
    { user: other, needs: true, source: 'admin', status: 'proposed', perm: 'products.write', raw: null },
    { user: ownerId, needs: true, source: 'admin', status: 'executed', perm: 'orders.write', raw: {} },
    { user: other, needs: true, source: 'admin', status: 'proposed', perm: 'orders.write', raw: { x: 1 }, expired: true },
  ]) {
    const [r] = await owner`insert into ai_action (id, store_id, user_id, tool, input, preview, summary, status, permission, needs_approver, source, expires_at)
      values (gen_random_uuid(), ${storeId}, ${a.user}, 'orders.addNote', ${owner.json({ raw: a.raw })}, ${owner.json({})}, 'Parity', ${a.status}, ${a.perm}, ${a.needs}, ${a.source}, ${a.expired ? new Date(Date.now() - 1000) : exp}) returning id`
    track('ai_action', r?.id)
  }
  const [rq] = await owner`insert into return_request (id, store_id, order_id, number, kind, status) values (gen_random_uuid(), ${storeId}, ${ord?.id}, 990001, 'warranty', 'received') returning id`
  track('return_request', rq?.id)
  if (themes[0]) await owner`update theme set role = 'main', settings = jsonb_set(settings, '{brand}', '{"logo": {"url": "https://x.test/logo.png"}}'::jsonb) where id = ${themes[0].id}`
  await owner`update store_member set sidebar_pins = ${owner.json(['apps/reviews', 'apps/reviews', '', 'x'.repeat(201), 7, 'channels/social'])} where store_id = ${storeId} and user_id = ${ownerId}`
  let n = 970000
  for (const [k, age] of [[0, '1 hour'], [1, '3 days'], [2, '10 minutes']] as const) {
    n += 1
    const [r] = await owner.unsafe(`insert into "order" select (jsonb_populate_record(null::"order", to_jsonb(o) || jsonb_build_object('id', gen_random_uuid(), 'number', ${n}::int, 'status', 'draft', 'draft_number', ${n}::int, 'draft_source', 'checkout', 'draft_expired_at', null, 'last_activity_at', now() - interval '${age}'))).* from "order" o where o.id = $1 returning id`, [ord?.id])
    track('order', r?.id)
    if (k === 2) await owner`insert into draft_seen (store_id, user_id, order_id, seen_at) values (${storeId}, ${ownerId}, ${r?.id}, now())`
  }
  track('draft_seen_x', 'x')
  track('order_line', 'x')
  await sh('inbox, approvals, claims, drafts, pins, logo')
  await owner`update store_member set drafts_seen_at = now() - interval '1 day' where store_id = ${storeId} and user_id = ${ownerId}`
  await sh('drafts seen yesterday')
  for (const p of people.slice(1)) await sh(`everything [${p.label}]`, p)

  // Plans and bought apps.
  await owner`update store_plan set plan = 'starter', status = 'active', unlimited = false where store_id = ${storeId}`
  await owner`insert into app_purchase (id, store_id, plugin_id, sales_order_id, sales_order_number, amount_paise, period_start, period_end, status, paid_at) values
    (gen_random_uuid(), ${storeId}, 'reviews', gen_random_uuid(), 1, 19900, now() - interval '10 days', now() + interval '20 days', 'active', now() - interval '10 days'),
    (gen_random_uuid(), ${storeId}, 'forms', gen_random_uuid(), 2, 9900, now() - interval '32 days', now() - interval '2 days', 'cancelled', now() - interval '32 days'),
    (gen_random_uuid(), ${storeId}, 'forms', gen_random_uuid(), 3, 9900, now() - interval '2 days', now() + interval '28 days', 'due', null),
    (gen_random_uuid(), ${storeId}, 'social', gen_random_uuid(), 4, 19900, now() - interval '40 days', now() - interval '10 days', 'active', now() - interval '40 days')`
  await sh('starter plan + bought apps')
  await owner`update store_plan set plan = 'pro', status = 'trialing' where store_id = ${storeId}`
  await sh('pro plan')
  await owner`update store_plan set plan = 'scale', unlimited = true where store_id = ${storeId}`
  await sh('scale, unlimited')

  // Kept on TS: no plan row yet (TS creates it), a set-up app with saved settings.
  await owner`delete from store_plan where store_id = ${storeId}`
  await compareFallback('store.shell no plan row yet (TS)', 'store.shell', { freshCounts: true }, who, 'store_plan')
  await owner`delete from store_plan where store_id = ${storeId}`
  await owner`insert into store_plan (id, store_id, plan, status) values (gen_random_uuid(), ${storeId}, 'growth', 'active')`
  await owner`update store set apps = ${owner.json({ ...apps, settings: { ...apps.settings, umami: { url: 'https://u.test' } } })} where id = ${storeId}`
  await compareFallback('store.shell set-up app with saved settings (TS)', 'store.shell', { freshCounts: true }, who, 'decides set-up')

  // An empty second store.
  const empty = await emptyStore(ownerId)
  await compareFallback('store.shell empty store, no plan (TS)', 'store.shell', undefined, empty.who, 'store_plan')
  await owner`delete from store_plan where store_id = ${empty.storeId}`
  await owner`insert into store_plan (id, store_id, plan, status) values (gen_random_uuid(), ${empty.storeId}, 'growth', 'trialing')`
  await sh('[empty store]', empty.who)
  await sh('[empty store, cached]', empty.who, undefined)
}

/** Orders area lists (PARITY_ONLY=ordersArea): neighbours, drafts, abandoned checkouts on real data, every role. */
extraSections.ordersArea = async (who, storeId, people) => {
  const all = await owner`select id from "order" where store_id = ${storeId} order by number`
  for (const o of [all[0], all[1], all.at(-1)]) if (o) await compare(`orders.neighbours ${o.id.slice(-6)}`, 'orders.neighbours', { id: o.id }, who)
  await compare('orders.neighbours unknown', 'orders.neighbours', { id: '01a291d0-7db4-7741-8351-91fff6736828' }, who)
  await compare('orders.neighbours bad id (falls back)', 'orders.neighbours', { id: 'x' }, who)
  await compare('orders.draftTiles', 'orders.draftTiles', undefined, who)
  for (const [label, input] of [
    ['default', {}], ['page 2', { page: 2, perPage: 3 }], ['open', { status: 'open' }], ['invoice sent', { status: 'invoice_sent' }],
    ['checkout', { source: 'checkout' }], ['staff', { source: 'staff' }], ['search D1', { search: 'D1' }], ['search text', { search: 'ra' }],
    ['search #6', { search: '#6' }], ['dates', { createdFrom: '2026-01-01T00:00:00Z', createdTo: '2026-12-31T00:00:00.000Z' }],
    ['totals', { totalMinPaise: 100, totalMaxPaise: 5_000_000 }], ['bad (falls back)', { perPage: 500 }],
  ] as [string, unknown][]) await compare(`orders.listDrafts ${label}`, 'orders.listDrafts', input, who)
  for (const [label, input] of [
    ['default', {}], ['90 days', { sinceDays: 90 }], ['recovered', { status: 'recovered' }], ['not recovered', { status: 'not_recovered' }],
    ['reminder sent', { status: 'reminder_sent' }], ['search', { search: 'a' }], ['from/to', { activeFrom: '2026-01-01T00:00:00Z', activeTo: '2026-12-31T00:00:00Z' }],
    ['value', { valueMinPaise: 1, valueMaxPaise: 10_000_000 }], ['contact both', { contact: 'both' }], ['channels', { channels: ['untracked', 'direct'] }],
    ['page 2', { page: 2, perPage: 1 }], ['bad (falls back)', { sinceDays: 0 }],
  ] as [string, unknown][]) await compare(`orders.listAbandoned ${label}`, 'orders.listAbandoned', input, who)
  for (const input of [undefined, { days: 30 }, { days: 90 }]) await compare(`orders.abandonedStats ${JSON.stringify(input)}`, 'orders.abandonedStats', input, who)
  // One draft: every real draft, then notes, billing, creator, store credit and a shopper's checkout.
  const drafts = await owner`select id, shipping_address_id, draft_source, updated_at::text as updated_at from "order" where store_id = ${storeId} and status = 'draft' order by number`
  for (const d of drafts) await compare(`orders.getDraft ${d.id.slice(-6)}`, 'orders.getDraft', { id: d.id }, who)
  await compare('orders.getDraft unknown', 'orders.getDraft', { id: storeId }, who)
  await compare('orders.getDraft not a draft', 'orders.getDraft', { id: all.at(-1)?.id }, who)
  await compare('orders.getDraft bad id (falls back)', 'orders.getDraft', { id: 'x' }, who)
  const withAddr = drafts.find((d) => d.shipping_address_id)
  const plain = drafts.find((d) => !d.shipping_address_id) ?? drafts[0]
  if (withAddr && plain) {
    const before = drafts.map((d) => ({ id: d.id, src: d.draft_source, at: d.updated_at }))
    cleanup.push(async () => {
      // updated_at back as it was: the touch trigger is skipped for this one transaction.
      await owner.begin(async (q) => {
        await q`set local session_replication_role = replica`
        for (const b of before) await q`update "order" set draft_source = ${b.src}, billing_address_id = null, updated_at = (${b.at}::text)::timestamptz where id = ${b.id}`
      })
    })
    await owner`update "order" set billing_address_id = shipping_address_id where id = ${withAddr.id}`
    const notes = await owner`insert into order_note (id, store_id, order_id, body, author, created_at) values
      (gen_random_uuid(), ${storeId}, ${plain.id}, 'Gift wrap please', 'draft', now() - interval '3 hours'),
      (gen_random_uuid(), ${storeId}, ${plain.id}, 'Payment link sent', null, now() - interval '2 hours'),
      (gen_random_uuid(), ${storeId}, ${plain.id}, 'Second draft note', 'draft', now() - interval '1 hours'),
      (gen_random_uuid(), ${storeId}, ${plain.id}, 'Called the shopper', 'staff', now()) returning id`
    cleanup.push(() => owner`delete from order_note where id = any(${notes.map((n) => n.id)})`)
    const acts = await owner`insert into store_activity (id, store_id, actor_name, actor_email, source, action, area, resource_id, summary, changes, created_at) values
      (gen_random_uuid(), ${storeId}, 'Edited later', 'e@parity.test', 'admin', 'orders.saveDraft', 'orders', ${plain.id}, 'x', ${owner.json({ input: { id: plain.id } })}, now() - interval '5 days'),
      (gen_random_uuid(), ${storeId}, '', 'maker@parity.test', 'mcp', 'orders.saveDraft', 'orders', ${plain.id}, 'x', ${owner.json({ input: {} })}, now() - interval '4 days'),
      (gen_random_uuid(), ${storeId}, null, null, 'assistant', 'orders.duplicateOrder', 'orders', ${withAddr.id}, 'x', null, now() - interval '1 days') returning id`
    cleanup.push(() => owner`delete from store_activity where id = any(${acts.map((a) => a.id)})`)
    const credit = await owner`insert into payment (id, store_id, order_id, provider, provider_ref, status, amount_paise) values
      (gen_random_uuid(), ${storeId}, ${plain.id}, 'store_credit', 'parity-credit', 'created', 12345) returning id`
    cleanup.push(() => owner`delete from payment where id = any(${credit.map((c) => c.id)})`)
    await compare('orders.getDraft notes, creator, credit [fixture]', 'orders.getDraft', { id: plain.id }, who)
    await compare('orders.getDraft billing, duplicated by the assistant [fixture]', 'orders.getDraft', { id: withAddr.id }, who)
    // A shopper's unpaid checkout: payment tries newest first and the signed pay link.
    await owner`update "order" set draft_source = 'checkout' where id = ${withAddr.id}`
    const tries = await owner`insert into payment (id, store_id, order_id, provider, provider_ref, status, amount_paise, attempt, error, refund_needed, created_at) values
      (gen_random_uuid(), ${storeId}, ${withAddr.id}, 'razorpay', 'parity-try-1', 'failed', 99900, 1, 'Card declined', false, now() - interval '1 hours'),
      (gen_random_uuid(), ${storeId}, ${withAddr.id}, 'razorpay', 'parity-try-2', 'captured', 99900, 2, null, true, now()) returning id`
    cleanup.push(() => owner`delete from payment where id = any(${tries.map((x) => x.id)})`)
    await compare('orders.getDraft checkout pay link [fixture]', 'orders.getDraft', { id: withAddr.id }, who)
    await owner`update "order" set draft_source = 'staff' where id = ${withAddr.id}`
    await compare('orders.getDraft staff source [fixture]', 'orders.getDraft', { id: withAddr.id }, who)
  }
  // A sent draft invoice (raw `invoiceSentAt` text) and a failed one.
  const [d] = await owner`select id from "order" where store_id = ${storeId} and status = 'draft' order by placed_at desc limit 1`
  if (d) {
    const notes = await owner`insert into notification (id, store_id, order_id, channel, template, "to", status, created_at) values
      (gen_random_uuid(), ${storeId}, ${d.id}, 'email', 'draft_invoice', 'a@parity.test', 'sent', now() - interval '2 hours'),
      (gen_random_uuid(), ${storeId}, ${d.id}, 'whatsapp', 'draft_invoice', 'a@parity.test', 'failed', now()) returning id`
    cleanup.push(() => owner`delete from notification where id = any(${notes.map((n) => n.id)})`)
    await compare('orders.listDrafts invoice sent [fixture]', 'orders.listDrafts', {}, who)
    await compare('orders.listDrafts invoice_sent tab [fixture]', 'orders.listDrafts', { status: 'invoice_sent' }, who)
    await compare('orders.draftTiles [fixture]', 'orders.draftTiles', undefined, who)
  }
  // One abandoned checkout: every cart, then automation reminders (legacy runs) beside a manual one.
  const carts = await owner`select id from cart where store_id = ${storeId} order by id`
  for (const c of carts) await compare(`orders.getAbandoned ${c.id.slice(-6)}`, 'orders.getAbandoned', { id: c.id }, who)
  await compare('orders.getAbandoned unknown', 'orders.getAbandoned', { id: storeId }, who)
  await compare('orders.getAbandoned bad id (falls back)', 'orders.getAbandoned', { id: 'x' }, who)
  const [quiet] = await owner`select c.id from cart c where c.store_id = ${storeId} and (c.email is not null or c.phone is not null)
    and not exists (select 1 from notification n where n.cart_id = c.id) order by c.id limit 1`
  if (quiet) {
    const [auto] = await owner`insert into marketing_automation (id, store_id, template, trigger, name) values (gen_random_uuid(), ${storeId}, 'abandoned_checkout', 'checkout.abandoned', 'Parity') returning id`
    const [run] = await owner`insert into marketing_automation_run (id, store_id, automation_id, trigger_key, cart_id) values (gen_random_uuid(), ${storeId}, ${auto.id}, 'parity', ${quiet.id}) returning id`
    const tie = '2026-12-20T10:00:00.123456Z'
    await owner`insert into marketing_message (id, store_id, run_id, channel, "to", status, sent_at, created_at) values
      (gen_random_uuid(), ${storeId}, ${run.id}, 'ses', 'a@parity.test', 'sent', ${tie}::text::timestamptz, now() - interval '3 days'),
      (gen_random_uuid(), ${storeId}, ${run.id}, 'whatsapp_cloud', '+910000000000', 'failed', null, now() - interval '2 days'),
      (gen_random_uuid(), ${storeId}, ${run.id}, 'ses', 'a@parity.test', 'skipped', null, now()),
      (gen_random_uuid(), ${storeId}, ${run.id}, 'ses', 'a@parity.test', 'queued', null, now())`
    const [n] = await owner`insert into notification (id, store_id, cart_id, channel, template, "to", status, created_at) values
      (gen_random_uuid(), ${storeId}, ${quiet.id}, 'email', 'checkout_recovery', 'a@parity.test', 'sent', ${tie}::text::timestamptz) returning id`
    cleanup.push(async () => {
      await owner`delete from notification where id = ${n.id}`
      await owner`delete from marketing_automation where id = ${auto.id}`
    })
    await compare('orders.getAbandoned automation reminders [fixture]', 'orders.getAbandoned', { id: quiet.id }, who)
  }
  for (const p of people.slice(1))
    for (const path of ['orders.draftTiles', 'orders.listDrafts', 'orders.listAbandoned', 'orders.abandonedStats', 'orders.getDraft', 'orders.getAbandoned'])
      await compare(`${path} [${p.label}]`, path, path.startsWith('orders.list') ? {} : path === 'orders.getDraft' ? { id: drafts[0]?.id } : path === 'orders.getAbandoned' ? { id: carts[0]?.id } : undefined, p)
}

/**
 * orders.profit: every order on the copy, then one order dressed up step by step (fee rates,
 * boxes, payments of every kind, parcels and consignments, an RTO, checkout's courier quotes,
 * abroad, cancelled), each compared after its step. Every changed row is put back exactly
 * (timestamps as text, the touch trigger skipped for the restore).
 */
extraSections.profit = async (who, storeId, people) => {
  const orders = await owner`select id, number from "order" where store_id = ${storeId} and status <> 'draft' order by number`
  for (const o of orders) await compare(`orders.profit #${o.number}`, 'orders.profit', { orderId: o.id }, who)
  await compare('orders.profit unknown', 'orders.profit', { orderId: storeId }, who)
  await compare('orders.profit bad id (falls back)', 'orders.profit', { orderId: 'x' }, who)
  for (const p of people.slice(1)) await compare(`orders.profit [${p.label}]`, 'orders.profit', { orderId: orders[0]?.id }, p)

  const byNo = (n: number) => orders.find((o) => o.number === n)?.id as string | undefined
  const [A, B, C, D] = [byNo(57), byNo(69), byNo(58), byNo(60)]
  if (!A || !B || !C || !D) return
  const run = (label: string, id = A) => compare(`orders.profit ${label} [fixture]`, 'orders.profit', { orderId: id }, who)
  const [st] = await owner`select apps::text as apps, shipping::text as shipping, gstin from store where id = ${storeId}`
  const ords = await owner`select id, shipping::text as shipping, shipping_address_id, status, payment_status, fulfillment_status, updated_at::text as at from "order" where id = any(${[A, B, C, D]})`
  const lines = await owner`select l.id, l.variant_id, l.quantity from order_line l where l.order_id = ${A} order by l.id`
  const vars = await owner`select id, box_preset_id, updated_at::text as at from variant where id = any(${lines.map((l) => l.variant_id).filter(Boolean)})`
  const made: { table: string; ids: string[] }[] = []
  const track = (table: string, rows: { id: string }[]) => made.push({ table, ids: rows.map((r) => r.id) })
  cleanup.push(async () => {
    // Rows put back first (an order may point at a fixture address), then fixtures deleted, newest first.
    await owner.begin(async (q) => {
      await q`set local session_replication_role = replica`
      await q`update store set apps = (${st.apps}::text)::jsonb, shipping = (${st.shipping}::text)::jsonb, gstin = ${st.gstin} where id = ${storeId}`
      for (const o of ords)
        await q`update "order" set shipping = (${o.shipping}::text)::jsonb, shipping_address_id = ${o.shipping_address_id}, status = ${o.status}, payment_status = ${o.payment_status}, fulfillment_status = ${o.fulfillment_status}, updated_at = (${o.at}::text)::timestamptz where id = ${o.id}`
      for (const v of vars) await q`update variant set box_preset_id = ${v.box_preset_id}, updated_at = (${v.at}::text)::timestamptz where id = ${v.id}`
    })
    await owner`delete from shipment where store_id = ${storeId} and waybill like 'PARITY%'`
    for (const m of [...made].reverse()) await owner.unsafe(`delete from "${m.table}" where id = any($1)`, [m.ids])
  })
  const nested = (path: string, value: unknown) => owner`update store set apps = jsonb_set(jsonb_set(jsonb_set(coalesce(apps, '{}'::jsonb), '{settings}', coalesce(apps->'settings', '{}'::jsonb)), '{settings,core}', coalesce(apps->'settings'->'core', '{}'::jsonb)), (${`{settings,core,${path}}`}::text)::text[], ${owner.json(value as never)}) where id = ${storeId}`

  // 1. Fee rates, boxes and couriers in the store's settings.
  await nested('profit', {
    gatewayMethodFees: { razorpay: { credit_card: { percentBps: 190 }, international_card: { percentBps: 350, fixedPaise: 300 } }, snapmint: { all: { percentBps: 600 } } },
    gatewayFees: { payu: { percentBps: 250 }, razorpay: { percentBps: 199 } },
    codFee: { percentBps: 150, fixedPaise: 3000 },
    methodFees: { upi: { percentBps: 0 }, debit_card: { percentBps: 40 } },
    defaultDeliveryPaise: 8000,
    messagePerShipmentPaise: 500,
  })
  const box = (id: string, l: number, cost: number | null, isDefault = false) => ({ id, name: id, lengthCm: l, widthCm: 10, heightCm: 10, weightGrams: 100, isDefault, costPaise: cost })
  await owner`update store set shipping = ${owner.json({ enabled: ['delhivery', 'rapidshyp'], boxPresets: [box('box-small', 10, 1500), box('box-big', 40, 4000, true), box('box-free', 50, null)] })} where id = ${storeId}`
  await run('rates and boxes, nothing booked')
  if (vars[0]) await owner`update variant set box_preset_id = 'box-small' where id = ${vars[0].id}`
  if (vars[1]) await owner`update variant set box_preset_id = 'box-free' where id = ${vars[1].id}`
  await run('named boxes')

  // 2. Payments of every kind.
  const pay = (provider: string, status: string, amount: number, extra: { fee?: number; tax?: number; method?: unknown; currency?: string; settled?: number } = {}) =>
    owner`insert into payment (id, store_id, order_id, provider, provider_ref, status, amount_paise, fee_paise, fee_tax_paise, method_detail, currency, settled_base_paise, multi_capture)
      values (gen_random_uuid(), ${storeId}, ${A}, ${provider}, ${'parity-' + provider + amount}, ${status}, ${amount}, ${extra.fee ?? null}, ${extra.tax ?? null},
      ${extra.method === undefined ? null : owner.json(extra.method as never)}, ${extra.currency ?? 'INR'}, ${extra.settled ?? null}, true) returning id`
  const pays = [
    ...(await pay('razorpay', 'captured', 50000, { method: { kind: 'card', cardType: 'credit', network: 'visa' } })),
    ...(await pay('razorpay', 'captured', 20000, { currency: 'usd', settled: 19000, method: { kind: 'card', cardType: 'credit' } })),
    ...(await pay('razorpay', 'captured', 9000, { currency: 'EUR', method: { kind: 'upi' } })),
    ...(await pay('snapmint', 'captured', 30000)),
    ...(await pay('cod', 'captured', 10000)),
    ...(await pay('payu', 'captured', 5000)),
    ...(await pay('phonepe', 'captured', 5000, { method: { kind: 'upi' } })),
    ...(await pay('cashfree', 'captured', 4000, { method: { kind: 'card', cardType: 'debit', network: 'rupay' } })),
    ...(await pay('cashfree', 'captured', 4100, { method: { kind: 'card', cardType: 'prepaid' } })),
    ...(await pay('razorpay', 'refunded', 7000, { fee: 236, tax: 36, method: { kind: 'bogus' } })),
    ...(await pay('store_credit', 'captured', 1000)),
    ...(await pay('razorpay', 'failed', 99999)),
  ]
  track('payment', pays)
  await run('payments')
  const refunds = await owner`insert into refund (id, store_id, order_id, payment_id, amount_paise, status) values
    (gen_random_uuid(), ${storeId}, ${A}, ${pays[0].id}, 12000, 'processed'), (gen_random_uuid(), ${storeId}, ${A}, ${pays[0].id}, 5000, 'failed') returning id`
  track('refund', refunds)
  await run('refunds')
  await owner`update store set gstin = '06AAACW1234A1Z5' where id = ${storeId}`
  await run('fee GST claimable (GSTIN)')

  // 3. Parcels and consignments; real charges on another order feed the estimates.
  const [loc] = await owner`select id from location where store_id = ${storeId} limit 1`
  const fos = await owner`insert into fulfillment_order (id, store_id, order_id, location_id, position, status) values
    (gen_random_uuid(), ${storeId}, ${A}, ${loc.id}, 0, 'open'), (gen_random_uuid(), ${storeId}, ${A}, ${loc.id}, 1, 'open'), (gen_random_uuid(), ${storeId}, ${A}, ${loc.id}, 2, 'cancelled') returning id`
  track('fulfillment_order', fos)
  const fols = await owner`insert into fulfillment_order_line (id, store_id, fulfillment_order_id, order_line_id, quantity) values
    (gen_random_uuid(), ${storeId}, ${fos[0].id}, ${lines[0].id}, ${lines[0].quantity}),
    (gen_random_uuid(), ${storeId}, ${fos[1].id}, ${(lines[1] ?? lines[0]).id}, 1),
    (gen_random_uuid(), ${storeId}, ${fos[2].id}, ${lines[0].id}, 1) returning id`
  track('fulfillment_order_line', fols)
  await run('parcels, nothing booked')
  const [addrB] = await owner`select shipping_address_id as id from "order" where id = ${B}`
  const ship = (order: string, provider: string, status: string, x: { fo?: string | null; charge?: number | null; packing?: number | null; insurance?: number | null; age?: string }) =>
    owner.unsafe(`insert into shipment (id, store_id, order_id, fulfillment_order_id, provider, waybill, status, courier_charge_paise, packing_cost_paise, insurance_paise, created_at)
      values (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, now() - interval '${x.age ?? '1 hour'}') returning id`,
      [storeId, order, x.fo ?? null, provider, `PARITY${Math.random().toString(36).slice(2, 10)}`, status, x.charge ?? null, x.packing ?? null, x.insurance ?? null])
  const ships = [
    ...(await ship(B, 'delhivery', 'delivered', { charge: 12000 })),
    ...(await ship(B, 'rapidshyp', 'delivered', { charge: 9900, age: '5 days' })),
    ...(await ship(B, 'delhivery', 'cancelled', { charge: 50000 })),
    ...(await ship(B, 'delhivery', 'delivered', { charge: 70000, age: '90 days' })),
  ]
  await run('estimates from real charges')
  ships.push(...(await ship(A, 'delhivery', 'in_transit', { fo: fos[0].id, charge: null, packing: 1200, insurance: 1180, age: '3 hours' })))
  ships.push(...(await ship(A, 'shiprocket', 'cancelled', { fo: fos[0].id, charge: 8000, packing: 900, age: '4 hours' })))
  ships.push(...(await ship(A, 'rapidshyp', 'delivered', { fo: fos[1].id, charge: 6100, insurance: 590, age: '2 hours' })))
  await run('booked parcels')
  // 4. Checkout's courier quotes in the order's shipping snapshot.
  const setShip = (id: string, v: unknown) => owner`update "order" set shipping = ${owner.json(v as never)} where id = ${id}`
  await setShip(A, { delivery: { route: { id: 'r1' }, courierCostPaise: 9999, parcels: [{ fulfillmentOrderId: fos[0].id, courierCostPaise: 7700 }, { fulfillmentOrderId: fos[1].id, courierCostPaise: 0 }] } })
  await run('route quotes per parcel')
  await setShip(A, { delivery: { route: null, lateQuote: { courierCostPaise: 6000, parcels: [{ fulfillmentOrderId: fos[0].id, courierCostPaise: 2500 }, { fulfillmentOrderId: fos[0].id, courierCostPaise: 500 }] } } })
  await run('late quote')
  ships.push(...(await ship(A, 'delhivery', 'manifested', { fo: null, charge: null, age: '1 hour' })))
  await run('loose consignment')
  // 5. Abroad: a one-parcel order with the shopper's courier pick, and estimates per country.
  const [us] = await owner`insert into address (id, store_id, name, line1, city, state_code, pincode, country, phone)
    select gen_random_uuid(), store_id, 'Parity Abroad', '1 Main St', 'Austin', 'TX', '73301', 'US', phone from address where id = ${addrB.id} returning id`
  if (us) {
    track('address', [us])
    await owner`update "order" set shipping_address_id = ${us.id} where id = ${C}`
    await setShip(C, { courier: { appId: 'shipglobal', courierCostPaise: 250000 } })
    await run('abroad courier pick', C)
    await setShip(C, { courier: { appId: 'shipglobal' } })
    await run('abroad, no quote, no charge abroad', C)
    ships.push(...(await ship(B, 'shipglobal', 'delivered', { charge: 180000 })))
    await owner`update "order" set shipping_address_id = ${us.id} where id = ${B}`
    await run('abroad, estimate from a charge abroad', C)
    ships.push(...(await ship(C, 'shipglobal', 'in_transit', { charge: null })))
    await run('abroad, booked, no charge yet', C)
  }
  // 6. RTO, cancelled after shipping, and an order the courier sent back.
  const [num] = await owner`select coalesce(max(number), 0) + 1 as n from return_request where store_id = ${storeId}`
  const rtos = await owner`insert into return_request (id, store_id, order_id, number, kind, status, courier_cost_paise) values (gen_random_uuid(), ${storeId}, ${A}, ${num.n}, 'rto', 'received', 5500) returning id`
  track('return_request', rtos)
  await run('RTO')
  await owner`update "order" set status = 'cancelled', payment_status = 'refunded' where id = ${A}`
  await run('cancelled after shipping, fully refunded')
  await owner`update "order" set status = 'cancelled', fulfillment_status = 'fulfilled' where id = ${D}`
  await run('cancelled, shipped outside the app', D)
  // 7. GST worked out for an order that saved none: composition store, then unparseable profit settings.
  await nested('tax', { composition: true })
  await run('composition store', D)
  await nested('profit', { codFee: { percentBps: -1 } })
  await run('profit settings that fail the schema')
  // 8. Handling days in the shipping policy (SEO, fd125c170): valid keeps the boxes, 40 fails the schema.
  const policyShip = (handlingMinDays: unknown) => owner`update store set shipping = ${owner.json({ enabled: ['delhivery'], boxPresets: [box('box-big', 40, 4000, true)], policy: { handlingMinDays, handlingMaxDays: null } } as never)} where id = ${storeId}`
  await policyShip(2)
  await run('handling days set', C)
  await policyShip(40)
  await run('handling days out of range (settings fail)', C)
}

/** customers.sheet, customers.segment, customers.overview. */
extraSections.customerReads = async (who, storeId, people) => {
  const cs = await owner`select id from customer where store_id = ${storeId} order by created_at desc`
  const ids = cs.map((c) => c.id as string)
  if (ids.length) {
    await compare('customers.sheet all', 'customers.sheet', { ids }, who)
    await compare('customers.sheet reversed, repeats, unknown', 'customers.sheet', { ids: [...ids].reverse().concat(ids[0], storeId) }, who)
    await compare('customers.sheet empty (falls back)', 'customers.sheet', { ids: [] }, who)
    await compare('customers.sheet bad id (falls back)', 'customers.sheet', { ids: ['x'] }, who)
    // A default address-book entry, an anonymised customer and a phone.
    const [a] = await owner`insert into customer_address (id, store_id, customer_id, name, line1, line2, city, state_code, pincode, phone, is_default)
      values (gen_random_uuid(), ${storeId}, ${ids[0]}, 'Parity Home', '1 MG Road', null, 'Gurugram', 'HR', '122001', '9999999999', true) returning id`
    cleanup.push(() => owner`delete from customer_address where id = ${a.id}`)
    await compare('customers.sheet default address [fixture]', 'customers.sheet', { ids: ids.slice(0, 3) }, who)
  }
  const segs = await owner`insert into customer_segment (id, store_id, name, rules) values
    (gen_random_uuid(), ${storeId}, 'Parity big spenders', ${owner.json({ match: 'all', conditions: [{ field: 'spent', op: 'gte', value: 100000 }] })}),
    (gen_random_uuid(), ${storeId}, 'Parity empty', default) returning id`
  cleanup.push(() => owner`delete from customer_segment where id = any(${segs.map((x) => x.id)})`)
  for (const sg of segs) await compare(`customers.segment ${sg.id.slice(-4)} [fixture]`, 'customers.segment', { id: sg.id }, who)
  await compare('customers.segment unknown', 'customers.segment', { id: storeId }, who)
  await compare('customers.segment bad id (falls back)', 'customers.segment', { id: 'x' }, who)
  await compare('customers.overview', 'customers.overview', undefined, who)
  // Visitors on days without a key yet (never changes the local counts), deleted at the end.
  const made: string[] = []
  cleanup.push(async () => { if (made.length) await redis.del(...made) })
  const day = (d: number) => new Date(Date.now() + 5.5 * 3_600_000 - d * 86_400_000).toISOString().slice(0, 10)
  for (const d of [0, 1, 2, 4, 8, 12]) {
    const key = `{visitors}:${storeId}:d:${day(d)}`
    if (await redis.exists(key)) continue
    made.push(key)
    await redis.pfadd(key, ...Array.from({ length: d * 3 + 1 }, (_, i) => `apirs-parity-c${i}`))
    await redis.expire(key, 3600)
  }
  await compare('customers.overview with visitors [fixture]', 'customers.overview', undefined, who)
  for (const p of people.slice(1)) {
    await compare(`customers.overview [${p.label}]`, 'customers.overview', undefined, p)
    await compare(`customers.sheet [${p.label}]`, 'customers.sheet', { ids: ids.slice(0, 2) }, p)
  }
}

/** collections.list / stats / get / products / searchProducts. */
extraSections.collections = async (who, storeId, people) => {
  await compare('collections.list', 'collections.list', undefined, who)
  await compare('collections.stats', 'collections.stats', undefined, who)
  const cols = await owner`select id, title from collection where store_id = ${storeId} order by title`
  for (const c of cols) {
    await compare(`collections.get ${c.title}`, 'collections.get', { id: c.id }, who)
    await compare(`collections.products ${c.title}`, 'collections.products', { collectionId: c.id }, who)
  }
  await compare('collections.get unknown', 'collections.get', { id: storeId }, who)
  await compare('collections.get bad id (falls back)', 'collections.get', { id: 'x' }, who)
  for (const [label, input] of [
    ['default', {}], ['page 2', { page: 2, perPage: 5 }], ['featured', { tab: 'featured' }], ['on sale', { tab: 'onSale' }],
    ['out of stock', { tab: 'outOfStock' }], ['all tab', { tab: 'all', perPage: 100 }], ['search', { search: '  pad ' }],
    ['search none', { search: 'zzzz-nothing' }], ['search %', { search: '%' }], ['big page', { page: 1000 }],
    ['bad perPage (falls back)', { perPage: 101 }], ['bad tab (falls back)', { tab: 'x' }],
  ] as [string, unknown][]) await compare(`collections.products ${label}`, 'collections.products', input, who)
  if (cols[0]) await compare('collections.products one collection + search + on sale', 'collections.products', { collectionId: cols[0].id, search: 'a', tab: 'onSale' }, who)
  for (const [label, input] of [['default', {}], ['search', { search: 'pad', limit: 5 }], ['blank', { search: '   ' }], ['bad limit (falls back)', { limit: 51 }]] as [string, unknown][])
    await compare(`collections.searchProducts ${label}`, 'collections.searchProducts', input, who)
  // An empty manual collection with a picture.
  const [m] = await owner`select id from media where store_id = ${storeId} limit 1`
  const [c] = await owner`insert into collection (id, store_id, handle, title, kind, image_media_id, status) values (gen_random_uuid(), ${storeId}, 'parity-empty', 'Parity empty', 'manual', ${m?.id ?? null}, 'draft') returning id`
  cleanup.push(() => owner`delete from collection where id = ${c.id}`)
  await compare('collections.get empty with picture [fixture]', 'collections.get', { id: c.id }, who)
  await compare('collections.list with empty [fixture]', 'collections.list', undefined, who)
  await compare('collections.stats with empty [fixture]', 'collections.stats', undefined, who)
  for (const p of people.slice(1)) {
    await compare(`collections.list [${p.label}]`, 'collections.list', undefined, p)
    await compare(`collections.products [${p.label}]`, 'collections.products', {}, p)
  }
}

/**
 * discounts.list / stats / get. The copy has no discounts: seven are made (every lifecycle,
 * type and kind, an app-managed one, odd JSON), with uses on real orders and two orders made
 * to look imported with a code; every row is put back.
 */
extraSections.discounts = async (who, storeId, people) => {
  await compare('discounts.list empty store', 'discounts.list', {}, who)
  await compare('discounts.stats empty store', 'discounts.stats', undefined, who)
  const day = 86_400_000
  const at = (d: number) => new Date(Date.now() + d * day).toISOString()
  const mk = (x: Record<string, unknown>) => owner`insert into discount ${owner({ id: crypto.randomUUID(), store_id: storeId, method: 'percent', value: 10, ...x } as never)} returning id`
  const rows = [
    ...(await mk({ title: 'Parity WELCOME10', kind: 'code', code: 'WELCOME10', type: 'order', used_count: 3, usage_limit: 3, created_at: at(-9) })),
    ...(await mk({ title: 'Parity pads 15%', kind: 'automatic', type: 'products', applies_to: 'products', applies_to_ids: owner.json(['a', 'b', 'c']), product_values: owner.json({ a: 5 }), starts_at: at(2), created_at: at(-8) })),
    ...(await mk({ title: 'Parity old sale', kind: 'code', code: 'oldsale', type: 'order', ends_at: at(-1), usage_limit: 100, used_count: 4, created_at: at(-7) })),
    ...(await mk({ title: 'Parity off', kind: 'code', code: 'OFF', type: 'bxgy', status: 'disabled', bxgy: owner.json({ buy: 2, get: 1 }), created_at: at(-6) })),
    ...(await mk({ title: 'Parity free ship', kind: 'automatic', type: 'shipping', method: 'free_shipping', value: 0, shipping_states: owner.json(['HR', 'DL']), max_shipping_paise: 9900, customer_eligibility: 'customers', eligible_ids: owner.json(['x']), created_at: at(-5) })),
    ...(await mk({ title: 'Parity tiers', kind: 'automatic', type: 'products', tiers: owner.json([{ q: 2 }, { q: 3 }]), managed_by: 'quantity-breaks', starts_at: at(-3), ends_at: at(5), created_at: at(-4) })),
    ...(await mk({ title: 'Parity combo', kind: 'code', code: 'COMBO', type: 'combo', combos: owner.json([{ items: [] }]), tiers: owner.json({ odd: true }), customer_eligibility: 'segments', eligible_ids: owner.json([]), created_at: at(-3) })),
  ]
  cleanup.push(() => owner`delete from discount where id = any(${rows.map((r) => r.id)})`)
  const ords = await owner`select id, status, discount_code, imported_from, updated_at::text as at from "order" where store_id = ${storeId} and status <> 'draft' order by number desc limit 4`
  cleanup.push(() =>
    owner.begin(async (q) => {
      await q`set local session_replication_role = replica`
      for (const o of ords) await q`update "order" set discount_code = ${o.discount_code}, imported_from = ${o.imported_from}, updated_at = (${o.at}::text)::timestamptz where id = ${o.id}`
    }),
  )
  const uses = await owner`insert into discount_usage (id, store_id, discount_id, order_id, amount_paise, counted, created_at) values
    (gen_random_uuid(), ${storeId}, ${rows[0].id}, ${ords[0].id}, 1500, true, now() - interval '2 days'),
    (gen_random_uuid(), ${storeId}, ${rows[0].id}, ${ords[1].id}, 900, true, now() - interval '40 days'),
    (gen_random_uuid(), ${storeId}, ${rows[0].id}, ${ords[2].id}, 700, false, now()),
    (gen_random_uuid(), ${storeId}, ${rows[2].id}, ${ords[1].id}, 300, true, now() - interval '1 days') returning id`
  cleanup.push(() => owner`delete from discount_usage where id = any(${uses.map((u) => u.id)})`)
  await owner`update "order" set imported_from = 'shopify', discount_code = 'welcome10, OLDSALE' where id = ${ords[3].id}`
  await owner`update "order" set imported_from = 'shopify', discount_code = 'OLD SALE' where id = ${ords[2].id}`
  await compare('discounts.stats [fixture]', 'discounts.stats', undefined, who)
  for (const [label, input] of [
    ['default', {}], ['page 2', { page: 2, perPage: 3 }], ['search', { search: ' welcome ' }], ['search code', { search: 'combo' }],
    ['active tab', { lifecycle: 'active' }], ['scheduled tab', { lifecycle: 'scheduled' }], ['expired tab', { lifecycle: 'expired' }], ['disabled tab', { lifecycle: 'disabled' }],
    ['lifecycles', { lifecycles: ['active', 'expired'] }], ['types', { types: ['shipping', 'bxgy'] }], ['kinds', { kinds: ['automatic'] }],
    ['window', { activeFrom: at(0), activeTo: at(3) }], ['used', { usedMin: 1, usedMax: 3 }], ['limit reached', { limitReached: true }],
    ['limit not reached', { limitReached: false }], ['managed', { managedBy: [' quantity-breaks '] }], ['tab + filters', { lifecycle: 'active', types: ['order', 'products'], kinds: ['code', 'automatic'] }],
    ['bad perPage (falls back)', { perPage: 101 }], ['bad type (falls back)', { types: ['x'] }], ['bad date (falls back)', { activeFrom: '2026-01-01' }],
  ] as [string, unknown][]) await compare(`discounts.list ${label} [fixture]`, 'discounts.list', input, who)
  for (const r of rows) await compare(`discounts.get ${r.id.slice(-4)} [fixture]`, 'discounts.get', { id: r.id }, who)
  await compare('discounts.get unknown', 'discounts.get', { id: storeId }, who)
  await compare('discounts.get bad id (falls back)', 'discounts.get', { id: 'x' }, who)
  for (const p of people.slice(1)) {
    await compare(`discounts.list [${p.label}]`, 'discounts.list', {}, p)
    await compare(`discounts.get [${p.label}]`, 'discounts.get', { id: rows[0].id }, p)
  }
}

/** shipments.counts, plus how undefined input is treated by object inputs whose keys are all optional. */
extraSections.shipmentCounts = async (who, storeId, people) => {
  await compare('shipments.counts', 'shipments.counts', undefined, who)
  await compare('shipments.counts {}', 'shipments.counts', {}, who)
  await compare('shipments.counts delhivery', 'shipments.counts', { provider: ' delhivery ' }, who)
  await compare('shipments.counts blank provider (falls back)', 'shipments.counts', { provider: '' }, who)
  const [o] = await owner`select id from "order" where store_id = ${storeId} and status <> 'draft' order by number desc limit 1`
  const ships = await owner.unsafe(`insert into shipment (id, store_id, order_id, provider, waybill, status, pickup_id, ndr_status, created_at) values
    (gen_random_uuid(), $1, $2, 'delhivery', 'PARITYC1', 'created', null, 'none', now()),
    (gen_random_uuid(), $1, $2, 'delhivery', 'PARITYC2', 'in_transit', null, 'pending', now() - interval '3 days'),
    (gen_random_uuid(), $1, $2, 'rapidshyp', 'PARITYC3', 'delivered', null, 'none', now()),
    (gen_random_uuid(), $1, $2, 'rapidshyp', 'PARITYC4', 'lost', null, 'none', now() - interval '9 days') returning id`, [storeId, o.id])
  cleanup.push(() => owner`delete from shipment where id = any(${ships.map((x) => x.id)})`)
  await compare('shipments.counts [fixture]', 'shipments.counts', undefined, who)
  await compare('shipments.counts delhivery [fixture]', 'shipments.counts', { provider: 'delhivery' }, who)
  for (const p of people.slice(1)) await compare(`shipments.counts [${p.label}]`, 'shipments.counts', undefined, p)
  await compare('collections.products undefined input (falls back)', 'collections.products', undefined, who)
  await compare('discounts.list undefined input (falls back)', 'discounts.list', undefined, who)
  await compare('collections.searchProducts undefined input (falls back)', 'collections.searchProducts', undefined, who)
  await compare('orders.listDrafts undefined input (falls back)', 'orders.listDrafts', undefined, who)
  await compare('orders.listAbandoned undefined input (falls back)', 'orders.listAbandoned', undefined, who)
  await compare('orders.abandonedStats undefined input', 'orders.abandonedStats', undefined, who)
  for (const proc of ['orders.list', 'orders.ids', 'orders.listPage', 'products.list', 'products.getPage', 'customers.list'])
    await compare(`${proc} undefined input (falls back)`, proc, undefined, who)
}

/**
 * shipments.list / shipments.get. The copy has no shipments: eleven are made over four orders
 * (every tab, a pickup, tracking scans, keyed and on-demand labels, a hand-typed courier, a
 * lost claim), first with no courier app installed, then with Delhivery, RapidShyp and
 * Shiprocket installed (store.apps put back as it was).
 */
extraSections.shipments = async (who, storeId, people) => {
  await compare('shipments.list empty', 'shipments.list', {}, who)
  const ords = await owner`select id from "order" where store_id = ${storeId} and status <> 'draft' order by number desc limit 6`
  const [store] = await owner`select apps::text as apps from store where id = ${storeId}`
  const day = 86_400_000
  const ago = (d: number) => new Date(Date.now() - d * day).toISOString()
  const [pk] = await owner`insert into shipment_pickup (id, store_id, provider, scheduled_for, time_from) values (gen_random_uuid(), ${storeId}, 'delhivery', current_date - 1, '10:00') returning id`
  const ev = (...at: unknown[]) => owner.json({ events: at.map((a) => ({ at: a, status: 'x' })) } as never)
  const rows: Record<string, unknown>[] = [
    { order_id: ords[0].id, provider: 'delhivery', waybill: 'PARITYS1', status: 'created', label_url: 'https://track.delhivery.com/api/p/packing_slip?wbns=1', created_at: ago(0.1), weight_grams: 500 },
    { order_id: ords[0].id, provider: 'delhivery', waybill: 'PARITYS2', status: 'created', pickup_id: pk.id, created_at: ago(1), insured: true },
    { order_id: ords[1].id, provider: 'rapidshyp', waybill: 'PARITYS3', status: 'in_transit', label_url: 'https://x.test/l.pdf', tracking: ev('2026-12-20T10:00:00Z', '2026-12-21T09:30:00.123456+05:30', null, ''), created_at: ago(9) },
    { order_id: ords[1].id, provider: 'rapidshyp', waybill: 'PARITYS4', status: 'cancelled', label_url: 'https://x.test/c.pdf', created_at: ago(3) },
    { order_id: ords[2].id, provider: 'shiprocket', waybill: 'PARITYS5', status: 'picked_up', pickup_id: pk.id, ndr_status: 'pending', created_at: ago(12) },
    { order_id: ords[2].id, provider: 'Bluedart manual', waybill: 'PARITYS6', status: 'out_for_delivery', tracking: owner.json({ events: 'no' } as never), created_at: ago(2) },
    { order_id: ords[3].id, provider: 'fake', waybill: 'PARITYS7', status: 'delivered', created_at: ago(20), ndr_status: 'resolved' },
    { order_id: ords[3].id, provider: 'delhivery', waybill: 'PARITYS8', status: 'rto', created_at: ago(30), ndr_status: 'action_taken' },
    { order_id: ords[4].id, provider: 'delhivery', waybill: 'PARITYS9', status: 'lost', lost_at: ago(1), claim_status: 'filed', claim_amount_paise: 99900, claim_note: 'box lost', created_at: ago(40) },
    { order_id: ords[5].id, provider: 'shipway', waybill: 'PARITYS10', status: 'in_transit', tracking: ev(), created_at: ago(5), service_label: 'Surface' },
  ]
  const made: string[] = []
  for (const r of rows) {
    const [x] = await owner`insert into shipment ${owner({ id: crypto.randomUUID(), store_id: storeId, ...r } as never)} returning id`
    made.push(x.id)
  }
  cleanup.push(async () => {
    await owner`delete from shipment where id = any(${made}) or (store_id = ${storeId} and waybill = 'PARITYS11')`
    await owner`delete from shipment_pickup where id = ${pk.id}`
  })
  cleanup.push(() =>
    owner.begin(async (q) => {
      await q`set local session_replication_role = replica`
      await q`update store set apps = (${store.apps}::text)::jsonb where id = ${storeId}`
    }),
  )
  const lists: [string, unknown][] = [
    ['default', {}], ['page 2', { page: 2, perPage: 4 }], ['search awb', { search: ' parітys1 '.replace('і', 'i') }], ['search number', { search: '#72' }],
    ['search pincode', { search: '1' }], ['status', { status: ['created', 'in_transit'] }], ['status odd', { status: ['nope'] }], ['booked tab', { status: ['created'], onPickup: false }],
    ['pickup tab', { status: ['created'], onPickup: true }], ['ndr', { ndrStatus: ['pending', 'action_taken'] }], ['provider', { provider: 'delhivery' }],
    ['booked window', { bookedFrom: ago(10), bookedTo: ago(0.5) }], ['cod', { paymentMethod: 'cod' }], ['prepaid', { paymentMethod: 'prepaid' }],
    ['bad ndr (falls back)', { ndrStatus: ['x'] }], ['bad perPage (falls back)', { perPage: 0 }],
  ]
  const run = async (tag: string) => {
    for (const [label, input] of lists) await compare(`shipments.list ${label} [${tag}]`, 'shipments.list', input, who)
    for (const [n, id] of made.entries()) await compare(`shipments.get S${n + 1} [${tag}]`, 'shipments.get', { id }, who)
  }
  await run('no courier apps')
  await owner`update store set apps = jsonb_set(apps, '{installed}', (apps->'installed') || '["delhivery","rapidshyp","shiprocket"]'::jsonb) where id = ${storeId}`
  await run('courier apps')
  /* A scan time JS reads loosely ("20 Dec 2026"): the list hands back to TS (Rust unit test), get answers. */
  const [odd] = await owner`insert into shipment ${owner({ id: crypto.randomUUID(), store_id: storeId, order_id: ords[5].id, provider: 'delhivery', waybill: 'PARITYS11', status: 'in_transit', tracking: ev('20 Dec 2026'), created_at: ago(50) } as never)} returning id`
  await compare('shipments.get odd scan time', 'shipments.get', { id: odd.id }, who)
  await owner`delete from shipment where id = ${odd.id}`
  await compare('shipments.get unknown', 'shipments.get', { id: storeId }, who)
  await compare('shipments.get bad id (falls back)', 'shipments.get', { id: 'x' }, who)
  await compare('shipments.list undefined input (falls back)', 'shipments.list', undefined, who)
  for (const p of people.slice(1)) {
    await compare(`shipments.list [${p.label}]`, 'shipments.list', {}, p)
    await compare(`shipments.get [${p.label}]`, 'shipments.get', { id: made[0] }, p)
  }
}

/** analytics.reports / savedReports / getSavedReport over five fixture saved reports. */
extraSections.reports = async (who, storeId, people) => {
  await compare('analytics.reports', 'analytics.reports', undefined, who)
  await compare('analytics.savedReports empty', 'analytics.savedReports', undefined, who)
  const unavailable = (await import('../../../packages/api/src/services/analytics-reports')).REPORTS.find((r) => !r.available)?.slug ?? 'none'
  const mk = (slug: string, name: string, mins: number, query: string | null = null) =>
    owner`insert into saved_report (id, store_id, name, report_slug, range, query, created_by, created_at, updated_at)
      values (gen_random_uuid(), ${storeId}, ${name}, ${slug}, ${owner.json({ key: '7d', compare: 'previous' } as never)}, ${query}, null, now() - make_interval(mins => ${mins}), now()) returning id`
  const rows = [
    ...(await mk('sales-over-time', 'Weekly sales', 5)),
    ...(await mk('query', 'My query', 4, 'show orders\nfrom sales')),
    ...(await mk('answer', 'AI table', 3, '{"columns":[],"rows":[]}')),
    ...(await mk(unavailable, 'Gone report', 2)),
    ...(await mk('no-such-report', 'Unknown', 1)),
  ]
  cleanup.push(() => owner`delete from saved_report where id = any(${rows.map((r) => r.id)})`)
  await compare('analytics.savedReports [fixture]', 'analytics.savedReports', undefined, who)
  for (const [n, r] of rows.entries()) await compare(`analytics.getSavedReport ${n} [fixture]`, 'analytics.getSavedReport', { id: r.id }, who)
  await compare('analytics.getSavedReport unknown', 'analytics.getSavedReport', { id: storeId }, who)
  await compare('analytics.getSavedReport bad id (falls back)', 'analytics.getSavedReport', { id: 'x' }, who)
  for (const p of people.slice(1)) {
    await compare(`analytics.reports [${p.label}]`, 'analytics.reports', undefined, p)
    await compare(`analytics.savedReports [${p.label}]`, 'analytics.savedReports', undefined, p)
  }
}

/**
 * analytics.overview over every range on real data, then with fixtures: imported traffic days
 * (store rows), two orders made to look imported with gateway names, one marked as tracked.
 */
extraSections.overview = async (who, storeId, people) => {
  const ist = (d: number) => new Date(Date.now() + 5.5 * 3_600_000 + d * 86_400_000).toISOString().slice(0, 10)
  const ranges: [string, unknown][] = [
    ['no range', {}], ['today', { range: { key: 'today' } }], ['7d', { range: { key: '7d' } }], ['30d', { range: { key: '30d' } }],
    ['90d', { range: { key: '90d' } }], ['30d vs year', { range: { key: '30d', compare: 'year' } }], ['7d none', { range: { key: '7d', compare: 'none' } }],
    ['custom', { range: { key: 'custom', from: ist(-20), to: ist(-3) } }], ['custom one day', { range: { key: 'custom', from: ist(-5), to: ist(-5) } }],
    ['custom reversed', { range: { key: 'custom', from: ist(-2), to: ist(-9) } }], ['custom too long', { range: { key: 'custom', from: '2025-01-01', to: ist(0) } }],
    ['custom leap year', { range: { key: 'custom', from: '2024-02-29', to: '2024-03-05', compare: 'year' } }], ['custom no to', { range: { key: 'custom', from: ist(-4) } }],
    ['key only default', { range: {} }],
    ['bad day (falls back)', { range: { key: 'custom', from: '2026-02-30', to: '2026-03-01' } }], ['bad key (falls back)', { range: { key: 'week' } }],
    ['null range (falls back)', { range: null }], ['undefined input (falls back)', undefined],
  ]
  for (const [label, input] of ranges) await compare(`analytics.overview ${label}`, 'analytics.overview', input, who)
  const ords = await owner`select id, import_meta::text as im, attribution::text as at, imported_from, payment_method as pm, updated_at::text as up from "order" where store_id = ${storeId} and status not in ('draft', 'cancelled') order by placed_at desc limit 3`
  cleanup.push(() =>
    owner.begin(async (q) => {
      await q`set local session_replication_role = replica`
      for (const o of ords)
        await q`update "order" set import_meta = (${o.im}::text)::jsonb, attribution = (${o.at}::text)::jsonb, imported_from = ${o.imported_from}, payment_method = ${o.pm}, updated_at = (${o.up}::text)::timestamptz where id = ${o.id}`
    }),
  )
  const days = [ist(-1), ist(-4), ist(-10), ist(-35)]
  cleanup.push(() => owner`delete from imported_traffic_day where store_id = ${storeId} and day = any(${days}::date[])`)
  for (const [n, d] of days.entries()) await owner`insert into imported_traffic_day (store_id, day, sessions, visitors) values (${storeId}, ${d}, ${40 + n}, ${30 + n})`
  await owner`update "order" set imported_from = 'shopify', import_meta = ${owner.json({ paymentMethod: 'Razorpay Secure, gift_card' } as never)}, payment_method = null where id = ${ords[0].id}`
  await owner`update "order" set import_meta = ${owner.json({ paymentMethod: ' Bank Deposit' } as never)}, payment_method = null where id = ${ords[1].id}`
  await owner`update "order" set attribution = ${owner.json({ channel: 'instagram' } as never)} where id = ${ords[2].id}`
  for (const [label, input] of ranges.slice(0, 9)) await compare(`analytics.overview ${label} [fixture]`, 'analytics.overview', input, who)
  for (const p of people.slice(1)) await compare(`analytics.overview [${p.label}]`, 'analytics.overview', { range: { key: '30d' } }, p)
}

/** analytics.report: Sales over time (and unknown slugs, which fall back to it) in Rust; other reports hand back. */
extraSections.report = async (who, storeId, people) => {
  const ist = (d: number) => new Date(Date.now() + 5.5 * 3_600_000 + d * 86_400_000).toISOString().slice(0, 10)
  const cases: [string, unknown][] = [
    ['sales 30d', { slug: 'sales-over-time' }], ['sales today', { slug: 'sales-over-time', range: { key: 'today' } }],
    ['sales 7d', { slug: ' sales-over-time ', range: { key: '7d' } }], ['sales 90d', { slug: 'sales-over-time', range: { key: '90d' } }],
    ['sales none', { slug: 'sales-over-time', range: { key: '30d', compare: 'none' } }], ['sales year', { slug: 'sales-over-time', range: { key: '30d', compare: 'year' } }],
    ['sales custom', { slug: 'sales-over-time', range: { key: 'custom', from: ist(-25), to: ist(-2) } }],
    ['unknown slug', { slug: 'no-such-report', range: { key: '7d' } }],
    ['profit by month', { slug: 'profit-by-month' }],
    ['blank slug (falls back)', { slug: '  ' }], ['no slug (falls back)', {}], ['bad range (falls back)', { slug: 'sales-over-time', range: { key: 'x' } }],
  ]
  for (const [label, input] of cases) await compare(`analytics.report ${label}`, 'analytics.report', input, who)
  const [o] = await owner`select p.order_id, p.id from payment p join "order" o on o.id = p.order_id where p.store_id = ${storeId} and o.status not in ('draft', 'cancelled') order by o.placed_at desc limit 1`
  const [rf] = await owner`insert into refund (id, store_id, order_id, payment_id, amount_paise, status, reason, created_at) values (gen_random_uuid(), ${storeId}, ${o.order_id}, ${o.id}, 12300, 'processed', 'parity', now() - interval '2 days') returning id`
  cleanup.push(() => owner`delete from refund where id = ${rf.id}`)
  for (const [label, input] of cases.slice(0, 7)) await compare(`analytics.report ${label} [refund fixture]`, 'analytics.report', input, who)
  for (const p of people.slice(1)) await compare(`analytics.report [${p.label}]`, 'analytics.report', { slug: 'sales-over-time' }, p)
}

/** customers.segments: no segments, then 22 fixture segments covering every field and op, any/all, odd values. */
extraSections.segments = async (who, storeId, people) => {
  await compare('customers.segments none', 'customers.segments', undefined, who)
  const [bought] = await owner`select v.product_id from order_line l join "order" o on o.id = l.order_id join variant v on v.id = l.variant_id where o.store_id = ${storeId} and o.customer_id is not null and o.status not in ('draft', 'cancelled') limit 1`
  const cs = await owner`select id, tags, accepts_marketing, gstin, updated_at::text as up from customer where store_id = ${storeId} order by created_at limit 3`
  const [ct] = await owner`select id, status, customer_id, updated_at::text as up from cart where store_id = ${storeId} order by created_at limit 1`
  cleanup.push(() =>
    owner.begin(async (q) => {
      await q`set local session_replication_role = replica`
      for (const c of cs) await q`update customer set tags = ${c.tags}, accepts_marketing = ${c.accepts_marketing}, gstin = ${c.gstin}, updated_at = (${c.up}::text)::timestamptz where id = ${c.id}`
      if (ct) await q`update cart set status = ${ct.status}, customer_id = ${ct.customer_id}, updated_at = (${ct.up}::text)::timestamptz where id = ${ct.id}`
    }),
  )
  await owner`update customer set tags = ${['VIP ', 'demo']}, accepts_marketing = true where id = ${cs[0].id}`
  await owner`update customer set gstin = ' 06ABCDE1234F1Z5 ' where id = ${cs[1].id}`
  if (ct) await owner`update cart set status = 'abandoned', customer_id = ${cs[2].id}, updated_at = now() where id = ${ct.id}`
  const c = (field: string, op: string, value: string) => ({ field, op, value })
  const segs: [string, unknown][] = [
    ['Everyone', { match: 'all', conditions: [] }],
    ['Big spenders', { match: 'all', conditions: [c('spend', 'gte', '500000')] }],
    ['Spend between', { match: 'all', conditions: [c('spend', 'between', '1000, 20000000')] }],
    ['Spend open top', { match: 'all', conditions: [c('spend', 'between', '100000')] }],
    ['Two orders', { match: 'all', conditions: [c('orders', 'eq', '2')] }],
    ['Haryana or Delhi', { match: 'any', conditions: [c('state', 'eq', ' hr '), c('state', 'eq', 'DL')] }],
    ['Not MH', { match: 'all', conditions: [c('state', 'neq', 'MH')] }],
    ['VIP tag', { match: 'all', conditions: [c('tag', 'contains', 'vip')] }],
    ['Not demo', { match: 'all', conditions: [c('tag', 'neq', 'demo')] }],
    ['Blank tag', { match: 'all', conditions: [c('tag', 'neq', '  ')] }],
    ['Recent buyers', { match: 'all', conditions: [c('last_order_days', 'lte', '30')] }],
    ['Lapsed', { match: 'all', conditions: [c('last_order_days', 'gte', '10.5abc')] }],
    ['Marketing', { match: 'all', conditions: [c('marketing', 'eq', 'true')] }],
    ['Business', { match: 'all', conditions: [c('business', 'eq', 'true')] }],
    ['AOV', { match: 'all', conditions: [c('aov', 'between', '50000,')] }],
    ['City', { match: 'any', conditions: [c('city', 'contains', 'pur'), c('city', 'eq', 'sonipat')] }],
    ['New customers', { match: 'all', conditions: [c('customer_days', 'lte', '60')] }],
    ['First order', { match: 'all', conditions: [c('first_order_days', 'between', '0,40')] }],
    ['Bought product', { match: 'all', conditions: [c('product', 'eq', ` ${bought?.product_id ?? 'none'} `)] }],
    ['COD and RTO', { match: 'any', conditions: [c('cod_orders', 'gte', '1'), c('rto_orders', 'gte', '1')] }],
    ['Abandoned', { match: 'all', conditions: [c('abandoned_cart', 'eq', 'true')] }],
    ['Odd field and op', { match: 'whatever', conditions: [c('xyz', 'lte', '1e9'), c('spend', 'zz', '1')] }],
    ['Number values', { match: 'any', conditions: [{ field: 'orders', op: 'gte', value: 2 }, { field: 'spent', op: 'gte', value: 100000 }, { field: 'marketing', op: 'eq', value: 1 }] }],
  ]
  const made: string[] = []
  for (const [name, rules] of segs) {
    const [x] = await owner`insert into customer_segment (id, store_id, name, rules) values (gen_random_uuid(), ${storeId}, ${name}, ${owner.json(rules as never)}) returning id`
    made.push(x.id)
  }
  cleanup.push(() => owner`delete from customer_segment where id = any(${made})`)
  await compare('customers.segments [fixture]', 'customers.segments', undefined, who)
  await owner`delete from customer_segment where id = any(${made.slice(15)})`
  await compare('customers.segments no extras [fixture]', 'customers.segments', undefined, who)
  for (const p of people.slice(1)) await compare(`customers.segments [${p.label}]`, 'customers.segments', undefined, p)
}

/** analytics.report: every report built in Rust (sales.ts) over several ranges, then with fixtures. */
/**
 * TS sorts report rows by one column with a stable sort over rows in database arrival order, and
 * that order changes with the query plan (postgres-js switches a prepared statement to a generic
 * plan after five runs), so rows tied on the sort column come back in either order. Rows (and
 * chart bars) tied on it are put in key order on both sides before comparing.
 */
const SORT_COLUMN: Record<string, string> = { 'cod-vs-prepaid': 'orders', 'discount-performance': 'totalSales', 'payments-by-method': 'amount', 'gross-to-net': '-', 'orders-by-status': 'orders', 'orders-by-payment-status': 'orders', 'shipping-by-courier': 'shipments', 'rto-by-state': 'rto|shipments', 'rto-by-pincode': 'rto|shipments', 'rto-by-payment': 'rto|shipments', 'refunds-by-reason': 'refunded', 'returns-by-product': 'returned', 'first-time-vs-returning': '-', 'customer-cohorts': '-', 'inventory-on-hand': 'onHand', 'sell-through': 'sold|sellThrough', 'days-of-cover': 'daysOfCover', 'abc-analysis': '-', 'low-stock': 'available|sold', 'profit-by-month': '-', 'profit-by-product': 'profit', 'product-payback': 'putIn' }
/**
 * Averages of hours and days (fulfilment reports) are float sums over rows in that same arrival
 * order, so their last digit can move between two TS calls too: fractions are compared to 12
 * significant digits. Whole numbers (money, counts) stay exact.
 */
function roundFractions(v: unknown): unknown {
  if (typeof v === 'number') return Number.isInteger(v) ? v : Number(v.toPrecision(12))
  if (Array.isArray(v)) return v.map(roundFractions)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, roundFractions(x)]))
  return v
}
function tiesInKeyOrder(slug: string) {
  return (raw: unknown) => {
    const json = roundFractions(raw)
    const j = json as { rows?: { key: string; values: Record<string, unknown> }[]; chart?: { label: string; value: number }[] } | undefined
    if (!j?.rows) return json
    const col = SORT_COLUMN[slug] ?? (j.rows[0] && 'grossSales' in j.rows[0].values ? 'grossSales' : 'totalSales')
    const runs = <T,>(xs: T[], val: (x: T) => unknown, key: (x: T) => string) => {
      const out: T[] = []
      for (let i = 0; i < xs.length; ) {
        let k = i
        while (k < xs.length && val(xs[k] as T) === val(xs[i] as T)) k++
        out.push(...xs.slice(i, k).sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)))
        i = k
      }
      return out
    }
    return {
      ...j,
      rows: col === '-' || 'day' in (j.rows[0]?.values ?? {}) ? j.rows : runs(j.rows, (r) => col.split('|').map((c) => r.values[c]).join('|'), (r) => r.key),
      chart: col === '-' || !j.chart || 'day' in (j.rows[0]?.values ?? {}) || slug === 'payments-by-method' ? j.chart : runs(j.chart, (c) => c.value, (c) => c.label),
    }
  }
}
const RUST_REPORTS = ['sales-over-time', 'sales-by-product', 'sales-by-variant', 'sales-by-vendor', 'sales-by-product-type', 'sales-by-state', 'sales-by-pincode', 'sales-by-payment-method', 'sales-by-channel', 'cod-vs-prepaid', 'discount-performance', 'gross-to-net', 'orders-over-time', 'aov-over-time', 'orders-by-status', 'orders-by-payment-status', 'payments-by-method', 'fulfilment-time', 'shipping-by-courier', 'rto-by-state', 'rto-by-pincode', 'rto-by-payment', 'refunds-by-reason', 'returns-by-product', 'customers-over-time', 'first-time-vs-returning', 'customer-cohorts', 'top-customers', 'inventory-on-hand', 'sell-through', 'days-of-cover', 'abc-analysis', 'low-stock', 'profit-by-month', 'profit-by-product', 'product-payback']
extraSections.reportBuilders = async (who, storeId, people) => {
  const ranges: [string, unknown][] = [['30d', { key: '30d' }], ['7d none', { key: '7d', compare: 'none' }], ['90d year', { key: '90d', compare: 'year' }], ['today', { key: 'today' }]]
  const run = async (tag: string, slugs = RUST_REPORTS) => {
    for (const slug of slugs) for (const [label, range] of ranges) await compare(`analytics.report ${slug} ${label}${tag}`, 'analytics.report', { slug, range }, who, tiesInKeyOrder(slug))
  }
  await run('')
  const ords = await owner`select id, payment_method, attribution::text as at, updated_at::text as up from "order" where store_id = ${storeId} and status not in ('draft', 'cancelled') order by placed_at desc limit 4`
  cleanup.push(() =>
    owner.begin(async (q) => {
      await q`set local session_replication_role = replica`
      for (const o of ords) await q`update "order" set attribution = (${o.at}::text)::jsonb, updated_at = (${o.up}::text)::timestamptz where id = ${o.id}`
    }),
  )
  await owner`update "order" set attribution = ${owner.json({ channel: 'paid_social', source: 'instagram', medium: 'cpc', campaign: 'xmas' } as never)} where id = ${ords[0].id}`
  await owner`update "order" set attribution = ${owner.json({ channel: 'newsletter_x', source: '', medium: 'email' } as never)} where id = ${ords[1].id}`
  const [d] = await owner`insert into discount (id, store_id, title, kind, code, method, value) values (gen_random_uuid(), ${storeId}, 'Parity report code', 'code', 'PARITYREP', 'percent', 10) returning id`
  const uses = await owner`insert into discount_usage (id, store_id, discount_id, order_id, amount_paise, counted) values
    (gen_random_uuid(), ${storeId}, ${d.id}, ${ords[0].id}, 1000, true), (gen_random_uuid(), ${storeId}, ${d.id}, ${ords[2].id}, 2500, true) returning id`
  const ships = await owner.unsafe(`insert into shipment (id, store_id, order_id, provider, waybill, status, tracking) values
    (gen_random_uuid(), $1, $2, 'delhivery', 'PARITYR1', 'rto', null),
    (gen_random_uuid(), $1, $3, 'delhivery', 'PARITYR2', 'delivered', '{"events":[{"status":"delivered","at":"2026-12-20T10:00:00Z"}]}'),
    (gen_random_uuid(), $1, $4, 'delhivery', 'PARITYR3', 'delivered', null),
    (gen_random_uuid(), $1, $2, 'rapidshyp', 'PARITYR4', 'in_transit', null),
    (gen_random_uuid(), $1, $3, 'rapidshyp', 'PARITYR5', 'rto', null) returning id`, [storeId, ords[1].id, ords[2].id, ords[3].id])
  cleanup.push(async () => {
    await owner`delete from shipment where id = any(${ships.map((x) => x.id)})`
    await owner`delete from discount_usage where id = any(${uses.map((x) => x.id)})`
    await owner`delete from discount where id = ${d.id}`
  })
  const exps = await owner`insert into monthly_expense (id, store_id, series_id, name, category, amount_paise, starts_on, ends_on) values
    (gen_random_uuid(), ${storeId}, gen_random_uuid(), 'Parity rent', 'rent', 2500000, '2026-01-01', null),
    (gen_random_uuid(), ${storeId}, gen_random_uuid(), 'Parity old tool', 'software', 99900, '2026-06-01', '2026-11-01'),
    (gen_random_uuid(), ${storeId}, gen_random_uuid(), 'Parity ads', 'marketing', 1000000, '2026-12-01', null) returning id`
  cleanup.push(() => owner`delete from monthly_expense where id = any(${exps.map((x) => x.id)})`)
  // Costs on three selling variants (the copy has none): costed, paid back and slow products.
  const sold = await owner`select l.variant_id, v.cost_paise, v.updated_at::text as up from order_line l join variant v on v.id = l.variant_id join "order" o on o.id = l.order_id
    where o.store_id = ${storeId} and o.status <> 'draft' group by l.variant_id, v.cost_paise, v.updated_at order by count(*) desc limit 3`
  const costLines = await owner`select id, cost_at_sale_paise from order_line where variant_id = any(${sold.map((x) => x.variant_id)})`
  cleanup.push(() =>
    owner.begin(async (q) => {
      await q`set local session_replication_role = replica`
      for (const v of sold) await q`update variant set cost_paise = ${v.cost_paise}, updated_at = (${v.up}::text)::timestamptz where id = ${v.variant_id}`
      for (const l of costLines) await q`update order_line set cost_at_sale_paise = ${l.cost_at_sale_paise} where id = ${l.id}`
    }),
  )
  for (const [k, v] of sold.entries()) {
    const cost = [150000, 900, 2000000][k] ?? 1000
    await owner`update variant set cost_paise = ${cost} where id = ${v.variant_id}`
    await owner`update order_line set cost_at_sale_paise = ${cost} where variant_id = ${v.variant_id}`
  }
  await run(' [fixture]', ['profit-by-month', 'profit-by-product', 'product-payback', 'sales-by-channel', 'cod-vs-prepaid', 'discount-performance', 'fulfilment-time', 'shipping-by-courier', 'rto-by-state', 'rto-by-pincode', 'rto-by-payment'])
  for (const p of people.slice(1)) await compare(`analytics.report sales-by-product [${p.label}]`, 'analytics.report', { slug: 'sales-by-product' }, p, tiesInKeyOrder('sales-by-product'))
}

/**
 * Product page and picker reads: products.adjustments / sales / searchVariants / pick,
 * collections.forProduct, inventory.history / searchVariants. Fixtures: stock movements on two
 * variants (with and without a location, distinct times), a processed and a pending refund on
 * one order of the best-selling product, a discount on another. All removed after.
 */
extraSections.productReads = async (who, storeId, people) => {
  const [top] = await owner`select v.product_id from order_line l join variant v on v.id = l.variant_id join "order" o on o.id = l.order_id
    where o.store_id = ${storeId} group by v.product_id order by count(*) desc, v.product_id limit 1`
  const pid = top?.product_id as string
  const vs = await owner`select id from variant where product_id = ${pid} order by position limit 2`
  const prods = await owner`select id from product where store_id = ${storeId} order by created_at, id`
  const [loc] = await owner`select id from location where store_id = ${storeId} order by is_default desc, id limit 1`
  // Stock movements (the copy has three).
  const adj: string[] = []
  const base = Date.now() - 5 * 86_400_000
  const moves: [number, number, string, string | null, boolean][] = [
    [0, 5, 'received', 'PO 12', true],
    [0, -1, 'sale', null, false],
    [1, 3, 'correction', 'recount', true],
    [1, -2, 'damaged', null, false],
    [0, 10, 'import', null, true],
  ]
  for (const [k, [vi, delta, reason, note, atLoc]] of moves.entries()) {
    const v = vs[Math.min(vi, vs.length - 1)]?.id
    const [r] = await owner`insert into inventory_adjustment (id, store_id, variant_id, delta, reason, note, location_id, actor_name, created_at)
      values (gen_random_uuid(), ${storeId}, ${v}, ${delta}, ${reason}, ${note}, ${atLoc ? loc?.id : null}, ${k % 2 ? 'Parity Staff' : null}, ${new Date(base + k * 3_600_000)}) returning id`
    adj.push(r?.id as string)
  }
  cleanup.push(() => owner`delete from inventory_adjustment where id = any(${adj})`)
  // Refunds and a discount on the product's orders (recent ones, inside the 90 days).
  const ords = await owner`select distinct o.id, o.discount_paise, o.updated_at::text as up, p.id as payment_id from "order" o join order_line l on l.order_id = o.id join variant v on v.id = l.variant_id
    left join lateral (select id from payment where order_id = o.id limit 1) p on true
    where v.product_id = ${pid} and o.placed_at > now() - interval '80 days' order by o.id limit 3`
  const refunds: string[] = []
  if (ords[0]?.payment_id) {
    for (const [amount, status] of [[150000, 'processed'], [99900, 'pending'], [5000, 'manual']] as const) {
      const [r] = await owner`insert into refund (id, store_id, order_id, payment_id, amount_paise, status) values (gen_random_uuid(), ${storeId}, ${ords[0].id}, ${ords[0].payment_id}, ${amount}, ${status}) returning id`
      refunds.push(r?.id as string)
    }
  }
  cleanup.push(() => owner`delete from refund where id = any(${refunds})`)
  if (ords[1]) {
    cleanup.push(() =>
      owner.begin(async (q) => {
        await q`set local session_replication_role = replica`
        await q`update "order" set discount_paise = ${ords[1].discount_paise}, updated_at = (${ords[1].up}::text)::timestamptz where id = ${ords[1].id}`
      }),
    )
    await owner`update "order" set discount_paise = 123457 where id = ${ords[1].id}`
  }

  const fromNow = (j: unknown) => (j && typeof j === 'object' && 'from' in j ? { ...(j as object), from: '<now - 90 days>' } : j)
  for (const p of [pid, ...prods.slice(0, 6).map((r) => r.id as string)]) {
    await compare(`products.sales ${p.slice(-6)}`, 'products.sales', { productId: p }, who, fromNow)
    await compare(`products.adjustments ${p.slice(-6)}`, 'products.adjustments', { productId: p }, who)
    await compare(`collections.forProduct ${p.slice(-6)}`, 'collections.forProduct', { productId: p }, who)
  }
  await compare('products.sales unknown', 'products.sales', { productId: '01a291d0-7db4-7741-8351-91fff6736828' }, who, fromNow)
  await compare('products.adjustments limit 2', 'products.adjustments', { productId: pid, limit: 2 }, who)
  await compare('products.adjustments limit 0 (falls back)', 'products.adjustments', { productId: pid, limit: 0 }, who)
  await compare('products.sales bad id (falls back)', 'products.sales', { productId: 'x' }, who)
  for (const v of vs) {
    await compare(`inventory.history ${v.id.slice(-6)}`, 'inventory.history', { variantId: v.id }, who)
    await compare(`inventory.history ${v.id.slice(-6)} at location`, 'inventory.history', { variantId: v.id, locationId: loc?.id }, who)
  }
  await compare('inventory.history unknown location', 'inventory.history', { variantId: vs[0]?.id, locationId: '01a291d0-7db4-7741-8351-91fff6736828' }, who)

  const searches: [string, unknown][] = [
    ['empty', {}],
    ['pad', { search: 'pad' }],
    ['pad limit 3', { search: ' pad ', limit: 3 }],
    ['blank', { search: '   ' }],
    ['sku', { search: 'WMR-' }],
    ['wildcard', { search: '%a_' }],
    ['ids', { ids: vs.map((v) => v.id) }],
    ['ids + search', { ids: vs.map((v) => v.id), search: 'zzz' }],
    ['ids empty', { ids: [] }],
    ['limit 50', { limit: 50 }],
    ['limit 51 (falls back)', { limit: 51 }],
  ]
  for (const [label, input] of searches) await compare(`products.searchVariants ${label}`, 'products.searchVariants', input, who)
  await compare('products.searchVariants no input (falls back)', 'products.searchVariants', undefined, who)

  const [coll] = await owner`select collection_id from collection_product where product_id = ${pid} limit 1`
  const [ptype] = await owner`select product_type from product where id = ${pid}`
  const picks: [string, unknown][] = [
    ['empty', {}],
    ['search', { search: 'pad' }],
    ['search sku', { search: 'wmr-' }],
    ['page 2', { limit: 5, offset: 5 }],
    ['offset 0', { offset: 0, limit: 3 }],
    ['collection', { collectionId: coll?.collection_id }],
    ['type', { productType: ` ${ptype?.product_type ?? 'Mousepad'} ` }],
    ['blank type', { productType: '  ' }],
    ['active', { status: 'active' }],
    ['archived', { status: 'archived' }],
    ['ids', { ids: prods.slice(0, 4).map((r) => r.id) }],
    ['variant ids', { variantIds: vs.map((v) => v.id) }],
    ['ids + variant ids + status', { ids: [prods[5]?.id], variantIds: vs.map((v) => v.id), status: 'active' }],
    ['all filters', { search: 'a', collectionId: coll?.collection_id, status: 'active', limit: 2 }],
    ['bad status (falls back)', { status: 'gone' }],
  ]
  for (const [label, input] of picks) await compare(`products.pick ${label}`, 'products.pick', input, who)

  const inv: [string, unknown][] = [
    ['empty', {}],
    ['pad', { search: 'pad' }],
    ['location', { locationId: loc?.id }],
    ['location + search', { locationId: loc?.id, search: 'glass', limit: 5 }],
    ['unknown location', { locationId: '01a291d0-7db4-7741-8351-91fff6736828', limit: 3 }],
    ['limit 50', { limit: 50 }],
  ]
  for (const [label, input] of inv) await compare(`inventory.searchVariants ${label}`, 'inventory.searchVariants', input, who)

  // inventory.findByCode, with one variant made a bundle of two others for the call.
  const codes = await owner`select v.id, v.sku from variant v join product p on p.id = v.product_id where p.store_id = ${storeId} and v.sku is not null and v.archived_at is null and p.status <> 'archived' order by v.sku limit 3`
  const [bundle, c1, c2] = codes
  const comps: string[] = []
  if (bundle && c1 && c2) {
    for (const [c, q] of [[c1, 2], [c2, 1], [null, 3]] as const) {
      const [r] = await owner`insert into variant_component (id, store_id, variant_id, component_variant_id, quantity) values (gen_random_uuid(), ${storeId}, ${bundle.id}, ${c?.id ?? null}, ${q}) returning id`
      comps.push(r?.id as string)
    }
  }
  cleanup.push(() => owner`delete from variant_component where id = any(${comps})`)
  for (const [label, code] of [
    ['bundle sku', bundle?.sku],
    ['sku upper + spaces', ` ${String(c1?.sku ?? '').toUpperCase()} `],
    ['unknown', 'NO-SUCH-CODE'],
  ] as const)
    await compare(`inventory.findByCode ${label}`, 'inventory.findByCode', { code }, who)
  await compare('inventory.findByCode blank (falls back)', 'inventory.findByCode', { code: '  ' }, who)

  for (const p of people.slice(1)) {
    await compare(`products.sales [${p.label}]`, 'products.sales', { productId: pid }, p, fromNow)
    await compare(`products.adjustments [${p.label}]`, 'products.adjustments', { productId: pid }, p)
    await compare(`inventory.searchVariants [${p.label}]`, 'inventory.searchVariants', {}, p)
    await compare(`products.pick [${p.label}]`, 'products.pick', {}, p)
  }
}

/** store.origin and store.getGeneral, with address blobs the form schema takes and refuses. */
extraSections.storeReads = async (who, storeId, people) => {
  await compare('store.origin', 'store.origin', undefined, who)
  await compare('store.getGeneral', 'store.getGeneral', undefined, who)
  const [st] = await owner`select address::text as address, contact_phone, money_format from store where id = ${storeId}`
  cleanup.push(() => owner`update store set address = (${st?.address}::text)::jsonb, contact_phone = ${st?.contact_phone}, money_format = ${st?.money_format} where id = ${storeId}`)
  const blobs: [string, unknown][] = [
    ['full', { line1: ' Plot 4 ', line2: '', city: 'Sonipat', state: 'Haryana', pincode: ' 131001 ', country: 'IN', showInEmails: false, extra: 'x' }],
    ['partial', { city: 'Delhi' }],
    ['bad pincode', { city: 'Delhi', pincode: '012345' }],
    ['long country', { country: 'IND' }],
    ['null field', { line1: null }],
    ['number field', { line1: 5 }],
    ['show not bool', { showInEmails: 'yes' }],
    ['array', [1, 2]],
    ['string', 'Plot 4'],
  ]
  for (const [label, blob] of blobs) {
    await owner`update store set address = ${owner.json(blob as never)} where id = ${storeId}`
    await compare(`store.getGeneral address ${label}`, 'store.getGeneral', undefined, who)
  }
  await owner`update store set address = null, contact_phone = null, money_format = null where id = ${storeId}`
  await compare('store.getGeneral blanks', 'store.getGeneral', undefined, who)
  for (const p of people.slice(1)) {
    await compare(`store.getGeneral [${p.label}]`, 'store.getGeneral', undefined, p)
    await compare(`store.origin [${p.label}]`, 'store.origin', undefined, p)
  }
}

extraSections.tier1 = async (who, storeId, people) => {
  const exportKey = `ratelimit:heavy:export:${storeId}`
  cleanup.push(() => redis.del(exportKey))
  const exp = async (name: string, path: string, input: unknown, w: Who = who) => {
    await redis.del(exportKey)
    await compare(name, path, input, w)
  }
  // products.exportRows / inventory.exportRows
  const [locRow] = await owner`select id::text from location limit 1`
  const loc = locRow?.id as string
  for (const [label, input] of [
    ['all', {}],
    ['active', { status: 'active' }],
    ['search', { search: 'mouse' }],
    ['stock out', { stock: 'out' }],
    ['stock low', { stock: 'low' }],
    ['ids', { ids: [] }],
    ['page keys stripped', { page: 3, perPage: 500, status: 'draft' }],
    ['price range', { priceMinPaise: 100000, priceMaxPaise: 900000 }],
  ] as [string, unknown][]) {
    await exp(`products.exportRows ${label}`, 'products.exportRows', input)
  }
  await exp('products.exportRows bad status (falls back)', 'products.exportRows', { status: 'gone' })
  await exp('products.exportRows no input (falls back)', 'products.exportRows', undefined)
  for (const [label, input] of [
    ['all', {}],
    ['search', { search: 'pad' }],
    ['low', { stock: 'low' }],
    ['out', { stock: 'out' }],
    ['sort available', { sort: 'available_desc' }],
    ['group product ignored', { group: 'product', page: 2, perPage: 1 }],
    ['active only', { productStatus: ['active'] }],
  ] as [string, unknown][]) {
    await exp(`inventory.exportRows ${label}`, 'inventory.exportRows', { locationId: loc, ...(input as object) })
  }
  await exp('inventory.exportRows bad stock (falls back)', 'inventory.exportRows', { locationId: loc, stock: 'none' })
  await exp('inventory.exportRows no location (falls back)', 'inventory.exportRows', {})
  for (const p of people.slice(1)) {
    await exp(`products.exportRows [${p.label}]`, 'products.exportRows', { status: 'active' }, p)
    await exp(`inventory.exportRows [${p.label}]`, 'inventory.exportRows', { locationId: loc }, p)
  }
  // The budget: 30 exports in 10 minutes, then TOO_MANY_REQUESTS (Rust's Redis store).
  await redis.del(exportKey)
  const now = Date.now()
  for (let n = 0; n < 30; n++) await redis.zadd(exportKey, now - 60_000 + n, `${now}-p${n}`)
  const limited = await rsCall('products.exportRows', {}, who)
  const lj = 'body' in limited ? (limited.body as { json?: { code?: string; status?: number; message?: string; data?: { action?: string; retryAfterSeconds?: number } } }).json : undefined
  results.push({
    name: 'products.exportRows over budget is 429',
    ok: limited.status === 429 && lj?.code === 'TOO_MANY_REQUESTS' && lj?.data?.action === 'export' && (lj?.data?.retryAfterSeconds ?? 0) > 480 && lj?.message === 'Your store has done this a lot in a short time. Try again in about 9 minute(s).',
    note: JSON.stringify(lj).slice(0, 300),
  })
  await redis.del(exportKey)

  // orders.sheet
  const orders = await owner`select id::text, status from "order" order by placed_at desc nulls last`
  const live = orders.filter((o) => o.status !== 'draft').map((o) => o.id as string)
  const draft = orders.find((o) => o.status === 'draft')?.id as string | undefined
  await compare('orders.sheet some', 'orders.sheet', { ids: live.slice(0, 5) }, who)
  await compare('orders.sheet all', 'orders.sheet', { ids: orders.map((o) => o.id) }, who)
  await compare('orders.sheet repeats + unknown + draft', 'orders.sheet', { ids: [live[0], '01a291d0-0000-7000-8000-000000000000', live[0], ...(draft ? [draft] : []), live[1]] }, who)
  await compare('orders.sheet upper-case id is skipped', 'orders.sheet', { ids: [String(live[2]).toUpperCase(), live[3]] }, who)
  await compare('orders.sheet empty (falls back)', 'orders.sheet', { ids: [] }, who)
  await compare('orders.sheet bad id (falls back)', 'orders.sheet', { ids: ['nope'] }, who)
  // An order with no shipping address (address.name is NOT NULL, so the name always comes from it).
  const [withAddr] = await owner`select o.id::text, o.shipping_address_id::text a from "order" o join address ad on ad.id = o.shipping_address_id where o.status <> 'draft' and o.customer_id is not null limit 1`
  if (withAddr) {
    // Triggers off (touch_updated_at), so the order's updated_at stays as it was.
    const setAddr = (a: string | null) =>
      owner.begin(async (q) => {
        await q`set local session_replication_role = replica`
        await q`update "order" set shipping_address_id = ${a}::uuid where id = ${withAddr.id}::uuid`
      })
    cleanup.push(() => setAddr(withAddr.a))
    await setAddr(null)
    await compare('orders.sheet no address', 'orders.sheet', { ids: [withAddr.id] }, who)
    await setAddr(withAddr.a)
  }
  for (const p of people.slice(1)) await compare(`orders.sheet [${p.label}]`, 'orders.sheet', { ids: live.slice(0, 3) }, p)

  // orders.findEmailOwner
  const [o1] = await owner`select o.id::text, c.email from "order" o join customer c on c.id = o.customer_id where c.email is not null and o.status <> 'draft' limit 1`
  const [other] = await owner`select email from customer where email is not null and anonymised_at is null and merged_into_id is null and email <> ${o1?.email} limit 1`
  const oid = o1?.id as string
  await compare('orders.findEmailOwner other customer', 'orders.findEmailOwner', { orderId: oid, email: other?.email }, who)
  await compare('orders.findEmailOwner other customer, spaces + upper case', 'orders.findEmailOwner', { orderId: oid, email: `  ${String(other?.email).toUpperCase()} ` }, who)
  await compare('orders.findEmailOwner own email', 'orders.findEmailOwner', { orderId: oid, email: o1?.email }, who)
  await compare('orders.findEmailOwner nobody', 'orders.findEmailOwner', { orderId: oid, email: 'nobody@parity.test' }, who)
  await compare('orders.findEmailOwner blank', 'orders.findEmailOwner', { orderId: oid, email: '   ' }, who)
  await compare('orders.findEmailOwner unknown order', 'orders.findEmailOwner', { orderId: '01a291d0-0000-7000-8000-000000000000', email: other?.email }, who)
  await compare('orders.findEmailOwner bad id (falls back)', 'orders.findEmailOwner', { orderId: 'x', email: 'a@b.c' }, who)
  await compare('orders.findEmailOwner long email (falls back)', 'orders.findEmailOwner', { orderId: oid, email: 'a'.repeat(201) }, who)
  for (const p of people.slice(1)) await compare(`orders.findEmailOwner [${p.label}]`, 'orders.findEmailOwner', { orderId: oid, email: other?.email }, p)
  // A role with orders.read but not customers.read: TS refuses (Rust hands it back).
  const [ordersOnly] = await owner`insert into role (id, store_id, name, slug, is_system) values (gen_random_uuid(), ${storeId}, 'Parity orders only', 'parity-orders-only', false) returning id`
  cleanup.push(() => owner`delete from role where id = ${ordersOnly?.id}`)
  await owner`insert into role_permission (id, store_id, role_id, permission) values (gen_random_uuid(), ${storeId}, ${ordersOnly?.id}, 'orders.read')`
  cleanup.push(() => owner`delete from role_permission where role_id = ${ordersOnly?.id}`)
  const [org] = await owner`select organization_id from store where id = ${storeId}`
  const uid = `usr_parity_ordersonly_${randomBytes(4).toString('hex')}`
  await owner`insert into "user" (id, name, email, email_verified) values (${uid}, 'Parity orders only', ${`${uid}@parity.test`}, true)`
  await owner`insert into member (id, organization_id, user_id, role) values (${`mem_${uid}`}, ${org?.organization_id}, ${uid}, 'member')`
  await owner`insert into store_member (id, store_id, user_id, role_id) values (gen_random_uuid(), ${storeId}, ${uid}, ${ordersOnly?.id})`
  cleanup.push(() => owner`delete from "user" where id = ${uid}`)
  cleanup.push(() => owner`delete from member where user_id = ${uid}`)
  cleanup.push(() => owner`delete from store_member where user_id = ${uid}`)
  const oo = await sessionFor(uid, org?.organization_id as string, 'orders-only')
  {
    const t = await tsCall('orders.findEmailOwner', { orderId: oid, email: other?.email }, oo)
    const r = await rsCall('orders.findEmailOwner', { orderId: oid, email: other?.email }, oo)
    results.push({ name: 'orders.findEmailOwner without customers.read (hands back)', ok: 'fallback' in r && t.status === 403, note: `ts ${t.status}; rs ${'fallback' in r ? 'fallback' : r.status}` })
  }
  await compare('orders.sheet [orders-only]', 'orders.sheet', { ids: live.slice(0, 2) }, oo)

  // customers.lookupPincode
  for (const pin of ['110001', ' 131001 ', '400001', '999999', '560001']) {
    await compare(`customers.lookupPincode ${JSON.stringify(pin)}`, 'customers.lookupPincode', { pincode: pin }, who)
  }
  await compare('customers.lookupPincode leading zero (falls back)', 'customers.lookupPincode', { pincode: '012345' }, who)
  await compare('customers.lookupPincode hyphen (falls back)', 'customers.lookupPincode', { pincode: '110-001' }, who)
  await compare('customers.lookupPincode missing (falls back)', 'customers.lookupPincode', {}, who)
  for (const p of people.slice(1)) await compare(`customers.lookupPincode [${p.label}]`, 'customers.lookupPincode', { pincode: '110001' }, p)

  // dashboard.cards: stored cards (none on this copy), seeded and removed again.
  await compare('dashboard.cards none', 'dashboard.cards', undefined, who)
  const [col] = await owner`select id::text from collection where status = 'active' limit 1`
  const cards: [string, unknown, boolean][] = [
    ['old_unfulfilled', { key: 'old_unfulfilled', priority: 100, kind: 'old_unfulfilled', orders: 4, oldestDays: 6 }, false],
    ['restock_bestseller:a', { key: 'restock_bestseller:a', priority: 90, kind: 'restock_bestseller', productId: 'a', title: 'Mouse', imageUrl: null, available: 2, unitsSold: 12, daysLeft: 5.0 }, false],
    ['restock_bestseller:b', { key: 'restock_bestseller:b', priority: 90, kind: 'restock_bestseller', productId: 'b', title: 'Pad', imageUrl: 'https://x/y.png', available: 0, unitsSold: 7, daysLeft: 0 }, false],
    [`stale_collection:${col?.id}`, { key: `stale_collection:${col?.id}`, priority: 70, kind: 'stale_collection', collectionId: col?.id, title: 'Diwali 2025', imageUrl: null, reason: 'year' }, false],
    ['stale_collection:gone', { key: 'stale_collection:gone', priority: 70, kind: 'stale_collection', collectionId: '01a291d0-0000-7000-8000-00000000c011', title: 'Holi', imageUrl: null, reason: 'season' }, false],
    ['repeat_buyers', { key: 'repeat_buyers', priority: 40.5, kind: 'repeat_buyers', customers: 12 }, false],
    ['abandoned_checkouts', { key: 'abandoned_checkouts', priority: 60, kind: 'abandoned_checkouts', carts: 3, valuePaise: 1234500 }, true],
    ['old_kind', { key: 'old_kind', priority: 99, kind: 'retired_kind' }, false],
    ['no_key', { priority: 99, kind: 'repeat_buyers' }, false],
  ]
  cleanup.push(() => owner`delete from home_card where store_id = ${storeId} and key = any(${cards.map((c) => c[0])})`)
  for (const [key, data, dismissed] of cards) {
    await owner`insert into home_card (id, store_id, key, data, dismissed_at) values (gen_random_uuid(), ${storeId}, ${key}, ${owner.json(data as never)}, ${dismissed ? new Date('2026-12-20T00:00:00Z') : null})`
  }
  await compare('dashboard.cards seeded', 'dashboard.cards', undefined, who)
  for (const p of people.slice(1)) await compare(`dashboard.cards [${p.label}]`, 'dashboard.cards', undefined, p)
  await owner`insert into home_card (id, store_id, key, data) values (gen_random_uuid(), ${storeId}, 'parity_nopri', ${owner.json({ key: 'parity_nopri', kind: 'repeat_buyers', customers: 1 } as never)})`
  cleanup.push(() => owner`delete from home_card where store_id = ${storeId} and key = 'parity_nopri'`)
  await compare('dashboard.cards card without a priority (hands back)', 'dashboard.cards', undefined, who)
  await owner`delete from home_card where store_id = ${storeId} and key = 'parity_nopri'`
  await owner`delete from home_card where store_id = ${storeId} and key = any(${cards.map((c) => c[0])})`

  // analytics.targets.list: none, then targets over past, current and future periods.
  await compare('analytics.targets.list none', 'analytics.targets.list', undefined, who)
  const ist = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
  const [y, m] = ist.split('-').map(Number) as [number, number]
  const mm = String(m).padStart(2, '0')
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const targets: [string, string, number, string, string][] = [
    ['Gross this month', 'gross', 500000, `${y}-${mm}-01`, `${y}-${mm}-${lastDay}`],
    ['AOV this month', 'aov', 2500.5, `${y}-${mm}-01`, `${y}-${mm}-${lastDay}`],
    ['Orders this month', 'orders', 3, `${y}-${mm}-01`, `${y}-${mm}-${lastDay}`],
    ['Conversion', 'conversion', 2, `${y}-${mm}-01`, `${y}-${mm}-${lastDay}`],
    ['Zero target', 'sessions', 0, `${y}-${mm}-01`, `${y}-${mm}-${lastDay}`],
    ['Last year', 'sales', 100, '2025-01-01', '2025-12-31'],
    ['Nov', 'orders', 1000, '2026-11-01', '2026-11-30'],
    ['Future', 'visitors', 50, '2027-03-01', '2027-03-31'],
    ['COD share', 'codShare', 10, '2026-12-01', '2026-12-31'],
  ]
  cleanup.push(() => owner`delete from analytics_target where store_id = ${storeId} and name like 'Parity %'`)
  let n = 0
  for (const [name, metric, value, start, end] of targets) {
    await owner`insert into analytics_target (id, store_id, name, metric, target_value, period_start, period_end, created_at)
      values (gen_random_uuid(), ${storeId}, ${`Parity ${name}`}, ${metric}, ${value}, ${start}, ${end}, ${new Date(Date.UTC(2026, 11, 1, 0, n++))})`
  }
  await compare('analytics.targets.list seeded', 'analytics.targets.list', undefined, who)
  for (const p of people.slice(1)) await compare(`analytics.targets.list [${p.label}]`, 'analytics.targets.list', undefined, p)
  await owner`delete from analytics_target where store_id = ${storeId} and name like 'Parity %'`
}

extraSections.tier2 = async (who, storeId, people) => {
  const secret = process.env.SETTINGS_SECRET as string
  const prev = process.env.SETTINGS_SECRET_PREVIOUS as string
  const [st] = await owner`select apps::text as apps, payments::text as payments, shipping::text as shipping, notifications::text as notifications from store where id = ${storeId}`
  cleanup.push(() => owner`update store set apps = (${st?.apps}::text)::jsonb, payments = (${st?.payments}::text)::jsonb, shipping = (${st?.shipping}::text)::jsonb, notifications = (${st?.notifications}::text)::jsonb where id = ${storeId}`)
  const set = (col: 'apps' | 'payments' | 'shipping' | 'notifications', v: unknown) =>
    v === null ? owner`update store set ${owner(col)} = null where id = ${storeId}` : owner`update store set ${owner(col)} = ${owner.json(v as never)} where id = ${storeId}`
  // Every plaintext secret seeded below; none may appear in any answer, from TS or Rust.
  const plain = {
    rzpSecret: 'rzp_secret_PARITY_9f3k',
    rzpWebhook: 'whsec_parity_PLAIN_7q2w',
    rzpLiveSecret: 'rzp_live_secret_PARITY_x8',
    oldKey: 'oldkey_secret_PARITY_m4',
    velocityToken: 'vel_token_PARITY_k1',
    snapPass: 'snap_password_PARITY_z0',
    delhiveryToken: 'dlv_token_PARITY_h5',
    shiprocketPass: 'sr_password_PARITY_t6',
    sesKey: 'ses_secret_access_PARITY_b2',
    waToken: 'wa_access_token_PARITY_c3',
    emoji: 'emoji_secret_PARITY_🔑🔑',
  }
  // A secret whose name says nothing (#1915): masked only because Snapmint is not installed.
  const snapKey = 'snap_merchant_key_PARITY_q9'
  const enc = (v: string) => encryptSecret(v, secret)
  const encOld = (v: string) => encryptSecret(v, prev)
  const blobs: string[] = []
  const e = (v: string) => { const b = enc(v); blobs.push(b); return b }
  const eo = (v: string) => { const b = encOld(v); blobs.push(b); return b }
  const leaks: string[] = []
  // #1915: TS masks every value of a provider its registry does not know (an uninstalled
  // app) from 0e58ada90 on. Until this branch has that fix, TS's answer is brought to the
  // fixed behaviour here (each such value -> ••••last4) before comparing.
  const tsFixed = (await Bun.file(join(API_DIR, 'src/services/provider-settings.ts')).text()).includes('maskAll')
  const maskAll = (body: unknown) => {
    const j = (body as { json?: { settings?: { providers?: Record<string, Record<string, string>> }; available?: { id: string }[] } })?.json
    if (tsFixed || !j?.settings?.providers || !Array.isArray(j.available)) return body
    const known = new Set(j.available.map((a) => a.id))
    for (const [id, cfg] of Object.entries(j.settings.providers)) {
      if (known.has(id.split('~')[0] as string) || !cfg || typeof cfg !== 'object') continue
      for (const [k, v] of Object.entries(cfg)) if (typeof v === 'string' && v) cfg[k] = `••••${v.slice(-4)}`
    }
    return body
  }
  const check = async (name: string, path: string, w: Who = who) => {
    const [t, r] = await Promise.all([tsCall(path, undefined, w), rsCall(path, undefined, w)])
    if ('fallback' in r) results.push({ name, ok: false, note: `api-rs fell back: ${r.fallback}; ts ${t.status}` })
    else {
      const d = firstDiff(canon((maskAll(structuredClone(t.body)) as { json?: unknown }).json), canon((r.body as { json?: unknown }).json))
      results.push({ name: `${name}${tsFixed ? '' : ' (TS #1915 fix applied here)'}`, ok: t.status === r.status && !d, note: d ?? `${t.status}` })
    }
    for (const [side, body] of [['ts', tsFixed ? JSON.stringify(t.body) : ''], ['rs', 'fallback' in r ? '' : JSON.stringify(r.body)]] as const) {
      for (const v of [...Object.values(plain), ...blobs]) if (body.includes(v)) leaks.push(`${name} ${side}: ${v.slice(0, 24)}`)
    }
  }
  const all = ['store.getPayments', 'store.getShipping', 'store.getNotifications']
  for (const path of all) await check(`${path} as stored`, path)

  const payments = {
    enabled: ['cod', 'razorpay', 'manual'],
    providers: {
      razorpay: { keyId: 'rzp_test_PARITY01', keySecret: e(plain.rzpSecret), webhookSecret: plain.rzpWebhook, displayName: 'Waimers', empty: '' },
      'razorpay~live': { keyId: 'rzp_live_PARITY02', keySecret: e(plain.rzpLiveSecret), webhookSecret: eo(plain.oldKey) },
      velocity: { merchantId: 'm-1', apiToken: plain.velocityToken, apiKey: 'visible-not-secret-name' },
      snapmint: { merchantKey: snapKey, short: 'mk', password: e(plain.snapPass) },
      manual: { upiId: 'waimers@hdfcbank', payeeName: 'Waimers', note: e('a note that was encrypted') },
      emoji: { anySecret: plain.emoji },
      '2': { token: 'idx_token_PARITY_ab' },
    },
    adjustments: {},
    expireUnpaidAfterMinutes: 45,
  }
  const shipping = {
    enabled: ['delhivery', 'shiprocket'],
    providers: {
      delhivery: { token: e(plain.delhiveryToken), baseUrl: 'https://track.delhivery.com', clientName: 'WAIMERS' },
      shiprocket: { email: 'ops@waimers.in', password: plain.shiprocketPass },
    },
    policy: { originPincode: '131001' },
  }
  const notifications = {
    enabled: ['ses', 'whatsapp'],
    providers: {
      ses: { accessKeyId: 'AKIAPARITY', secretAccessKey: e(plain.sesKey), region: 'ap-south-1', from: 'hi@waimers.in' },
      whatsapp: { phoneNumberId: '123', accessToken: e(plain.waToken) },
    },
    recoverAbandoned: true,
    off: ['order_shipped'],
  }
  await set('payments', payments)
  await set('shipping', shipping)
  await set('notifications', notifications)
  for (const [label, apps] of [
    ['apps as stored', st?.apps ? JSON.parse(st.apps) : null],
    ['no apps', null],
    ['payment + courier + mail apps', { installed: ['razorpay', 'velocity', 'snapmint', 'delhivery', 'shiprocket', 'ses', 'whatsapp'] }],
    ['broken apps blob', { installed: [''] }],
  ] as [string, unknown][]) {
    await set('apps', apps)
    for (const path of all) await check(`${path} secrets, ${label}`, path)
    if (label === 'no apps') {
      const r = await rsCall('store.getPayments', undefined, who)
      results.push({ name: 'store.getPayments uninstalled app: merchantKey masked (#1915)', ok: !('fallback' in r) && !JSON.stringify(r.body).includes(snapKey) && JSON.stringify(r.body).includes('••••Y_q9'), note: 'fallback' in r ? 'fallback' : 'checked' })
    }
  }
  await set('apps', { installed: ['razorpay', 'delhivery', 'ses'] })
  for (const p of people.slice(1)) for (const path of all) await check(`${path} [${p.label}]`, path, p)
  // Shipping with no saved origin (the parser's 110001 is not "saved"), then failing blobs.
  await set('shipping', { ...shipping, policy: {} })
  await check('store.getShipping no saved origin', 'store.getShipping')
  await set('payments', { enabled: 'razorpay', providers: { razorpay: { keySecret: plain.rzpSecret } } })
  await set('shipping', { enabled: [1] })
  await set('notifications', { off: Array.from({ length: 65 }, (_, i) => `t${i}`) })
  for (const path of all) await check(`${path} failing blob reads as defaults`, path)
  await set('payments', [1, 2])
  await set('notifications', 'x')
  for (const path of all) await check(`${path} non-object blob`, path)
  // A secret no key opens: TS fails (500); Rust hands it back rather than guess.
  const foreign = encryptSecret('cannot-open-this', 'some-other-deployment-key')
  blobs.push(foreign)
  await set('payments', { enabled: ['cod'], providers: { razorpay: { keySecret: foreign } } })
  {
    const t = await tsCall('store.getPayments', undefined, who)
    const r = await rsCall('store.getPayments', undefined, who)
    results.push({ name: 'store.getPayments undecryptable secret (hands back)', ok: 'fallback' in r && t.status === 500, note: `ts ${t.status}; rs ${'fallback' in r ? 'fallback' : r.status}` })
  }
  results.push({ name: 'no secret value appears in any settings answer', ok: leaks.length === 0, note: leaks.slice(0, 5).join('; ') || `${Object.keys(plain).length} secrets, ${blobs.length} blobs checked` })
  await owner`update store set apps = (${st?.apps}::text)::jsonb, payments = (${st?.payments}::text)::jsonb, shipping = (${st?.shipping}::text)::jsonb, notifications = (${st?.notifications}::text)::jsonb where id = ${storeId}`
}

extraSections.tier1b = async (who, storeId, people) => {
  // shipments.listPickups / listManifests / listNdr: none on this copy, then fixtures.
  for (const path of ['shipments.listPickups', 'shipments.listManifests', 'shipments.listNdr']) await compare(`${path} none`, path, undefined, who)
  const made: string[] = []
  const pickups: string[] = []
  cleanup.push(async () => {
    await owner`delete from shipment_manifest where store_id = ${storeId} and provider_ref like 'PARITY%'`
    if (made.length) await owner`delete from shipment where id = any(${made}::uuid[])`
    if (pickups.length) await owner`delete from shipment_pickup where id = any(${pickups}::uuid[])`
  })
  for (const [prov, day, from, to, status, loc, err] of [
    ['delhivery', '2026-12-20', '10:00', '13:00', 'scheduled', 'Sonipat WH', null],
    ['shiprocket', '2026-12-22', '14:00', null, 'failed', null, 'No pickup slot'],
    ['delhivery', '2026-12-24', '09:30', '12:00', 'completed', 'Sonipat WH', null],
  ] as const) {
    const [pk] = await owner`insert into shipment_pickup (id, store_id, provider, scheduled_for, time_from, time_to, status, pickup_location_name, provider_ref, error, expected_package_count, created_at)
      values (gen_random_uuid(), ${storeId}, ${prov}, ${day}, ${from}, ${to}, ${status}, ${loc}, ${`PARITY-${day}`}, ${err}, ${pickups.length + 1}, ${new Date(`${day}T06:00:00Z`)}) returning id`
    pickups.push(pk?.id as string)
  }
  const orders = await owner`select id::text from "order" where status <> 'draft' order by number limit 4`
  for (const [n, o] of orders.entries()) {
    const [r] = await owner`insert into shipment (id, store_id, order_id, provider, waybill, status, ndr_status, ndr_reason, ndr_raised_at)
      values (gen_random_uuid(), ${storeId}, ${o.id}::uuid, 'delhivery', ${`PARITY-NDR-${n}`}, 'in_transit', ${n === 3 ? 'resolved' : 'pending'}, ${n === 1 ? null : `Customer not reachable ${n}`}, ${n === 2 ? null : new Date(Date.UTC(2026, 11, 20 + n))}) returning id`
    made.push(r?.id as string)
  }
  await owner`insert into shipment_manifest (id, store_id, provider, pickup_id, shipment_ids, provider_ref, created_at) values
    (gen_random_uuid(), ${storeId}, 'delhivery', ${pickups[0]}::uuid, ${made.slice(0, 2)}::uuid[], 'PARITY-M1', ${new Date('2026-12-20T07:00:00Z')}),
    (gen_random_uuid(), ${storeId}, 'shiprocket', null, '{}'::uuid[], 'PARITY-M2', ${new Date('2026-12-23T07:00:00Z')})`
  for (const path of ['shipments.listPickups', 'shipments.listManifests', 'shipments.listNdr']) {
    await compare(`${path} fixtures`, path, undefined, who)
    for (const p of people.slice(1)) await compare(`${path} [${p.label}]`, path, undefined, p)
  }
  await owner`delete from shipment_manifest where store_id = ${storeId} and provider_ref like 'PARITY%'`
  await owner`delete from shipment where id = any(${made}::uuid[])`
  await owner`delete from shipment_pickup where id = any(${pickups}::uuid[])`
  made.length = 0
  pickups.length = 0

  // shipments.resolveOrderNumbers
  for (const [label, numbers] of [
    ['some', [1, 2, 3]],
    ['unknown + repeats', [5, 5, 9999, 70]],
    ['all', Array.from({ length: 80 }, (_, i) => i + 1)],
    ['negative and zero', [-1, 0, 4]],
  ] as [string, number[]][]) {
    await compare(`shipments.resolveOrderNumbers ${label}`, 'shipments.resolveOrderNumbers', { numbers }, who)
  }
  await compare('shipments.resolveOrderNumbers empty (falls back)', 'shipments.resolveOrderNumbers', { numbers: [] }, who)
  await compare('shipments.resolveOrderNumbers fraction (falls back)', 'shipments.resolveOrderNumbers', { numbers: [1.5] }, who)
  {
    // TS fails in Postgres (500, the number is past int4); Rust hands it back rather than copy that.
    const t = await tsCall('shipments.resolveOrderNumbers', { numbers: [3000000000] }, who)
    const r = await rsCall('shipments.resolveOrderNumbers', { numbers: [3000000000] }, who)
    results.push({ name: 'shipments.resolveOrderNumbers beyond int4 (hands back)', ok: 'fallback' in r && t.status === 500, note: `ts ${t.status}; rs ${'fallback' in r ? 'fallback' : r.status}` })
  }
  for (const p of people.slice(1)) await compare(`shipments.resolveOrderNumbers [${p.label}]`, 'shipments.resolveOrderNumbers', { numbers: [1, 2] }, p)

  // shipments.readyToShip on the real orders (parcel fixtures: the orderGet section).
  for (const [label, input] of [
    ['default', {}],
    ['all', { perPage: 100 }],
    ['page 2', { page: 2, perPage: 3 }],
    ['search number', { search: '#12' }],
    ['search bare number', { search: '7' }],
    ['search text', { search: 'a' }],
    ['search pincode', { search: '1100' }],
    ['search nothing', { search: 'zzzz-none' }],
    ['blank search', { search: '   ' }],
  ] as [string, unknown][]) await compare(`shipments.readyToShip ${label}`, 'shipments.readyToShip', input, who)
  await compare('shipments.readyToShip big page (falls back)', 'shipments.readyToShip', { perPage: 101 }, who)
  for (const p of people.slice(1)) await compare(`shipments.readyToShip [${p.label}]`, 'shipments.readyToShip', {}, p)

  // customers.export
  const exportKey = `ratelimit:heavy:export:${storeId}`
  cleanup.push(() => redis.del(exportKey))
  const exp = async (name: string, input: unknown, w: Who = who) => {
    await redis.del(exportKey)
    await compare(name, 'customers.export', input, w)
  }
  for (const [label, input] of [
    ['all', {}],
    ['search', { search: 'a' }],
    ['returning', { segment: 'returning' }],
    ['subscribed', { segment: 'subscribed' }],
    ['spent', { minSpentPaise: 100000 }],
    ['ids and paging stripped', { ids: [], page: 9, perPage: 1, sort: 'name' }],
  ] as [string, unknown][]) await exp(`customers.export ${label}`, input)
  await exp('customers.export bad segment (falls back)', { segment: 'vip' })
  for (const p of people.slice(1)) await exp(`customers.export [${p.label}]`, {}, p)
  await redis.del(exportKey)

  // store.getPreorder / store.getPreferences over stored blobs.
  const [st] = await owner`select preorder::text as preorder, preferences::text as preferences from store where id = ${storeId}`
  cleanup.push(() => owner`update store set preorder = (${st?.preorder}::text)::jsonb, preferences = (${st?.preferences}::text)::jsonb where id = ${storeId}`)
  await compare('store.getPreorder as stored', 'store.getPreorder', undefined, who)
  await compare('store.getPreferences as stored', 'store.getPreferences', undefined, who)
  const setCol = (col: 'preorder' | 'preferences', v: unknown) =>
    v === null ? owner`update store set ${owner(col)} = null where id = ${storeId}` : owner`update store set ${owner(col)} = ${owner.json(v as never)} where id = ${storeId}`
  for (const [label, blob] of [
    ['full', { autoRequestDaysBeforeShip: 7, reminderDays: [6, 3], unpaidAction: 'cancel_keep', payWithinDays: 14, note: '  Ships {ship_month}  ', extra: 1 }],
    ['repeat days', { reminderDays: [4, 4] }],
    ['no reminders', { reminderDays: [], autoRequestDaysBeforeShip: null, note: null }],
    ['three days fails', { reminderDays: [1, 2, 3], payWithinDays: 20 }],
    ['bad action fails', { unpaidAction: 'refund' }],
    ['fraction fails', { payWithinDays: 2.5 }],
    ['null days fails', { reminderDays: null }],
    ['long note fails', { note: 'x'.repeat(501) }],
    ['array', [1]],
    ['string', 'x'],
  ] as [string, unknown][]) {
    await setCol('preorder', blob)
    await compare(`store.getPreorder ${label}`, 'store.getPreorder', undefined, who)
  }
  await setCol('preorder', null)
  await compare('store.getPreorder null', 'store.getPreorder', undefined, who)
  const goodSeo = { title: '  Waimers  ', description: 'Gaming gear', image: { mediaId: 'm1', url: 'https://cdn.example/x.png', extra: 1 }, imageAlt: 'Logo' }
  for (const [label, blob] of [
    ['full', {
      seo: goodSeo,
      password: { enabled: true, password: ' open sesame ', message: ' Soon ' },
      tracking: { ga4: ' g-abcd1234 ', gtm: 'gtm-abc1234', metaPixel: '1234567890', googleAds: 'aw-1234567' },
      indexing: { searchEngines: false, aiCrawlers: true },
      verification: { google: '<meta name="google-site-verification" content="abc_DEF-123" />', bing: 'TOKEN1234', meta: '', pinterest: " content = 'pin-9999' " },
      delivery: { plainHtml: true, honoProduct: false },
      feeds: { products: true },
      editor: { engine: 'own' },
      contracts: { enabled: true },
    }],
    ['bad tracking keeps the rest', { seo: goodSeo, tracking: { ga4: 'UA-123' } }],
    ['short password fails its part', { password: { enabled: true, password: ' ab ' }, feeds: { products: true } }],
    ['root image url', { seo: { image: { mediaId: 'm', url: '/' } } }],
    ['protocol-relative image fails', { seo: { image: { mediaId: 'm', url: '//cdn/x.png' } } }],
    ['null part fails', { seo: null, indexing: { searchEngines: false } }],
    ['bad token', { verification: { google: 'bad token!' } }],
    ['long title', { seo: { title: 't'.repeat(71) } }],
    ['bad engine', { editor: { engine: 'grapes' }, delivery: { plainHtml: 'yes' } }],
    ['array', [1]],
    ['number', 5],
  ] as [string, unknown][]) {
    await setCol('preferences', blob)
    await compare(`store.getPreferences ${label}`, 'store.getPreferences', undefined, who)
  }
  await setCol('preferences', null)
  await compare('store.getPreferences null', 'store.getPreferences', undefined, who)
  for (const p of people.slice(1)) {
    await compare(`store.getPreorder [${p.label}]`, 'store.getPreorder', undefined, p)
    await compare(`store.getPreferences [${p.label}]`, 'store.getPreferences', undefined, p)
  }
  await owner`update store set preorder = (${st?.preorder}::text)::jsonb, preferences = (${st?.preferences}::text)::jsonb where id = ${storeId}`
}

extraSections.tier1c = async (who, storeId, people) => {
  // collections.preview: unsaved rules over the real catalogue.
  const cond = (field: string, op: string, value: string) => ({ field, op, value })
  for (const [label, rules] of [
    ['no conditions', { match: 'all', conditions: [] }],
    ['title contains', { match: 'all', conditions: [cond('title', 'contains', ' a ')] }],
    ['price over', { match: 'all', conditions: [cond('price', 'gt', '1000')] }],
    ['any of two', { match: 'any', conditions: [cond('vendor', 'eq', 'Wooting'), cond('stock', 'lt', '5')] }],
    ['tag not', { match: 'all', conditions: [cond('tag', 'neq', 'sale')] }],
    ['blank value', { match: 'all', conditions: [cond('type', 'eq', '   ')] }],
    ['weight + variant', { match: 'all', conditions: [cond('weight', 'gt', '100g'), cond('variant_title', 'starts_with', 'B')] }],
  ] as [string, unknown][]) await compare(`collections.preview ${label}`, 'collections.preview', { rules }, who)
  await compare('collections.preview bad field (falls back)', 'collections.preview', { rules: { match: 'all', conditions: [cond('color', 'eq', 'x')] } }, who)
  await compare('collections.preview no match key (falls back)', 'collections.preview', { rules: { conditions: [] } }, who)
  for (const p of people.slice(1)) await compare(`collections.preview [${p.label}]`, 'collections.preview', { rules: { match: 'all', conditions: [cond('price', 'gt', '1')] } }, p)

  // customers.previewSegment
  const [prod] = await owner`select v.product_id::text as id from order_line l join variant v on v.id = l.variant_id limit 1`
  for (const [label, rules] of [
    ['empty', {}],
    ['spend', { conditions: [{ field: 'spend', op: 'gte', value: '100000' }] }],
    ['orders between', { match: 'all', conditions: [{ field: 'orders', op: 'between', value: '1,3' }] }],
    ['any marketing or state', { match: 'any', conditions: [{ field: 'marketing', op: 'eq', value: 'true' }, { field: 'state', op: 'eq', value: 'DL' }] }],
    ['extras: city + product', { conditions: [{ field: 'city', op: 'contains', value: 'a' }, { field: 'product', op: 'eq', value: prod?.id ?? '' }] }],
    ['last order days', { conditions: [{ field: 'last_order_days', op: 'lte', value: '30' }] }],
    ['nobody', { conditions: [{ field: 'orders', op: 'gte', value: '100000' }] }],
  ] as [string, unknown][]) await compare(`customers.previewSegment ${label}`, 'customers.previewSegment', { rules }, who)
  await compare('customers.previewSegment bad op (falls back)', 'customers.previewSegment', { rules: { conditions: [{ field: 'spend', op: 'gt', value: '1' }] } }, who)
  for (const p of people.slice(1)) await compare(`customers.previewSegment [${p.label}]`, 'customers.previewSegment', { rules: {} }, p)

  // customers.previewMerge
  const cs = await owner`select id::text from customer where merged_into_id is null and anonymised_at is null order by created_at limit 3`
  const [gone] = await owner`select id::text from customer where merged_into_id is not null or anonymised_at is not null limit 1`
  const a = cs[0]?.id as string
  const b = cs[1]?.id as string
  await compare('customers.previewMerge two customers', 'customers.previewMerge', { keepId: a, mergeId: b }, who)
  await compare('customers.previewMerge other way', 'customers.previewMerge', { keepId: b, mergeId: cs[2]?.id }, who)
  await compare('customers.previewMerge same (hands back)', 'customers.previewMerge', { keepId: a, mergeId: a }, who)
  await compare('customers.previewMerge unknown (hands back)', 'customers.previewMerge', { keepId: a, mergeId: '00000000-0000-4000-8000-000000000000' }, who)
  await compare('customers.previewMerge upper-case id (hands back)', 'customers.previewMerge', { keepId: a, mergeId: b.toUpperCase() }, who)
  if (gone) await compare('customers.previewMerge erased (hands back)', 'customers.previewMerge', { keepId: a, mergeId: gone.id }, who)
  await compare('customers.previewMerge bad id (falls back)', 'customers.previewMerge', { keepId: 'x', mergeId: b }, who)
  for (const p of people.slice(1)) await compare(`customers.previewMerge [${p.label}]`, 'customers.previewMerge', { keepId: a, mergeId: b }, p)

  // store.setupChecklist over stored settings.
  const [st] = await owner`select payments::text as p, notifications::text as n, gstin, contact_email from store where id = ${storeId}`
  cleanup.push(() => owner`update store set payments = (${st?.p}::text)::jsonb, notifications = (${st?.n}::text)::jsonb, gstin = ${st?.gstin}, contact_email = ${st?.contact_email} where id = ${storeId}`)
  await compare('store.setupChecklist as stored', 'store.setupChecklist', undefined, who)
  for (const after of ['store', 'payments', 'policies', 'notifications']) await compare(`store.setupChecklist after ${after}`, 'store.setupChecklist', { after }, who)
  await compare('store.setupChecklist bad after (falls back)', 'store.setupChecklist', { after: 'x' }, who)
  for (const [label, payments, notifications] of [
    ['no payments blob', null, { enabled: ['ses'] }],
    ['cod default', { enabled: ['cod'], providers: {}, adjustments: {}, expireUnpaidAfterMinutes: 30, manualCancelAfterHours: 0, duplicateCheckoutHours: 24, unpaidCheckoutsPerHour: 5 }, null],
    ['cod skipped', { enabled: ['cod'], setupSkippedAt: '2026-12-01T00:00:00Z' }, {}],
    ['cod changed', { enabled: ['cod', 'manual'] }, { enabled: ['whatsapp'] }],
    ['razorpay blank keys', { enabled: ['razorpay'], providers: { razorpay: { keyId: '  ' } } }, null],
    ['razorpay keys', { enabled: ['razorpay'], providers: { razorpay: { keyId: 'rzp_x' } } }, null],
    ['bad blob', 'x', 5],
  ] as [string, unknown, unknown][]) {
    const j = (v: unknown) => (v === null ? null : JSON.stringify(v))
    await owner`update store set payments = (${j(payments)}::text)::jsonb, notifications = (${j(notifications)}::text)::jsonb where id = ${storeId}`
    await compare(`store.setupChecklist ${label}`, 'store.setupChecklist', undefined, who)
  }
  await owner`update store set gstin = '  ', contact_email = null where id = ${storeId}`
  await compare('store.setupChecklist blank GSTIN, no email', 'store.setupChecklist', undefined, who)
  for (const p of people.slice(1)) await compare(`store.setupChecklist [${p.label}]`, 'store.setupChecklist', undefined, p)
  await owner`update store set payments = (${st?.p}::text)::jsonb, notifications = (${st?.n}::text)::jsonb, gstin = ${st?.gstin}, contact_email = ${st?.contact_email} where id = ${storeId}`
}

/**
 * PARITY_ONLY=sweep SWEEP=blog.,themes.list: the bulk sweep for kit ports. For every procedure
 * Rust has (procs/mod.rs PORTED) under the given prefixes, inputs are made from its Zod schema:
 * none, {}, ids harvested from TS's own answers in the same area (and from tables named like
 * `<x>Id` keys), an unknown id, each enum value, paging edges, a search, a wrong type; then the
 * other roles. A Rust hand-back passes when TS answers an error (its own validation) and is
 * counted as "handed back" otherwise.
 */
extraSections.sweep = async (who, storeId, people) => {
  /** Ids of seeded rows by input key (runId, productId, ...), tried before harvested ones. */
  const seeded = new Map<string, string[]>()
  /** Extra sweep cases per procedure (inputs the generic cases cannot make). */
  const sweepMore = new Map<string, [string, unknown][]>()
  // Seed one row in tables the local copy has empty, so reads are compared on data, not only on [].
  // Every row is deleted again (cleanup runs in reverse: children first); store.apps is restored.
  if (process.env.SWEEP_SEED !== '0') {
    const [prod] = await owner`select id from product order by created_at limit 1`
    const [st] = await owner`select apps from store where id = ${storeId}`
    const apps = st?.apps as { installed?: string[] } | null
    const oldApps = st?.apps ?? null
    // owner.json: a plain string parameter would be stored as a JSON string.
    cleanup.push(() => owner`update store set apps = ${oldApps === null ? null : owner.json(oldApps)} where id = ${storeId}`)
    await owner`update store set apps = ${owner.json({ ...(apps ?? {}), installed: [...new Set([...(apps?.installed ?? []), 'reviews', 'inbox', 'forms', 'search', 'shopify-import', 'loyalty', 'cod-rto', 'back-in-stock', 'affiliates', 'gst-invoices', 'whatsapp'])], settings: { ...((apps as { settings?: object } | null)?.settings ?? {}), reviews: { publishing: 'all', aiSummary: { enabled: true }, extra: 1 }, loyalty: { pointsPer100: 2, referrals: { enabled: true, friendReward: { kind: 'percent', value: 95 } } }, 'cod-rto': { risk: { highAt: 10, mediumAt: 50 } }, affiliates: { cookieDays: 45, holdDays: 10, commission: { type: 'percent', bp: 1500 }, legacyKey: true } } })} where id = ${storeId}`
    const [cat] = await owner`insert into catalog (id, store_id, name) values (gen_random_uuid(), ${storeId}, 'Parity catalog') returning id`
    cleanup.push(() => owner`delete from catalog where id = ${cat?.id}`)
    const [mk] = await owner`insert into market (id, store_id, name, currency, handle, catalog_id, enabled) values (gen_random_uuid(), ${storeId}, 'Parity market', 'INR', 'parity-market', ${cat?.id}, true) returning id`
    cleanup.push(() => owner`delete from market where id = ${mk?.id}`)
    const [dc] = await owner`insert into discount (id, store_id, title, method, code) values (gen_random_uuid(), ${storeId}, 'Parity 10% off', 'code', 'PARITY10') returning id`
    cleanup.push(() => owner`delete from discount where id = ${dc?.id}`)
    const [wf] = await owner`insert into automation_workflow (id, store_id, name, trigger_type) values (gen_random_uuid(), ${storeId}, 'Parity flow', 'order.created') returning id`
    cleanup.push(() => owner`delete from automation_workflow where id = ${wf?.id}`)
    const [ver] = await owner`insert into automation_version (id, store_id, workflow_id, number, definition) values (gen_random_uuid(), ${storeId}, ${wf?.id}, 1, '{}') returning id`
    const [run] = await owner`insert into automation_run (id, store_id, workflow_id, version_id, trigger_type, trigger_key, subject_type) values (gen_random_uuid(), ${storeId}, ${wf?.id}, ${ver?.id}, 'order.created', 'parity', 'order') returning id`
    cleanup.push(() => owner`delete from automation_run_record where run_id = ${run?.id}`)
    await owner`insert into automation_run_record (store_id, role, record_id, record_type, run_id) values (${storeId}, 'subject', ${prod?.id}, 'product', ${run?.id})`
    const [rv] = await owner`insert into review (id, store_id, rating, product_id, title, body, reviewer_name, reviewer_email, status) values (gen_random_uuid(), ${storeId}, 4, ${prod?.id}, 'Parity review', 'Good', 'Parity Buyer', 'buyer@parity.test', 'published') returning id`
    cleanup.push(() => owner`delete from review where id = ${rv?.id}`)
    // Bulk round 26 Dec: reviews.get over a hidden imported review with an order, photos, a
    // waiting photo, a request and a reply, and a store review (no product).
    {
      const [rord] = await owner`select id, customer_id, email from "order" where customer_id is not null and status <> 'draft' order by id limit 1`
      const [rmed] = await owner`select id from media where status = 'ready' order by id limit 1`
      const rvs = await owner`insert into review (id, store_id, rating, product_id, order_id, customer_id, reviewer_name, reviewer_email, status, verified_buyer, source, held_reason, reply, reply_at, hidden_at, published_at, created_at) values
        (gen_random_uuid(), ${storeId}, 2, ${prod?.id}, ${rord?.id ?? null}, ${rord?.customer_id ?? null}, 'Parity Two', ${rord?.email ?? 'Two@Parity.test'}, 'hidden', true, 'judgeme', 'photos', 'Thanks', now() - interval '1 hour', now() - interval '30 minutes', now() - interval '2 hours', now() - interval '3 hours'),
        (gen_random_uuid(), ${storeId}, 3, null, null, ${rord?.customer_id ?? null}, 'Parity Three', null, 'pending', false, 'storefront', null, null, null, null, null, now() - interval '4 hours') returning id`
      const rv2 = rvs[0]?.id as string
      cleanup.push(() => owner`delete from review where id in ${owner(rvs.map((x) => x.id))}`)
      await owner`insert into review_media (id, store_id, review_id, media_id, position) values (gen_random_uuid(), ${storeId}, ${rv2}, ${rmed?.id ?? null}, 0), (gen_random_uuid(), ${storeId}, ${rv2}, null, 1)`
      cleanup.push(() => owner`delete from review_media where review_id = ${rv2}`)
      if (rord && prod) {
        const [rrq] = await owner`insert into review_request (id, store_id, order_id, product_id, due_at, sent_at) values (gen_random_uuid(), ${storeId}, ${rord.id}, ${prod.id}, now() - interval '5 hours', now() - interval '5 hours') returning id`
        cleanup.push(() => owner`delete from review_request where id = ${rrq?.id}`)
      }
      seeded.set('reviews.get:id', [rv?.id as string, ...rvs.map((x) => x.id as string)])
    }
    const [md] = await owner`insert into metaobject_definition (id, store_id, type, name, fields) values (gen_random_uuid(), ${storeId}, 'parity_type', 'Parity type', '[]') returning id`
    cleanup.push(() => owner`delete from metaobject_definition where id = ${md?.id}`)
    await owner`update metaobject_definition set display_name_key = 'title' where id = ${md?.id}`
    await owner`insert into metaobject (id, store_id, handle, definition_id, updated_at) values (gen_random_uuid(), ${storeId}, 'parity-entry', ${md?.id}, '2026-12-01T00:00:00Z')`
    await owner`insert into metaobject (id, store_id, handle, definition_id, fields, updated_at) values (gen_random_uuid(), ${storeId}, 'parity-two', ${md?.id}, ${owner.json({ title: '  Hello  ' })}, '2026-12-02T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'parity-three', ${md?.id}, ${owner.json({ title: 42.5 })}, '2026-12-03T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'parity-four', ${md?.id}, ${owner.json({ title: '   ' })}, '2026-12-04T00:00:00Z')`
    // A live theme (one of the local unpublished ones, put back after).
    const [lth] = await owner`select id, role from theme order by id limit 1`
    if (lth) {
      await owner`update theme set role = 'main' where id = ${lth.id}`
      cleanup.push(() => owner`update theme set role = ${lth.role} where id = ${lth.id}`)
    }
    // A marketing campaign with messages and an attributed order; a gift card with transactions.
    const [mc] = await owner`insert into marketing_campaign (id, store_id, kind, name, status) values (gen_random_uuid(), ${storeId}, 'email', 'Parity blast', 'sent') returning id`
    await owner`insert into marketing_campaign (id, store_id, kind, name, created_at) values (gen_random_uuid(), ${storeId}, 'whatsapp', 'Parity WA', '2026-11-01T00:00:00Z')`
    await owner`insert into marketing_message (id, store_id, campaign_id, channel, "to", status, opened_at) values (gen_random_uuid(), ${storeId}, ${mc?.id}, 'email', 'a@parity.test', 'sent', now()), (gen_random_uuid(), ${storeId}, ${mc?.id}, 'email', 'b@parity.test', 'failed', null)`
    cleanup.push(() => owner`delete from marketing_message where campaign_id = ${mc?.id}`)
    cleanup.push(() => owner`delete from marketing_campaign where name in ('Parity blast', 'Parity WA')`)
    const [mo] = await owner`select id, attribution from "order" where status not in ('draft', 'cancelled') and not is_test order by id desc limit 1`
    const setMo = (v: unknown) => owner.begin(async (t) => {
      await t`set local session_replication_role = replica`
      await t`update "order" set attribution = ${v === null || v === undefined ? null : t.json(v as never)} where id = ${mo?.id}`
    })
    if (mo) {
      await setMo({ ...((mo.attribution as object | null) ?? {}), campaignId: mc?.id })
      cleanup.push(() => setMo(mo.attribution))
    }
    const gcs = await owner`insert into gift_card (id, store_id, code_hash, last_characters, initial_value_paise, balance_paise, expires_on, source, order_id) values (gen_random_uuid(), ${storeId}, 'parity-hash-1', 'AB12', 50000, 20000, '2027-01-31', 'purchase', ${mo?.id ?? null}), (gen_random_uuid(), ${storeId}, 'parity-hash-2', 'CD34', 10000, 10000, '2026-01-01', 'manual', null), (gen_random_uuid(), ${storeId}, 'parity-hash-3', 'EF56', 10000, 0, null, 'manual', null) returning id`
    await owner`insert into gift_card_transaction (id, store_id, gift_card_id, kind, amount_paise, balance_after_paise, created_at) values (gen_random_uuid(), ${storeId}, ${gcs[0]?.id}, 'issue', 50000, 50000, '2026-12-01T00:00:00Z'), (gen_random_uuid(), ${storeId}, ${gcs[0]?.id}, 'debit', -30000, 20000, '2026-12-05T00:00:00Z')`
    cleanup.push(() => owner`delete from gift_card where code_hash like 'parity-hash-%'`)
    cleanup.push(() => owner`delete from gift_card_transaction where gift_card_id in ${owner(gcs.map((g) => g.id))}`)
    seeded.set('giftCards.get:id', gcs.map((g) => g.id))
    const [gcu] = await owner`select id from customer order by id limit 1`
    if (gcu) {
      await owner`update gift_card set customer_id = ${gcu.id}, created_at = case when id = ${gcs[0]?.id} then '2026-12-01T00:00:00Z'::timestamptz else '2026-12-02T00:00:00Z'::timestamptz end where id in ${owner([gcs[0]?.id, gcs[1]?.id])}`
      seeded.set('giftCards.forCustomer:customerId', [gcu.id])
    }
    // Rollouts holding the live theme, a catalog and the checkout branding.
    const ros = await owner`insert into rollout (id, store_id, name, status, starts_at, created_at) values (gen_random_uuid(), ${storeId}, 'Parity draft', 'draft', '2026-12-01T00:00:00Z', '2026-11-25T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'Parity live', 'active', '2026-12-05T00:00:00Z', '2026-11-26T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'Parity done', 'ended', '2026-11-01T00:00:00Z', '2026-10-20T00:00:00Z') returning id`
    const holdTarget = lth?.id ?? md?.id
    await owner`insert into rollout_change (id, store_id, rollout_id, kind, target_id) values (gen_random_uuid(), ${storeId}, ${ros[0]?.id}, 'theme', ${holdTarget}), (gen_random_uuid(), ${storeId}, ${ros[1]?.id}, 'theme', ${holdTarget}), (gen_random_uuid(), ${storeId}, ${ros[0]?.id}, 'catalog', ${md?.id}), (gen_random_uuid(), ${storeId}, ${ros[0]?.id}, 'checkout_branding', null), (gen_random_uuid(), ${storeId}, ${ros[2]?.id}, 'discount', ${md?.id})`
    cleanup.push(() => owner`delete from rollout where id in ${owner(ros.map((r) => r.id))}`)
    cleanup.push(() => owner`delete from rollout_change where rollout_id in ${owner(ros.map((r) => r.id))}`)
    const tis = await owner`select theme_id from theme_import order by id limit 2`
    seeded.set('themes.import.report:id', [...tis.map((t) => t.theme_id), md?.id])
    seeded.set('metaobjects.entries:definitionId', [md?.id])
    const [et] = await owner`insert into marketing_email_template (id, store_id, name, design) values (gen_random_uuid(), ${storeId}, 'Parity template', '{}') returning id`
    cleanup.push(() => owner`delete from marketing_email_template where id = ${et?.id}`)
    const [bl] = await owner`insert into blog (id, store_id, title, handle) values (gen_random_uuid(), ${storeId}, 'Parity blog', 'parity-blog') returning id`
    cleanup.push(() => owner`delete from blog where id = ${bl?.id}`)
    const [qr] = await owner`insert into inbox_quick_reply (id, store_id, title, body, shortcut) values (gen_random_uuid(), ${storeId}, 'Parity reply', 'Thanks!', '/thanks') returning id`
    cleanup.push(() => owner`delete from inbox_quick_reply where id = ${qr?.id}`)
    const [blk] = await owner`insert into inbox_block (id, store_id, kind, value_hash, reason) values (gen_random_uuid(), ${storeId}, 'email', 'parity-hash', 'spam') returning id`
    cleanup.push(() => owner`delete from inbox_block where id = ${blk?.id}`)
    const [uid] = await owner`select user_id from store_member limit 1`
    const [job] = await owner`insert into ai_job (id, store_id, user_id, kind, options, total) values (gen_random_uuid(), ${storeId}, ${uid?.user_id}, 'productCopy', ${owner.json({ fields: ['title', 'description'] })}, 3) returning id`
    cleanup.push(() => owner`delete from ai_job where id = ${job?.id}`)
    const [gp] = await owner`update product set is_gift_card = true where id = (select id from product order by created_at desc limit 1) and not is_gift_card returning id`
    if (gp) cleanup.push(() => owner`update product set is_gift_card = false where id = ${gp.id}`)
    const [cu] = await owner`select id from customer order by created_at limit 1`
    const [dr] = await owner`insert into data_request (id, store_id, number, kind, source, due_at, customer_id) values (gen_random_uuid(), ${storeId}, 9901, 'export', 'email', now() + interval '20 days', ${cu?.id ?? null}) returning id`
    cleanup.push(() => owner`delete from data_request where id = ${dr?.id}`)
    if (dr) seeded.set('customerPrivacy.request:id', [dr.id as string])
    const [pe] = await owner`insert into privacy_audit_event (id, store_id, actor_type, action, data_request_id, customer_id, detail) values (gen_random_uuid(), ${storeId}, 'staff', 'request.created', ${dr?.id}, ${cu?.id ?? null}, ${owner.json({ note: 'parity' })}) returning id`
    // Append only (a trigger refuses deletes): removed with triggers off.
    cleanup.push(() => owner.begin(async (t) => { await t`set local session_replication_role = replica`; await t`delete from privacy_audit_event where id = ${pe?.id}` }))
    const [ts] = await owner`update page set template_suffix = 'parity-alt' where id = (select id from page order by created_at limit 1) and template_suffix is null returning id`
    if (ts) cleanup.push(() => owner`update page set template_suffix = null where id = ${ts.id}`)
    const [rq] = await owner`insert into review_question (id, store_id, question, product_id, asker_name) values (gen_random_uuid(), ${storeId}, 'Does it fit?', ${prod?.id}, 'Parity Asker') returning id`
    cleanup.push(() => owner`delete from review_question where id = ${rq?.id}`)
    const [conv] = await owner`insert into inbox_conversation (id, store_id, status, channel, contact_name, contact_email, unread_staff) values (gen_random_uuid(), ${storeId}, 'open', 'web', 'Parity Shopper', 'shopper@parity.test', 2) returning id`
    cleanup.push(() => owner`delete from inbox_conversation where id = ${conv?.id}`)
    const [irun] = await owner`insert into shopify_import_run (id, store_id, mode, resources) values (gen_random_uuid(), ${storeId}, 'csv', ${['products']}) returning id`
    cleanup.push(() => owner`delete from shopify_import_run where id = ${irun?.id}`)
    for (const [n, res] of [[1, 'products'], [2, 'customers'], [3, 'products']] as const) {
      await owner`insert into shopify_import_issue (id, store_id, run_id, resource, message, row, ref) values (gen_random_uuid(), ${storeId}, ${irun?.id}, ${res}, ${`Parity issue ${n}`}, ${n}, ${`ref-${n}`})`
    }
    cleanup.push(() => owner`delete from shopify_import_issue where run_id = ${irun?.id}`)
    seeded.set('runId', [irun?.id]).set('productId', [prod?.id]).set('customerId', cu?.id ? [cu.id] : [])
    const [cm] = await owner`insert into contact_message (id, store_id, name, email, body, fields, path) values (gen_random_uuid(), ${storeId}, 'Parity Visitor', 'v@parity.test', 'Hello there', ${JSON.stringify({ order: '#1001', topic: 'Delivery', n: 5 })}, '/pages/contact') returning id`
    cleanup.push(() => owner`delete from contact_message where id = ${cm?.id}`)
    const [pr] = await owner`select preferences from store where id = ${storeId}`
    const oldPrefs = pr?.preferences ?? null
    cleanup.push(() => owner`update store set preferences = ${oldPrefs === null ? null : owner.json(oldPrefs)} where id = ${storeId}`)
    await owner`update store set preferences = ${owner.json({ ...(oldPrefs ?? {}), searchSynonyms: [['Mouse Pad', 'mousepad', ' mouse  pad '], ['kb'], ['Glass\u00a0Pad', 'glasspad']], policies: { legalName: '  Parity Pvt Ltd ', grievanceOfficer: { name: 'Asha', designation: 'Support', email: ' asha@parity.test ', phone: '+91 98765 43210' }, extra: 1 }, salesChannels: { agents: { visibility: 'collections', collectionIds: ['00000000-0000-4000-8000-000000000000'], hiddenTags: ['parity', ' kb '], holdLarge: 'yes' }, channels: { chatgpt: { status: 'requested', requestedAt: '2026-12-01T00:00:00Z', shares: ['catalog'] }, perplexity: { status: 'weird', sync: 5 } } }, growthAutopilot: { settings: { enabled: true, maxDiscountPercent: 15 }, plannedAt: '2026-12-20T10:00:00.000Z', proposals: [{ id: 'p1', goal: 'festive', kind: 'campaign', campaignId: mc?.id, festival: 'new-year-2027', sendAt: '2026-12-30T09:00:00.000Z', audience: 120, discountPercent: 10, numbers: { carts: 4 }, status: 'proposed', createdAt: '2026-12-20T10:00:00.000Z' }, { id: 'p2', goal: 'recover_carts', kind: 'automation', campaignId: null, sendAt: '2026-12-26T09:00:00.000Z', audience: 3, discountPercent: 0, createdAt: '2026-12-21T10:00:00.000Z' }, { id: 'p3', goal: 'win_back', kind: 'campaign', campaignId: '00000000-0000-4000-8000-000000000000', sendAt: '2026-12-10T09:00:00.000Z', audience: 50, discountPercent: 5, status: 'skipped', createdAt: '2026-12-05T10:00:00.000Z' }] } })} where id = ${storeId}`
    // Primary market with two countries, a review summary, saved boxes and variants that use them.
    await owner`update market set is_primary = true where id = ${mk?.id}`
    cleanup.push(() => owner`delete from market_region where market_id = ${mk?.id}`)
    await owner`insert into market_region (id, store_id, market_id, country_code) values (gen_random_uuid(), ${storeId}, ${mk?.id}, 'IN'), (gen_random_uuid(), ${storeId}, ${mk?.id}, 'AE')`
    const [rs] = await owner`insert into review_summary (id, store_id, product_id, summary, review_count) values (gen_random_uuid(), ${storeId}, ${prod?.id}, 'Buyers like it', 1) returning id`
    cleanup.push(() => owner`delete from review_summary where id = ${rs?.id}`)
    const [sh] = await owner`select shipping, returns from store where id = ${storeId}`
    const oldShip = sh?.shipping ?? null
    const oldReturns = sh?.returns ?? null
    cleanup.push(() => owner`update store set shipping = ${oldShip === null ? null : owner.json(oldShip)}, returns = ${oldReturns === null ? null : owner.json(oldReturns)} where id = ${storeId}`)
    const boxes = [
      { id: 'box-a', name: 'Small box', lengthCm: 20, widthCm: 15, heightCm: 5, weightGrams: 120 },
      { id: 'box-b', name: 'Big box', kind: 'box', lengthCm: 50.5, widthCm: 40, heightCm: 10, weightGrams: 400, isDefault: true, costPaise: 2500 },
    ]
    await owner`update store set shipping = ${owner.json({ ...((oldShip as object | null) ?? {}), boxPresets: boxes })} where id = ${storeId}`
    const vs = await owner`select id, box_preset_id from variant where archived_at is null order by id limit 3`
    for (const [k, v] of vs.entries()) {
      // Triggers off: touch_updated_at would move updated_at, which is not put back.
      const setBox = (box: unknown) => owner.begin(async (t) => {
        await t`set local session_replication_role = replica`
        await t`update variant set box_preset_id = ${box as string | null} where id = ${v.id}`
      })
      await setBox(['box-a', 'box-b', 'gone-box'][k] ?? null)
      cleanup.push(() => setBox(v.box_preset_id))
    }
    // A short link with clicks and one attributed order; sizes and alt text on a few files.
    const [sl] = await owner`insert into short_link (id, store_id, slug, name, destination, utm_campaign) values (gen_random_uuid(), ${storeId}, 'parity-sale', 'Parity sale', '/collections/all', 'parity') returning id`
    cleanup.push(() => owner`delete from short_link where id = ${sl?.id}`)
    cleanup.push(() => owner`delete from short_link_click_day where link_id = ${sl?.id}`)
    await owner`insert into short_link_click_day (id, store_id, link_id, day, clicks) values (gen_random_uuid(), ${storeId}, ${sl?.id}, '2026-12-20', 7), (gen_random_uuid(), ${storeId}, ${sl?.id}, '2026-12-21', 5)`
    const [ao] = await owner`select id, attribution from "order" where status <> 'draft' and status <> 'cancelled' and not is_test order by id limit 1`
    const setAttr = (v: unknown) => owner.begin(async (t) => {
      await t`set local session_replication_role = replica`
      await t`update "order" set attribution = ${v === null || v === undefined ? null : t.json(v as never)} where id = ${ao?.id}`
    })
    if (ao) {
      await setAttr({ ...((ao.attribution as object | null) ?? {}), linkId: sl?.id })
      cleanup.push(() => setAttr(ao.attribution))
    }
    const files = await owner`select id, size, alt from media order by id limit 3`
    for (const [k, f] of files.entries()) {
      await owner`update media set size = ${[150_000, 900_000, 3_000_000][k] ?? null}, alt = ${k === 0 ? 'Parity alt' : f.alt} where id = ${f.id}`
      cleanup.push(() => owner`update media set size = ${f.size}, alt = ${f.alt} where id = ${f.id}`)
    }
    // Loyalty: rewards, tiers, campaigns, a redemption and a referral between two customers.
    const lc = await owner`select id from customer order by id limit 2`
    const [lt] = await owner`insert into loyalty_tier (id, store_id, name, threshold, position) values (gen_random_uuid(), ${storeId}, 'Gold', 500, 1) returning id`
    await owner`insert into loyalty_tier (id, store_id, name, threshold, position) values (gen_random_uuid(), ${storeId}, 'Silver', 100, 0)`
    const [lr] = await owner`insert into loyalty_reward (id, store_id, type, title, points_cost, value, position, min_tier_id) values (gen_random_uuid(), ${storeId}, 'amount_off', 'Rs 50 off', 500, 5000, 1, ${lt?.id}) returning id`
    await owner`insert into loyalty_reward (id, store_id, type, title, points_cost, position, active) values (gen_random_uuid(), ${storeId}, 'free_shipping', 'Free shipping', 200, 0, false)`
    await owner`insert into loyalty_campaign (id, store_id, name, starts_at, ends_at, bonus_type) values (gen_random_uuid(), ${storeId}, 'Diwali x2', '2026-10-20T00:00:00Z', '2026-11-05T00:00:00Z', 'multiplier'), (gen_random_uuid(), ${storeId}, 'Launch', '2026-12-01T00:00:00Z', '2026-12-10T00:00:00Z', 'fixed')`
    if (lc.length === 2) {
      await owner`insert into loyalty_redemption (id, store_id, customer_id, reward_id, reward_type, title, points, value, code, status) values (gen_random_uuid(), ${storeId}, ${lc[0]?.id}, ${lr?.id}, 'amount_off', 'Rs 50 off', 500, 5000, 'LOY-PARITY', 'issued'), (gen_random_uuid(), ${storeId}, ${lc[1]?.id}, ${lr?.id}, 'amount_off', 'Rs 50 off', 500, 5000, 'LOY-PARITY2', 'used')`
      await owner`insert into loyalty_referral (id, store_id, referrer_id, friend_id, code, status) values (gen_random_uuid(), ${storeId}, ${lc[0]?.id}, ${lc[1]?.id}, 'REF-PARITY', 'friend_ordered')`
    }
    cleanup.push(() => owner`delete from loyalty_tier where store_id = ${storeId} and name in ('Gold', 'Silver') and threshold in (500, 100)`)
    cleanup.push(() => owner`delete from loyalty_reward where store_id = ${storeId} and title in ('Rs 50 off', 'Free shipping')`)
    cleanup.push(() => owner`delete from loyalty_campaign where store_id = ${storeId} and name in ('Diwali x2', 'Launch')`)
    cleanup.push(() => owner`delete from loyalty_redemption where code in ('LOY-PARITY', 'LOY-PARITY2')`)
    cleanup.push(() => owner`delete from loyalty_referral where code = 'REF-PARITY'`)
    // Affiliates: a program, two affiliates, blocklist entries, a creative, a payout, commissions.
    const [ap] = await owner`insert into affiliate_program (id, store_id, name, slug, rules) values (gen_random_uuid(), ${storeId}, 'Creators', 'creators', ${owner.json({ commission: { type: 'percent', bp: 2000 }, pitch: 'Join us', bogus: 1 })}) returning id`
    const [ap2] = await owner`insert into affiliate_program (id, store_id, name, slug, rules) values (gen_random_uuid(), ${storeId}, 'Broken', 'broken', ${owner.json({ commission: { type: 'nope' } })}) returning id`
    const affs = await owner`insert into affiliate (id, store_id, code, name, payout_hint, program_id) values (gen_random_uuid(), ${storeId}, 'PARITYA', 'Asha Creator', 'UPI ••12', ${ap?.id}), (gen_random_uuid(), ${storeId}, 'PARITYB', 'Bala Reviews', null, null) returning id`
    await owner`insert into affiliate_blocklist (id, store_id, kind, value, value_index, hint, note, created_at) values (gen_random_uuid(), ${storeId}, 'email', 'x@spam.test', 'idx1', 'x@s••', 'fraud', '2026-12-01T10:00:00Z'), (gen_random_uuid(), ${storeId}, 'domain', 'spam.test', 'idx2', 'spam.test', '', '2026-12-02T10:00:00Z')`
    const [crm] = await owner`select id from media order by id limit 1`
    if (crm) await owner`insert into affiliate_creative (id, store_id, media_id, program_id, title, caption, sort) values (gen_random_uuid(), ${storeId}, ${crm.id}, ${ap?.id}, 'Banner', 'Use code', 1)`
    const [py] = await owner`insert into affiliate_payout (id, store_id, affiliate_id, gross_paise, net_paise) values (gen_random_uuid(), ${storeId}, ${affs[0]?.id}, 10000, 9000) returning id`
    const cos = await owner`select id from "order" where status <> 'draft' order by id limit 3`
    for (const [k, o] of cos.entries()) {
      await owner`insert into affiliate_commission (id, store_id, affiliate_id, order_id, source, status, base_paise, earned_paise, commission_paise, placed_at, flag, payout_id) values (gen_random_uuid(), ${storeId}, ${affs[k % 2]?.id}, ${o.id}, ${['link', 'coupon', 'lifetime'][k]}, ${['pending', 'approved', 'paid'][k]}, ${10000 * (k + 1)}, ${1000 * (k + 1)}, ${1000 * (k + 1)}, ${`2026-12-1${k}T08:00:00Z`}, ${k === 1 ? 'spike' : null}, ${k === 2 ? py?.id : null})`
    }
    cleanup.push(() => owner`delete from affiliate_program where id in ${owner([ap?.id, ap2?.id])}`)
    cleanup.push(() => owner`delete from affiliate where code in ('PARITYA', 'PARITYB')`)
    cleanup.push(() => owner`delete from affiliate_payout where id = ${py?.id}`)
    cleanup.push(() => owner`delete from affiliate_creative where title = 'Banner' and caption = 'Use code'`)
    cleanup.push(() => owner`delete from affiliate_blocklist where value_index in ('idx1', 'idx2')`)
    cleanup.push(() => owner`delete from affiliate_commission where affiliate_id in ${owner(affs.map((x) => x.id))}`)
    seeded.set('affiliates.programs.get:id', [ap?.id, ap2?.id])
    // Purchasing: suppliers, an inbound shipment and purchase orders with lines.
    const sups = await owner`insert into supplier (id, store_id, name, country, currency) values (gen_random_uuid(), ${storeId}, 'Parity Supply', 'CN', 'USD'), (gen_random_uuid(), ${storeId}, 'Parity Local', 'IN', 'INR') returning id`
    const [ish] = await owner`insert into inbound_shipment (id, store_id, number, status) values (gen_random_uuid(), ${storeId}, 9901, 'in_transit') returning id`
    const [ploc] = await owner`select id from location order by id limit 1`
    const [pv] = await owner`select id from variant order by id limit 1`
    const pos = ploc && pv ? await owner`insert into purchase_order (id, store_id, number, supplier_name, location_id, supplier_id, status, currency, inbound_shipment_id) values (gen_random_uuid(), ${storeId}, 9901, 'Parity Supply', ${ploc.id}, ${sups[0]?.id}, 'ordered', 'USD', ${ish?.id}), (gen_random_uuid(), ${storeId}, 9902, 'Parity Supply', ${ploc.id}, ${sups[0]?.id}, 'draft', 'USD', ${ish?.id}), (gen_random_uuid(), ${storeId}, 9903, 'Parity Local', ${ploc.id}, ${sups[1]?.id}, 'partially_received', 'INR', null) returning id` : []
    if (pos.length && pv) await owner`insert into purchase_order_line (id, store_id, purchase_order_id, variant_id, quantity, received, rejected) values (gen_random_uuid(), ${storeId}, ${pos[0]?.id}, ${pv.id}, 10, 3, 1), (gen_random_uuid(), ${storeId}, ${pos[2]?.id}, ${pv.id}, 5, 6, 0), (gen_random_uuid(), ${storeId}, ${pos[1]?.id}, ${pv.id}, 4, 0, 0)`
    cleanup.push(() => owner`delete from supplier where id in ${owner(sups.map((x) => x.id))}`)
    cleanup.push(() => owner`delete from inbound_shipment where id = ${ish?.id}`)
    cleanup.push(() => owner`delete from purchase_order where number in (9901, 9902, 9903) and supplier_name in ('Parity Supply', 'Parity Local')`)
    cleanup.push(() => owner`delete from purchase_order_line where purchase_order_id in ${owner(pos.length ? pos.map((x) => x.id) : [storeId])}`)
    seeded.set('suppliers.get:id', sups.map((x) => x.id)).set('inboundShipments.get:id', [ish?.id])
    seeded.set('inboundShipments.costs:id', [ish?.id]).set('purchaseOrders.costs:id', pos.map((x) => x.id as string))
    const pdocs = await owner`insert into purchase_document (id, store_id, kind, file_key, file_name, mime_type, size_bytes, status, inbound_shipment_id, purchase_order_id, created_at) values (gen_random_uuid(), ${storeId}, 'supplier_invoice', 'parity/a.pdf', 'a.pdf', 'application/pdf', 1200, 'pending', ${ish?.id}, null, '2026-12-01T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'bill_of_entry', 'parity/b.pdf', 'b.pdf', 'application/pdf', 3400, 'ready', ${ish?.id}, null, '2026-12-02T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'other', 'parity/c.pdf', 'c.pdf', 'application/pdf', 99, 'failed', ${pos.length ? null : ish?.id}, ${pos[0]?.id ?? null}, '2026-12-03T00:00:00Z') returning id`
    cleanup.push(() => owner`delete from purchase_document where id in ${owner(pdocs.map((x) => x.id))}`)
    seeded.set('purchaseDocuments.list:inboundShipmentId', [ish?.id]).set('purchaseDocuments.list:purchaseOrderId', pos.length ? [pos[0]?.id] : [])
    sweepMore.set('purchaseDocuments.list', [['shipment', { inboundShipmentId: ish?.id }], ['order', { purchaseOrderId: pos[0]?.id }], ['both', { purchaseOrderId: pos[0]?.id, inboundShipmentId: ish?.id }], ['bad order id', { purchaseOrderId: 'x', inboundShipmentId: ish?.id }]])
    sweepMore.set('inboundShipments.list', [['filters', { statuses: ['in_transit'], hasBillOfEntry: false, expectedFrom: '2026-01-01T00:00:00Z', arrivedTo: '2027-01-01T00:00:00Z' }], ['search', { search: 'zz' }]])
    // Policy pages (one published), and an RTO with a shipment in the window.
    const pps = await owner`insert into page (id, store_id, handle, title, data, body, published_at) values (gen_random_uuid(), ${storeId}, 'refund-policy', 'Returns', '{}', '"Ten days"', now()), (gen_random_uuid(), ${storeId}, 'shipping-policy', 'Delivery', '{}', null, null) returning id`
    cleanup.push(() => owner`delete from page where id in ${owner(pps.map((x) => x.id))}`)
    // RTOs: three recent shipments and one old one, two RTOs in the window (one received, one
    // without a courier cost) and one older RTO, so rtoSummary's rate and sums see real rows.
    const ros2 = await owner`select id from "order" where status not in ('draft') order by id limit 4`
    if (ros2.length === 4) {
      const shs = await owner`insert into shipment (id, store_id, order_id, provider, waybill, created_at) values (gen_random_uuid(), ${storeId}, ${ros2[0]?.id}, 'parity', 'PAR-1', now() - interval '2 days'), (gen_random_uuid(), ${storeId}, ${ros2[1]?.id}, 'parity', 'PAR-2', now() - interval '3 days'), (gen_random_uuid(), ${storeId}, ${ros2[2]?.id}, 'parity', 'PAR-3', now() - interval '5 days'), (gen_random_uuid(), ${storeId}, ${ros2[3]?.id}, 'parity', 'PAR-4', now() - interval '60 days') returning id`
      await owner`insert into return_request (id, store_id, order_id, number, kind, status, shipment_id, courier_cost_paise, requested_at) values (gen_random_uuid(), ${storeId}, ${ros2[0]?.id}, 99901, 'rto', 'received', ${shs[0]?.id}, 8500, now() - interval '1 day'), (gen_random_uuid(), ${storeId}, ${ros2[1]?.id}, 99902, 'rto', 'in_transit', ${shs[1]?.id}, null, now() - interval '2 days'), (gen_random_uuid(), ${storeId}, ${ros2[3]?.id}, 99903, 'rto', 'received', ${shs[3]?.id}, 6000, now() - interval '50 days')`
      cleanup.push(() => owner`delete from shipment where provider = 'parity' and waybill like 'PAR-%'`)
      cleanup.push(() => owner`delete from return_request where number in (99901, 99902, 99903)`)
    }
    // GST periods without a number, search boosts and pins, store-credit gift cards.
    await owner`insert into invoice_period (id, store_id, period) values (gen_random_uuid(), ${storeId}, '2026-11'), (gen_random_uuid(), ${storeId}, '2026-10')`
    cleanup.push(() => owner`delete from invoice_period where store_id = ${storeId} and period in ('2026-11', '2026-10') and gst_registration_id is null`)
    await owner`insert into search_boost (id, store_id, field, value, action, created_at) values (gen_random_uuid(), ${storeId}, 'vendor', 'Wooting', 'boost', '2026-12-01T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'tag', 'old', 'bury', '2026-12-02T00:00:00Z')`
    cleanup.push(() => owner`delete from search_boost where store_id = ${storeId} and value in ('Wooting', 'old')`)
    const sps = await owner`select id from product order by id limit 2`
    for (const [k, sp] of sps.entries()) await owner`insert into search_pin (id, store_id, term, product_id, position) values (gen_random_uuid(), ${storeId}, ${k === 0 ? 'mouse' : 'keyboard'}, ${sp.id}, 0), (gen_random_uuid(), ${storeId}, 'pad', ${sp.id}, ${k + 1})`
    cleanup.push(() => owner`delete from search_pin where store_id = ${storeId} and term in ('mouse', 'keyboard', 'pad')`)
    await owner`insert into gift_card (id, store_id, code_hash, last_characters, initial_value_paise, balance_paise, source, created_by, note, recipient_email, created_at) values (gen_random_uuid(), ${storeId}, 'parity-hash-sc1', 'SC01', 5000, 5000, 'manual', 'Shopify import', 'Old refund credit', 'old@parity.test', '2026-10-01T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'parity-hash-sc2', 'SC02', 7000, 3000, 'manual', 'Staff', 'Store credit refund for order #1001', null, '2026-10-02T00:00:00Z')`
    cleanup.push(() => owner`delete from gift_card where code_hash in ('parity-hash-sc1', 'parity-hash-sc2')`)
    // A transfer with two lines (one location both ends is fine locally).
    const [tloc] = await owner`select id from location order by id limit 1`
    const tvs = await owner`select id from variant order by id limit 2`
    if (tloc && tvs.length === 2) {
      const [tr] = await owner`insert into transfer (id, store_id, number, from_location_id, to_location_id) values (gen_random_uuid(), ${storeId}, 9901, ${tloc.id}, ${tloc.id}) returning id`
      await owner`insert into transfer_line (id, store_id, transfer_id, variant_id, quantity) values (gen_random_uuid(), ${storeId}, ${tr?.id}, ${tvs[0]?.id}, 3), (gen_random_uuid(), ${storeId}, ${tr?.id}, ${tvs[1]?.id}, 1)`
      cleanup.push(() => owner`delete from transfer where id = ${tr?.id}`)
      seeded.set('transfers.get:id', [tr?.id])
    }
    // Extra fields: product (two, ordered by position), variant and shop definitions with values.
    {
      const [pv] = await owner`select id from variant where product_id = ${prod?.id} order by id limit 1`
      const defs = await owner`insert into metafield_definition (id, store_id, owner_type, key, name, type, position, created_at) values (gen_random_uuid(), ${storeId}, 'product', 'parity_a', 'Parity A', 'single_line_text_field', 1, '2026-12-01T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'product', 'parity_b', 'Parity B', 'number_integer', 0, '2026-12-02T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'variant', 'parity_v', 'Parity V', 'single_line_text_field', 0, '2026-12-03T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'shop', 'parity_s', 'Parity S', 'boolean', 0, '2026-12-04T00:00:00Z') returning id`
      const vals: [number, string, unknown][] = [[0, prod?.id as string, 'hello'], [1, prod?.id as string, 7], [2, pv?.id as string, 'blue'], [3, storeId as string, true]]
      for (const [d, ownerId, v] of vals) {
        if (!ownerId) continue
        const ot = ['product', 'product', 'variant', 'shop'][d]
        await owner`insert into metafield (id, store_id, definition_id, owner_type, owner_id, value) values (gen_random_uuid(), ${storeId}, ${defs[d]?.id}, ${ot}, ${ownerId}, ${owner.json(v as never)})`
      }
      cleanup.push(() => owner`delete from metafield_definition where id in ${owner(defs.map((x) => x.id))}`)
      cleanup.push(() => owner`delete from metafield where definition_id in ${owner(defs.map((x) => x.id))}`)
      seeded.set('metaobjects.metafields:ownerId', [prod?.id as string])
      sweepMore.set('metaobjects.metafields', [['shop', { ownerType: 'shop' }], ['shop with id', { ownerType: 'shop', ownerId: prod?.id }], ['variant', { ownerType: 'variant', ownerId: pv?.id }]])
      sweepMore.set('giftCards.list', [['q code', { q: 'pa-ri' }], ['state active', { state: 'active' }], ['state empty', { state: 'empty' }], ['filters', { source: ['manual'], minBalancePaise: 1, expiresFrom: '2026-01-01', createdFrom: '2026-01-01T00:00:00Z' }], ['bad date', { expiresTo: '2026-02-30' }]])
      sweepMore.set('transfers.list', [['search T', { search: '#T1' }], ['statuses', { statuses: ['draft'], createdFrom: '2026-01-01T00:00:00Z' }]])
      sweepMore.set('suppliers.list', [['filters', { countries: ['IN'], hasGstin: false, hasOrders: false }]])
    }
    // Monthly expenses (running, ended, future, archived); store credit, invoices, theme file versions.
    {
      const mes = await owner`insert into monthly_expense (id, store_id, series_id, name, category, amount_paise, starts_on, ends_on, archived_at) values (gen_random_uuid(), ${storeId}, gen_random_uuid(), 'Parity rent', 'rent', 2500000, '2026-01-01', null, null), (gen_random_uuid(), ${storeId}, gen_random_uuid(), 'Parity tools', 'software', 99901, '2026-06-01', '2026-12-01', null), (gen_random_uuid(), ${storeId}, gen_random_uuid(), 'Parity ads', 'marketing', 70001, '2027-02-01', null, null), (gen_random_uuid(), ${storeId}, gen_random_uuid(), 'Parity old', 'other', 100, '2025-01-01', '2025-02-01', now()) returning id`
      cleanup.push(() => owner`delete from monthly_expense where id in ${owner(mes.map((x) => x.id))}`)
      const [lcu] = await owner`select id from customer order by id limit 1`
      if (lcu) {
        const les = await owner`insert into loyalty_entry (id, store_id, customer_id, source, status, points, reason, created_at) values (gen_random_uuid(), ${storeId}, ${lcu.id}, 'order', 'credited', 120, 'Order #1', now() - interval '2 days'), (gen_random_uuid(), ${storeId}, ${lcu.id}, 'reversal', 'credited', -20, 'Refund', now() - interval '1 day'), (gen_random_uuid(), ${storeId}, ${lcu.id}, 'order', 'pending', 55, 'Order #2', now() - interval '3 hours'), (gen_random_uuid(), ${storeId}, ${lcu.id}, 'review', 'credited', 25, 'Review', now() - interval '45 days') returning id`
        cleanup.push(() => owner`delete from loyalty_entry where id in ${owner(les.map((x) => x.id))}`)
        sweepMore.set('loyalty.overview', [['7', { days: 7 }], ['90', { days: 90 }], ['8', { days: 8 }], ['30.5', { days: 30.5 }]])
      }
      const [rdc] = await owner`select id from discount order by id limit 1`
      const [rca] = await owner`select id from catalog order by id limit 1`
      const [rro] = await owner`insert into rollout (id, store_id, name, status, created_at) values (gen_random_uuid(), ${storeId}, 'Parity mixed', 'scheduled', '2026-11-20T00:00:00Z') returning id`
      await owner`insert into rollout_change (id, store_id, rollout_id, kind, target_id, value, created_at) values (gen_random_uuid(), ${storeId}, ${rro?.id}, 'discount', ${rdc?.id ?? null}, ${owner.json({ status: 'disabled' })}, '2026-11-20T00:00:01Z'), (gen_random_uuid(), ${storeId}, ${rro?.id}, 'catalog', ${rca?.id ?? null}, ${owner.json({ status: 'draft', priceAdjustmentBp: 250, includeCompareAt: false })}, '2026-11-20T00:00:02Z'), (gen_random_uuid(), ${storeId}, ${rro?.id}, 'checkout_branding', null, ${owner.json({ accent: '#123456' })}, '2026-11-20T00:00:03Z')`
      cleanup.push(() => owner`delete from rollout where id = ${rro?.id}`)
      cleanup.push(() => owner`delete from rollout_change where rollout_id = ${rro?.id}`)
      sweepMore.set('rollouts.list', [['scheduled', { statuses: ['scheduled'] }], ['two', { statuses: ['draft', 'active'] }]])
      const scs = await owner`select distinct customer_id from store_credit_entry limit 3`
      seeded.set('storeCredit.get:customerId', scs.map((x) => x.customer_id as string))
      sweepMore.set('storeCredit.get', scs.length ? [['limit 1', { customerId: scs[0]?.customer_id, limit: 1 }]] : [])
      const invs = await owner`select id from invoice order by id limit 3`
      seeded.set('gstInvoices.snapshot:id', invs.map((x) => x.id as string)).set('gstInvoices.get:id', invs.map((x) => x.id as string))
      // Bulk round 25 Dec (2): the Invoices list and its "Select all" ids, theme last saved, email designs.
      const gstCases: [string, object][] = [
        ['number asc', { sort: { by: 'number', desc: false } }], ['total desc', { sort: { by: 'total', desc: true } }], ['date asc', { sort: { by: 'date', desc: false } }],
        ['kinds', { kind: ['tax_invoice', 'credit_note'] }], ['no kinds', { kind: [] }], ['one kind', { kind: 'packing_slip' }], ['issued', { status: 'issued' }], ['cancelled', { status: 'cancelled' }],
        ['q text', { q: ' inv ' }], ['q number', { q: '#1' }], ['q pct', { q: '50%_\\' }], ['no gst', { gstRegistrationId: null }], ['exports', { exportsOnly: true }], ['external', { source: 'external' }],
        ['dates', { from: '2026-01-01', to: '2027-01-01T00:00:00Z' }], ['page 2', { page: 2, perPage: 1 }], ['per 1', { perPage: 1 }],
      ]
      sweepMore.set('gstInvoices.list', gstCases).set('gstInvoices.listIds', gstCases.filter(([, v]) => !('sort' in v) && !('page' in v) && !('perPage' in v)))
      const thl = await owner`select id from theme order by id limit 2`
      seeded.set('themes.lastSaved:id', thl.map((x) => x.id as string))
      sweepMore.set('notifications.design', [['order placed', { id: 'order_placed' }], ['shipped', { id: 'shipment_shipped' }], ['team', { id: 'staff_invite' }], ['unknown', { id: 'nope' }]])
      // Bulk round 26 Dec (2): Queue drafts (copies of one issued invoice on orders with none),
      // workflows with a live definition, a draft and a broken live one, and the SEO lists.
      const [tmpl] = await owner`select * from invoice where kind = 'tax_invoice' and snapshot is not null order by id limit 1`
      const qords = await owner`select id from "order" o where status not in ('cancelled', 'draft') and not exists (select 1 from invoice i where i.order_id = o.id) order by id limit 3`
      if (tmpl && qords.length) {
        const drafts = qords.map((o, n) => ({
          ...tmpl,
          id: crypto.randomUUID(),
          order_id: o.id,
          status: 'draft',
          number: null,
          seq: null,
          fy_start_year: null,
          invoice_date: null,
          printed_at: null,
          reported_period: null,
          buyer_gstin: n === 1 ? '27AAPFU0939F1ZV' : null,
          eligible_at: new Date(Date.UTC(2026, 11, 20 + n, 6)),
          dispatched_at: n === 2 ? null : new Date(Date.UTC(2026, 11, 21, 6)),
          created_at: new Date(Date.UTC(2026, 11, 20, 6, n)),
        }))
        const qd = await owner`insert into invoice ${owner(drafts)} returning id`
        cleanup.push(() => owner`delete from invoice where id in ${owner(qd.map((x) => x.id))}`)
        sweepMore.set('gstInvoices.queue.list', [
          ['number desc', { sort: { by: 'number', desc: true } }], ['taxable', { sort: { by: 'taxable', desc: false } }], ['gst desc', { sort: { by: 'gst', desc: true } }],
          ['ready', { view: 'ready' }], ['fix', { view: 'fix' }], ['cod', { payment: 'cod' }], ['prepaid', { payment: 'prepaid' }], ['q', { q: 'a' }], ['q number', { q: '#1' }],
          ['no gst', { gstRegistrationId: null }], ['dates', { from: '2026-12-20', to: '2026-12-22' }], ['page 2', { page: 2, perPage: 1 }],
        ])
      }
      const emptyDef = { schemaVersion: 1, trigger: { type: 'order.created', config: {} }, start: null, nodes: {}, settings: {} }
      const waitDef = { ...emptyDef, start: 'w1', nodes: { w1: { kind: 'wait', id: 'w1', minutes: 60, next: null } } }
      const loopDef = { ...emptyDef, start: 'w1', nodes: { w1: { kind: 'wait', id: 'w1', minutes: 60, next: 'w1' } } }
      const wfs = await owner`insert into automation_workflow (id, store_id, name, trigger_type, draft_definition) values (gen_random_uuid(), ${storeId}, 'Parity live', 'order.created', ${owner.json(waitDef)}), (gen_random_uuid(), ${storeId}, 'Parity broken', 'order.paid', null) returning id`
      cleanup.push(() => owner`delete from automation_workflow where id in ${owner(wfs.map((x) => x.id))}`)
      const vers = await owner`insert into automation_version (id, store_id, workflow_id, number, definition) values (gen_random_uuid(), ${storeId}, ${wfs[0]?.id}, 1, ${owner.json(emptyDef)}), (gen_random_uuid(), ${storeId}, ${wfs[0]?.id}, 2, ${owner.json(waitDef)}), (gen_random_uuid(), ${storeId}, ${wfs[1]?.id}, 1, ${owner.json(loopDef)}) returning id`
      cleanup.push(() => owner`delete from automation_version where id in ${owner(vers.map((x) => x.id))}`)
      await owner`update automation_workflow set published_version_id = ${vers[1]?.id} where id = ${wfs[0]?.id}`
      await owner`update automation_workflow set published_version_id = ${vers[2]?.id} where id = ${wfs[1]?.id}`
      cleanup.push(() => owner`update automation_workflow set published_version_id = null where id in ${owner(wfs.map((x) => x.id))}`)
      seeded.set('automations.get:id', wfs.map((x) => x.id as string))
      const tfvs = await owner`select id, theme_id, path from theme_file_version order by id limit 2`
      if (tfvs[0]) {
        const t = tfvs[0]
        seeded.set('themes.code.versions:themeId', [t.theme_id as string]).set('themes.code.version:themeId', [t.theme_id as string])
        sweepMore.set('themes.code.versions', [['file', { themeId: t.theme_id, path: t.path }], ['no such file', { themeId: t.theme_id, path: 'layout/none.liquid' }]])
        sweepMore.set('themes.code.version', [['file', { themeId: t.theme_id, path: t.path, versionId: t.id }], ['wrong path', { themeId: t.theme_id, path: 'layout/none.liquid', versionId: t.id }], ['gone version', { themeId: t.theme_id, path: t.path, versionId: '00000000-0000-4000-8000-000000000000' }], ['bad version, gone theme', { themeId: '00000000-0000-4000-8000-000000000000', path: 'x', versionId: 'nope' }]])
      }
    }
    {
      // Bulk round 26 Dec (3) (kit_batch6): a live theme for store.current (EMI carried from the
      // cards switch, a logo URL for z.url()), a theme without its own packs, "My sections", a
      // Shopify import run with problems, AI actions in each state and a default affiliate program.
      const ths = await owner`select id, role, settings::text as s from theme order by id`
      cleanup.push(async () => {
        for (const t of ths) await owner`update theme set role = ${t.role}, settings = (${t.s}::text)::jsonb where id = ${t.id}`
      })
      if (ths.length >= 2) {
        await owner`update theme set role = 'main', settings = jsonb_set(jsonb_set(settings - 'appEmbeds' || '{"appEmbeds":{}}'::jsonb, '{cards,showEmi}', 'true'::jsonb, true), '{brand,logo}', ${owner.json({ url: 'not a url', alt: 'Logo' })}, true) where id = ${ths[0]?.id}`
        await owner`update theme set settings = settings - 'themePacks' where id = ${ths[1]?.id}`
        seeded.set('themes.packs:id', ths.map((t) => t.id as string)).set('themes.customSections.list:themeId', ths.map((t) => t.id as string))
      }
      const [pref] = await owner`select preferences::text as p from store where id = ${storeId}`
      cleanup.push(() => owner`update store set preferences = (${pref?.p ?? null}::text)::jsonb where id = ${storeId}`)
      const liquid = { type: 'LiquidSection', props: { id: 'l1', file: 'hero' } }
      const sections = [
        { id: 's1', name: 'Plain', block: { type: 'Hero', props: { id: 'h1' } }, createdAt: '2026-12-01T00:00:00.000Z' },
        { id: 's2', name: 'Liquid, own theme', block: { type: 'Group', props: { id: 'g1', content: [liquid] } }, themeId: ths[0]?.id ?? null, createdAt: '2026-12-02T00:00:00.000Z' },
        { id: 's3', name: 'Liquid, no theme', block: liquid, createdAt: '2026-12-03T00:00:00.000Z' },
        { id: 's4', name: 'Liquid, other theme', block: liquid, themeId: '00000000-0000-4000-8000-000000000000' },
        { id: 5, name: 'Bad id', block: liquid },
        { id: 's6', name: 'Bad block', block: { type: 'Hero', props: [] } },
      ]
      await owner`update store set preferences = jsonb_set(coalesce(preferences, '{}'::jsonb), '{customSections}', ${owner.json(sections)}, true) where id = ${storeId}`
      const [run] = await owner`insert into shopify_import_run (id, store_id, mode, resources) values (gen_random_uuid(), ${storeId}, 'api', '{products}'::text[]) returning id`
      cleanup.push(() => owner`delete from shopify_import_run where id = ${run?.id}`)
      const issue = (resource: string, message: string, kind: string | null, sourceId: string | null) => ({ id: crypto.randomUUID(), store_id: storeId, run_id: run?.id, resource, message, kind, source_id: sourceId })
      const iss = await owner`insert into shopify_import_issue ${owner([
        issue('products', 'Image 3 was not copied: timeout', 'media', 'p1'),
        issue('products', 'Image 4 not copied', null, 'p1'),
        issue('products', 'Image was not copied', null, 'p2'),
        issue('customers', 'Permission Denied writing /data', null, null),
        issue('products', 'EACCES: storage', 'file', 'p3'),
        issue('orders', 'Shopify did not allow reading this (read_orders)', null, null),
        issue('orders', '#1001 already belongs to an order placed in this store', null, 'o1'),
        issue('files', 'Could not fetch file', 'file', 'f1'),
        issue('products', 'Bad price', null, 'p4'),
        issue('products', 'Bad price again', null, 'p4'),
        issue('products', 'Note only', null, ''),
        issue('pages', 'x'.repeat(298) + '😀 long', null, null),
      ])} returning id`
      cleanup.push(() => owner`delete from shopify_import_issue where id in ${owner(iss.map((x) => x.id))}`)
      seeded.set('shopifyImport.issueGroups:runId', [run?.id as string])
      const future = new Date(Date.now() + 86400000)
      const past = new Date(Date.now() - 86400000)
      const acts = await owner`insert into ai_action (id, store_id, user_id, tool, input, preview, summary, status, permission, needs_approver, source, expires_at, result, undo, error, executed_at) values
        (gen_random_uuid(), ${storeId}, 'parity-nobody', 'orders.addNote', ${owner.json({ raw: { note: 'x' } })}, ${owner.json({ lines: ['a'] })}, 'Executed', 'executed', 'orders.write', false, 'admin', ${future}, ${owner.json({ message: 'Done', href: '/orders', by: 'a@b.c', confirmedAi: true, undoMessage: 'Undone' })}, ${owner.json({ k: 1 })}, null, ${past}),
        (gen_random_uuid(), ${storeId}, 'parity-nobody', 'orders.addNote', ${owner.json({ raw: { note: 'y' } })}, ${owner.json({})}, 'Expired', 'proposed', null, true, 'mcp', ${past}, null, null, null, null),
        (gen_random_uuid(), ${storeId}, 'parity-nobody', 'orders.addNote', ${owner.json({ raw: { note: 'z' } })}, ${owner.json({})}, 'Open', 'proposed', 'orders.write', false, 'admin', ${future}, null, null, null, null),
        (gen_random_uuid(), ${storeId}, 'parity-nobody', 'products.update', ${owner.json({})}, ${owner.json([])}, 'Failed', 'failed', 'products.write', false, 'admin', ${future}, ${owner.json('text result')}, null, 'Boom', null)
        returning id`
      cleanup.push(() => owner`delete from ai_action where id in ${owner(acts.map((x) => x.id))}`)
      seeded.set('ai.action:id', acts.map((x) => x.id as string))
      const [dp] = await owner`insert into affiliate_program (id, store_id, name, slug, is_default, rules) values (gen_random_uuid(), ${storeId}, 'Default', 'parity-default', true, ${owner.json({ commission: { type: 'percent', bp: 500 } })}) returning id`
      cleanup.push(() => owner`delete from affiliate_program where id = ${dp?.id}`)
    }
    {
      // Bulk round 26 Dec (4) (kit_batch7): rows for the shared-service reads, a non-uuid inside
      // program rules (z.uuid()), contracts on, and one of each GST / warranty / shipping piece.
      const del: [string, string[]][] = []
      const keep = (table: string, rows: { id: string }[]) => del.push([table, rows.map((r) => r.id)])
      cleanup.push(async () => {
        for (const [t, ids] of [...del].reverse()) if (ids.length) await owner`delete from ${owner(t)} where id in ${owner(ids)}`
      })
      keep('affiliate_program', await owner`insert into affiliate_program (id, store_id, name, slug, rules) values
        (gen_random_uuid(), ${storeId}, 'Bad uuid', 'bad-uuid', ${owner.json({ excludes: [{ target: 'product', id: 'not-a-uuid' }] })}),
        (gen_random_uuid(), ${storeId}, 'Good uuid', 'good-uuid', ${owner.json({ excludes: [{ target: 'product', id: '0f8fad5b-d9cb-469f-a165-70867728950e', label: 'X' }] })}) returning id`)
      keep('loyalty_earn_rule', await owner`insert into loyalty_earn_rule (id, store_id, type, key, points, enabled, position) values
        (gen_random_uuid(), ${storeId}, 'order_spend', '', 1, true, 0), (gen_random_uuid(), ${storeId}, 'birthday', '', 100, false, 1) returning id`)
      const prods = await owner`select id from product order by id limit 2`
      const gp = await owner`insert into shipping_profile (id, store_id, name, is_default, position) values (gen_random_uuid(), ${storeId}, 'General', true, 0), (gen_random_uuid(), ${storeId}, 'Heavy', false, 1) returning id`
      keep('shipping_profile', gp)
      if (prods[0]) keep('shipping_profile_product', await owner`insert into shipping_profile_product (id, profile_id, product_id, store_id) values (gen_random_uuid(), ${gp[1]?.id}, ${prods[0].id}, ${storeId}) returning id`)
      seeded.set('shipping.profiles.get:id', gp.map((x) => x.id as string))
      const now = Date.now()
      keep('discount', await owner`insert into discount (id, store_id, title, method, kind, status, code, starts_at, ends_at, created_at) values
        (gen_random_uuid(), ${storeId}, 'Live', 'basic', 'code', 'active', 'LIVE10', null, null, ${new Date(now - 3000)}),
        (gen_random_uuid(), ${storeId}, 'Later', 'basic', 'code', 'active', 'LATER', ${new Date(now + 86400000)}, null, ${new Date(now - 2000)}),
        (gen_random_uuid(), ${storeId}, 'Over', 'basic', 'code', 'active', 'OVER', null, ${new Date(now - 86400000)}, ${new Date(now - 1000)}) returning id`)
      const [biz] = await owner`insert into business (id, store_id, pan, legal_name, is_primary) values (gen_random_uuid(), ${storeId}, 'AAPFU0939F', 'Parity Pvt Ltd', true) returning id`
      keep('business', [biz as { id: string }])
      keep('gst_registration', await owner`insert into gst_registration (id, store_id, business_id, gstin, is_default, legal_address) values
        (gen_random_uuid(), ${storeId}, ${biz?.id}, '27AAPFU0939F1ZV', false, ${owner.json({ line1: 'A', city: 'Pune' })}),
        (gen_random_uuid(), ${storeId}, ${biz?.id}, '29AAPFU0939F1ZW', false, null) returning id`)
      const cols = await owner`select id from collection order by id limit 1`
      keep('warranty_rule', await owner`insert into warranty_rule (id, store_id, kind, brand, product_id, collection_id, length, unit) values
        (gen_random_uuid(), ${storeId}, 'brand', ' Wooting ', null, null, 2, 'years'),
        (gen_random_uuid(), ${storeId}, 'product', null, ${prods[0]?.id ?? null}, null, 1, 'years') returning id`)
      if (cols[0]) keep('warranty_rule', await owner`insert into warranty_rule (id, store_id, kind, collection_id, length, unit) values (gen_random_uuid(), ${storeId}, 'collection', ${cols[0].id}, 6, 'months') returning id`)
      const ths = await owner`select id from theme order by id limit 1`
      if (ths[0]) {
        const b1 = crypto.randomUUID(), b2 = crypto.randomUUID()
        const sec = (id: string, type: string, extra = {}) => ({ type, props: { id, ...extra } })
        keep('theme_version', await owner`insert into theme_version (id, store_id, theme_id, batch_id, reason, template, suffix, sections, created_at) values
          (gen_random_uuid(), ${storeId}, ${ths[0].id}, ${b1}, 'save', 'home', '', ${owner.json({ root: { props: { title: 'A' } }, content: [sec('a', 'Hero'), sec('b', 'Text')] })}, '2026-12-01T00:00:00Z'),
          (gen_random_uuid(), ${storeId}, ${ths[0].id}, ${b2}, 'publish', 'home', '', ${owner.json({ root: { props: { title: 'B' } }, content: [sec('a', 'Hero', { x: 1 }), sec('c', 'Image'), { type: 'Bad' }] })}, '2026-12-02T00:00:00Z'),
          (gen_random_uuid(), ${storeId}, ${ths[0].id}, ${b2}, 'publish', 'product', '', ${owner.json({ content: [sec('p', 'MainProduct')] })}, '2026-12-02T00:00:00Z'),
          (gen_random_uuid(), ${storeId}, ${ths[0].id}, ${b1}, 'save', 'product', '', ${owner.json('broken')}, '2026-12-01T00:00:00Z') returning id`)
        seeded.set('themes.versions.list:themeId', [ths[0].id as string])
      }
      const custs = await owner`select id from customer order by id limit 2`
      if (custs[0]) {
        keep('marketing_consent_event', await owner`insert into marketing_consent_event (id, store_id, customer_id, channel, granted, source, actor_type, created_at) values
          (gen_random_uuid(), ${storeId}, ${custs[0].id}, 'email', true, 'checkout', 'customer', '2026-12-01T00:00:00Z'),
          (gen_random_uuid(), ${storeId}, ${custs[0].id}, 'whatsapp', false, 'admin', 'staff', '2026-12-02T00:00:00Z') returning id`)
        seeded.set('customerPrivacy.consent:customerId', custs.map((c) => c.id as string))
      }
      await owner`update store set preferences = jsonb_set(coalesce(preferences, '{}'::jsonb), '{contracts}', '{"enabled": true}'::jsonb, true) where id = ${storeId}`
      const cos = await owner`select id from company order by id limit 1`
      seeded.set('companyContracts.overview:companyId', cos.map((c) => c.id as string))
    }
    {
      // Bulk round 26 Dec (5) (kit_batch8): loyalty members with expiring and spent points, a
      // claim thread, a legacy Growth automation, a pre-order product with a variant override,
      // and ai.activity with no expired proposals (its normal path).
      const del: [string, string[]][] = []
      const keep = (table: string, rows: { id: string }[]) => del.push([table, rows.map((r) => r.id)])
      cleanup.push(async () => {
        for (const [t, ids] of [...del].reverse()) if (ids.length) await owner`delete from ${owner(t)} where id in ${owner(ids)}`
      })
      const cs = await owner`select c.id from customer c where not exists (select 1 from store_credit_account a where a.customer_id = c.id) order by c.id limit 3`
      const [credit] = await owner`select customer_id as id from store_credit_account order by customer_id limit 1`
      const [gold] = await owner`select id from loyalty_tier where name = 'Gold' limit 1`
      if (cs.length >= 2) {
        keep('loyalty_member', await owner`insert into loyalty_member (id, store_id, customer_id, referral_code, tier_id, joined_at) values
          (gen_random_uuid(), ${storeId}, ${cs[0]?.id}, 'PARMEM1', ${gold?.id ?? null}, '2026-11-01T00:00:00Z'),
          (gen_random_uuid(), ${storeId}, ${cs[1]?.id}, 'PARMEM2', null, '2026-11-02T00:00:00Z') returning id`)
        // loyalty.customer on a non-member: TS makes the member row (ensureMember); take it out again.
        if (cs[2]) cleanup.push(() => owner`delete from loyalty_member where customer_id = ${cs[2]?.id} and referral_code not like 'PARMEM%'`)
        const soon = new Date(Date.now() + 10 * 86_400_000), later = new Date(Date.now() + 200 * 86_400_000), gone = new Date(Date.now() - 86_400_000)
        const [e1] = await owner`insert into loyalty_entry (id, store_id, customer_id, source, status, points, reason, expires_at, created_at) values (gen_random_uuid(), ${storeId}, ${cs[0]?.id}, 'order', 'credited', 300, 'Order', ${soon}, '2026-11-05T00:00:00Z') returning id`
        keep('loyalty_entry', [e1 as { id: string }])
        keep('loyalty_entry', await owner`insert into loyalty_entry (id, store_id, customer_id, source, status, points, reason, expires_at, created_at, earn_key) values
          (gen_random_uuid(), ${storeId}, ${cs[0]?.id}, 'order', 'credited', 200, 'Order 2', ${later}, '2026-11-06T00:00:00Z', null),
          (gen_random_uuid(), ${storeId}, ${cs[0]?.id}, 'birthday', 'credited', 50, 'Birthday', ${gone}, '2026-11-07T00:00:00Z', null),
          (gen_random_uuid(), ${storeId}, ${cs[0]?.id}, 'redemption', 'credited', -120, 'Reward', null, '2026-11-08T00:00:00Z', null),
          (gen_random_uuid(), ${storeId}, ${cs[0]?.id}, 'expiry', 'credited', -30, 'Expired', null, '2026-11-09T00:00:00Z', ${'expiry:' + e1?.id}),
          (gen_random_uuid(), ${storeId}, ${cs[0]?.id}, 'order', 'pending', 80, 'Pending', null, '2026-11-10T00:00:00Z', null),
          (gen_random_uuid(), ${storeId}, ${cs[1]?.id}, 'import', 'credited', 40, 'Import', null, '2026-11-11T00:00:00Z', null) returning id`)
        seeded.set('loyalty.forCustomer:customerId', [cs[0]?.id, cs[1]?.id, ...(credit ? [credit.id] : []), cs[2]?.id].filter(Boolean) as string[])
        seeded.set('loyalty.customer:customerId', [cs[0]?.id, cs[1]?.id, cs[2]?.id].filter(Boolean) as string[])
      }
      sweepMore.set('loyalty.analytics', [['november', { from: '2026-11-01', to: '2026-12-01' }], ['times', { from: '2026-11-01T00:00:00.000Z', to: '2026-12-31T18:30:00Z' }], ['reversed', { from: '2026-12-01', to: '2026-11-01' }], ['same', { from: '2026-12-01', to: '2026-12-01' }], ['number (falls back)', { from: 0, to: 1 }]])
      sweepMore.set('loyalty.members.list', [['search', { search: 'a' }], ['code', { search: 'parmem1' }], ['no tier', { tierId: 'none' }], ['excluded', { status: 'excluded' }], ['active', { status: 'active' }], ['lifetime', { sort: 'lifetime_points' }], ['spent asc', { sort: 'total_spent', dir: 'asc' }], ['name', { sort: 'name', dir: 'asc' }], ['page 2', { page: 2, perPage: 1 }]])
      sweepMore.set('affiliates.list', [['search', { search: 'asha' }], ['statuses', { statuses: ['pending', 'approved'] }], ['earned', { minEarnedPaise: 1, maxEarnedPaise: 100000 }], ['joined', { joinedFrom: '2026-01-01T00:00:00Z', joinedTo: '2030-01-01T00:00:00Z' }]])
      sweepMore.set('gstInvoicesProducts.list', [['missing hsn', { filter: 'missing_hsn' }], ['missing rate', { filter: 'missing_rate' }], ['gst off', { filter: 'gst_off' }], ['search', { search: ' a ' }], ['page 2', { page: 2, perPage: 2 }]])
      // Affiliates made in one statement share created_at (no fixed order): spread them out.
      const afts = await owner`select id, created_at::text as t from affiliate order by id`
      for (const [n, a] of afts.entries()) await owner`update affiliate set created_at = created_at - ${n + ' milliseconds'}::interval where id = ${a.id}`
      cleanup.push(async () => {
        for (const a of afts) await owner`update affiliate set created_at = (${a.t}::text)::timestamptz where id = ${a.id}`
      })
      const affIds = await owner`select id from affiliate order by id limit 3`
      seeded.set('affiliates.get:id', affIds.map((x) => x.id as string))
      const claims = await owner`select id from return_request where kind = 'warranty' order by id`
      if (claims[0]) {
        keep('claim_message', await owner`insert into claim_message (id, store_id, claim_id, author, body, created_at, read_by_shop_at) values
          (gen_random_uuid(), ${storeId}, ${claims[0].id}, 'customer', 'It broke', '2026-12-10T10:00:00Z', null),
          (gen_random_uuid(), ${storeId}, ${claims[0].id}, 'shop', 'Send it in', '2026-12-10T11:00:00Z', null),
          (gen_random_uuid(), ${storeId}, ${claims[0].id}, 'customer', 'Sent', '2026-12-11T09:00:00Z', '2026-12-11T10:00:00Z') returning id`)
        seeded.set('claimMessages.list:claimId', claims.map((x) => x.id as string))
      }
      keep('marketing_automation', await owner`insert into marketing_automation (id, store_id, template, trigger, name, created_at) values (gen_random_uuid(), ${storeId}, 'abandoned_checkout', 'checkout.abandoned', 'Parity cart', '2026-12-01T00:00:00Z') returning id`)
      const [pp] = await owner`select id, preorder_enabled as e, preorder_limit as l from product where status = 'active' order by id limit 1`
      if (pp) {
        await owner`update product set preorder_enabled = true, preorder_limit = 5 where id = ${pp.id}`
        cleanup.push(() => owner`update product set preorder_enabled = ${pp.e}, preorder_limit = ${pp.l} where id = ${pp.id}`)
        const [pv] = await owner`select id, preorder_override::text as o from variant where product_id = ${pp.id} order by id limit 1`
        if (pv) {
          await owner`update variant set preorder_override = ${owner.json({ limit: 2 })} where id = ${pv.id}`
          cleanup.push(() => owner`update variant set preorder_override = (${pv.o}::text)::jsonb where id = ${pv.id}`)
        }
      }
      // ai.activity's normal path: every proposal marked expired (what TS's own write does to the
      // stale ones; open ones hand back for their edit fields) and the times spread out, then put back.
      const props = await owner`select id, status, updated_at::text as u from ai_action where status = 'proposed'`
      const acts = await owner`select id, created_at::text as t from ai_action order by id`
      try {
        for (const a of props) await owner`update ai_action set status = 'expired' where id = ${a.id}`
        for (const [n, a] of acts.entries()) await owner`update ai_action set created_at = created_at - ${n + ' milliseconds'}::interval where id = ${a.id}`
        for (const [label, input] of [['{}', {}], ['perPage 2', { perPage: 2 }], ['page 2', { page: 2, perPage: 2 }]] as [string, unknown][])
          await compare(`ai.activity ${label} [no proposals]`, 'ai.activity', input, who)
      } finally {
        for (const a of props) await owner`update ai_action set status = ${a.status}, updated_at = (${a.u}::text)::timestamptz where id = ${a.id}`
        for (const a of acts) await owner`update ai_action set created_at = (${a.t}::text)::timestamptz where id = ${a.id}`
      }
    }
    {
      // Bulk round 26 Dec (6) (kit_batch9): Pixels installed with pixels, log and day rows;
      // back-in-stock signups; bug reports; two markets; two overlapping zones with no rates;
      // a waiting approval; runs on the legacy Growth automation. All taken out again.
      const del: [string, string[]][] = []
      const keep = (table: string, rows: { id: string }[]) => del.push([table, rows.map((r) => r.id)])
      cleanup.push(async () => {
        for (const [t, ids] of [...del].reverse()) if (ids.length) await owner`delete from ${owner(t)} where id in ${owner(ids)}`
      })
      const [sa] = await owner`select apps::text as a from store where id = ${storeId}`
      cleanup.push(() => owner`update store set apps = (${sa?.a ?? null}::text)::jsonb where id = ${storeId}`)
      await owner`update store set apps = jsonb_set(coalesce(apps, '{}'::jsonb), '{installed}', (select coalesce(jsonb_agg(x order by o), '[]'::jsonb) from (select x, min(o) o from jsonb_array_elements_text(coalesce(apps->'installed', '[]'::jsonb) || '["pixels","cod-rto","back-in-stock","gst-invoices"]'::jsonb) with ordinality t(x, o) group by x) u)) where id = ${storeId}`
      const pxs = await owner`insert into pixel_connection (id, store_id, pixel_id, name, token_enc, token_hint, test_event_code, events, purchase_trigger, created_at) values
        (gen_random_uuid(), ${storeId}, '123456789012', 'Main pixel', 'enc:parity', '…rity', null, '{PageView,Purchase}', 'paid', '2026-12-01T10:00:00Z'),
        (gen_random_uuid(), ${storeId}, '210987654321', 'Second', null, null, 'TEST77', '{PageView}', 'placed', '2026-12-02T10:00:00Z') returning id`
      keep('pixel_connection', pxs as unknown as { id: string }[])
      const c1 = pxs[0]?.id as string
      const hr = (h: number) => new Date(Date.now() - h * 3_600_000)
      const logs = await owner`insert into pixel_event_log (id, store_id, connection_id, event_id, event_name, origin, status, skip_reason, error, http_status, attempts, value_paise, created_at) values
        (gen_random_uuid(), ${storeId}, ${c1}, 'pe1', 'Purchase', 'order', 'skipped', null, 'replacement', null, 0, 129900, ${hr(1)}),
        (gen_random_uuid(), ${storeId}, ${c1}, 'pe2', 'PageView', 'storefront', 'sent', null, null, 200, 1, null, ${hr(2)}),
        (gen_random_uuid(), ${storeId}, ${c1}, 'pe3', 'Purchase', 'order', 'failed', null, 'Boom', 400, 3, 5000, ${hr(3)}),
        (gen_random_uuid(), ${storeId}, ${c1}, 'pe4', 'AddToCart', 'storefront', 'skipped', 'no_consent', null, null, 0, null, ${hr(4)}) returning id`
      keep('pixel_event_log', logs as unknown as { id: string }[])
      const dayAgo = (d: number) => new Date(Date.now() + 330 * 60_000 - d * 86_400_000).toISOString().slice(0, 10)
      await owner`insert into pixel_event_day (store_id, connection_id, day, event_name, origin, sent, failed, skipped) values
        (${storeId}, ${c1}, ${dayAgo(1)}, 'Purchase', 'order', 3, 1, 0), (${storeId}, ${c1}, ${dayAgo(2)}, 'PageView', 'storefront', 10, 0, 2), (${storeId}, ${c1}, ${dayAgo(20)}, 'PageView', 'storefront', 99, 0, 0)`
      cleanup.push(() => owner`delete from pixel_event_day where connection_id = ${c1}`)
      seeded.set('pixels.get:id', pxs.map((x) => x.id as string))
      seeded.set('pixels.log.get:id', logs.map((x) => x.id as string))
      sweepMore.set('pixels.log.list', [['skipped', { status: 'skipped' }], ['purchase', { eventName: 'Purchase' }], ['order', { origin: 'order' }], ['connection', { connectionId: c1 }], ['from', { from: hr(2.5).toISOString() }], ['to', { to: hr(1.5).toISOString() }], ['date only', { from: '2026-12-01' }], ['page 2', { limit: 1, offset: 1 }], ['offset past', { offset: 50 }], ['number date (hands back)', { from: 5 }]])
      // Back in stock signups.
      const [bv] = await owner`select v.id, v.product_id from variant v order by v.id limit 1`
      if (bv) {
        keep('back_in_stock_signup', await owner`insert into back_in_stock_signup (id, store_id, variant_id, product_id, email, phone, status, unsubscribe_token, created_at) values
          (gen_random_uuid(), ${storeId}, ${bv.id}, ${bv.product_id}, 'asha@example.com', null, 'confirmed', 'parity-u1', '2026-12-01T10:00:00Z'),
          (gen_random_uuid(), ${storeId}, ${bv.id}, ${bv.product_id}, null, '+919876543210', 'pending_confirmation', 'parity-u2', '2026-12-02T10:00:00Z'),
          (gen_random_uuid(), ${storeId}, ${bv.id}, ${bv.product_id}, '', '1234', 'notified', 'parity-u3', '2026-12-03T10:00:00Z') returning id`)
        sweepMore.set('backInStock.signups.list', [['confirmed', { status: 'confirmed' }], ['variant', { variantId: bv.id }], ['unknown variant', { variantId: '00000000-0000-4000-8000-000000000000' }]])
      }
      // Bug reports: the owner's (one changed since they looked) and another member's.
      const [ow] = await owner`select m.user_id from member m join store s on s.organization_id = m.organization_id where s.id = ${storeId} and m.role = 'owner' limit 1`
      keep('bug_report', await owner`insert into bug_report (id, store_id, reporter_user_id, reporter_email, reporter_name, title, description, page, status, staff_reply, staff_reply_at, github_issue_number, status_changed_at, created_at, reporter_seen_at) values
        (gen_random_uuid(), ${storeId}, ${ow?.user_id ?? 'nobody'}, 'owner@example.com', 'Owner', 'Button broken', 'It does nothing', '/orders', 'fixed', 'Fixed now', '2026-12-05T10:00:00Z', 1234, '2026-12-05T10:00:00Z', '2026-12-01T10:00:00Z', '2026-12-02T10:00:00Z'),
        (gen_random_uuid(), ${storeId}, ${ow?.user_id ?? 'nobody'}, 'owner@example.com', 'Owner', 'Slow page', '', '/products', 'received', null, null, null, '2026-12-03T10:00:00Z', '2026-12-03T10:00:00Z', null),
        (gen_random_uuid(), ${storeId}, 'usr_parity_other', 'other@example.com', 'Other', 'Typo', '', '/', 'received', null, null, null, '2026-12-04T10:00:00Z', '2026-12-04T10:00:00Z', null) returning id`)
      sweepMore.set('bugReports.list', [['store', { scope: 'store' }], ['mine', { scope: 'mine' }]])
      // Two markets with countries (one the zone covers, others not).
      const mks = await owner`insert into market (id, store_id, handle, name, currency, created_at) values
        (gen_random_uuid(), ${storeId}, 'parity-west', 'Parity West', 'USD', '2026-12-01T10:00:00Z'),
        (gen_random_uuid(), ${storeId}, 'parity-home', 'Parity Home', 'INR', '2026-12-02T10:00:00Z') returning id`
      keep('market', mks as unknown as { id: string }[])
      keep('market_region', await owner`insert into market_region (id, store_id, market_id, country_code) values
        (gen_random_uuid(), ${storeId}, ${mks[0]?.id}, 'ZA'), (gen_random_uuid(), ${storeId}, ${mks[0]?.id}, 'IS'),
        (gen_random_uuid(), ${storeId}, ${mks[1]?.id}, 'NP'), (gen_random_uuid(), ${storeId}, ${mks[1]?.id}, 'BT') returning id`)
      // Two zones covering the same states, with no rates (zone_no_rates, zones_overlap).
      keep('shipping_zone', await owner`insert into shipping_zone (id, store_id, name, state_codes, country_codes, position) values
        (gen_random_uuid(), ${storeId}, 'Parity South', '{KA,KL,TN,AP}', '{IN}', 90), (gen_random_uuid(), ${storeId}, 'Parity South', '{ap,tn,kl,ka}', '{IN}', 91) returning id`)
      // One request waiting for the owner's approval.
      keep('ai_action', await owner`insert into ai_action (id, store_id, user_id, tool, input, preview, summary, status, permission, needs_approver, source, expires_at) values
        (gen_random_uuid(), ${storeId}, 'usr_parity_other', 'orders.addNote', ${owner.json({ raw: { note: 'n', b: [1, { d: 1, c: 2 }] } })}, ${owner.json({})}, 'Parity', 'proposed', 'orders.write', true, 'admin', ${hr(-5)}) returning id`)
      // Runs on the legacy Growth automation from block (5).
      const [ma] = await owner`select id from marketing_automation order by created_at desc limit 1`
      if (ma) {
        keep('marketing_automation_run', await owner`insert into marketing_automation_run (id, store_id, automation_id, trigger_key, email, status, started_at) values
          (gen_random_uuid(), ${storeId}, ${ma.id}, 'parity-1', 'a@example.com', 'active', '2026-12-01T10:00:00Z'),
          (gen_random_uuid(), ${storeId}, ${ma.id}, 'parity-2', 'b@example.com', 'converted', '2026-12-02T10:00:00Z') returning id`)
        seeded.set('marketing.automations.get:id', [ma.id as string])
      }
      const scOrders = await owner`select distinct order_id from store_credit_entry where kind = 'payment' and order_id is not null limit 2`
      const anyOrder = await owner`select id from "order" where status <> 'draft' order by placed_at desc nulls last limit 2`
      seeded.set('storeCredit.getOrderExpiry:orderId', [...scOrders.map((x) => x.order_id as string), ...anyOrder.map((x) => x.id as string)])
      const invOrders = await owner`select distinct order_id from invoice where order_id is not null limit 3`
      seeded.set('gstInvoices.forOrder:orderId', invOrders.map((x) => x.order_id as string))
      const codOrders = await owner`select id from "order" where payment_method = 'cod' order by placed_at desc nulls last limit 2`
      seeded.set('codRto.forOrder:orderId', [...codOrders.map((x) => x.id as string), ...anyOrder.map((x) => x.id as string)])
      const cos2 = await owner`select id from company order by id limit 2`
      seeded.set('companies.get:id', cos2.map((x) => x.id as string))
      sweepMore.set('codRto.overview', [['7', { days: 7 }], ['90', { days: 90 }], ['15 (falls back)', { days: 15 }]])
    }
    {
      // Bulk round 26 Dec (7) (kit_batch10, analytics_query): charges and prices on the purchase
      // orders from the purchasing fixtures (USD at a rate, INR), runs with steps on the
      // automations fixtures, and custom analytics queries (good ones and each kind of mistake).
      const del: [string, string[]][] = []
      const keep = (table: string, rows: { id: string }[]) => del.push([table, rows.map((r) => r.id)])
      cleanup.push(async () => {
        for (const [t, ids] of [...del].reverse()) if (ids.length) await owner`delete from ${owner(t)} where id in ${owner(ids)}`
      })
      const pos7 = await owner`select id, number from purchase_order where number in (9901, 9902, 9903) and supplier_name in ('Parity Supply', 'Parity Local') order by number`
      if (pos7.length === 3) {
        await owner`update purchase_order set fx_rate = '83.25', expected_at = '2026-12-20T00:00:00Z', name = 'Mice restock' where id = ${pos7[0]?.id}`
        await owner`update purchase_order set fx_rate = '0.5' where id = ${pos7[1]?.id}`
        await owner`update purchase_order_line set unit_price_minor = 1999 where purchase_order_id in ${owner(pos7.map((x) => x.id))}`
        keep('purchase_charge', await owner`insert into purchase_charge (id, store_id, purchase_order_id, kind, split_method, amount_minor, currency, fx_rate, gst_paise) values
          (gen_random_uuid(), ${storeId}, ${pos7[0]?.id}, 'freight_insurance', 'by_value', 12345, 'USD', '83.25', 500),
          (gen_random_uuid(), ${storeId}, ${pos7[0]?.id}, 'other', 'equally', 9999, 'JPY', '0.57', 0),
          (gen_random_uuid(), ${storeId}, ${pos7[2]?.id}, 'freight_local', 'by_weight', 50000, 'INR', '1', 9000) returning id`)
      }
      seeded.set('purchaseOrders.get:id', pos7.map((x) => x.id as string))
      seeded.set('purchaseOrders.costs:id', [...pos7.map((x) => x.id as string), ...(seeded.get('purchaseOrders.costs:id') ?? [])])
      // Bulk round 26 Dec (kit 12): an A/B rollout with events, search and cart drawer events,
      // reference picker and analytics cases.
      {
        const [abr] = await owner`insert into rollout (id, store_id, name, status, started_at, audience, created_at) values (gen_random_uuid(), ${storeId}, 'Parity AB', 'active', '2026-12-01T00:00:00.123456Z', ${owner.json({ target: 500, split: 50 })}, '2026-11-29T00:00:00Z') returning id`
        const [abn] = await owner`insert into rollout (id, store_id, name, status, created_at) values (gen_random_uuid(), ${storeId}, 'Parity no AB', 'draft', '2026-11-29T00:00:01Z') returning id`
        cleanup.push(() => owner`delete from rollout where id in ${owner([abr?.id, abn?.id])}`)
        const evs: [string, string, string, number | null][] = []
        for (let k = 0; k < 120; k++) evs.push([`v${k}`, k % 2 ? 'treatment' : 'control', 'exposure', null])
        for (let k = 0; k < 30; k++) evs.push([`v${k}`, k % 2 ? 'treatment' : 'control', 'add_to_cart', null])
        for (let k = 0; k < 16; k++) evs.push([`v${k}`, k % 2 ? 'treatment' : 'control', 'purchase', 1000 + k * 333])
        for (const [v, arm, kind, val] of evs) await owner`insert into rollout_ab_event (id, store_id, rollout_id, visitor_id, arm, kind, value_minor) values (gen_random_uuid(), ${storeId}, ${abr?.id}, ${v}, ${arm}, ${kind}, ${val})`
        seeded.set('rollouts.results:id', [abr?.id, abn?.id])
        await owner`insert into discovery_event (id, store_id, session_key, source, kind, query, results, created_at) values
          (gen_random_uuid(), ${storeId}, 'ps1', 'search', 'search', 'mouse', 12, now() - interval '2 days'),
          (gen_random_uuid(), ${storeId}, 'ps1', 'search', 'click', null, null, now() - interval '2 days' + interval '1 minute'),
          (gen_random_uuid(), ${storeId}, 'ps1', 'search', 'add', null, null, now() - interval '2 days' + interval '2 minutes'),
          (gen_random_uuid(), ${storeId}, 'ps1', 'search', 'checkout', null, null, now() - interval '2 days' + interval '3 minutes'),
          (gen_random_uuid(), ${storeId}, 'ps2', 'search', 'search', 'zzqx', 0, now() - interval '3 days'),
          (gen_random_uuid(), ${storeId}, 'ps3', 'search', 'search', 'pad', 4, now() - interval '40 days'),
          (gen_random_uuid(), ${storeId}, 'ps4', 'search', 'search', 'keyboard', 7, now() - interval '1 day'),
          (gen_random_uuid(), ${storeId}, 'ps4', 'related', 'impression', null, null, now() - interval '1 day'),
          (gen_random_uuid(), ${storeId}, 'ps4', 'complementary', 'click', null, null, now() - interval '1 day')`
        cleanup.push(() => owner`delete from discovery_event where session_key in ('ps1', 'ps2', 'ps3', 'ps4')`)
        sweepMore.set('search.overview', [['7', { days: 7 }], ['90', { days: 90 }], ['8', { days: 8 }]])
        const [cst] = await owner`select apps from store where id = ${storeId}`
        const capps = (cst?.apps ?? {}) as { installed?: string[] }
        await owner`update store set apps = ${owner.json({ ...capps, installed: [...new Set([...(capps.installed ?? []), 'cart-upsell'])] })} where id = ${storeId}`
        const [cv] = await owner`select id, product_id from variant order by id limit 1`
        await owner`insert into cart_upsell_event (id, store_id, arm, kind, source, variant_id, product_id, quantity, created_at) values
          (gen_random_uuid(), ${storeId}, 'a', 'drawer_open', null, null, null, 0, '2026-12-10T05:00:00Z'),
          (gen_random_uuid(), ${storeId}, 'b', 'drawer_open', null, null, null, 0, '2026-12-10T20:00:00Z'),
          (gen_random_uuid(), ${storeId}, 'a', 'upsell_view', 'upsell', null, null, 0, '2026-12-11T05:00:00Z'),
          (gen_random_uuid(), ${storeId}, 'b', 'add', 'upsell', ${cv?.id ?? null}, ${cv?.product_id ?? null}, 2, '2026-12-11T06:00:00Z'),
          (gen_random_uuid(), ${storeId}, 'a', 'add', 'gift', ${cv?.id ?? null}, ${cv?.product_id ?? null}, 1, '2026-11-20T06:00:00Z')`
        cleanup.push(() => owner`delete from cart_upsell_event where store_id = ${storeId} and created_at in ('2026-12-10T05:00:00Z', '2026-12-10T20:00:00Z', '2026-12-11T05:00:00Z', '2026-12-11T06:00:00Z', '2026-11-20T06:00:00Z')`)
        const range = { from: '2026-12-01T00:00:00Z', to: '2026-12-25T00:00:00Z' }
        const cartCases: [string, unknown][] = [['december', range], ['with compare', { ...range, compareFrom: '2026-11-01T00:00:00Z', compareTo: '2026-11-30T00:00:00Z' }], ['days', { from: '2026-12-10', to: '2026-12-12' }], ['carts', { ...range, cartIds: [storeId] }], ['too long', { from: '2025-01-01T00:00:00Z', to: '2026-12-25T00:00:00Z' }], ['backwards', { from: range.to, to: range.from }]]
        sweepMore.set('cartUpsell.analytics', cartCases)
        sweepMore.set('backInStock.overview', [['december', range], ['year', { from: '2026-01-01T00:00:00Z', to: '2026-12-25T00:00:00Z' }]])
        const refKinds = ['product', 'collection', 'metaobject', 'file', 'page', 'variant', 'article']
        const refCases: [string, unknown][] = refKinds.flatMap((kind) => [[`${kind}`, { kind }], [`${kind} q`, { kind, query: ' a ' }], [`${kind} none`, { kind, ids: [] }], [`${kind} unknown`, { kind, ids: [storeId] }]] as [string, unknown][])
        const [mdf] = await owner`select id from metaobject_definition order by id limit 1`
        if (mdf) refCases.push(['entries of def', { kind: 'metaobject', definitionId: mdf.id }])
        sweepMore.set('metaobjects.references', refCases)
        sweepMore.set('gstInvoices.seriesNext', [['none', { gstRegistrationId: null }], ['empty', {}]]).set('gstInvoices.queue.stats', [['none', { gstRegistrationId: null }], ['empty', {}]])
      }
      // Bulk round 25 Dec (kit 13): Search & discovery filters (saved groups with repeats, tags
      // shaped prefix-value), policy templates, the team and the Returns list.
      {
        const [sst] = await owner`select apps, preferences from store where id = ${storeId}`
        const sapps = (sst?.apps ?? {}) as { installed?: string[] }
        const sprefs = (sst?.preferences ?? {}) as Record<string, unknown>
        await owner`update store set apps = ${owner.json({ ...sapps, installed: [...new Set([...(sapps.installed ?? []), 'search'])] })}, preferences = ${owner.json({ ...sprefs, storefrontFilters: { groups: [{ source: 'availability', label: ' In stock ' }, { source: 'option', key: ' Colour ', label: '' }, { source: 'option', key: 'colour' }, { source: 'tagGroup', key: 'size' }, { source: 'price', key: 'ignored' }, { source: 'availability' }, { source: 'metafield', key: 'custom.material' }] } })} where id = ${storeId}`
        cleanup.push(() => owner`update store set apps = ${owner.json(sapps)}, preferences = ${owner.json(sprefs)} where id = ${storeId}`)
        const tp = await owner`select id, tags from product where status = 'active' and not is_system_test order by id limit 3`
        const extra = [['size-xl', 'size-m', 'Color-Dark_Red', 'fit-for-the-pro'], ['size-xl', 'size-10', 'size-9', 'color-dark_red'], ['solo-one', 'size-2xl-and-more']]
        for (const [k, r] of tp.entries()) await owner`update product set tags = ${[...((r.tags as string[]) ?? []), ...(extra[k] ?? [])]} where id = ${r.id}`
        cleanup.push(async () => { for (const r of tp) await owner`update product set tags = ${r.tags as string[]} where id = ${r.id}` })
        sweepMore.set('policies.template', ['refund-policy', 'privacy-policy', 'terms-of-service', 'shipping-policy', 'contact-information', 'bogus'].map((type) => [type, { type }] as [string, unknown]))
        sweepMore.set('returns.list', [
          ['default', {}], ['requested', { status: ['requested'] }], ['warranty', { kind: 'warranty' }], ['rto', { kind: 'rto' }], ['hash', { search: '#1' }], ['r-', { search: 'R-2' }], ['text', { search: 'a' }], ['email', { search: '@' }],
          ['reasons', { reasons: ['damaged', 'wrong_item'] }], ['resolutions', { resolutions: ['refund'] }], ['from', { requestedFrom: '2026-01-01T00:00:00Z' }], ['to', { requestedTo: '2026-12-01T00:00:00.000Z' }],
          ['page 2', { page: 2, perPage: 1 }], ['page 3', { page: 3, perPage: 2 }], ['big', { search: '99999999999' }], ['exp', { search: '1e3' }], ['zero', { search: '0' }], ['bad per', { perPage: 500 }],
        ])
      }
      // Bulk round 25 Dec (kit 14): API grants and activity, domains with records, the GST bulk
      // PDF check, WhatsApp figures, tracked serial products.
      {
        const [mem] = await owner`select user_id from store_member where store_id = ${storeId} order by created_at limit 1`
        const g = await owner`insert into api_grant (id, store_id, kind, name, user_id, scopes, hint, access_hash, access_expires_at, refresh_expires_at, last_used_at, last_ip, created_at) values
          (gen_random_uuid(), ${storeId}, 'token', 'Parity script', ${mem?.user_id}, ${owner.json({ orders: 'read' })}, 'kmc_…abcd', 'parity-hash-1', '2020-01-01T00:00:00Z', null, '2026-12-20T10:00:00.123Z', '13.233.x.x', '2026-12-01T00:00:00Z'),
          (gen_random_uuid(), ${storeId}, 'token', 'Parity forever', ${mem?.user_id}, ${owner.json({ products: 'write' })}, 'kmc_…efgh', 'parity-hash-2', null, null, null, null, '2026-12-02T00:00:00Z'),
          (gen_random_uuid(), ${storeId}, 'oauth', 'Claude Desktop', ${mem?.user_id}, ${owner.json({ orders: 'read' })}, 'kmc_…ijkl', 'parity-hash-3', null, '2030-01-01T00:00:00Z', null, null, '2026-12-03T00:00:00Z'),
          (gen_random_uuid(), ${storeId}, 'oauth', 'Some Tool', 'nobody-user', ${owner.json({})}, 'kmc_…mnop', 'parity-hash-4', null, '2021-01-01T00:00:00Z', null, null, '2026-12-04T00:00:00Z') returning id`
        cleanup.push(() => owner`delete from api_grant where id in ${owner(g.map((x) => x.id))}`)
        const kinds = ['read', 'change', 'approval', 'blocked', 'connected']
        for (let k = 0; k < 12; k++) await owner`insert into api_activity (id, store_id, grant_id, kind, tool, summary, detail, created_at) values (gen_random_uuid(), ${storeId}, ${g[0]?.id}, ${kinds[k % 5]}, ${k % 3 ? 'findProducts' : null}, ${k === 4 ? '=SUM(A1)' : `Parity call ${k}, "quoted"`}, ${k % 2 ? 'line\nbreak' : null}, now() - make_interval(hours => ${k * 7}))`
        cleanup.push(() => owner`delete from api_activity where grant_id = ${g[0]?.id}`)
        sweepMore.set('apiAccess.activity', [['reads', { filter: 'read' }], ['blocked', { filter: 'blocked' }], ['limit 3', { limit: 3 }], ['before', { before: new Date(Date.now() - 20 * 3600_000).toISOString() }], ['bad before', { before: '2026-12-01' }], ['limit 0', { limit: 0 }]])
        const d = await owner`insert into store_domain (id, store_id, hostname, is_primary, kind, status, ssl_status, verification_token, error, edge_records, created_at) values
          (gen_random_uuid(), ${storeId}, 'parity-brand.co.in', false, 'custom', 'pending', 'pending', 'waimers-verify=abc', null, null, '2026-12-10T00:00:00Z'),
          (gen_random_uuid(), ${storeId}, 'shop.parity-brand.co.in', false, 'custom', 'active', 'failed', null, 'DNS not pointing here yet', ${owner.json([{ type: 'TXT', name: '_cf', value: 'x', purpose: 'verification' }])}, '2026-12-11T00:00:00Z'),
          (gen_random_uuid(), ${storeId}, 'www.parity-brand.com', false, 'custom', 'failed', 'failed', '', 'This domain is still connected to another host. Remove it from your old store or website host, wait a few minutes, then press Verify connection.', null, '2026-12-12T00:00:00Z') returning id`
        cleanup.push(() => owner`delete from store_domain where id in ${owner(d.map((x) => x.id))}`)
        seeded.set('domains.get:id', [...d.map((x) => x.id as string), storeId])
        sweepMore.set('platformApps.whatsappStats', [['7', { days: 7 }], ['90', { days: 90 }], ['15', { days: 15 }]])
        sweepMore.set('serials.listProducts', [['missing', { missingOnly: true }], ['search', { search: ' a ' }], ['sku', { search: '%' }], ['none', { search: 'zzqx-none' }]])
        const inv = await owner`select id from invoice order by issued_at desc nulls last limit 3`
        sweepMore.set('gstInvoices.checkBulkPdfs', [['ids', { ids: inv.map((x) => x.id) }], ['unknown id', { ids: [storeId] }], ['all', { filter: {} }], ['tax', { filter: { kind: 'tax_invoice' } }], ['external', { filter: { source: 'external' } }], ['dates', { filter: { from: '2026-01-01' } }], ['empty ids', { ids: [] }]])
        // Delivery challan plan: free orders (paid by the old order's money, or total 0), one a
        // marked replacement, one with a free line, one with a recorded GST split.
        const fo = await owner`select o.id, o.number, o.total_paise, o.carried_over_paise, o.tax_breakdown::text as tb, o.updated_at::text as ua from "order" o left join address a on a.id = o.shipping_address_id
          where o.status not in ('draft', 'cancelled') and not o.is_test and upper(a.country) = 'IN'
            and not exists (select 1 from invoice i where i.order_id = o.id and i.kind = 'tax_invoice' and i.status = 'issued')
            and not exists (select 1 from order_replacement r where r.order_id = o.id or r.replaces_order_id = o.id)
            and exists (select 1 from order_line l where l.order_id = o.id and l.quantity > 0 and not l.gift_card)
          order by o.number limit 7`
        cleanup.push(async () => {
          // The touch_updated_at trigger would move updated_at: put the rows back exactly.
          await owner.begin(async (t) => {
            await t`set local session_replication_role = replica`
            for (const o of fo) await t`update "order" set total_paise = ${o.total_paise}, carried_over_paise = ${o.carried_over_paise}, tax_breakdown = (${o.tb}::text)::jsonb, updated_at = (${o.ua}::text)::timestamptz where id = ${o.id}`
          })
        })
        if (fo.length >= 6) {
          for (const o of fo.slice(0, 4)) await owner`update "order" set carried_over_paise = total_paise where id = ${o.id}`
          await owner`update "order" set total_paise = 0 where id = ${fo[4]?.id}`
          await owner`update "order" set carried_over_paise = total_paise, tax_breakdown = ${owner.json({ ratePercent: 18, interState: false, byRate: [{ ratePercent: 18, amountPaise: fo[5]?.total_paise }] })} where id = ${fo[5]?.id}`
          const [ln] = await owner`select id, unit_price_paise from order_line where order_id = ${fo[1]?.id} and quantity > 0 order by id limit 1`
          if (ln) {
            await owner.begin(async (t) => {
              await t`set local session_replication_role = replica`
              await t`update order_line set unit_price_paise = 0 where id = ${ln.id}`
            })
            cleanup.push(() =>
              owner.begin(async (t) => {
                await t`set local session_replication_role = replica`
                await t`update order_line set unit_price_paise = ${ln.unit_price_paise} where id = ${ln.id}`
              }),
            )
          }
          sweepMore.set('gstInvoices.challans.plan', fo.map((o, k) => [`order ${k}`, { orderId: o.id }]))
          const [rep] = await owner`insert into order_replacement (id, store_id, order_id, replaces_order_id, item_state) values (gen_random_uuid(), ${storeId}, ${fo[2]?.id}, ${fo[6]?.id}, 'waiting') returning id`
          cleanup.push(() => owner`delete from order_replacement where id = ${rep?.id}`)
        }
        const paidOrder = await owner`select id from "order" where status not in ('draft', 'cancelled') and total_paise > 0 order by number desc limit 1`
        const draftOrder = await owner`select id from "order" where status = 'draft' limit 1`
        // Cart drawer suggestions (the app is installed by the kit 12 block above): every tab, a
        // pick off sale, a Never suggest product, picks bought together, a JSON-null live.
        const cp = await owner`select id, status from product where not is_gift_card and not is_system_test order by status = 'active' desc, id limit 8`
        if (cp.length >= 6) {
          const [a, b, c, d2, e, f] = cp.map((x) => x.id as string)
          const off = cp.find((x) => x.status !== 'active')?.id ?? f
          const pick = (productId: string | undefined, extra = {}) => ({ productId, reason: 'fits', ...extra })
          const cs = await owner`insert into cart_suggestion (id, store_id, product_id, status, picks, left_out, check_note, live, edited) values
            (gen_random_uuid(), ${storeId}, ${a}, 'to_check', ${owner.json([pick(b, { together: true }), pick(c), pick(off)])}, ${owner.json([{ productId: d2, reason: 'in the box', why: 'in_box' }, { productId: e, reason: 'size', why: 'fit' }])}, 'Check the size', null, false),
            (gen_random_uuid(), ${storeId}, ${b}, 'live', ${owner.json([pick(a)])}, ${owner.json([])}, null, ${owner.json([pick(a, { together: 1 }), pick(c)])}, true),
            (gen_random_uuid(), ${storeId}, ${c}, 'needs_look', ${owner.json([pick(d2), pick(e, { title: 'Old title' })])}, ${owner.json([])}, 'Look again', ${owner.json([pick(a)])}, false),
            (gen_random_uuid(), ${storeId}, ${d2}, 'nothing_fits', ${owner.json([])}, ${owner.json([])}, null, 'null'::jsonb, false)
            on conflict do nothing returning id`
          cleanup.push(() => owner`delete from cart_suggestion where id in ${owner(cs.map((x) => x.id))}`)
          const nv = await owner`insert into cart_suggestion_never (id, store_id, product_id, created_at) values (gen_random_uuid(), ${storeId}, ${c}, '2026-12-01T00:00:00Z'), (gen_random_uuid(), ${storeId}, ${e}, '2026-12-02T00:00:00Z') on conflict do nothing returning id`
          cleanup.push(() => owner`delete from cart_suggestion_never where id in ${owner(nv.map((x) => x.id))}`)
          seeded.set('cartUpsell.getSuggestion:productId', [a, b, c, d2, e, off, storeId].filter(Boolean) as string[])
          sweepMore.set('cartUpsell.listSuggestions', [['to_check', { tab: 'to_check' }], ['live', { tab: 'live' }], ['needs_look', { tab: 'needs_look' }], ['nothing_fits', { tab: 'nothing_fits' }], ['page 2', { tab: 'to_check', page: 2, perPage: 1 }], ['bad tab', { tab: 'x' }], ['per 101', { tab: 'live', perPage: 101 }]])
        }
        seeded.set('gstInvoices.challans.plan:orderId', [...fo.map((x) => x.id as string), ...paidOrder.map((x) => x.id as string), ...draftOrder.map((x) => x.id as string), storeId])
      }
      // Bulk round 4, 25 Dec (kit 15): shared-service reads.
      {
        const em = await owner`select email from customer where email is not null order by id limit 2`
        const e1 = em[0]?.email ?? 'a@x.in'
        const e2 = em[1]?.email ?? 'b@x.in'
        sweepMore.set('loyalty.insights.previewImport', [
          ['basic', { csv: `email,points\n${e1},10\n${e2.toUpperCase()},5\nnobody@parity.test,3\n` }],
          ['quoted crlf bom', { csv: `\ufeff"Email","Points"\r\n"${e1}","7"\r\n\r\n  ${e2} , 0 \r\n` }],
          ['errors', { csv: 'points,email\n5,\n-1,x@y.in\n1.5,z@y.in\nabc,w@y.in\n,v@y.in\n-0,u@y.in' }],
          ['short row', { csv: 'email,name,points\nq@y.in,Q' }],
          ['no columns', { csv: 'name,score\na,1' }],
          ['empty', { csv: '' }],
          ['exponent', { csv: 'email,points\nk@y.in,1e3' }],
          ['dupes', { csv: `email,points\n${e1},1\n${e1},2` }],
        ])
        const qbp = await owner`select id from product where status = 'active' order by created_at limit 2`
        const qbc = await owner`select collection_id as id from collection_product limit 1`
        sweepMore.set('quantityBreaks.preview', [['all', { appliesTo: 'all' }], ['products', { appliesTo: 'products', appliesToIds: qbp.map((x) => x.id) }], ['collections', { appliesTo: 'collections', appliesToIds: qbc.map((x) => x.id) }], ['products none', { appliesTo: 'products' }], ['unknown product', { appliesTo: 'products', appliesToIds: [storeId] }]])
        const np = await owner`select handle, status from product order by status, id limit 3`
        const pg = await owner`select handle from page order by id limit 1`
        const bl = await owner`select b.handle as blog, a.handle as post from article a join blog b on b.id = a.blog_id order by a.id limit 1`
        const item = (id: string, type: string, value?: string, children?: unknown[]) => ({ id, title: ` Item ${id} `, type, ...(value === undefined ? {} : { value }), ...(children ? { children } : {}) })
        sweepMore.set('navigation.checkLinks', [
          ['mixed', { items: [
            item('1', 'home'), item('2', 'product', np[0]?.handle ?? 'p'), item('3', 'product', 'no-such-product-zz'), item('4', 'product', np[2]?.handle ?? 'q'),
            item('5', 'collection', 'no-such-collection'), item('6', 'url', '/collections/all'), item('7', 'url', '/products/no-such-product-zz?x=1', [item('7a', 'url', 'https://example.com'), item('7b', 'policy', 'refund-policy', [item('7c', 'page', pg[0]?.handle ?? 'about')])]),
            item('8', 'blog', bl[0]?.blog ?? 'news'), item('9', 'article', `${bl[0]?.blog ?? 'news'}/${bl[0]?.post ?? 'post'}`), item('10', 'article', `${bl[0]?.blog ?? 'news'}/missing-post`), item('11', 'url', '/Pages//No-Such-Page/'), item('12', 'search'), item('13', 'collections'),
          ] }],
          ['empty', { items: [] }],
          ['dupe ids', { items: [item('1', 'home'), item('1', 'search')] }],
          ['too deep', { items: [item('1', 'home', undefined, [item('2', 'home', undefined, [item('3', 'home', undefined, [item('4', 'home')])])])] }],
          ['bad policy', { items: [item('1', 'policy', 'made-up')] }],
          ['script', { items: [item('1', 'url', 'javascript:alert(1)')] }],
        ])
        const [msg] = await owner`select id from inbox_message order by id desc limit 1`
        sweepMore.set('inbox.sync', [['none', {}], ['null', { since: null }], ['latest', { since: msg?.id ?? null }], ['v4', { since: storeId }], ['old v7', { since: '01890000-0000-7000-8000-000000000000' }]])
        const cats = await owner`select id from catalog order by id limit 3`
        seeded.set('catalogs.exportPrices:id', [...cats.map((x) => x.id as string), storeId])
      }
      // Bulk round 5, 25 Dec (kit 15b).
      {
        const pr = await owner`select id from product order by (status = 'active') desc, id limit 6`
        const pre = await owner`select id from product where preorder_enabled or preorder_campaign_id is not null limit 2`
        const ds = await owner`select id from discount order by id limit 4`
        const pids = [...pr, ...pre].map((x) => x.id as string)
        sweepMore.set('inbox.cards', [
          ['products and codes', { messages: [{ kind: 'product', payload: { productIds: pids } }, { kind: 'discount', payload: { discountId: ds[0]?.id ?? storeId } }, { kind: 'discount', payload: { discountId: ds.map((d) => d.id) } }, { kind: 'text', payload: { productIds: [pids[0]] } }] }],
          ['one product string', { messages: [{ kind: 'product', payload: { productIds: pids[1] ?? storeId } }] }],
          ['none', { messages: [] }],
          ['bad id', { messages: [{ kind: 'product', payload: { productIds: ['nope'] } }] }],
          ['unknown ids', { messages: [{ kind: 'product', payload: { productIds: [storeId] } }, { kind: 'discount', payload: { discountId: storeId } }] }],
          ['null payload', { messages: [{ kind: 'product', payload: null }] }],
        ])
        const ords = await owner`select id from "order" order by (delivered_at is not null) desc, (imported_from is not null) desc, id limit 10`
        sweepMore.set('aftercare.getClaimOrder', [...ords.map((o, k) => [`order ${k}`, { orderId: o.id }] as [string, unknown]), ['unknown', { orderId: storeId }]])
        const [th] = await owner`select id from theme order by id limit 1`
        const [cat] = await owner`select id from catalog order by id limit 1`
        const day = 86_400_000
        const at = (d: number) => new Date(Date.now() + d * day)
        const ra = crypto.randomUUID()
        const rb = crypto.randomUUID()
        await owner`insert into rollout ${owner({ id: ra, store_id: storeId, name: 'Parity launch A', kind: 'launch', status: 'scheduled', starts_at: at(3) } as never)}`
        await owner`insert into rollout ${owner({ id: rb, store_id: storeId, name: 'Parity event B', kind: 'event', status: 'draft', starts_at: at(2), ends_at: at(6) } as never)}`
        await owner`insert into rollout_change ${owner([
          { id: crypto.randomUUID(), store_id: storeId, rollout_id: ra, kind: 'discount', target_id: ds[0]?.id ?? null, value: { status: 'active' } },
          { id: crypto.randomUUID(), store_id: storeId, rollout_id: ra, kind: 'theme', target_id: th?.id ?? null, value: {} },
          { id: crypto.randomUUID(), store_id: storeId, rollout_id: rb, kind: 'catalog', target_id: cat?.id ?? null, value: { status: 'active', priceAdjustmentBp: 0, includeCompareAt: true } },
        ] as never)}`
        cleanup.push(async () => { await owner`delete from rollout where id in (${ra}, ${rb})` })
        const iso = (d: number) => at(d).toISOString()
        const base = { name: 'Check' }
        sweepMore.set('rollouts.checkConflicts', [
          ['empty', base],
          ['discount clash', { ...base, changes: [{ kind: 'discount', discountId: ds[0]?.id, status: 'active' }] }],
          ['discount clash self', { ...base, id: ra, changes: [{ kind: 'discount', discountId: ds[0]?.id, status: 'active' }] }],
          ['theme same day', { ...base, startsAt: iso(3), changes: [{ kind: 'theme', themeId: th?.id }] }],
          ['theme other day', { ...base, startsAt: iso(4), changes: [{ kind: 'theme', themeId: th?.id }] }],
          ['theme gone', { ...base, startsAt: iso(9), changes: [{ kind: 'theme', themeId: storeId }] }],
          ['event over A', { ...base, kind: 'event', startsAt: iso(1), endsAt: iso(5), changes: [{ kind: 'theme', themeId: th?.id }] }],
          ['catalog in B window', { ...base, startsAt: `${at(4).toISOString().slice(0, 10)}`, changes: [{ kind: 'catalog', catalogId: cat?.id, status: 'active', priceAdjustmentBp: 0, includeCompareAt: true }] }],
          ['catalog outside', { ...base, startsAt: iso(20), changes: [{ kind: 'catalog', catalogId: cat?.id, status: 'active', priceAdjustmentBp: 0, includeCompareAt: true }] }],
          ['catalog price', { ...base, changes: [{ kind: 'catalog', catalogId: cat?.id, status: 'active', priceAdjustmentBp: 500, includeCompareAt: true }] }],
          ['unknown discount', { ...base, changes: [{ kind: 'discount', discountId: storeId, status: 'active' }] }],
          ['unknown catalog', { ...base, changes: [{ kind: 'catalog', catalogId: storeId, status: 'active', priceAdjustmentBp: 0, includeCompareAt: true }] }],
          ['offset date', { ...base, startsAt: '2027-01-05T10:00:00+05:30', changes: [{ kind: 'theme', themeId: th?.id }] }],
          ['ms date', { ...base, startsAt: at(3).getTime(), changes: [{ kind: 'theme', themeId: th?.id }] }],
          ['local date', { ...base, startsAt: '2027-01-05T10:00', changes: [] }],
          ['bad date', { ...base, startsAt: 'soon' }],
          ['audience', { ...base, startsAt: iso(5), audience: { split: 50 }, changes: [{ kind: 'theme', themeId: th?.id }] }],
        ])
        const colls = await owner`select handle from collection order by id limit 2`
        sweepMore.set('themes.templates.loopValues', [
          ['collections', { loops: [...colls.map((c) => ({ source: `collection:${c.handle}.products`, limit: 4, map: {} })), { source: `collection:${colls[0]?.handle}.products`, limit: 2, map: {} }, { source: 'collection:no-such.products', limit: 3, map: {} }] }],
          ['bad sources', { loops: [{ source: 'collection:Bad Handle.products', limit: 3, map: {} }, { source: 'metaobject:Nope!', limit: 2, map: {} }, { source: 'other', limit: 1, map: {} }] }],
          ['hidden type', { loops: [{ source: 'metaobject:zz_parity_none', limit: 2, map: {} }] }],
          ['none', { loops: [] }],
        ])
      }
      // Bulk round 6, 25 Dec (kit 15c): GST return fixtures in February 2027.
      {
        const [base] = await owner`select * from invoice where kind = 'tax_invoice' order by invoice_date, seq limit 1`
        const free = await owner`select id from "order" o where not exists (select 1 from invoice i where i.order_id = o.id) order by id limit 9`
        if (base && free.length >= 9) {
          const snap0 = base.snapshot as Record<string, unknown>
          const MH = { code: 'MH', gstCode: '27', name: 'Maharashtra' }
          const tax = (rate: number, taxable: number, inter: boolean) => ({ ratePercent: rate, taxablePaise: taxable, cgstPaise: inter ? 0 : Math.round((taxable * rate) / 200), sgstPaise: inter ? 0 : Math.round((taxable * rate) / 200), igstPaise: inter ? Math.round((taxable * rate) / 100) : 0 })
          const line = (hsn: string, qty: number, t: ReturnType<typeof tax>, charge = false) => ({ description: `Parity ${hsn}`, sku: null, hsn, quantity: qty, unit: 'NOS', unitPricePaise: t.taxablePaise, grossPaise: t.taxablePaise, discountPaise: 0, taxablePaise: t.taxablePaise, ratePercent: t.ratePercent, cgstPaise: t.cgstPaise, sgstPaise: t.sgstPaise, igstPaise: t.igstPaise, totalPaise: t.taxablePaise + t.cgstPaise + t.sgstPaise + t.igstPaise, charge })
          const doc = (number: string, o: { gstin?: string | null; pos?: unknown; inter: boolean; rows: ReturnType<typeof tax>[]; lines: unknown[]; total: number; exp?: unknown; composition?: boolean; original?: string; kind?: string }) => ({
            ...snap0,
            kind: o.kind ?? 'tax_invoice',
            number,
            buyer: { ...(snap0.buyer as object), gstin: o.gstin ?? null },
            placeOfSupply: o.pos ?? null,
            interState: o.inter,
            taxSummary: o.rows,
            hsnSummary: [],
            lines: o.lines,
            totals: { ...(snap0.totals as object), totalPaise: o.total },
            exportSupply: o.exp ?? null,
            composition: o.composition ?? false,
            original: o.original ? { number: o.original, issuedAt: '2027-02-05T10:00:00.000Z' } : null,
          })
          const when = (d: number) => new Date(Date.UTC(2027, 1, d, 6, 0, 0))
          const added: string[] = []
          const put = async (x: Record<string, unknown>) => {
            const id = crypto.randomUUID()
            added.push(id)
            await owner`insert into invoice ${owner({ ...base, id, refund_id: null, fulfillment_order_id: null, fy_start_year: 2026, status: 'issued', series_id: 'inv', source: 'koomerce', cancelled_at: null, pdf_key: null, ...x } as never)}`
          }
          const t18 = tax(18, 100000, false)
          const exp = (mode: string) => ({ mode, country: 'US', countryName: 'United States', lutNumber: mode === 'lut' ? 'AD27LUT1' : null, endorsement: 'x', portCode: 'INBOM4', shippingBillNumber: '1234567', shippingBillDate: '2027-02-10', currency: null, exchangeRate: null })
          const OUT = { code: 'OT', gstCode: '96', name: 'Outside India' }
          const A = doc('FX/0001', { gstin: '27AAPFU0939F1ZV', pos: MH, inter: false, rows: [t18, tax(0, 5000, false)], lines: [line('8471', 2, t18), line('9965', 1, tax(18, 2000, false), true), line('4901', 1, tax(0, 5000, false))], total: 123000 })
          await put({ order_id: free[0].id, number: 'FX/0001', seq: 101, invoice_date: when(5), snapshot: A })
          await put({ order_id: free[1].id, number: 'FX#0002', seq: 102, invoice_date: when(6), snapshot: doc('FX#0002', { gstin: '27aapfu0939f1zx', pos: MH, inter: false, rows: [tax(13, 40000, false)], lines: [line('12', 1, tax(13, 40000, false))], total: 45200 }) })
          const big = tax(18, 12711864, true)
          await put({ order_id: free[2].id, number: 'FX/0003', seq: 103, invoice_date: when(7), snapshot: doc('FX/0003', { pos: { code: 'KA', gstCode: '29', name: 'Karnataka' }, inter: true, rows: [big], lines: [line('8471', 1, big)], total: 15000000 }) })
          const small = tax(18, 42373, true)
          await put({ order_id: free[3].id, number: 'FX/0004', seq: 104, invoice_date: when(8), snapshot: doc('FX/0004', { pos: { code: 'GJ', gstCode: '24', name: 'Gujarat' }, inter: true, rows: [small, tax(5, 1000, true)], lines: [line('8471', 1, small), line('6109', 3, tax(5, 1000, true))], total: 51000 }) })
          const ex = tax(18, 300000, true)
          await put({ order_id: free[4].id, number: 'FX/0005', seq: 105, invoice_date: when(9), supply_type: 'export_igst', snapshot: doc('FX/0005', { pos: OUT, inter: true, rows: [ex], lines: [line('8471', 4, ex)], total: 354000, exp: exp('igst') }) })
          await put({ order_id: free[5].id, number: 'FX/0006', seq: 106, invoice_date: when(10), supply_type: 'export_lut', snapshot: doc('FX/0006', { pos: OUT, inter: true, rows: [tax(0, 250000, true)], lines: [line('8471', 2, tax(0, 250000, true))], total: 250000, exp: exp('lut') }) })
          await put({ order_id: free[6].id, number: 'FX/0007', seq: 107, invoice_date: when(11), snapshot: doc('FX/0007', { pos: MH, inter: false, rows: [tax(0, 7000, false)], lines: [line('4901', 7, tax(0, 7000, false))], total: 7000, composition: true }) })
          await put({ order_id: free[0].id, number: 'FX/0008', seq: 108, invoice_date: when(12), status: 'cancelled', cancelled_at: when(20), snapshot: doc('FX/0008', { pos: MH, inter: false, rows: [t18], lines: [line('8471', 1, t18)], total: 118000 }) })
          await put({ order_id: free[1].id, number: 'FX/0009', seq: 109, invoice_date: when(13), status: 'cancelled', cancelled_at: when(13), snapshot: doc('FX/0009', { pos: MH, inter: false, rows: [t18], lines: [line('8471', 1, t18)], total: 118000 }) })
          const cn = (n: string, seq: number, order: unknown, d: number, o: Parameters<typeof doc>[1]) => put({ kind: 'credit_note', series_id: 'cn', order_id: order, number: n, seq, invoice_date: when(d), snapshot: doc(n, { ...o, kind: 'credit_note' }) })
          const c1 = tax(18, 50000, false)
          await cn('FXC/0001', 201, free[0].id, 14, { gstin: '27AAPFU0939F1ZV', pos: MH, inter: false, rows: [c1], lines: [line('8471', 3, c1)], total: 59000, original: 'FX/0001' })
          const c2 = tax(18, 1000000, true)
          await cn('FXC/0002', 202, free[2].id, 15, { pos: { code: 'KA', gstCode: '29', name: 'Karnataka' }, inter: true, rows: [c2], lines: [line('8471', 1, c2)], total: 1180000, original: 'FX/0003' })
          const c3 = tax(18, 100000, true)
          await cn('FXC/0003', 203, free[4].id, 16, { pos: OUT, inter: true, rows: [c3], lines: [line('8471', 1, c3)], total: 118000 })
          const c4 = tax(18, 80000, true)
          await cn('FXC/0004', 204, free[3].id, 17, { pos: { code: 'GJ', gstCode: '24', name: 'Gujarat' }, inter: true, rows: [c4, tax(0, 300, true)], lines: [line('8471', 2, c4)], total: 94400 })
          await cn('FXC/0005', 205, free[7].id, 18, { pos: MH, inter: false, rows: [c1], lines: [line('8471', 1, c1)], total: 59000 })
          await put({ kind: 'receipt_voucher', source: 'external', series_id: null, order_id: free[8].id, number: 'EXT-0042', seq: 1, invoice_date: when(19), snapshot: doc('EXT-0042', { pos: MH, inter: false, rows: [], lines: [], total: 0, kind: 'receipt_voucher' }) })
          const pid = crypto.randomUUID()
          await owner`insert into invoice_period ${owner({ id: pid, store_id: storeId, period: '2027-02', gstr1_filed_at: when(15) } as never)}`
          cleanup.push(async () => {
            await owner`delete from invoice_period where id = ${pid}`
            await owner`delete from invoice where id in ${owner(added)}`
          })
        }
        sweepMore.set('gstInvoices.returns.summary', [
          ['feb 2027', { period: '2027-02' }],
          ['feb 2027 no gst', { period: '2027-02', gstRegistrationId: null }],
          ['dec 2026', { period: '2026-12' }],
          ['nov 2026 empty', { period: '2026-11' }],
          ['unknown gst', { period: '2027-02', gstRegistrationId: storeId }],
          ['bad period', { period: '2027-13' }],
        ])
      }
      // Bulk round 6 (kit 15c): connected setting values for the Customize preview.
      {
        const [withImages] = await owner`select p.id from product p where p.store_id = ${storeId} and exists (select 1 from product_media pm where pm.product_id = p.id) and (p.category_id is null or p.category_id = '') order by p.id limit 1`
        const [anyProduct] = await owner`select id from product where store_id = ${storeId} order by id desc limit 1`
        const [coll] = await owner`select id from collection where store_id = ${storeId} order by id limit 1`
        const fixed = ['product.title', 'product.price', 'product.compare_at_price', 'product.vendor', 'product.type', 'product.description', 'product.featured_image', 'product.images.1', 'product.images.3', 'product.url', 'collection.title', 'collection.description', 'collection.image', 'collection.url', 'shop.name', 'shop.email', 'shop.phone', 'shop.address', 'nope.x', 'product.images.9', 'product.metafields.Bad.key']
        sweepMore.set('themes.templates.sourceValues', [
          ['all fixed', { paths: fixed, productId: withImages?.id ?? null, collectionId: coll?.id ?? null }],
          ['other product', { paths: ['product.title', 'product.price', 'product.featured_image', 'product.url'], productId: anyProduct?.id }],
          ['no scope', { paths: fixed }],
          ['empty', { paths: [] }],
          ['unknown ids', { paths: ['product.title', 'collection.title'], productId: storeId, collectionId: storeId }],
          ['metafield', { paths: ['product.metafields.custom.size'], productId: anyProduct?.id }],
          ['logo', { paths: ['shop.logo'] }],
          ['metaobject', { paths: ['metaobjects.faq.shipping.answer'] }],
          ['bad id', { paths: ['product.title'], productId: 'x' }],
        ])
      }
      // Bulk round 7 (kit 15d): file answers (form data) for the Returns tab and exports.
      {
        const gstCases = [
          ['feb 2027', { period: '2027-02' }],
          ['dec 2026', { period: '2026-12' }],
          ['nov 2026 empty', { period: '2026-11' }],
          ['unknown gst', { period: '2027-02', gstRegistrationId: storeId }],
          ['bad period', { period: '2027-13' }],
        ] as [string, unknown][]
        sweepMore.set('gstInvoices.returns.gstr1Json', gstCases)
        sweepMore.set('gstInvoices.returns.gstr1Csv', gstCases)
        sweepMore.set('gstInvoices.returns.gstr3b', [
          ['csv feb 2027', { period: '2027-02', format: 'csv' }],
          ['csv dec 2026', { period: '2026-12', format: 'csv' }],
          ['csv nov 2026 empty', { period: '2026-11', format: 'csv' }],
          ['pdf (hands back)', { period: '2027-02', format: 'pdf' }],
          ['bad format', { period: '2027-02', format: 'xlsx' }],
        ])
        const madeRedirects: string[] = []
        for (const [path, target] of [
          ['/parity-redirect,comma', '/collections/all'],
          ['/parity-redirect-"quoted"', 'https://example.com/a?b=1,2'],
          ['/पैरिटी-redirect', '/products/मॉडल'],
          ['/parity-redirect-a', '/pages/line\nbreak'],
        ]) {
          const id = crypto.randomUUID()
          madeRedirects.push(id)
          await owner`insert into url_redirect ${owner({ id, store_id: storeId, path, target, source: 'manual' } as never)} on conflict do nothing`
        }
        // Back in stock signups for the export.
        const vs = await owner`select v.id, v.product_id from variant v join product p on p.id = v.product_id where p.store_id = ${storeId} order by v.id limit 2`
        const madeSignups: string[] = []
        for (const [k, v] of vs.entries()) {
          for (const [j, status] of (['confirmed', 'notified'] as const).entries()) {
            const id = crypto.randomUUID()
            madeSignups.push(id)
            await owner`insert into back_in_stock_signup ${owner({ id, store_id: storeId, variant_id: v.id, product_id: v.product_id, email: j ? null : `parity${k}@example.com`, phone: j ? `91987654321${k}` : null, status, unsubscribe_token: `parity-${id}`, created_at: new Date(Date.UTC(2026, 11, 10 + k, 10, 7 + j)), notified_at: status === 'notified' ? new Date(Date.UTC(2026, 11, 5, 9, k)) : null } as never)}`
          }
        }
        cleanup.push(async () => {
          await owner`delete from back_in_stock_signup where id in ${owner(madeSignups.length ? madeSignups : [crypto.randomUUID()])}`
        })
        await redis.del(`ratelimit:heavy:export:${storeId}`)
        cleanup.push(async () => {
          await owner`delete from url_redirect where id in ${owner(madeRedirects)}`
          await redis.del(`ratelimit:heavy:export:${storeId}`)
        })
      }
      // Round 8 (kit 15).
      // themes.get (kit 15 round 6): every theme in the parity store, plus an unknown id.
      const th9 = await owner`select id, name from theme order by id`
      sweepMore.set('themes.get', [...th9.map((t) => [`theme ${t.name}`, { id: t.id }] as [string, unknown]), ['unknown', { id: '00000000-0000-4000-8000-000000000000' }]])
      // shopifyImport.runs / run: pages and the seeded runs.
      const runs8 = await owner`select id from shopify_import_run order by created_at desc, id desc limit 2`
      sweepMore.set('shopifyImport.runs', [['page 2', { page: 2, perPage: 1 }], ['big page', { perPage: 100 }], ['past the end', { page: 50, perPage: 50 }]])
      sweepMore.set('shopifyImport.run', [...runs8.map((r, k) => [`run ${k}`, { id: r.id }] as [string, unknown]), ['unknown', { id: '00000000-0000-4000-8000-000000000000' }]])
      // themes.templates.previewContext: header menu (trimmed handle, a dropped script link, a
      // nested item), footer menus (nested with loose links, flat, missing handle).
      const [nav8] = await owner`select navigation from store where id = ${storeId}`
      const it = (id: string, title: string, type: string, value?: string | null, children?: unknown[]) => ({ id, title, type, ...(value !== undefined ? { value } : {}), ...(children ? { children } : {}) })
      const menus8 = await owner`insert into navigation_menu ${owner([
        { id: crypto.randomUUID(), store_id: storeId, title: 'Parity Main', handle: 'parity-main', items: owner.json([it('m1', 'Home', 'home'), it('m2', 'Bad', 'url', 'java\tscript:alert(1)', [it('m2a', 'Kid', 'home')]), it('m3', 'Shop', 'collections', null, [it('m3a', 'Mice', 'collection', ' mice '), it('m3b', 'Empty', 'page', '  '), it('m3c', 'Blog post', 'article', 'news/hello', [it('m3c1', 'Deep', 'search')])]), it('m4', 'Policy', 'policy', 'refund-policy')] as never) },
        { id: crypto.randomUUID(), store_id: storeId, title: 'Parity Foot', handle: 'parity-foot', items: owner.json([it('f1', 'About', 'page', 'about'), it('f2', 'Help', 'url', 'https://help.example', [it('f2a', 'FAQ', 'page', 'faq', [it('f2a1', 'Deeper', 'home')]), it('f2b', 'Track', 'url', '/track')]), it('f3', 'Search', 'search'), it('f4', 'Shop', 'collections', undefined, [it('f4a', 'All', 'product', 'x')])] as never) },
        { id: crypto.randomUUID(), store_id: storeId, title: 'Parity Flat', handle: 'parity-flat', items: owner.json([it('g1', 'Contact', 'page', 'contact'), it('g2', 'Blog', 'blog', 'news')] as never) },
        { id: crypto.randomUUID(), store_id: storeId, title: 'Parity Empty', handle: 'parity-empty', items: owner.json([] as never) },
      ] as never)} returning id`
      cleanup.push(() => owner`delete from navigation_menu where id in ${owner(menus8.map((m) => m.id))}`)
      await owner`update store set navigation = ${owner.json({ main: ' parity-main ', footer: ['parity-foot', 'parity-empty', 'parity-flat', 'missing'] } as never)} where id = ${storeId}`
      cleanup.push(() => owner`update store set navigation = ${nav8?.navigation === null || nav8?.navigation === undefined ? null : owner.json(nav8.navigation as never)} where id = ${storeId}`)
      const sup7 = await owner`select id from supplier where name = 'Parity Supply' limit 1`
      sweepMore.set('purchaseOrders.list', [
        ['draft', { status: 'draft' }], ['number', { search: 'PO 9901' }], ['hash number', { search: '#9903' }], ['name', { search: 'supply' }], ['po name', { search: 'restock' }],
        ['statuses page', { statuses: ['ordered', 'draft'], page: 1, perPage: 2 }], ['page 2', { page: 2, perPage: 1 }], ['expected', { expectedFrom: '2026-12-01T00:00:00Z', expectedTo: '2027-01-01T00:00Z' }],
        ['created', { createdFrom: '2020-01-01T00:00:00.000Z', createdTo: '2030-01-01T00:00:00Z' }], ['supplier', { supplierIds: sup7.map((x) => x.id) }], ['bad date', { createdFrom: '2026-01-01' }], ['no seconds', { createdFrom: '2026-01-01T00:00Z' }], ['day 30 feb', { createdTo: '2026-02-30T00:00:00Z' }],
      ])
      // Runs: on the live and the broken workflow of the "Parity live" fixtures.
      const wf7 = await owner`select w.id, w.published_version_id as v from automation_workflow w where w.name in ('Parity live', 'Parity broken') order by w.name desc`
      const [cu7] = await owner`select id from customer order by id limit 1`
      const [or7] = await owner`select id from "order" where status <> 'draft' order by id limit 1`
      const [pr7] = await owner`select id from product order by id limit 1`
      if (wf7.length === 2 && wf7[0]?.v && wf7[1]?.v && cu7 && or7 && pr7) {
        const live = wf7[0]
        const broken = wf7[1]
        const runs7 = await owner`insert into automation_run (id, store_id, workflow_id, version_id, trigger_type, trigger_key, subject_type, subject_id, status, started_at, finished_at, next_at, is_test, requested_by, error, stop_reason) values
          (gen_random_uuid(), ${storeId}, ${live.id}, ${live.v}, 'order.created', 'p7-1', 'order', ${or7.id}, 'completed', '2026-12-10T10:00:00.123Z', '2026-12-10T10:01:00Z', '2026-12-10T10:00:00Z', false, null, null, null),
          (gen_random_uuid(), ${storeId}, ${live.id}, ${live.v}, 'order.created', 'p7-2', 'customer', ${cu7.id}, 'waiting', '2026-12-11T10:00:00Z', null, '2026-12-11T11:00:00Z', false, null, null, null),
          (gen_random_uuid(), ${storeId}, ${live.id}, ${live.v}, 'order.created', 'p7-3', 'product', ${'00000000-0000-4000-8000-0000000000aa'}, 'failed', '2026-12-12T10:00:00Z', '2026-12-12T10:00:05Z', '2026-12-12T10:00:00Z', false, 'usr_parity', 'Boom', null),
          (gen_random_uuid(), ${storeId}, ${broken.id}, ${broken.v}, 'order.paid', 'p7-4', 'product', ${pr7.id}, 'stopped', '2026-12-12T10:00:00Z', '2026-12-12T10:00:01Z', '2026-12-12T10:00:00Z', false, null, null, 'loop'),
          (gen_random_uuid(), ${storeId}, ${live.id}, ${live.v}, 'order.created', 'p7-5', 'order', null, 'queued', '2026-12-13T10:00:00Z', null, '2026-12-13T10:00:00Z', true, null, null, null) returning id`
        keep('automation_run', runs7 as unknown as { id: string }[])
        keep('automation_step_run', await owner`insert into automation_step_run (id, store_id, run_id, node_id, kind, status, input, output, summary, error, started_at, finished_at, approval_expires_at, decided_by, decided_at) values
          (gen_random_uuid(), ${storeId}, ${runs7[2]?.id}, 'w1', 'wait', 'succeeded', ${owner.json({ minutes: 60, who: { name: 'A' } })}, ${owner.json({ ok: true })}, 'Waited', null, '2026-12-12T10:00:01Z', '2026-12-12T10:00:02Z', null, null, null),
          (gen_random_uuid(), ${storeId}, ${runs7[2]?.id}, 'a1', 'action', 'failed', null, null, null, 'Boom', '2026-12-12T10:00:03Z', '2026-12-12T10:00:04Z', '2026-12-13T10:00:00Z', 'usr_parity', '2026-12-12T10:00:04Z'),
          (gen_random_uuid(), ${storeId}, ${runs7[1]?.id}, 'w1', 'wait', 'running', null, null, null, null, '2026-12-11T10:00:01Z', null, null, null, null),
          (gen_random_uuid(), ${storeId}, ${runs7[1]?.id}, 'w2', 'wait', 'running', null, null, null, null, '2026-12-11T10:00:01Z', null, null, null, null) returning id`)
        seeded.set('automations.runs.get:id', runs7.map((x) => x.id as string))
        // Approvals (round y): a waiting step on a known action and one on an unknown action.
        const [ar8] = await owner`insert into automation_run (id, store_id, workflow_id, version_id, trigger_type, trigger_key, subject_type, subject_id, status, started_at) values (gen_random_uuid(), ${storeId}, ${live.id}, ${live.v}, 'order.created', 'p8-1', 'order', ${or7.id}, 'awaiting_approval', '2026-12-14T10:00:00Z') returning id`
        keep('automation_run', [ar8 as { id: string }])
        keep('automation_step_run', await owner`insert into automation_step_run (id, store_id, run_id, node_id, kind, action_id, status, summary, started_at, approval_expires_at) values
          (gen_random_uuid(), ${storeId}, ${ar8?.id}, 'a1', 'action', 'order.add_tags', 'awaiting_approval', 'Add tags', '2026-12-14T10:00:01Z', '2026-12-15T10:00:00Z'),
          (gen_random_uuid(), ${storeId}, ${runs7[1]?.id}, 'a9', 'action', 'app.unknown', 'awaiting_approval', null, '2026-12-14T10:00:02Z', null) returning id`)
        sweepMore.set('automations.runs.list', [
          ['limit 2', { limit: 2 }], ['failed', { status: 'failed' }], ['waiting', { status: 'waiting' }], ['workflow', { workflowId: live.id }], ['record', { record: { type: ' product ', id: pr7.id } }],
          ['cursor', { limit: 2, cursor: `2026-12-12T10:00:00.000Z|${runs7[2]?.id}` }], ['cursor no id', { cursor: '2026-12-12T10:00:00.000Z' }], ['cursor bad id', { cursor: '2026-12-12T10:00:00.000Z|nope' }],
          ['bad record', { record: { type: '', id: pr7.id } }],
        ])
      }
      const ym = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7)
      const au8 = await owner`insert into automation_usage (store_id, month, runs) values (${storeId}, ${ym}, 17) on conflict do nothing returning store_id`
      if (au8.length) cleanup.push(() => owner`delete from automation_usage where store_id = ${storeId} and month = ${ym}`)
      sweepMore.set('loyalty.insights.getRevenue', [['year', { from: '2026-01-01', to: '2027-01-01' }], ['iso', { from: '2025-06-01T00:00:00.000Z', to: '2026-12-31T00:00:00Z' }], ['backwards', { from: '2026-12-01T00:00:00Z', to: '2026-11-01T00:00:00Z' }], ['garbage', { from: 'x', to: 'y' }]])
      const aq = (label: string, source: string): [string, unknown] => [label, { source }]
      sweepMore.set('analytics.query', [
        aq('starter', 'FROM sales\n  SHOW net_sales, orders, average_order_value\n  GROUP BY state\n  SINCE -30d UNTIL today\n  COMPARE TO previous_period\n  ORDER BY net_sales DESC\n  LIMIT 10'),
        aq('all time', 'FROM sales SHOW net_sales, orders, total_sales DURING all_time'),
        aq('by month', 'FROM sales SHOW orders, cancel_rate, cancelled_sales GROUP BY month DURING last_year COMPARE TO previous_year'),
        aq('products', "FROM products SHOW net_quantity, gross_profit, sales_with_cost, products_without_cost GROUP BY product_title, sku WHERE vendor CONTAINS 'a' SINCE -2y ORDER BY net_quantity ASC LIMIT 5"),
        aq('state having', "FROM sales SHOW net_sales, orders WHERE state IN ('Maharashtra', 'KA', 'delhi') AND NOT payment_method = 'cod' GROUP BY state HAVING net_sales > 100.5 OR orders >= 2 SINCE -3y"),
        aq('refunds', 'FROM refunds SHOW amount_refunded, refunds, orders GROUP BY refund_method, channel DURING this_financial_year'),
        aq('filter not', "FROM sales SHOW orders WHERE product_title != 'x' AND sku NOT CONTAINS 'zz' GROUP BY day SINCE -2w UNTIL yesterday"),
        aq('collections', "FROM products SHOW orders, return_rate WHERE collection STARTS WITH 'k' OR product_tag ENDS WITH 'x' GROUP BY week SINCE -3m"),
        aq('customers', 'FROM sales SHOW customers, new_customers, returning_customers GROUP BY customer_name, year SINCE -1y LIMIT 20'),
        aq('percent having', 'FROM sales SHOW cancel_rate GROUP BY channel HAVING cancel_rate >= 0 SINCE -5y'),
        aq('comments', '-- comment\nFROM sales\n  SHOW orders -- n\n  DURING this_week'),
        aq('lower case', 'from sales show orders compare to previous_period during yesterday'),
        aq('limit 1e2', 'FROM sales SHOW orders GROUP BY city LIMIT 1e2 DURING last_quarter'),
        aq('quarters', 'FROM sales SHOW orders DURING this_quarter COMPARE TO previous_year'),
        aq('statuses', "FROM sales SHOW orders WHERE payment_status IN ('paid', 'UNPAID') AND fulfillment_status <> 'delivered' GROUP BY payment_status, fulfillment_status DURING this_year"),
        aq('dates', "FROM sales SHOW net_sales WHERE city > '2026-01' SINCE 2026-01-01 UNTIL 2026-12-31"),
        aq('empty', ''), aq('select', 'SELECT x'), aq('typo table', 'FROM salez SHOW x'), aq('dimension in show', 'FROM sales SHOW state'),
        aq('metric in where', 'FROM sales SHOW net_sales WHERE net_sales > 1'), aq('cancelled status', "FROM sales SHOW net_sales WHERE payment_status = 'cancelled'"),
        aq('unknown status', "FROM sales SHOW net_sales WHERE fulfillment_status IN ('shipped', 'deliverd')"),
        aq('having no group', 'FROM sales SHOW net_sales HAVING orders > 1'), aq('backwards', 'FROM sales SHOW net_sales SINCE 2026-12-20 UNTIL 2026-12-01'),
        aq('too long', 'FROM sales SHOW net_sales SINCE -30y'), aq('limit 0', 'FROM sales SHOW net_sales LIMIT 0'), aq('open quote', "FROM sales SHOW net_sales WHERE city = 'Pune"),
        aq('order not shown', 'FROM sales SHOW net_sales ORDER BY orders'), aq('during and since', 'FROM sales SHOW net_sales DURING last_month SINCE -3d'),
        aq('group by end', 'FROM sales SHOW net_sales GROUP BY'), aq('unquoted', 'FROM sales SHOW net_sales WHERE city = Pune'), aq('no join', "FROM sales SHOW net_sales WHERE state = 'MH' state = 'KA'"),
        aq('typo field', 'FROM sales SHOW net_salse'), aq('period in since', 'FROM sales SHOW net_sales SINCE this_month'), aq('rolled date', 'FROM sales SHOW net_sales SINCE 2026-02-30'),
        aq('twice', 'FROM sales SHOW orders LIMIT 5 LIMIT 6'), aq('typo clause', 'FROM sales SHOW orders WERE x'), aq('having text', "FROM sales SHOW orders GROUP BY state HAVING orders > 'a'"),
        aq('in no bracket', "FROM sales SHOW orders WHERE state IN 'MH'"), aq('filter group', 'FROM sales SHOW orders GROUP BY sku'), aq('blank contains', "FROM sales SHOW orders WHERE city CONTAINS ''"),
        aq('bang', 'FROM sales SHOW orders WHERE city ! x'), aq('having contains', "FROM sales SHOW orders GROUP BY city HAVING orders CONTAINS 1"),
      ])
    }
    {
      // Bulk round 25 Dec (kit_batch4): apps installed with settings, and rows for each read.
      const [sa] = await owner`select apps::text as a from store where id = ${storeId}`
      cleanup.push(() => owner`update store set apps = (${sa?.a ?? null}::text)::jsonb where id = ${storeId}`)
      await owner`update store set apps = jsonb_set(jsonb_set(coalesce(apps, '{}'::jsonb), '{installed}', coalesce(apps->'installed', '[]'::jsonb) || '["inbox","chatwoot","growthbook","umami","social","loyalty","search"]'::jsonb), '{settings}', coalesce(apps->'settings', '{}'::jsonb) || ${owner.json({ inbox: { greeting: 5, sound: false, training: { examples: [{ category: 'sales', question: 'Price?', answer: 'Rs 10', source: 'a', at: '2026-12-01' }, { category: 'support', question: 'Where?', answer: 'Here', source: 'written', at: '2026-12-02' }] } }, chatwoot: { accountId: '12', apiToken: 'blob', consent: 'analytics' }, growthbook: { clientKey: 'sdk-abcd' }, umami: { websiteId: 'w', apiKey: 'k', waitForConsent: false } })}::jsonb) where id = ${storeId}`
      const kns = await owner`insert into inbox_knowledge (id, store_id, title, answer, published, position) values (gen_random_uuid(), ${storeId}, 'Shipping', 'Two days', true, 0), (gen_random_uuid(), ${storeId}, 'Returns', 'Seven days', false, 1) returning id`
      cleanup.push(() => owner`delete from inbox_knowledge where id in ${owner(kns.map((x) => x.id))}`)
      await owner`insert into document_template (id, store_id, kind, html, updated_at) values (gen_random_uuid(), ${storeId}, 'pick_list', '<p>Parity pick list</p>', '2026-12-05T10:00:00Z')`
      cleanup.push(() => owner`delete from document_template where store_id = ${storeId} and html = '<p>Parity pick list</p>'`)
      const prs = await owner`select id from product order by id limit 3`
      if (prs.length >= 3) {
        const [job] = await owner`insert into ai_job (id, store_id, user_id, kind, status, options, total, done, created_at) values (gen_random_uuid(), ${storeId}, 'parity', 'productCopy', 'running', ${owner.json({ fields: ['seo'], language: 'en' })}, 2, 1, '2026-12-10T00:00:00Z') returning id`
        await owner`insert into ai_job_item (id, store_id, job_id, product_id, position, status) values (gen_random_uuid(), ${storeId}, ${job?.id}, ${prs[0]?.id}, 0, 'pending'), (gen_random_uuid(), ${storeId}, ${job?.id}, ${prs[1]?.id}, 1, 'failed')`
        const [job2] = await owner`insert into ai_job (id, store_id, user_id, kind, status, options, total, created_at) values (gen_random_uuid(), ${storeId}, 'parity', 'productCopy', 'done', ${owner.json({ fields: ['tags'] })}, 1, '2026-12-11T00:00:00Z') returning id`
        await owner`insert into ai_job_item (id, store_id, job_id, product_id, position, status, suggestion) values (gen_random_uuid(), ${storeId}, ${job2?.id}, ${prs[2]?.id}, 0, 'ready', ${owner.json({ seoTitle: 'x' })})`
        cleanup.push(() => owner`delete from ai_job where id in (${job?.id}, ${job2?.id})`)
        seeded.set('ai.bulkJob:id', [job?.id as string, job2?.id as string])
        const recs = await owner`insert into product_recommendation (id, store_id, product_id, recommended_id, intent, position) values (gen_random_uuid(), ${storeId}, ${prs[0]?.id}, ${prs[1]?.id}, 'related', 0), (gen_random_uuid(), ${storeId}, ${prs[0]?.id}, ${prs[2]?.id}, 'complementary', 0), (gen_random_uuid(), ${storeId}, ${prs[1]?.id}, ${prs[2]?.id}, 'related', 0) returning id`
        cleanup.push(() => owner`delete from product_recommendation where id in ${owner(recs.map((x) => x.id))}`)
        seeded.set('search.recommendations.get:productId', [prs[0]?.id as string, prs[2]?.id as string])
      }
      const pcs = await owner`insert into preorder_campaign (id, store_id, name, status, ship_date, ships_in_days, payment_mode, deposit_percent, discount_type, discount_value, created_at) values (gen_random_uuid(), ${storeId}, 'Parity wave 1', 'active', '2027-01-15T00:00:00Z', null, 'percentage', 20, 'percentage', 5, '2026-12-01T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'Parity wave 2', 'paused', null, 14, 'full', null, 'none', null, '2026-12-02T00:00:00Z') returning id`
      cleanup.push(() => owner`delete from preorder_campaign where id in ${owner(pcs.map((x) => x.id))}`)
      const [tcu] = await owner`select id from customer order by id limit 1`
      if (tcu) {
        const tts = await owner`insert into loyalty_tier (id, store_id, name, position) values (gen_random_uuid(), ${storeId}, 'Parity Silver', 90), (gen_random_uuid(), ${storeId}, 'Parity Gold', 91) returning id`
        const tcs = await owner`insert into loyalty_tier_change (id, store_id, customer_id, from_tier_id, to_tier_id, created_at) values (gen_random_uuid(), ${storeId}, ${tcu.id}, null, ${tts[0]?.id}, now() - interval '5 days'), (gen_random_uuid(), ${storeId}, ${tcu.id}, ${tts[0]?.id}, ${tts[1]?.id}, now() - interval '1 hour') returning id`
        cleanup.push(() => owner`delete from loyalty_tier where id in ${owner(tts.map((x) => x.id))}`)
        cleanup.push(() => owner`delete from loyalty_tier_change where id in ${owner(tcs.map((x) => x.id))}`)
      }
      sweepMore.set('blog.recent', [['tag', { limit: 3, tag: 'parity' }], ['handle', { limit: 12, blogHandle: 'news' }], ['empty strings', { limit: 2, tag: '', blogHandle: '' }]])
      sweepMore.set('inbox.metrics', [['7', { days: 7 }], ['366', { days: 366 }], ['0', { days: 0 }]])
      const [tf] = await owner`select f.theme_id, f.path from theme_file f where f.encoding = 'utf8' order by f.path limit 1`
      const [tb] = await owner`select f.theme_id, f.path from theme_file f where f.encoding <> 'utf8' order by f.path limit 1`
      const [nt] = await owner`select t.id from theme t where not exists (select 1 from theme_import i where i.theme_id = t.id) limit 1`
      if (tf) {
        seeded.set('themes.code.files:themeId', [tf.theme_id as string, ...(nt ? [nt.id as string] : [])])
        sweepMore.set('themes.code.read', [['text', { themeId: tf.theme_id, path: tf.path }], ['settings data', { themeId: tf.theme_id, path: 'config/settings_data.json' }], ['missing', { themeId: tf.theme_id, path: 'x/none.liquid' }], ...(tb ? [['binary', { themeId: tb.theme_id, path: tb.path }] as [string, unknown]] : []), ...(nt ? [['native', { themeId: nt.id, path: 'templates/index.json' }] as [string, unknown]] : [])])
      }
      const mcn = await owner`insert into marketing_campaign (id, store_id, kind, name, status, subject, created_at) values (gen_random_uuid(), ${storeId}, 'email', 'Parity draft', 'draft', 'Hi', '2026-12-03T00:00:00Z'), (gen_random_uuid(), ${storeId}, 'whatsapp', 'Parity sent', 'sent', '', '2026-12-04T00:00:00Z') returning id`
      await owner`update marketing_campaign set started_at = '2026-12-04T01:00:00Z' where id = ${mcn[1]?.id}`
      cleanup.push(() => owner`delete from marketing_campaign where id in ${owner(mcn.map((x) => x.id))}`)
      const [qp] = await owner`select id from product order by id limit 1`
      const [qo] = await owner`select id from "order" where status in ('open', 'completed') and not is_test order by placed_at desc nulls last limit 1`
      if (qp && qo) {
        const [qd] = await owner`insert into discount (id, store_id, title, kind, method, value, type, applies_to, applies_to_ids, managed_by, tiers, tier_count_mode, status) values (gen_random_uuid(), ${storeId}, 'Parity breaks', 'automatic', 'percent', 0, 'products', 'products', ${owner.json([qp.id])}, 'quantity-breaks', ${owner.json([{ quantity: 2, method: 'percent', value: 10 }, { quantity: 3, method: 'percent', value: 15 }])}, 'together', 'active') returning id`
        const [qq] = await owner`insert into quantity_break_deal (id, store_id, discount_id, name, tier_texts, default_quantity, created_at) values (gen_random_uuid(), ${storeId}, ${qd?.id}, 'Parity deal', ${owner.json([{ quantity: 3, name: 'Three', label: 'Most popular', badge: 'Best' }, { quantity: 2, name: 'Two', label: '', badge: '' }])}, 2, '2026-12-05T00:00:00Z') returning id`
        const [qu] = await owner`insert into discount_usage (id, store_id, discount_id, order_id, amount_paise, counted, tiers) values (gen_random_uuid(), ${storeId}, ${qd?.id}, ${qo.id}, 333, true, ${owner.json([{ items: 3, grossPaise: 3001, amountPaise: 450 }])}) returning id`
        cleanup.push(() => owner`delete from discount where id = ${qd?.id}`)
        cleanup.push(() => owner`delete from quantity_break_deal where id = ${qq?.id}`)
        cleanup.push(() => owner`delete from discount_usage where id = ${qu?.id}`)
      }
      const mcs = await owner`select id from marketing_campaign order by created_at desc limit 3`
      seeded.set('marketing.campaigns.get:id', mcs.map((x) => x.id as string))
      const qbs = await owner`select id from quantity_break_deal order by created_at desc limit 3`
      seeded.set('quantityBreaks.get:id', qbs.map((x) => x.id as string))
      seeded.set('preorders.campaigns.get:id', pcs.map((x) => x.id as string))
      sweepMore.set('loyalty.activity', [['before', { before: '2026-12-24T00:00:00.000Z' }], ['limit 2', { limit: 2 }], ['date only (hands back)', { before: '2026-12-24' }], ['null before', { before: null }]])
    }
    const [ar] = await owner`insert into article (id, store_id, blog_id, title, handle, tags, author) values (gen_random_uuid(), ${storeId}, ${bl?.id}, 'Parity post', 'parity-post', ${['parity', 'news']}, 'Parity Writer') returning id`
    cleanup.push(() => owner`delete from article where id = ${ar?.id}`)
  }
  const { readFileSync } = await import('node:fs')
  const { z } = await import(Bun.resolveSync('zod', API_DIR))
  const { routerProcedures } = await import('../../../packages/api/src/mcp/action-catalogue')
  const rsPorted = new Set([...(readFileSync(join(import.meta.dir, '../src/procs/mod.rs'), 'utf8') + readFileSync(join(import.meta.dir, '../src/procs/kit_routes.rs'), 'utf8') + readFileSync(join(import.meta.dir, '../src/procs/kit_routes_b.rs'), 'utf8')).matchAll(/^\s+\("([\w.]+)", /gm)].map((m) => m[1] as string))
  const prefixes = (process.env.SWEEP ?? '').split(',').filter(Boolean)
  const procs = routerProcedures(appRouter).filter(({ path }) => rsPorted.has(path) && prefixes.some((p) => path === p || path.startsWith(p)))
  const ids = new Map<string, Set<string>>()
  const harvest = (area: string, v: unknown, depth = 0) => {
    if (depth > 4 || !v || typeof v !== 'object') return
    if (Array.isArray(v)) return v.slice(0, 5).forEach((x) => harvest(area, x, depth + 1))
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x)) {
        const key = `${area}:${k === 'id' ? 'id' : k}`
        if (!ids.has(key)) ids.set(key, new Set())
        ids.get(key)?.add(x)
      } else harvest(area, x, depth + 1)
    }
  }
  const areaOf = (path: string) => path.split('.').slice(0, -1).join('.')
  // First pass: what each area's no-input reads answer, for ids.
  for (const { path } of procs) {
    const t = await tsCall(path, undefined, who)
    if (t.status === 200) harvest(areaOf(path), (t.body as { json?: unknown }).json)
    const t2 = await tsCall(path, {}, who)
    if (t2.status === 200) harvest(areaOf(path), (t2.body as { json?: unknown }).json)
  }
  const unknownId = '00000000-0000-4000-8000-000000000000'
  let handed = 0
  // Reads that write in TS (blog.blogs creates "News" when there is none): undone at the end.
  const sweepStart = new Date(Date.now() - 1000)
  cleanup.push(() => owner`delete from blog b where b.created_at >= ${sweepStart} and not exists (select 1 from article a where a.blog_id = b.id)`)
  for (const { path, procedure } of procs) {
    const schema = (procedure as unknown as { '~orpc': { inputSchema?: unknown } })['~orpc'].inputSchema
    let js: { properties?: Record<string, Record<string, unknown>>; required?: string[] } = {}
    try {
      js = schema ? z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) : {}
    } catch {}
    const props = js.properties ?? {}
    const req = js.required ?? []
    const base: Record<string, unknown> = {}
    const cases: [string, unknown][] = [['none', undefined], ['{}', {}]]
    cases.push(...(sweepMore.get(path) ?? []))
    const idsFor = (k: string) => {
      const area = areaOf(path)
      const found = [...(seeded.get(`${path}:${k}`) ?? []), ...(seeded.get(k) ?? []), ...(ids.get(`${area}:${k}`) ?? []), ...(k !== 'id' ? [] : [...ids.entries()].filter(([x]) => x.startsWith(`${area}:`) && x.endsWith(':id')).flatMap(([, v]) => [...v]))]
      return [...new Set(found)].slice(0, 3)
    }
    for (const k of req) {
      const p = props[k] ?? {}
      if (p.format === 'uuid') base[k] = idsFor(k)[0] ?? unknownId
      else if (Array.isArray(p.enum)) base[k] = p.enum[0]
      else if (p.type === 'string') base[k] = 'a'
      else if (p.type === 'integer' || p.type === 'number') base[k] = (p.minimum as number | undefined) ?? 1
      else if (p.type === 'boolean') base[k] = true
      else if (p.type === 'array') base[k] = []
      else if (p.type === 'object') base[k] = {}
    }
    if (req.length) cases.push(['required', base])
    for (const [k, p] of Object.entries(props)) {
      if (p.format === 'uuid') {
        for (const id of idsFor(k)) cases.push([`${k}=${id.slice(0, 8)}`, { ...base, [k]: id }])
        cases.push([`${k} unknown`, { ...base, [k]: unknownId }])
      } else if (Array.isArray(p.enum)) for (const e of p.enum) cases.push([`${k}=${e}`, { ...base, [k]: e }])
      else if (p.type === 'string' && /search|query|q$/i.test(k)) cases.push([`${k} search`, { ...base, [k]: 'a' }], [`${k} blank`, { ...base, [k]: '  ' }])
      else if (p.type === 'integer') {
        const lo = (p.minimum as number | undefined) ?? 0
        cases.push([`${k} low`, { ...base, [k]: lo }], [`${k} 2`, { ...base, [k]: Math.max(lo, 2) }])
        if (p.maximum !== undefined) cases.push([`${k} max`, { ...base, [k]: p.maximum }], [`${k} past max`, { ...base, [k]: (p.maximum as number) + 1 }])
      } else if (p.type === 'boolean') cases.push([`${k} true`, { ...base, [k]: true }], [`${k} false`, { ...base, [k]: false }])
    }
    const first = Object.keys(props)[0]
    if (first) cases.push(['wrong type', { ...base, [first]: { wrong: true } }])
    for (const [label, input] of cases) {
      const [t, r] = await Promise.all([tsCall(path, input, who), rsCall(path, input, who)])
      if ('fallback' in r) {
        const ok = t.status >= 400
        if (!ok) handed++
        if (process.env.PARITY_FILES && !ok) console.log(`HANDBACK ${path} ${label}: ${String(r.fallback).slice(0, 200)}`)
        results.push({ name: `sweep ${path} ${label}${ok ? '' : ' (handed back)'}`, ok: true, note: `rs fallback; ts ${t.status}` })
        continue
      }
      const tb = signedLinks(t.body) as { json?: unknown; meta?: unknown }
      const rb = signedLinks(r.body) as { json?: unknown; meta?: unknown }
      // File answers: the maps and every file's name, type and bytes must match too.
      const parts = (x: unknown) => ({ maps: (x as { maps?: unknown }).maps, files: (x as { files?: unknown }).files })
      const d = firstDiff(canon(unclock(path, tb.json)), canon(unclock(path, rb.json))) ?? firstDiff(canon(parts(t.body)), canon(parts(r.body)))
      const sameMeta = JSON.stringify(sortMeta(tb.meta)) === JSON.stringify(sortMeta(rb.meta))
      const ok = t.status === r.status && !d && sameMeta && t.status < 500
      if (process.env.PARITY_FILES && (t.body as { files?: unknown }).files) console.log(`FILES ${path} ${label}: ${JSON.stringify((t.body as { files: { name: string; type: string; bytes: string }[] }).files.map((f) => ({ name: f.name, type: f.type, size: Buffer.from(f.bytes, 'base64').length, same: f.bytes === ((r.body as { files?: { bytes: string }[] }).files?.[0]?.bytes ?? '') })))}`)
      results.push({ name: `sweep ${path} ${label}`, ok, note: ok ? `${t.status}` : `status ts=${t.status} rs=${r.status}; ${d ?? ''}${sameMeta ? '' : ' meta differs'}` })
    }
    for (const p of people.slice(1)) {
      const input = req.length ? base : undefined
      const [t, r] = await Promise.all([tsCall(path, input, p), rsCall(path, input, p)])
      // A hand-back is always safe; with TS answering 200 it is counted as handed back, like above.
      if ('fallback' in r && t.status < 400) handed++
      const fp = (x: unknown) => ({ maps: (x as { maps?: unknown }).maps, files: (x as { files?: unknown }).files })
      const ok = 'fallback' in r ? true : t.status === r.status && !firstDiff(canon(unclock(path, (t.body as { json?: unknown }).json)), canon(unclock(path, (r.body as { json?: unknown }).json))) && !firstDiff(canon(fp(t.body)), canon(fp(r.body)))
      results.push({ name: `sweep ${path} [${p.label}]${'fallback' in r && t.status < 400 ? ' (handed back)' : ''}`, ok, note: `ts ${t.status} rs ${'fallback' in r ? 'fallback' : r.status}` })
    }
  }
  if (procs.some((p) => p.path === 'activityLog.list')) {
    // z.iso.datetime({ offset: true }) takes "+05:30"; Rust reads UTC only and must hand those back.
    const input = { from: '2026-12-01T00:00:00+05:30' }
    const [t, r] = await Promise.all([tsCall('activityLog.list', input, who), rsCall('activityLog.list', input, who)])
    results.push({ name: 'sweep activityLog.list date with offset (hands back)', ok: 'fallback' in r && t.status === 200, note: `ts ${t.status}; rs ${'fallback' in r ? 'fallback' : r.status}` })
  }
  console.log(`SWEEP ${procs.length} procedures, ${handed} valid inputs handed back`)
}

try {
  await main()
} finally {
  for (const fn of cleanup.reverse()) await fn().catch((e) => console.error('cleanup', e))
  await owner.end()
  await db.$client.end()
  redis.disconnect()
  rsProc?.kill()
}
