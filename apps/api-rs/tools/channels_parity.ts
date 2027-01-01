/**
 * Parity for `GET /api/channels/{provider}/callback` (group `channels`,
 * `src/next_routes/channels.rs`): the TS route (imported and called in process, `next/headers`
 * given the request's headers so the real `getSession` runs) against api-rs over HTTP, on one
 * throwaway copy `<base>_ch` with two made-up sessions (a store member and a signed-in person who
 * is not on the store). Compares status and `location`. The one case api-rs hands back (member +
 * code: the partner exchange) is only checked to hand back: TS would call Meta/Google, so it is
 * not replayed. Nothing here calls a partner.
 *
 *   cd apps/api-rs/tools
 *   PARCELS_WT=<this checkout> PARCELS_SPA=<installed checkout> CH_BASE_DB=<base> \
 *     bun --no-env-file --preload ./v1_db/preload.ts ./channels_parity.ts setup | run | drop
 *   (api-rs for `run`: DATABASE_URL=postgres://app:app@localhost:5432/<base>_ch,
 *    API_RS_ROUTES=channels, AUTH_SECRET / SETTINGS_SECRET / ADMIN_URL as below; API_RS default
 *    http://127.0.0.1:4703)
 */

import { mock } from 'bun:test'
import { createHmac } from 'node:crypto'
import { join } from 'node:path'
import { installedFile } from './v1_db/preload.ts'

const WT = (process.env.PARCELS_WT ?? '').replace(/\\/g, '/')
const SPA = (process.env.PARCELS_SPA ?? '').replace(/\\/g, '/')
const MODE = process.argv[2] ?? 'run'
const DB = `${process.env.CH_BASE_DB ?? 'commerce_apirs'}_ch`
const BASE = process.env.CH_BASE_DB ?? 'commerce_apirs'
const ownerUrl = (db: string) => `postgres://postgres:postgres@localhost:5432/${db}`
const RS = process.env.API_RS ?? 'http://127.0.0.1:4703'
const AUTH_SECRET = 'api-rs-ch-parity-secret-0123456789abcdef'
const SETTINGS_SECRET = 'dev-only-settings-secret'
const ADMIN = 'http://localhost:3200'
const postgres = (await import(Bun.resolveSync('postgres', join(SPA, 'packages/db')))).default
const MEMBER_TOKEN = 'chparitymembertoken000000000001'
const OTHER_TOKEN = 'chparityothertoken0000000000002'
const OTHER_USER = 'chparity-not-member-user'

if (MODE === 'setup' || MODE === 'drop') {
  const admin = postgres(ownerUrl('postgres'), { max: 1 })
  await admin.unsafe(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${DB}' and pid <> pg_backend_pid()`,
  )
  await admin.unsafe(`drop database if exists "${DB}"`)
  if (MODE === 'setup') {
    await admin.unsafe(`create database "${DB}" template "${BASE}"`)
    const sql = postgres(ownerUrl(DB), { max: 1 })
    const [m] = await sql`select sm.user_id from store_member sm order by sm.created_at limit 1`
    await sql`insert into "user" (id, name, email, email_verified, created_at, updated_at) values (${OTHER_USER}, 'Not a member', 'ch-other@example.test', true, now(), now())`
    for (const [id, token, user] of [
      ['chs1', MEMBER_TOKEN, m?.user_id],
      ['chs2', OTHER_TOKEN, OTHER_USER],
    ])
      await sql`insert into session (id, token, user_id, expires_at, created_at, updated_at) values (${id}, ${token}, ${user}, now() + interval '1 day', now(), now())`
    await sql.end()
  }
  await admin.end()
  console.log(MODE === 'setup' ? `made ${DB}` : `dropped ${DB}`)
  process.exit(0)
}

