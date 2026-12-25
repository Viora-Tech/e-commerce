/**
 * Write parity, group A (settings, content, SEO), with a FULL database diff per case.
 *
 * Two copies of commerce_apirs (CREATE DATABASE … TEMPLATE), the same fixtures in both. Each case
 * runs the TS procedure on one copy and api-rs on the other, then:
 *   - the two answers are compared (new ids and fresh timestamps masked),
 *   - every public table is hashed on both copies; any table whose hash moved on either copy in
 *     this case is pulled in full from both and compared row by row (masked), so a write must
 *     leave exactly the rows TS leaves: activity log, outbox events and every other table.
 * A Rust hand-back (501 fallback) is replayed through TS on the Rust copy (what the admin does)
 * and must have written nothing. commerce_apirs itself is never written; both copies are dropped.
 *
 *   cd packages/api && API_RS_BIN=…/api-rs.exe bun --no-env-file ../../apps/api-rs/tools/parity_writes.ts
 *
 * PW_ONLY=blog,pages,redirects,menus,policies,messages,preorder,accent picks sections.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'

const API_DIR = join(import.meta.dir, '../../../packages/api')
const from = (spec: string) => import(Bun.resolveSync(spec, API_DIR))
const postgres = (await import(Bun.resolveSync('postgres', join(API_DIR, '../db')))).default

const BASE = process.env.WRITE_BASE ?? 'commerce_apirs'
const TS_DB = `${BASE}_pwts`
const RS_DB = `${BASE}_pwrs`
const PG = 'localhost:5432'
const ownerUrl = (db: string) => `postgres://postgres:postgres@${PG}/${db}`
const appUrl = (db: string) => `postgres://app:app@${PG}/${db}`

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
const RS = process.env.API_RS_WRITES ?? 'http://127.0.0.1:4642'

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
    env: { ...process.env, DATABASE_URL: appUrl(RS_DB), AUTH_SECRET: SECRET, PORT: new URL(RS).port || '4642', POOL: '4' },
    stdout: 'ignore',
    stderr: 'inherit',
  })
  for (let i = 0; i < 80; i++) {
    if (await fetch(`${RS}/healthz`).then((r) => r.ok).catch(() => false)) break
    await Bun.sleep(100)
  }
}

const tsDb = createDb(appUrl(TS_DB))
const rsDb = createDb(appUrl(RS_DB))
const oTs = postgres(ownerUrl(TS_DB), { max: 2 })
const oRs = postgres(ownerUrl(RS_DB), { max: 2 })
type Sql = typeof oTs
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
  values (${'pwparity_session'}, now() + interval '7 days' - interval '1 hour', ${token}, ${own?.user_id}, ${st?.organization_id})`)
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

// ---- masking and the full-database diff ----
const runStart = Date.now() - 2000
const ISO = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)$/
const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const newId = (s: string) => UUID7.test(s) && Number.parseInt(s.replaceAll('-', '').slice(0, 12), 16) >= runStart
const mask = (v: unknown): unknown => {
  if (typeof v === 'string') {
    if (newId(v)) return '<newid>'
    if (ISO.test(v) && Date.parse(v.replace(' ', 'T')) >= runStart) return '<new>'
    // A new id inside text (activity resource ids are plain; summaries are not).
    return v.replace(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, (m) => (newId(m) ? '<newid>' : m))
  }
  if (Array.isArray(v)) return v.map(mask)
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v as object)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => [k, mask(x)]),
    )
  return v
}
const SKIP = new Set(['session', 'verification', 'rate_limit'])
const tables = ((await oTs`select tablename from pg_tables where schemaname = 'public' order by tablename`) as { tablename: string }[])
  .map((t) => t.tablename)
  .filter((t) => !SKIP.has(t))
const hashSql = tables
  .map((t) => `select '${t}' as t, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as h from "${t}" x`)
  .join(' union all ')
async function hashes(sql: Sql): Promise<Map<string, string>> {
  const rows = (await sql.unsafe(hashSql)) as { t: string; h: string }[]
  return new Map(rows.map((r) => [r.t, r.h]))
}
async function rowsOf(sql: Sql, t: string): Promise<string[]> {
  const rows = await sql.unsafe(`select row_to_json(x) as j from "${t}" x`)
  return rows.map((r) => JSON.stringify(mask(r.j))).sort()
}
let lastTs = await hashes(oTs)
let lastRs = await hashes(oRs)
/** Tables moved on either copy since the last case, compared row by row; null when the same. */
async function dbDiff(): Promise<{ diff: string | null; touched: string[] }> {
  const ht = await hashes(oTs)
  const hr = await hashes(oRs)
  const touched = tables.filter((t) => ht.get(t) !== lastTs.get(t) || hr.get(t) !== lastRs.get(t))
  lastTs = ht
  lastRs = hr
  for (const t of touched) {
    const x = await rowsOf(oTs, t)
    const y = await rowsOf(oRs, t)
    if (JSON.stringify(x) === JSON.stringify(y)) continue
    const onlyTs = x.filter((r) => !y.includes(r))
    const onlyRs = y.filter((r) => !x.includes(r))
    const d = onlyTs[0] && onlyRs[0] ? firstDiff(JSON.parse(onlyTs[0]), JSON.parse(onlyRs[0])) : null
    return {
      diff: `${t}: ts ${x.length} rows, rs ${y.length}; ${d ?? `only ts ${onlyTs.slice(0, 2).join(' ').slice(0, 400)} | only rs ${onlyRs.slice(0, 2).join(' ').slice(0, 400)}`}`,
      touched,
    }
  }
  return { diff: null, touched }
}
function firstDiff(a: unknown, b: unknown, at = ''): string | null {
  if (JSON.stringify(a) === JSON.stringify(b)) return null
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a as object), ...Object.keys(b as object)])) {
      const d = firstDiff((a as never)[k], (b as never)[k], `${at}.${k}`)
      if (d) return d
    }
  }
  return `${at || '(root)'}: ts=${JSON.stringify(a)?.slice(0, 240)} rs=${JSON.stringify(b)?.slice(0, 240)}`
}
const sortMeta = (b: unknown) => {
  const o = b as { meta?: unknown[] } | null
  return o && Array.isArray(o.meta) ? { ...o, meta: o.meta.map((m) => JSON.stringify(m)).sort() } : b
}

