/**
 * Write parity on two copies: every case runs the TS write on one copy of commerce_apirs and the
 * api-rs write on another (both made with CREATE DATABASE … TEMPLATE, same fixtures in each),
 * then compares the two answers and the rows of every table the writes touch, with new ids and
 * fresh timestamps masked. At the end every other table is fingerprinted on both copies (an
 * unexpected write shows up), and both copies are dropped: commerce_apirs is never written.
 *
 *   cd packages/api && API_RS_BIN=…/api-rs.exe bun ../../apps/api-rs/tools/write_parity.ts
 *
 * WRITE_ONLY=sync,handle,gstin,consent picks sections. A Rust fallback is replayed through TS on
 * the Rust copy (what the admin would do), so the copies stay comparable.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'

const API_DIR = join(import.meta.dir, '../../../packages/api')
const from = (spec: string) => import(Bun.resolveSync(spec, API_DIR))
const postgres = (await import(Bun.resolveSync('postgres', join(API_DIR, '../db')))).default

const BASE = process.env.WRITE_BASE ?? 'commerce_apirs'
const TS_DB = `${BASE}_wts`
const RS_DB = `${BASE}_wrs`
const PG = 'localhost:5432'
const ownerUrl = (db: string) => `postgres://postgres:postgres@${PG}/${db}`
const appUrl = (db: string) => `postgres://app:app@${PG}/${db}`

// Two fresh copies (the base must have no open connections).
const admin = postgres(ownerUrl('postgres'), { max: 1 })
for (const db of [TS_DB, RS_DB]) {
  await admin.unsafe(`drop database if exists "${db}"`)
  await admin.unsafe(`create database "${db}" template "${BASE}"`)
}

process.env.SETTINGS_SECRET ||= 'dev-only-settings-secret'
process.env.SETTINGS_SECRET_PREVIOUS ||= 'api-rs-parity-previous-key-0123456789'
process.env.DATABASE_URL = appUrl(TS_DB)
process.env.DATABASE_URL_OWNER = ownerUrl(TS_DB)
process.env.REDIS_URL ||= 'redis://127.0.0.1:6379'
const SECRET = process.env.AUTH_SECRET ?? 'api-rs-parity-secret-0123456789abcdef'
const RS = process.env.API_RS_WRITES ?? 'http://127.0.0.1:4641'

const { StandardRPCJsonSerializer } = await from('@orpc/client/standard')
const { call, ORPCError } = await from('@orpc/server')
;(await from('evlog')).initLogger({ enabled: false })
const { createMerchantAuth } = await import('../../../packages/auth/src/index')
const { createDb } = await import('../../../packages/db/src/client')
const { procedureAt } = await import('../../../packages/api/src/mcp/action-catalogue')
const { appRouter } = await import('../../../packages/api/src/routers/_app')

let rsProc: ReturnType<typeof Bun.spawn> | null = null
if (process.env.API_RS_BIN) {
  rsProc = Bun.spawn([process.env.API_RS_BIN], {
    env: { ...process.env, DATABASE_URL: appUrl(RS_DB), AUTH_SECRET: SECRET, PORT: new URL(RS).port || '4641' },
    stdout: 'ignore',
    stderr: 'inherit',
  })
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${RS}/healthz`).then((r) => r.ok).catch(() => false)) break
    await Bun.sleep(100)
  }
}

const tsDb = createDb(appUrl(TS_DB))
const rsDb = createDb(appUrl(RS_DB))
const oTs = postgres(ownerUrl(TS_DB), { max: 2 })
const oRs = postgres(ownerUrl(RS_DB), { max: 2 })
type Sql = typeof oTs
/** The same statement on both copies (fixtures). */
const both = async (f: (sql: Sql) => Promise<unknown>) => {
  await f(oTs)
  await f(oRs)
}
const auth = createMerchantAuth({ db: tsDb, baseURL: 'http://localhost:3200', secret: SECRET, sendOtp: async () => undefined })
const authRs = createMerchantAuth({ db: rsDb, baseURL: 'http://localhost:3200', secret: SECRET, sendOtp: async () => undefined })
const serializer = new StandardRPCJsonSerializer()
const ser = (value: unknown) => {
  const [json, meta] = serializer.serialize(value)
  return meta.length ? { json, meta } : { json }
}

const [st] = await oTs`select id, organization_id from store where slug = ${process.env.STORE_SLUG ?? 'waimers'}`
const storeId = st?.id as string
const [own] = await oTs`select user_id from member where organization_id = ${st?.organization_id} and role = 'owner' limit 1`
const token = randomBytes(24).toString('base64url')
await both((sql) => sql`insert into session (id, expires_at, token, user_id, active_organization_id)
  values (${'wparity_session'}, now() + interval '7 days' - interval '1 hour', ${token}, ${own?.user_id}, ${st?.organization_id})`)