// ---- run ----
process.env.DATABASE_URL = `postgres://app:app@localhost:5432/${DB}`
process.env.DATABASE_URL_OWNER = ownerUrl(DB)
process.env.REDIS_URL = 'redis://127.0.0.1:6379/11'
process.env.AUTH_SECRET = AUTH_SECRET
process.env.SETTINGS_SECRET = SETTINGS_SECRET
process.env.ADMIN_URL = ADMIN
process.env.NODE_ENV = 'development'
;(await import(Bun.resolveSync('evlog', join(SPA, 'packages/api')))).initLogger({ enabled: false })
const g = globalThis as { __chHeaders?: Headers }
const headersFile = installedFile('next/headers', `${WT}/apps/admin/src/lib/auth.ts`)
if (!headersFile) throw new Error('next/headers not found')
mock.module(headersFile, () => ({
  headers: async () => g.__chHeaders ?? new Headers(),
  cookies: async () => ({ get: () => undefined }),
}))
const { NextRequest } = await import(
  installedFile('next/server', `${WT}/apps/admin/src/lib/auth.ts`) as string
)
const route = await import(`${WT}/apps/admin/src/app/api/channels/[provider]/callback/route.ts`)
const sql = postgres(ownerUrl(DB), { max: 1 })
const [{ store_id: STORE }] =
  await sql`select sm.store_id from store_member sm order by sm.created_at limit 1`
await sql.end()
if (
  !(await fetch(`${RS}/healthz`)
    .then((r) => r.ok)
    .catch(() => false))
)
  throw new Error(`api-rs is not answering at ${RS}`)

const b64 = (v: unknown) =>
  Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')
const mac = (key: string, p: string) => createHmac('sha256', key).update(p).digest('base64url')
const chState = (v: unknown, secret = SETTINGS_SECRET) =>
  `${b64(v)}.${mac(`channel-oauth:${secret}`, b64(v))}`
const adsState = (v: unknown, secret = SETTINGS_SECRET) =>
  `ads.${b64(v)}.${mac(`meta-ads-oauth:${secret}`, b64(v))}`
const later = Date.now() + 10 * 60_000
const cookie = (t: string) =>
  `better-auth.session_token=${encodeURIComponent(`${t}.${createHmac('sha256', AUTH_SECRET).update(t).digest('base64')}`)}`

type Case = {
  label: string
  provider: string
  q: Record<string, string>
  who?: 'member' | 'other' | 'bad'
  handsBack?: boolean
}
const st = (channel: string, extra: Record<string, unknown> = {}) =>
  chState({ storeId: STORE, channel, catalog: 'all', n: 'x', exp: later, ...extra })