type Result = { name: string; path: string; ok: boolean; answer: boolean; db: boolean; kind: 'port' | 'fallback'; note: string; touched: string[] }
const results: Result[] = []
async function write(name: string, path: string, input: unknown, expect: 'port' | 'fallback' = 'port') {
  const t = await tsCall(path, input)
  const r = await rsCall(path, input)
  if ('fallback' in r) {
    const replay = await tsCall(path, input, true)
    const { diff, touched } = await dbDiff()
    const answer = t.status === 500 ? replay.status === 500 : JSON.stringify(mask(t.body)) === JSON.stringify(mask(replay.body))
    results.push({
      name: `${name} (falls back)`, path, kind: 'fallback', answer, db: !diff, touched,
      ok: expect === 'fallback' && answer && !diff,
      note: `rust: ${r.fallback}; ${diff ?? 'rows same after TS replay'}; ts ${JSON.stringify(t.body).slice(0, 200)}`,
    })
    return
  }
  const { diff, touched } = await dbDiff()
  const ad = t.status === r.status ? firstDiff(sortMeta(mask(t.body)), sortMeta(mask(r.body))) : `status ts ${t.status} rs ${r.status}: ${JSON.stringify(t.body).slice(0, 300)} | ${JSON.stringify(r.body).slice(0, 300)}`
  results.push({
    name, path, kind: 'port', answer: !ad, db: !diff, touched,
    ok: expect === 'port' && !diff && !ad && t.status < 500,
    note: expect === 'fallback' ? `expected a fallback; ${ad ?? ''} ${diff ?? ''}` : `${ad ?? ''} ${diff ?? ''}`.trim(),
  })
}