const headers = new Headers({
  cookie: `better-auth.session_token=${encodeURIComponent(`${token}.${createHmac('sha256', SECRET).update(token).digest('base64')}`)}`,
  'user-agent': 'api-rs-parity/1.0',
  'x-forwarded-for': '203.0.113.7, 10.0.0.1',
})

async function tsCall(path: string, input: unknown, onRs = false) {
  const proc = procedureAt(appRouter, path)
  if (!proc) throw new Error(`no procedure ${path}`)
  try {
    const out = await call(proc, input, {
      context: {
        db: onRs ? rsDb : tsDb,
        auth: onRs ? authRs : auth,
        headers,
        visitors: { live: async () => 0, daily: async () => ({}) },
        notifications: { add: async () => undefined },
      },
      path: path.split('.'),
    } as never)
    return { status: 200, body: ser(out) as unknown }
  } catch (e) {
    if (e instanceof ORPCError) return { status: e.status, body: { json: JSON.parse(JSON.stringify(e.toJSON())) } as unknown }
    return { status: 500, body: { error: String(e) } as unknown }
  }
}

async function rsCall(path: string, input: unknown) {
  const res = await fetch(`${RS}/api/rpc/${path.replaceAll('.', '/')}`, {
    method: 'POST',
    headers: { ...Object.fromEntries(headers), 'content-type': 'application/json' },
    body: JSON.stringify(input === undefined ? {} : { json: input, meta: [] }),
  })
  const text = await res.text()
  if (res.headers.get('x-api-rs') === 'fallback') return { status: res.status, fallback: res.headers.get('x-api-rs-reason') ?? text }
  return { status: res.status, body: JSON.parse(text) as unknown }
}

// ---- comparing ----
const runStart = Date.now() - 2000
const ISO = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)$/
/** Fresh timestamps (written by this run) → `<new>`; keys sorted. */
const mask = (v: unknown): unknown => {
  if (typeof v === 'string' && ISO.test(v) && Date.parse(v.replace(' ', 'T')) >= runStart) return '<new>'
  if (Array.isArray(v)) return v.map(mask)
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v as object)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => [k, mask(x)]),
    )
  return v
}
/** Tables the writes touch: generated-id tables drop `id`; append-only ones only this run's rows. */
const WATCH: { table: string; newIds?: boolean; recent?: boolean }[] = [
  { table: 'product' },
  { table: 'customer' },
  { table: 'collection' },
  { table: 'navigation_menu' },
  { table: 'collection_product', newIds: true },
  { table: 'url_redirect', newIds: true },
  { table: 'outbox_event', newIds: true, recent: true },
  { table: 'store_activity', newIds: true, recent: true },
  { table: 'marketing_consent_event', newIds: true, recent: true },
  { table: 'privacy_audit_event', newIds: true, recent: true },
]
async function state(sql: Sql) {
  const out: Record<string, string[]> = {}
  for (const w of WATCH) {
    const rows = w.recent
      ? await sql.unsafe(`select row_to_json(t) as j from "${w.table}" t where created_at >= $1`, [new Date(runStart)])
      : await sql.unsafe(`select row_to_json(t) as j from "${w.table}" t`)
    out[w.table] = rows
      .map((r) => {
        const j = { ...(r.j as Record<string, unknown>) }
        if (w.newIds) delete j.id
        if (w.table === 'customer' && typeof j.phone === 'string' && j.phone.startsWith('v2.')) j.phone = '<cipher>'
        return JSON.stringify(mask(j))
      })
      .sort()
  }
  return out
}
function stateDiff(a: Record<string, string[]>, b: Record<string, string[]>): string | null {
  for (const t of Object.keys(a)) {
    const x = a[t] ?? []
    const y = b[t] ?? []
    if (JSON.stringify(x) === JSON.stringify(y)) continue
    const onlyTs = x.filter((r) => !y.includes(r))
    const onlyRs = y.filter((r) => !x.includes(r))
    const d = onlyTs[0] && onlyRs[0] ? firstDiff(JSON.parse(onlyTs[0]), JSON.parse(onlyRs[0])) : null
    return `${t}: ts ${x.length} rows, rs ${y.length}; ${d ?? `only ts ${onlyTs.slice(0, 2).join(' ').slice(0, 400)} | only rs ${onlyRs.slice(0, 2).join(' ').slice(0, 400)}`}`
  }
  return null
}
function firstDiff(a: unknown, b: unknown, at = ''): string | null {
  if (JSON.stringify(a) === JSON.stringify(b)) return null
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a as object), ...Object.keys(b as object)])) {
      const d = firstDiff((a as never)[k], (b as never)[k], `${at}.${k}`)
      if (d) return d
    }
  }
  return `${at || '(root)'}: ts=${JSON.stringify(a)?.slice(0, 200)} rs=${JSON.stringify(b)?.slice(0, 200)}`
}
const sortMeta = (b: unknown) => {
  const o = b as { meta?: unknown[] } | null
  return o && Array.isArray(o.meta) ? { ...o, meta: o.meta.map((m) => JSON.stringify(m)).sort() } : b
}