const cases: Case[] = [
  { label: 'no state', provider: 'meta', q: {} },
  {
    label: 'forged state',
    provider: 'meta',
    q: { code: 'c', state: st('instagram').replace(/.$/, 'A') },
  },
  {
    label: 'other secret',
    provider: 'google',
    q: { code: 'c', state: chState({ storeId: STORE, channel: 'google', exp: later }, 'nope') },
  },
  {
    label: 'expired',
    provider: 'meta',
    q: { code: 'c', state: st('instagram', { exp: Date.now() - 1 }) },
  },
  {
    label: 'no exp never expires',
    provider: 'meta',
    q: { state: chState({ storeId: STORE, channel: 'facebook' }) },
  },
  {
    label: 'good state, other provider',
    provider: 'tiktok',
    q: { code: 'c', state: st('instagram') },
  },
  { label: 'good state, other provider, agent', provider: 'x', q: { state: st('chatgpt') } },
  {
    label: 'cancelled (no code) instagram',
    provider: 'meta',
    q: { state: st('instagram'), error: 'access_denied' },
  },
  {
    label: 'cancelled empty code google',
    provider: 'google',
    q: { code: '', state: st('google') },
  },
  { label: 'cancelled odd channel', provider: 'google', q: { state: st('a b/ç?&') } },
  { label: 'cancelled agent', provider: 'google', q: { state: st('perplexity') } },
  { label: 'state with extra dot part', provider: 'meta', q: { state: `${st('whatsapp')}.more` } },
  { label: 'signed array payload', provider: 'meta', q: { state: chState([1, 2]) } },
  { label: 'signed null payload', provider: 'meta', q: { state: chState(null) } },
  {
    label: 'storeId not a string',
    provider: 'meta',
    q: { state: chState({ storeId: 5, channel: 'x', exp: later }) },
  },
  { label: 'code, signed out', provider: 'meta', q: { code: 'c', state: st('instagram') } },
  {
    label: 'code, bad cookie',
    provider: 'meta',
    q: { code: 'c', state: st('instagram') },
    who: 'bad',
  },
  {
    label: 'code, not a member',
    provider: 'google',
    q: { code: 'c', state: st('google') },
    who: 'other',
  },
  {
    label: 'code, member (partner exchange)',
    provider: 'google',
    q: { code: 'c', state: st('google') },
    who: 'member',
    handsBack: true,
  },
  {
    label: 'ads: no code',
    provider: 'meta',
    q: { state: adsState({ storeId: STORE, exp: later }), error: 'x' },
  },
  {
    label: 'ads: code, signed out',
    provider: 'meta',
    q: { code: 'c', state: adsState({ storeId: STORE, exp: later }) },
  },
  {
    label: 'ads: code, not a member',
    provider: 'meta',
    q: { code: 'c', state: adsState({ storeId: STORE, exp: later }) },
    who: 'other',
  },
  {
    label: 'ads: code, member',
    provider: 'meta',
    q: { code: 'c', state: adsState({ storeId: STORE, exp: later }) },
    who: 'member',
    handsBack: true,
  },
  {
    label: 'ads: expired → channel check → failed',
    provider: 'meta',
    q: { code: 'c', state: adsState({ storeId: STORE, exp: 1 }) },
  },
  {
    label: 'ads: no exp → failed',
    provider: 'meta',
    q: { code: 'c', state: adsState({ storeId: STORE }) },
  },
  {
    label: 'ads state on google',
    provider: 'google',
    q: { state: adsState({ storeId: STORE, exp: later }) },
  },
]

let pass = 0
let fail = 0
for (const c of cases) {
  const qs = new URLSearchParams(c.q).toString()
  const path = `/api/channels/${c.provider}/callback${qs ? `?${qs}` : ''}`
  const h = new Headers()
  if (c.who === 'member') h.set('cookie', cookie(MEMBER_TOKEN))
  if (c.who === 'other') h.set('cookie', cookie(OTHER_TOKEN))
  if (c.who === 'bad') h.set('cookie', `${cookie(MEMBER_TOKEN)}x`)
  const raw = await fetch(`${RS}${path}`, { headers: h, redirect: 'manual' })
  const rs = {
    status: raw.status,
    location: raw.headers.get('location'),
    back: raw.headers.get('x-api-rs') === 'fallback' ? raw.headers.get('x-api-rs-reason') : null,
  }
  await raw.text()
  if (c.handsBack) {
    const ok = rs.status === 501 && rs.back
    ok ? pass++ : fail++
    console.log(
      `${ok ? 'ok  ' : 'DIFF'} ${c.label}: ${ok ? `hands back (${rs.back})` : `expected a hand-back, got ${JSON.stringify(rs)}`}`,
    )
    continue
  }
  g.__chHeaders = h
  const res: Response = await route.GET(new NextRequest(`${ADMIN}${path}`, { headers: h }), {
    params: Promise.resolve({ provider: c.provider }),
  })
  const ts = { status: res.status, location: res.headers.get('location'), back: null }
  if (JSON.stringify(ts) === JSON.stringify(rs)) {
    pass++
    console.log(`ok   ${c.label}: ${ts.status} ${ts.location}`)
  } else {
    fail++
    console.log(`DIFF ${c.label}\n  ts ${JSON.stringify(ts)}\n  rs ${JSON.stringify(rs)}`)
  }
}
console.log(`\n${pass} same, ${fail} different`)
process.exit(fail ? 1 : 0)