// ---- fixtures (same ids on both copies) ----
const ids: Record<string, string> = {}
const fid = (k: string) => (ids[k] ??= randomUUID())
const only = (process.env.PW_ONLY ?? '').split(',').filter(Boolean)
const want = (k: string) => only.length === 0 || only.includes(k)
const NOPE = '01a291d0-7db4-7741-8351-91fff6736828'
const past = new Date(runStart - 5 * 86_400_000)
const future = new Date(runStart + 5 * 86_400_000)

await both(async (sql) => {
  await sql`insert into blog (id, store_id, title, handle, created_at) values
    (${fid('B1')}, ${storeId}, 'News', 'news', ${past}), (${fid('B2')}, ${storeId}, 'Parity guides', 'parity-guides', ${past})`
  await sql`insert into article (id, store_id, blog_id, title, handle, status, published_at, created_at, updated_at) values
    (${fid('A1')}, ${storeId}, ${fid('B1')}, 'First', 'first', 'published', ${past}, ${past}, ${past}),
    (${fid('A2')}, ${storeId}, ${fid('B1')}, 'Second', 'second', 'draft', null, ${past}, ${past}),
    (${fid('A3')}, ${storeId}, ${fid('B1')}, 'Third', 'third', 'scheduled', ${future}, ${past}, ${past})`
  await sql`insert into page (id, store_id, handle, title, data, published_at, created_at, updated_at) values
    (${fid('P1')}, ${storeId}, 'parity-faq', 'FAQ', ${sql.json({ root: { props: {} }, content: [], zones: {} } as never)}, ${past}, ${past}, ${past})`
  await sql`insert into navigation_menu (id, store_id, title, handle, items) values
    (${fid('M1')}, ${storeId}, 'Parity pages', 'parity-pages', ${sql.json([{ id: 'a', title: 'FAQ', type: 'page', value: 'parity-faq', children: [{ id: 'b', title: 'FAQ again', type: 'page', value: 'parity-faq' }] }, { id: 'c', title: 'P', type: 'product', value: 'parity-faq' }] as never)})`
  await sql`insert into url_redirect (id, store_id, path, target, source, created_at, updated_at) values
    (${fid('R1')}, ${storeId}, '/parity-a', '/parity-b', 'manual', ${past}, ${past}),
    (${fid('R2')}, ${storeId}, '/parity-b', '/parity-c', 'manual', ${past}, ${past}),
    (${fid('R3')}, ${storeId}, '/old-faq', '/pages/parity-faq', 'manual', ${past}, ${past})`
})
lastTs = await hashes(oTs)
lastRs = await hashes(oRs)