const results: { name: string; ok: boolean; note: string }[] = []
/**
 * One write on both copies. `expect`: 'port' (Rust answers), 'fallback' (Rust hands back and
 * writes nothing; TS then runs on the Rust copy too).
 */
async function write(name: string, path: string, input: unknown, expect: 'port' | 'fallback' = 'port') {
  const t = await tsCall(path, input)
  const r = await rsCall(path, input)
  let label = name
  if ('fallback' in r) {
    label = `${name} (falls back)`
    // Nothing may be written before a fallback: the Rust copy still equals the state before.
    const replay = await tsCall(path, input, true)
    const sa = await state(oTs)
    const sb = await state(oRs)
    const d = stateDiff(sa, sb)
    results.push({
      name: label,
      // A TS crash (500) carries the failed SQL and its parameters (a fresh timestamp): status only.
      ok: expect === 'fallback' && !d && (t.status === 500 ? replay.status === 500 : JSON.stringify(mask(t.body)) === JSON.stringify(mask(replay.body))),
      note: `rust: ${r.fallback}; ${d ?? 'rows same after TS replay'}; ts ${JSON.stringify(t.body).slice(0, 200)} replay ${JSON.stringify(replay.body).slice(0, 200)}`,
    })
    return
  }
  const sa = await state(oTs)
  const sb = await state(oRs)
  const d = stateDiff(sa, sb)
  const ad = t.status === r.status ? firstDiff(sortMeta(mask(t.body)), sortMeta(mask(r.body))) : `status ts ${t.status} rs ${r.status}: ${JSON.stringify(t.body).slice(0, 200)} | ${JSON.stringify(r.body).slice(0, 200)}`
  results.push({
    name: label,
    ok: expect === 'port' && !d && !ad,
    note: expect === 'fallback' ? 'expected a fallback' : (ad ?? d ?? ''),
  })
}

// ---- fixtures and cases ----
const fixtureIds: Record<string, string> = {}
/** The same id in both copies for a fixture row. */
function randomUUIDFor(key: string) {
  fixtureIds[key] ??= randomUUID()
  return fixtureIds[key] as string
}
const products = await oTs`select id, title, handle, vendor, product_type from product where status = 'active' order by created_at, id`
const P = (n: number) => products[n % products.length] as { id: string; title: string; handle: string; vendor: string | null; product_type: string | null }
const only = (process.env.WRITE_ONLY ?? '').split(',').filter(Boolean)
const want = (k: string) => only.length === 0 || only.includes(k)