if (want('blog')) {
  await write('createBlog: title only', 'blog.createBlog', { title: 'Parity News' })
  await write('createBlog: same title (handle -2)', 'blog.createBlog', { title: 'Parity News' })
  await write('createBlog: every field', 'blog.createBlog', { title: ' Tips ', handle: 'news', commentPolicy: 'open', templateSuffix: 'alt', seoTitle: ' SEO ', seoDescription: '' })
  await write('createBlog: punctuation title', 'blog.createBlog', { title: '--Hello,  World!!--' })
  await write('createBlog: blank title (zod)', 'blog.createBlog', { title: '   ' }, 'fallback')
  await write('createBlog: non-ASCII title', 'blog.createBlog', { title: 'Café news' }, 'fallback')
  await write('createBlog: bad handle (zod)', 'blog.createBlog', { title: 'X', handle: 'Bad Handle' }, 'fallback')
  await write('updateBlog: title', 'blog.updateBlog', { id: fid('B2'), write: { title: 'Guides renamed' } })
  await write('updateBlog: taken handle gets -2', 'blog.updateBlog', { id: fid('B2'), write: { title: 'Guides', handle: 'news', commentPolicy: 'moderated', templateSuffix: 'x', seoTitle: 't' } })
  await write('updateBlog: blank template clears', 'blog.updateBlog', { id: fid('B2'), write: { title: 'Guides', templateSuffix: '' } })
  await write('updateBlog: unknown id', 'blog.updateBlog', { id: NOPE, write: { title: 'Nobody' } })
  await write('updateBlog: not a uuid', 'blog.updateBlog', { id: 'x', write: { title: 'Nobody' } }, 'fallback')
  const [m] = await oTs`select id from media order by created_at limit 1`
  await write('create: draft', 'blog.create', { blogId: fid('B1'), title: 'Hello World', status: 'draft' })
  await write('create: published, tags, author, body', 'blog.create', { blogId: fid('B1'), title: 'Hello World', status: 'published', tags: [' a  b ', 'A B', 'x'], author: ' Me ', excerpt: '  ', body: { root: { children: [], type: 'root' } }, seoTitle: 's', imageAlt: ' alt ' })
  await write('create: string body + picture', 'blog.create', { blogId: fid('B2'), title: 'Pictured', status: 'draft', body: 'plain text', imageMediaId: m?.id, templateSuffix: '' })
  await write('create: scheduled without a date', 'blog.create', { blogId: fid('B1'), title: 'Later', status: 'scheduled' })
  await write('create: unknown blog', 'blog.create', { blogId: NOPE, title: 'Lost', status: 'draft' })
  await write('create: with a date', 'blog.create', { blogId: fid('B1'), title: 'Dated', status: 'published', publishedAt: '2026-01-01T00:00:00Z' }, 'fallback')
  await write('create: unknown picture', 'blog.create', { blogId: fid('B1'), title: 'Pic', status: 'draft', imageMediaId: NOPE }, 'fallback')
  await write('update: draft to published', 'blog.update', { id: fid('A2'), write: { blogId: fid('B1'), title: 'Second, live', status: 'published', tags: ['t'] } })
  await write('update: move to another blog', 'blog.update', { id: fid('A1'), write: { blogId: fid('B2'), title: 'Moved', status: 'draft' } })
  await write('update: taken handle', 'blog.update', { id: fid('A3'), write: { blogId: fid('B1'), title: 'Third', handle: 'hello-world', status: 'draft', templateSuffix: 'alt' } })
  await write('update: unknown post', 'blog.update', { id: NOPE, write: { blogId: fid('B1'), title: 'Ghost', status: 'draft' } })
  await write('update: unknown blog', 'blog.update', { id: fid('A3'), write: { blogId: NOPE, title: 'Ghost', status: 'draft' } })
  await write('publish: three posts', 'blog.publish', { ids: [fid('A1'), fid('A2'), fid('A3')] })
  await write('unpublish: one post', 'blog.unpublish', { ids: [fid('A2')] })
  await write('publish: unknown id', 'blog.publish', { ids: [NOPE] })
  await write('publish: empty list (zod)', 'blog.publish', { ids: [] }, 'fallback')
  await write('publish: not uuids', 'blog.publish', { ids: ['x'] }, 'fallback')
}

if (want('pages')) {
  await write('pages.create', 'pages.create', { handle: 'parity-about', title: ' About us ' })
  await write('pages.create: blank template', 'pages.create', { handle: 'parity-contact', title: 'Contact', templateSuffix: '' })
  await write('pages.create: taken handle', 'pages.create', { handle: 'parity-about', title: 'Again' }, 'fallback')
  await write('pages.create: bad handle (zod)', 'pages.create', { handle: 'Bad Handle', title: 'X' }, 'fallback')
  await write('pages.update: title + visible', 'pages.update', { id: fid('P1'), title: 'FAQ 2', visible: true })
  await write('pages.update: new handle (redirect, menus)', 'pages.update', { id: fid('P1'), handle: 'parity-faq-2' })
  await write('pages.update: hide, clear', 'pages.update', { id: fid('P1'), visible: false, body: null, seoTitle: null, seoDescription: ' d ' })
  await write('pages.update: show again, body, template', 'pages.update', { id: fid('P1'), visible: true, body: { root: { children: [] } }, templateSuffix: '' })
  await write('pages.update: back to the first handle', 'pages.update', { id: fid('P1'), handle: 'parity-faq' })
  await write('pages.update: taken handle', 'pages.update', { id: fid('P1'), handle: 'parity-about' }, 'fallback')
  await write('pages.update: unknown page', 'pages.update', { id: NOPE, title: 'Nobody' })
}

if (want('redirects')) {
  await write('redirects.save: new (normalised)', 'redirects.save', { path: ' /Old-Thing//x/?utm=1 ', target: 'products/new-thing' })
  await write('redirects.save: same path again', 'redirects.save', { path: '/old-thing/x', target: '/y' })
  await write('redirects.save: loop', 'redirects.save', { path: '/parity-c', target: '/parity-a' })
  await write('redirects.save: home page', 'redirects.save', { path: '/', target: '/x' })
  await write('redirects.save: reserved + spaces', 'redirects.save', { path: '/api/x', target: '/x y' })
  await write('redirects.save: to itself', 'redirects.save', { path: '/self', target: '/SELF/' })
  await write('redirects.save: edit by id', 'redirects.save', { id: fid('R2'), path: '/parity-b2', target: '/collections/all' })
  await write('redirects.save: absolute from', 'redirects.save', { path: 'https://x.com/a', target: '/b' }, 'fallback')
  await write('redirects.save: absolute target', 'redirects.save', { path: '/q', target: 'https://example.com/a' }, 'fallback')
  await write('redirects.save: blank path (zod msg)', 'redirects.save', { path: '  ', target: '/x' }, 'fallback')
  await write('redirects.save: escapes', 'redirects.save', { path: '/caf%C3%A9', target: '/x' }, 'fallback')
  await write('redirects.save: unknown id', 'redirects.save', { id: NOPE, path: '/nobody', target: '/x' }, 'fallback')
  const broken = (await oTs`select id from broken_link where dismissed_at is null order by id limit 2`).map((r) => r.id as string)
  await write('dismissBrokenLinks: two', 'redirects.dismissBrokenLinks', { ids: broken })
  await write('dismissBrokenLinks: unknown', 'redirects.dismissBrokenLinks', { ids: [NOPE] })
}

if (want('menus')) {
  await write('navigation.updateSettings', 'navigation.updateSettings', { main: ' main-menu ', footer: ['footer-shop', ' parity-pages '] })
  await write('navigation.updateSettings: defaults', 'navigation.updateSettings', {})
  await write('navigation.updateSettings: blank main (zod)', 'navigation.updateSettings', { main: ' ' }, 'fallback')
  await write('navigation.updateSettings: 9 footers (zod)', 'navigation.updateSettings', { footer: Array.from({ length: 9 }, (_, n) => `f${n}`) }, 'fallback')
}

if (want('policies')) {
  await write('policies.saveSettings', 'policies.saveSettings', { legalName: ' Parity Pvt Ltd ', grievanceOfficer: { name: 'A', email: 'a@example.com' } })
  await write('policies.saveSettings: empty', 'policies.saveSettings', {})
  const gap = { root: { children: [{ type: 'paragraph', children: [{ text: 'Write to [email address] or [store name]' }] }] } }
  await write('policies.save: live with gaps', 'policies.save', { type: 'refund-policy', title: '', body: gap, published: true })
  await write('policies.save: hidden with gaps (creates)', 'policies.save', { type: 'refund-policy', title: '', body: gap, published: false })
  await write('policies.save: live, filled', 'policies.save', { type: 'refund-policy', title: ' Returns ', body: { root: { children: [] } }, published: true })
  await write('policies.save: live again (date kept)', 'policies.save', { type: 'refund-policy', title: 'Returns', body: null, published: true })
  await write('policies.save: hide', 'policies.save', { type: 'refund-policy', title: 'Returns', body: null, published: false })
  await write('policies.save: unknown type (zod)', 'policies.save', { type: 'bogus', title: '', body: null, published: false }, 'fallback')
}