if (want('sync')) {
  // Automatic collections reading every field and operator (the copy has five simple ones).
  const rules: [string, unknown][] = [
    ['all-ops-1', { match: 'any', conditions: [{ field: 'title', op: 'starts_with', value: ' Wooting' }, { field: 'vendor', op: 'neq', value: 'Pulsar' }] }],
    ['all-ops-2', { match: 'all', conditions: [{ field: 'price', op: 'gt', value: '₹1,999' }, { field: 'price', op: 'lt', value: '20000.5' }] }],
    ['all-ops-3', { match: 'all', conditions: [{ field: 'compare_at', op: 'gt', value: '0' }, { field: 'stock', op: 'gt', value: '0' }] }],
    ['all-ops-4', { match: 'any', conditions: [{ field: 'weight', op: 'lt', value: '500g' }, { field: 'stock', op: 'eq', value: '0' }] }],
    ['all-ops-5', { match: 'all', conditions: [{ field: 'variant_title', op: 'contains', value: 'black' }, { field: 'variant_title', op: 'neq', value: 'white' }] }],
    ['all-ops-6', { match: 'all', conditions: [{ field: 'tag', op: 'eq', value: 'NEW' }, { field: 'tag', op: 'neq', value: '' }] }],
    ['all-ops-7', { match: 'all', conditions: [{ field: 'type', op: 'eq', value: '' }, { field: 'title', op: 'neq', value: '  ' }] }],
    ['all-ops-8', { match: 'all', conditions: [] }],
    ['all-ops-9', { match: 'all', conditions: [{ field: 'price', op: 'eq', value: '1.2.3' }, { field: 'colour', op: 'eq', value: 'red' }] }],
    ['all-ops-10', { match: 'any', conditions: [{ field: 'type', op: 'contains', value: 'PARITY' }, { field: 'vendor', op: 'eq', value: 'parity vendor' }, { field: 'title', op: 'contains', value: 'parity renamed' }] }],
    ['all-ops-11', { match: 'all', conditions: [{ field: 'price', op: 'gt', value: 'abc' }, { field: 'weight', op: 'gt', value: ' ' }] }],
  ]
  for (const [handle, r] of rules)
    await both((sql) => sql`insert into collection (id, store_id, handle, title, kind, rules)
      values (${randomUUIDFor(handle)}, ${storeId}, ${handle}, ${handle}, 'automatic', ${sql.json(r as never)})`)
  const p = P(3)
  await write('sync: new title', 'products.update', { id: p.id, title: 'Parity renamed thing' })
  await write('sync: vendor joins a collection', 'products.update', { id: p.id, vendor: 'Parity Vendor' })
  await write('sync: type to null', 'products.update', { id: p.id, productType: null })
  await write('sync: type set', 'products.update', { id: p.id, productType: 'Parity pad' })
  await write('sync: same title again', 'products.update', { id: p.id, title: 'Parity renamed thing' })
  await write('sync: title back', 'products.update', { id: p.id, title: p.title, vendor: p.vendor, productType: p.product_type })
  await write('sync: status only (no re-sync)', 'products.update', { id: P(5).id, status: 'active' })
  await write('sync: product not found', 'products.update', { id: '01a291d0-7db4-7741-8351-91fff6736828', title: 'Nobody' })
  // A rule set TS cannot read (JSON null): TS throws; Rust hands back before writing.
  await both((sql) => sql`insert into collection (id, store_id, handle, title, kind, rules)
    values (${randomUUIDFor('broken')}, ${storeId}, 'broken-rules', 'Broken', 'automatic', 'null'::jsonb)`)
  await write('sync: unreadable rules', 'products.update', { id: p.id, title: 'Parity again' }, 'fallback')
  await both((sql) => sql`delete from collection where handle = 'broken-rules'`)
}

if (want('handle')) {
  const p = P(7)
  const other = P(8)
  const old = p.handle
  await both(async (sql) => {
    await sql`update product set handle = ${'Parity-Mixed_Case.1'} where id = ${p.id}`
    await sql`insert into url_redirect (id, store_id, path, target, source) values
      (${randomUUIDFor('r1')}, ${storeId}, '/old-landing', '/Products/Parity-Mixed_Case.1', 'manual'),
      (${randomUUIDFor('r2')}, ${storeId}, '/products/parity-new-handle', '/somewhere', 'manual'),
      (${randomUUIDFor('r3')}, ${storeId}, '/elsewhere', '/collections/all', 'manual')`
    await sql`insert into navigation_menu (id, store_id, title, handle, items) values
      (${randomUUIDFor('m1')}, ${storeId}, 'Parity menu', 'parity-menu', ${sql.json([
        { id: 'a', type: 'product', value: 'Parity-Mixed_Case.1', title: 'P', children: [{ id: 'b', type: 'product', value: 'Parity-Mixed_Case.1', title: 'Q' }, { id: 'c', type: 'page', value: 'Parity-Mixed_Case.1' }] },
        { id: 'd', type: 'collection', value: 'Parity-Mixed_Case.1', children: [] },
      ] as never)}),
      (${randomUUIDFor('m2')}, ${storeId}, 'Parity menu 2', 'parity-menu-2', ${sql.json([{ id: 'e', type: 'link', value: '/x' }] as never)})`
  })
  await write('handle: change (redirect, menus, drop live-path redirect)', 'products.update', { id: p.id, handle: 'parity-new-handle' })
  await write('handle: change again (old path gets a redirect, chains follow)', 'products.update', { id: p.id, handle: 'parity-third' })
  await write('handle: back to an earlier one (existing redirect updated)', 'products.update', { id: p.id, handle: 'parity-new-handle' })
  await write('handle: same handle', 'products.update', { id: p.id, handle: 'parity-new-handle', title: 'Parity handle product' })
  await write('handle: taken by another product', 'products.update', { id: p.id, handle: other.handle }, 'fallback')
  await write('handle: bad shape (zod)', 'products.update', { id: p.id, handle: 'Bad Handle' }, 'fallback')
  await both((sql) => sql`update product set handle = ${'t%C3%A9-parity'} where id = ${p.id}`)
  await write('handle: old handle with escapes', 'products.update', { id: p.id, handle: 'parity-fourth' }, 'fallback')
  await both((sql) => sql`update product set handle = ${old} where id = ${p.id}`)
}

const customers = await oTs`select id from customer where anonymised_at is null order by created_at, id limit 4`
const C = (n: number) => (customers[n] as { id: string }).id

if (want('gstin')) {
  const id = C(0)
  await write('gstin: blank clears', 'customers.update', { id, gstin: '   ' })
  await write('gstin: null clears', 'customers.update', { id, gstin: null })
  await write('gstin: shape', 'customers.update', { id, gstin: 'ABC123' })
  await write('gstin: state', 'customers.update', { id, gstin: '25AAAAA0000A1Z5' })
  await write('gstin: checksum', 'customers.update', { id, gstin: '27AAAAA0000A1Z0' })
  const ok = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => `27AAAAA0000A1Z${c}`)
  const { validateGstin } = await import('../../../packages/core/src/tax/gstin')
  const valid = ok.find((g) => validateGstin(g).ok) as string
  await write('gstin: valid, lower case with spaces', 'customers.update', { id, gstin: `  ${valid.toLowerCase()} `, businessName: 'Parity Traders' })
  await write('gstin: valid with a name change', 'customers.update', { id, gstin: valid, name: 'Parity GST' })
  await write('gstin: too long (zod)', 'customers.update', { id, gstin: 'X'.repeat(21) }, 'fallback')
}

if (want('consent')) {
  const [a, b, c] = [C(1), C(2), C(3)]
  await both((sql) => sql`update customer set accepts_marketing = false, unsubscribed_at = null where id = ${a}`)
  await both((sql) => sql`update customer set accepts_marketing = true, unsubscribed_at = ${new Date(runStart - 3 * 86_400_000)} where id = ${b}`)
  await write('consent: grant', 'customers.update', { id: a, acceptsMarketing: true })
  await write('consent: grant again (nothing new)', 'customers.update', { id: a, acceptsMarketing: true })
  await write('consent: withdraw with a note', 'customers.update', { id: a, acceptsMarketing: false, note: 'parity note' })
  await write('consent: withdraw again', 'customers.update', { id: a, acceptsMarketing: false })
  await write('consent: yes over an old unsubscribe', 'customers.update', { id: b, acceptsMarketing: true })
  await write('consent: with tags and gstin', 'customers.update', { id: c, acceptsMarketing: true, tags: ['parity-consent'], gstin: '' })
  await both((sql) => sql`update customer set anonymised_at = ${new Date(runStart - 86_400_000)} where id = ${c}`)
  await write('consent: erased customer', 'customers.update', { id: c, acceptsMarketing: false })
  await write('consent: customer not found', 'customers.update', { id: '01a291d0-7db4-7741-8351-91fff6736828', acceptsMarketing: true })
  await write('consent: not a boolean (zod)', 'customers.update', { id: a, acceptsMarketing: 'yes' }, 'fallback')
}

// Every other table, fingerprinted on both copies.
const SKIP = new Set([...WATCH.map((w) => w.table), 'session', 'verification', 'rate_limit'])
const tables = await oTs`select tablename from pg_tables where schemaname = 'public' order by tablename`
for (const { tablename } of tables) {
  if (SKIP.has(tablename as string)) continue
  const q = `select count(*)::int n, md5(coalesce(string_agg(t::text, '|' order by t::text), '')) h from "${tablename}" t`
  const [x] = await oTs.unsafe(q)
  const [y] = await oRs.unsafe(q)
  if (x?.n !== y?.n || x?.h !== y?.h) results.push({ name: `other table ${tablename}`, ok: false, note: `ts ${x?.n} rows, rs ${y?.n}` })
}
results.push({ name: 'other tables the same', ok: !results.some((r) => r.name.startsWith('other table ')), note: '' })

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  ${r.ok ? '' : r.note}`)
const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed}/${results.length} match`)

await Promise.all([oTs.end(), oRs.end(), tsDb.$client?.end?.(), rsDb.$client?.end?.()].filter(Boolean))
rsProc?.kill()
await rsProc?.exited
if (!process.env.WRITE_KEEP) {
  for (const db of [TS_DB, RS_DB]) {
    await admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${db}' and pid <> pg_backend_pid()`)
    await admin.unsafe(`drop database if exists "${db}"`)
  }
}
await admin.end()
process.exit(failed ? 1 : 0)