if (want('messages')) {
  await write('setMessage: off (no blob yet)', 'notifications.setMessage', { id: 'order_shipped', on: false })
  await write('setMessage: off again', 'notifications.setMessage', { id: 'order_shipped', on: false })
  await write('setMessage: another off', 'notifications.setMessage', { id: 'delivered', on: false })
  await write('setMessage: back on', 'notifications.setMessage', { id: 'order_shipped', on: true })
  await write('setMessage: not switchable', 'notifications.setMessage', { id: 'payment_reminder', on: false })
  await both((sql) => sql`update store set notifications = ${sql.json({ enabled: ['email'], providers: { x: { a: 1 } }, off: ['bogus'] } as never)} where id = ${storeId}`)
  lastTs = await hashes(oTs)
  lastRs = await hashes(oRs)
  await write('setMessage: over a saved blob', 'notifications.setMessage', { id: 'order_placed', on: false })
  await write('setMessage: unknown id (zod)', 'notifications.setMessage', { id: 'nope', on: false }, 'fallback')
}

if (want('preorder')) {
  await write('updatePreorderNote', 'store.updatePreorderNote', { note: ' Ships in two weeks ' })
  await write('updatePreorder (note kept)', 'store.updatePreorder', { reminderDays: [6, 3], unpaidAction: 'cancel_keep', payWithinDays: 5, autoRequestDaysBeforeShip: 7, note: 'ignored' })
  await write('updatePreorder: defaults', 'store.updatePreorder', {})
  await write('updatePreorder: same day twice', 'store.updatePreorder', { reminderDays: [4, 4] })
  await write('updatePreorder: three days (zod)', 'store.updatePreorder', { reminderDays: [6, 3, 3] }, 'fallback')
  await write('updatePreorderNote: blank clears', 'store.updatePreorderNote', { note: '' })
  await write('updatePreorderNote: null', 'store.updatePreorderNote', { note: null })
  await write('updatePreorder: bad days (zod)', 'store.updatePreorder', { payWithinDays: 0 }, 'fallback')
}

if (want('accent')) {
  await write('appearance.setMine', 'appearance.setMine', { accent: ' #ABC ' })
  await write('appearance.setStoreDefault', 'appearance.setStoreDefault', { accent: '2563EB' })
  await write('appearance.setMine: clear', 'appearance.setMine', { accent: null })
  await write('appearance.setMine: not a colour (zod)', 'appearance.setMine', { accent: 'zzz' }, 'fallback')
  await write('appearance.setStoreDefault: clear', 'appearance.setStoreDefault', { accent: null })
}

// A last fingerprint of every table on both copies (anything the per-case diff could miss).
const ft = await hashes(oTs)
const fr = await hashes(oRs)
const lasting: string[] = []
for (const t of tables) {
  if (ft.get(t) === fr.get(t)) continue
  if (JSON.stringify(await rowsOf(oTs, t)) !== JSON.stringify(await rowsOf(oRs, t))) lasting.push(t)
}
results.push({ name: 'every table the same at the end (masked)', path: '-', kind: 'port', answer: true, db: lasting.length === 0, touched: lasting, ok: lasting.length === 0, note: lasting.join(', ') })

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  [${r.touched.join(',')}]  ${r.ok && r.kind === 'port' ? '' : r.note.slice(0, 260)}`)
const failed = results.filter((r) => !r.ok).length
const ported = results.filter((r) => r.kind === 'port')
console.log(`\n${results.length - failed}/${results.length} match; answers ${ported.filter((r) => r.answer).length}/${ported.length}, DB diff ${results.filter((r) => r.db).length}/${results.length}`)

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
