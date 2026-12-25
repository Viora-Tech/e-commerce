/**
 * Sign-in parity: Better Auth (TS, `createMerchantAuth`) against api-rs `/api/auth/*`.
 *
 * Two copies of commerce_apirs (`<base>_auth_ts`, `<base>_auth_rs`), the same made-up fixtures in
 * both (users `*@example.test`, one store membership, two passkey rows, sessions with fixed
 * tokens). Each case sends the same HTTP request to TS (`auth.handler`, in process, on the TS
 * copy) and to api-rs (on the RS copy) and compares:
 *   - status and JSON body (fresh tokens, ids and timestamps masked),
 *   - Set-Cookie: names and attributes exactly, values masked when random,
 *   - the auth rows the case touched (user, session, verification, passkey, member_sign_in).
 * A Rust hand-back (501 `x-api-rs: fallback`) is replayed through TS on the RS copy (what the
 * admin does) and counted, not failed. Cross cases check a TS cookie works on Rust and back.
 *
 * Never sends email or calls Google: `sendOtp` captures the code in memory, Google is off.
 *
 *   cd packages/api && API_RS_BIN=…/api-rs.exe bun --no-env-file ../../apps/api-rs/tools/auth_parity.ts
 *   AUTH_PROBE=1 prints the TS answers only (no api-rs).
 */
import { createHmac } from 'node:crypto'
import { join } from 'node:path'

const API_DIR = join(import.meta.dir, '../../../packages/api')
const postgres = (await import(Bun.resolveSync('postgres', join(API_DIR, '../db')))).default

const BASE = process.env.AUTH_BASE_DB ?? 'commerce_apirs'
const TS_DB = `${BASE}_auth_ts`
const RS_DB = `${BASE}_auth_rs`
const PG = 'localhost:5432'
const ownerUrl = (db: string) => `postgres://postgres:postgres@${PG}/${db}`
const appUrl = (db: string) => `postgres://app:app@${PG}/${db}`
const PROBE = process.env.AUTH_PROBE === '1'

const admin = postgres(ownerUrl('postgres'), { max: 1 })
for (const db of [TS_DB, RS_DB]) {
  await admin.unsafe(`drop database if exists "${db}"`)
  await admin.unsafe(`create database "${db}" template "${BASE}"`)
}

// Made-up values only: never the real AUTH_SECRET.
const SECRET = 'api-rs-auth-parity-secret-0123456789abcdef'
const BASE_URL = 'http://localhost:3200'
const ORIGIN = BASE_URL
const REVIEWER = { email: 'reviewer@example.test', password: 'reviewer-parity-password-123' }
const RS = process.env.API_RS_AUTH ?? 'http://127.0.0.1:4654'
process.env.DATABASE_URL = appUrl(TS_DB)
;(await import(Bun.resolveSync('evlog', API_DIR))).initLogger({ enabled: false })

const { createMerchantAuth } = await import('../../../packages/auth/src/index')
const { createDb } = await import('../../../packages/db/src/client')
const { recordMemberSignIn } = await import('../../../packages/core/src/member-account/sign-ins')
const { siteConfig } = await import('../../../packages/config/src/site')

const codes: { email: string; otp: string; type: string }[] = []
const mkAuth = (url: string) => {
  const db = createDb(url)
  return createMerchantAuth({
    db,
    baseURL: BASE_URL,
    secret: SECRET,
    trustedOrigins: [BASE_URL, 'http://localhost:3300'],
    trustedProxy: 'none',
    onSignIn: (e) => recordMemberSignIn(db, e),
    reviewer: REVIEWER,
    sendOtp: async (c) => {
      codes.push(c)
    },
  })
}
const authTs = mkAuth(appUrl(TS_DB))
const authRsDb = mkAuth(appUrl(RS_DB))

let rsProc: ReturnType<typeof Bun.spawn> | null = null
if (!PROBE && process.env.API_RS_BIN) {
  rsProc = Bun.spawn([process.env.API_RS_BIN], {
    env: {
      ...process.env,
      DATABASE_URL: appUrl(RS_DB),
      AUTH_SECRET: SECRET,
      ADMIN_URL: BASE_URL,
      AUTH_TRUSTED_ORIGINS: 'http://localhost:3300',
      REVIEWER_LOGIN_EMAIL: REVIEWER.email,
      REVIEWER_LOGIN_PASSWORD: REVIEWER.password,
      TRUSTED_PROXY: 'none',
      PASSKEY_RP_NAME: siteConfig.brand.name,
      REDIS_URL: '',
      NODE_ENV: 'development',
      PORT: new URL(RS).port,
      POOL: '4',
    },
    stdout: 'ignore',
    stderr: 'inherit',
  })
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${RS}/healthz`).then((r) => r.ok).catch(() => false)) break
    await Bun.sleep(100)
  }
}

// ---- fixtures (identical in both copies) ----
const oTs = postgres(ownerUrl(TS_DB), { max: 2 })
const oRs = postgres(ownerUrl(RS_DB), { max: 2 })
type Sql = typeof oTs
const both = async (f: (sql: Sql) => Promise<unknown>) => {
  await f(oTs)
  await f(oRs)
}
const [st] = await oTs`select id, organization_id from store where organization_id is not null order by created_at limit 1`
const [other] = await oTs`select id from organization where id <> ${st?.organization_id} order by created_at limit 1`
const ORG = st?.organization_id as string
const OTHER_ORG = (other?.id as string | undefined) ?? 'org-not-there'
const T0 = '2026-12-20T10:00:00.000Z'
const users = [
  { id: 'authp_owner', email: 'owner@example.test', name: 'Parity Owner', verified: true },
  { id: 'authp_staff', email: 'staff@example.test', name: '', verified: true },
  { id: 'authp_unver', email: 'unverified@example.test', name: 'Not Verified', verified: false },
  { id: 'authp_rev', email: REVIEWER.email, name: 'Reviewer', verified: true },
]
const tok = (n: string) => `authp${n}`.padEnd(32, 'x')
await both(async (sql) => {
  for (const u of users) {
    await sql`insert into "user" (id, name, email, email_verified, created_at, updated_at)
      values (${u.id}, ${u.name}, ${u.email}, ${u.verified}, ${T0}, ${T0})`
  }
  await sql`insert into member (id, organization_id, user_id, role, created_at) values
    ('authp_m1', ${ORG}, 'authp_owner', 'owner', ${T0}), ('authp_m2', ${ORG}, 'authp_staff', 'member', ${T0})`
  await sql`insert into passkey (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, transports, created_at, aaguid) values
    ('authp_pk1', 'Laptop', 'cHVia2V5MQ==', 'authp_owner', 'Y3JlZDE', 3, 'singleDevice', false, 'internal,hybrid', ${T0}, 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4'),
    ('authp_pk2', null, 'cHVia2V5Mg==', 'authp_staff', 'Y3JlZDI', 0, 'multiDevice', true, null, ${T0}, null)`
  // fresh (no refresh due), refresh due, expired, active org set, other user's
  await sql`insert into session (id, expires_at, token, created_at, updated_at, ip_address, user_agent, user_id, active_organization_id, reauthenticated_at) values
    ('authp_s_fresh', now() + interval '7 days' - interval '1 hour', ${tok('fresh')}, now() - interval '1 hour', now() - interval '1 hour', '', 'parity', 'authp_owner', ${ORG}, now() - interval '1 hour'),
    ('authp_s_noorg', now() + interval '7 days' - interval '1 hour', ${tok('noorg')}, now() - interval '1 hour', now() - interval '1 hour', '', 'parity', 'authp_owner', null, now() - interval '1 hour'),
    ('authp_s_old', now() + interval '2 days', ${tok('old')}, now() - interval '5 days', now() - interval '5 days', '', 'parity', 'authp_owner', ${ORG}, now() - interval '5 days'),
    ('authp_s_dead', now() - interval '1 minute', ${tok('dead')}, now() - interval '8 days', now() - interval '8 days', '', 'parity', 'authp_owner', null, now() - interval '8 days'),
    ('authp_s_staff', now() + interval '7 days' - interval '1 hour', ${tok('staff')}, now() - interval '1 hour', now() - interval '1 hour', '', 'parity', 'authp_staff', ${ORG}, now() - interval '1 hour'),
    ('authp_s_out', now() + interval '7 days' - interval '1 hour', ${tok('out')}, now() - interval '1 hour', now() - interval '1 hour', '', 'parity', 'authp_owner', ${ORG}, now() - interval '1 hour')`
})

const sign = (t: string) => `${t}.${createHmac('sha256', SECRET).update(t).digest('base64')}`
const sessCookie = (t: string) => `better-auth.session_token=${encodeURIComponent(sign(t))}`

// ---- requests ----
type Req = { method: 'GET' | 'POST'; path: string; body?: unknown; cookie?: string; headers?: Record<string, string> }
type Res = { status: number; body: unknown; empty: boolean; cookies: string[]; fallback?: string; headers: Record<string, string> }

function mkRequest(base: string, r: Req): Request {
  const h = new Headers({ 'user-agent': 'auth-parity/1.0', accept: 'application/json', ...(r.headers ?? {}) })
  if (r.cookie) h.set('cookie', r.cookie)
  if (r.method === 'POST') {
    if (!h.has('origin')) h.set('origin', ORIGIN)
    h.set('content-type', 'application/json')
  }
  return new Request(`${base}/api/auth${r.path}`, {
    method: r.method,
    headers: h,
    body: r.method === 'POST' ? JSON.stringify(r.body ?? {}) : undefined,
  })
}
async function read(res: Response): Promise<Res> {
  const text = await res.text()
  let body: unknown = text
  try {
    body = text ? JSON.parse(text) : null
  } catch {}
  const headers: Record<string, string> = {}
  for (const k of ['cache-control', 'pragma', 'content-type', 'x-retry-after', 'location']) {
    const v = res.headers.get(k)
    if (v) headers[k] = v
  }
  return { status: res.status, body, empty: text === '', cookies: res.headers.getSetCookie(), headers }
}
const tsCall = async (r: Req, onRs = false) => read(await (onRs ? authRsDb : authTs).handler(mkRequest(BASE_URL, r)))
async function rsCall(r: Req): Promise<Res> {
  const res = await fetch(mkRequest(RS, r))
  if (res.headers.get('x-api-rs') === 'fallback') {
    const reason = res.headers.get('x-api-rs-reason') ?? 'fallback'
    const replay = await tsCall(r, true)
    return { ...replay, fallback: reason }
  }
  return read(res)
}

// ---- masking ----
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const RAND32 = /^[A-Za-z0-9]{32}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function mask(v: unknown, key = ''): unknown {
  if (Array.isArray(v)) return v.map((x) => mask(x, key))
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, mask(x, k)]))
  }
  if (typeof v === 'string') {
    if (ISO.test(v)) return '<date>'
    if (['challenge', 'token'].includes(key)) return `<${key}>`
    if (key === 'id' && RAND32.test(v)) return '<rand-id>'
    if (key === 'id' && /^[A-Za-z0-9_-]{20,}$/.test(v) && v.length < 50 && !v.startsWith('authp')) return '<b64-id>'
    if (UUID.test(v)) return '<uuid>'
  }
  return v
}
/** `name=value; attrs` with the value masked when random, Max-Age kept. */
function maskCookie(c: string): string {
  const [first, ...attrs] = c.split('; ')
  const eq = first!.indexOf('=')
  const name = first!.slice(0, eq)
  const value = first!.slice(eq + 1)
  let shown = value === '' ? '' : value.includes('.') ? '<signed>' : '<value>'
  if (value && name.includes('session_data')) {
    // The cache payload itself: key order, fields and the (masked) values must match.
    try {
      const p = JSON.parse(Buffer.from(decodeURIComponent(value), 'base64url').toString()) as Record<string, unknown>
      shown = `<data ${JSON.stringify(mask({ ...p, signature: '<sig>', expiresAt: '<ms>', session: { ...(p.session as object), updatedAt: '<ms>' } }))}>`
    } catch {
      shown = '<data unreadable>'
    }
  }
  return [`${name}=${shown}`, ...attrs].join('; ')
}

// ---- DB snapshot of the auth rows ----
async function snap(sql: Sql) {
  const u = await sql`select id, name, email, email_verified, image from "user" where email like '%@example.test' order by email`
  const s = await sql`select s.user_id, s.active_organization_id, s.ip_address, s.user_agent,
      s.id like 'authp%' as fixture, s.token like 'authp%' as fixed_token,
      round(extract(epoch from (s.expires_at - now())) / 60) as expires_min,
      s.updated_at > now() - interval '1 minute' as touched
    from session s join "user" x on x.id = s.user_id where x.email like '%@example.test'
    order by s.user_id, s.id like 'authp%' desc, s.id`
  const v = await sql`select identifier, value, round(extract(epoch from (expires_at - now())) / 60) as expires_min
    from verification where identifier like '%example.test%' or created_at > now() - interval '10 minutes' order by identifier`
  const p = await sql`select id, name, counter from passkey where id like 'authp%' order by id`
  const m = await sql`select user_id, session_id is not null as has_session, method, ip_masked, user_agent, city, country
    from member_sign_in where user_id in (select id from "user" where email like '%@example.test') order by created_at, user_id`
  const maskVerif = v.map((r: Record<string, unknown>) => {
    const id = String(r.identifier)
    const value = String(r.value)
    return {
      identifier: /^[A-Za-z0-9]{32}$/.test(id) ? '<challenge-token>' : id,
      value: value.startsWith('{') ? mask(JSON.parse(value)) : value.replace(/^\d{6}:/, '<otp>:'),
      expires_min: r.expires_min,
    }
  })
  return { users: u, sessions: s, verification: maskVerif, passkeys: p, signIns: m }
}

// ---- cases ----
type Case = { name: string; req: Req | (() => Req); after?: (ts: Res, rs: Res) => Promise<void> | void; dbOnly?: boolean }
let pass = 0
let fail = 0
let back = 0
const fails: string[] = []
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

async function run(c: Case) {
  const r = typeof c.req === 'function' ? c.req() : c.req
  const before = PROBE ? null : JSON.stringify(await snap(oRs))
  const ts = await tsCall(r)
  if (PROBE) {
    console.log(`\n== ${c.name}\n`, JSON.stringify({ status: ts.status, headers: ts.headers, body: ts.body, cookies: ts.cookies }, null, 1))
    return
  }
  const rs = await rsCall(r)
  const a = { status: ts.status, empty: ts.empty, body: mask(ts.body), cookies: ts.cookies.map(maskCookie), headers: ts.headers }
  const b = { status: rs.status, empty: rs.empty, body: mask(rs.body), cookies: rs.cookies.map(maskCookie), headers: rs.headers }
  const [dbA, dbB] = [await snap(oTs), await snap(oRs)]
  const okAnswer = eq(a, b)
  const okDb = eq(dbA, dbB)
  if (rs.fallback) {
    back++
    const wrote = before !== JSON.stringify(dbB) && !okDb
    console.log(`FALLBACK ${c.name}: ${rs.fallback}${wrote ? ' (replay differs!)' : ''}`)
  } else if (okAnswer && okDb) {
    pass++
    console.log(`ok   ${c.name}`)
  } else {
    fail++
    fails.push(c.name)
    console.log(`FAIL ${c.name}`)
    if (!okAnswer) console.log('  TS:', JSON.stringify(a), '\n  RS:', JSON.stringify(b))
    if (!okDb) console.log('  DB TS:', JSON.stringify(dbA), '\n  DB RS:', JSON.stringify(dbB))
  }
  await c.after?.(ts, rs)
}

const otpRow = async (email: string, code: string, attempts = 0, minutes = 10) =>
  both((sql) => sql`insert into verification (id, identifier, value, expires_at, created_at, updated_at)
    values (${`authp_v_${email}_${code}_${attempts}`}, ${`sign-in-otp-${email}`}, ${`${code}:${attempts}`}, now() + make_interval(mins => ${minutes}), now(), now())`)

const cookieFrom = (res: Res, name = 'better-auth.session_token') => {
  const c = res.cookies.find((x) => x.startsWith(`${name}=`))
  return c ? c.split('; ')[0]! : ''
}

const cases: Case[] = [
  // session read
  { name: 'get-session: no cookie', req: { method: 'GET', path: '/get-session' } },
  { name: 'get-session: bad signature', req: { method: 'GET', path: '/get-session', cookie: `better-auth.session_token=${tok('fresh')}.AAAA` } },
  { name: 'get-session: unknown token', req: { method: 'GET', path: '/get-session', cookie: sessCookie(tok('nope')) } },
  { name: 'get-session: fresh', req: { method: 'GET', path: '/get-session', cookie: sessCookie(tok('fresh')) } },
  { name: 'get-session: fresh, no cache', req: { method: 'GET', path: '/get-session?disableCookieCache=true', cookie: sessCookie(tok('fresh')) } },
  { name: 'get-session: refresh due', req: { method: 'GET', path: '/get-session', cookie: sessCookie(tok('old')) } },
  { name: 'get-session: expired', req: { method: 'GET', path: '/get-session', cookie: sessCookie(tok('dead')) } },
  { name: 'get-session: POST refused', req: { method: 'POST', path: '/get-session', cookie: sessCookie(tok('fresh')) } },
  // organizations
  { name: 'organization/list: owner', req: { method: 'GET', path: '/organization/list', cookie: sessCookie(tok('fresh')) } },
  { name: 'organization/list: signed out', req: { method: 'GET', path: '/organization/list' } },
  { name: 'organization/list: unknown token', req: { method: 'GET', path: '/organization/list', cookie: sessCookie(tok('nope')) } },
  { name: 'organization/list: refresh due', req: { method: 'GET', path: '/organization/list', cookie: sessCookie(tok('old')) } },
  { name: 'set-active: member org', req: { method: 'POST', path: '/organization/set-active', body: { organizationId: ORG }, cookie: sessCookie(tok('noorg')) } },
  { name: 'set-active: same org again', req: { method: 'POST', path: '/organization/set-active', body: { organizationId: ORG }, cookie: sessCookie(tok('noorg')) } },
  { name: 'set-active: not a member', req: { method: 'POST', path: '/organization/set-active', body: { organizationId: OTHER_ORG }, cookie: sessCookie(tok('staff')) } },
  { name: 'set-active: null', req: { method: 'POST', path: '/organization/set-active', body: { organizationId: null }, cookie: sessCookie(tok('noorg')) } },
  { name: 'set-active: null when none', req: { method: 'POST', path: '/organization/set-active', body: { organizationId: null }, cookie: sessCookie(tok('noorg')) } },
  { name: 'set-active: bad origin', req: { method: 'POST', path: '/organization/set-active', body: { organizationId: ORG }, cookie: sessCookie(tok('fresh')), headers: { origin: 'https://evil.example' } } },
  { name: 'set-active: no origin', req: { method: 'POST', path: '/organization/set-active', body: { organizationId: ORG }, cookie: sessCookie(tok('fresh')), headers: { origin: '' } } },
  // passkeys
  { name: 'passkey list: owner', req: { method: 'GET', path: '/passkey/list-user-passkeys', cookie: sessCookie(tok('fresh')) } },
  { name: 'passkey list: signed out', req: { method: 'GET', path: '/passkey/list-user-passkeys' } },
  { name: 'passkey update: own', req: { method: 'POST', path: '/passkey/update-passkey', body: { id: 'authp_pk1', name: 'Work laptop' }, cookie: sessCookie(tok('fresh')) } },
  { name: 'passkey update: not own', req: { method: 'POST', path: '/passkey/update-passkey', body: { id: 'authp_pk2', name: 'Mine now' }, cookie: sessCookie(tok('fresh')) } },
  { name: 'passkey update: missing', req: { method: 'POST', path: '/passkey/update-passkey', body: { id: 'nope', name: 'x' }, cookie: sessCookie(tok('fresh')) } },
  { name: 'passkey delete: not own', req: { method: 'POST', path: '/passkey/delete-passkey', body: { id: 'authp_pk2' }, cookie: sessCookie(tok('fresh')) } },
  { name: 'passkey auth options: signed out', req: { method: 'GET', path: '/passkey/generate-authenticate-options' } },
  { name: 'passkey auth options: signed in', req: { method: 'GET', path: '/passkey/generate-authenticate-options', cookie: sessCookie(tok('fresh')) } },
  { name: 'passkey register options', req: { method: 'GET', path: '/passkey/generate-register-options', cookie: sessCookie(tok('fresh')) } },
  { name: 'passkey register options: not fresh', req: { method: 'GET', path: '/passkey/generate-register-options', cookie: sessCookie(tok('old')) } },
  { name: 'passkey delete: own', req: { method: 'POST', path: '/passkey/delete-passkey', body: { id: 'authp_pk1' }, cookie: sessCookie(tok('fresh')) } },
  // email OTP
  { name: 'otp send: sign-in (TS sends)', req: { method: 'POST', path: '/email-otp/send-verification-otp', body: { email: 'Owner@Example.test', type: 'sign-in' } } },
  { name: 'otp sign-in: wrong code', req: { method: 'POST', path: '/sign-in/email-otp', body: { email: 'staff@example.test', otp: '000000' } } },
  { name: 'otp sign-in: no code', req: { method: 'POST', path: '/sign-in/email-otp', body: { email: 'nobody@example.test', otp: '123456' } } },
  { name: 'otp sign-in: bad body', req: { method: 'POST', path: '/sign-in/email-otp', body: { email: 'staff@example.test' } } },
  { name: 'otp sign-in: existing user', req: { method: 'POST', path: '/sign-in/email-otp', body: { email: 'Staff@example.test', otp: '246810' } } },
  { name: 'otp sign-in: new user', req: { method: 'POST', path: '/sign-in/email-otp', body: { email: 'newbie@example.test', otp: '135791' } } },
  { name: 'otp sign-in: unverified user', req: { method: 'POST', path: '/sign-in/email-otp', body: { email: 'unverified@example.test', otp: '112233' } } },
  { name: 'otp sign-in: expired code', req: { method: 'POST', path: '/sign-in/email-otp', body: { email: 'late@example.test', otp: '999999' } } },
  { name: 'otp sign-in: attempts used up', req: { method: 'POST', path: '/sign-in/email-otp', body: { email: 'tries@example.test', otp: '444444' } } },
  // reviewer
  { name: 'reviewer: wrong password', req: { method: 'POST', path: '/sign-in/reviewer-password', body: { email: REVIEWER.email, password: 'nope' } } },
  { name: 'reviewer: right', req: { method: 'POST', path: '/sign-in/reviewer-password', body: { email: ' Reviewer@Example.test ', password: REVIEWER.password } } },
  // sign-out
  { name: 'sign-out', req: { method: 'POST', path: '/sign-out', body: {}, cookie: sessCookie(tok('out')) } },
  { name: 'sign-out: no cookie', req: { method: 'POST', path: '/sign-out', body: {} } },
  // not ported: must hand back
  { name: 'verify-authentication (TS)', req: { method: 'POST', path: '/passkey/verify-authentication', body: { response: {} } } },
]

await otpRow('staff@example.test', '246810')
await otpRow('newbie@example.test', '135791')
await otpRow('unverified@example.test', '112233')
await otpRow('late@example.test', '999999', 0, -1)
await otpRow('tries@example.test', '444444', 3)

for (const c of cases) await run(c)

// ---- cross: a TS session works on Rust and a Rust session works on TS (both on the RS copy) ----
if (!PROBE) {
  await otpRow('cross1@example.test', '777777')
  await otpRow('cross2@example.test', '888888')
  const viaTs = await tsCall({ method: 'POST', path: '/sign-in/email-otp', body: { email: 'cross1@example.test', otp: '777777' } }, true)
  const viaRs = await rsCall({ method: 'POST', path: '/sign-in/email-otp', body: { email: 'cross2@example.test', otp: '888888' } })
  const checks: [string, boolean][] = []
  const rsSees = await rsCall({ method: 'GET', path: '/get-session', cookie: cookieFrom(viaTs) })
  checks.push(['TS session read by Rust', (rsSees.body as { user?: { email?: string } } | null)?.user?.email === 'cross1@example.test' && !rsSees.fallback])
  const tsSees = await tsCall({ method: 'GET', path: '/get-session', cookie: cookieFrom(viaRs) }, true)
  checks.push(['Rust session read by TS', (tsSees.body as { user?: { email?: string } } | null)?.user?.email === 'cross2@example.test'])
  const cache = `${cookieFrom(viaRs)}; ${cookieFrom(viaRs, 'better-auth.session_data')}`
  const tsCache = await tsCall({ method: 'GET', path: '/get-session', cookie: cache }, true)
  checks.push(['Rust cookie cache accepted by TS (no Set-Cookie)', tsCache.status === 200 && tsCache.cookies.length === 0 && (tsCache.body as { user?: { email?: string } } | null)?.user?.email === 'cross2@example.test'])
  const tsCacheCookie = `${cookieFrom(viaTs)}; ${cookieFrom(viaTs, 'better-auth.session_data')}`
  const rsCache = await rsCall({ method: 'GET', path: '/get-session', cookie: tsCacheCookie })
  checks.push(['TS cookie cache accepted by Rust (no Set-Cookie)', rsCache.status === 200 && rsCache.cookies.length === 0 && !rsCache.fallback])
  // TS send, Rust verify (the code TS stored)
  codes.length = 0
  await tsCall({ method: 'POST', path: '/email-otp/send-verification-otp', body: { email: 'cross3@example.test', type: 'sign-in' } }, true)
  const code = codes[0]?.otp ?? ''
  const rsVerify = await rsCall({ method: 'POST', path: '/sign-in/email-otp', body: { email: 'cross3@example.test', otp: code } })
  checks.push(['TS-sent code accepted by Rust', rsVerify.status === 200 && !rsVerify.fallback])
  // Rust sign-out ends a TS session
  const out = await rsCall({ method: 'POST', path: '/sign-out', body: {}, cookie: cookieFrom(viaTs) })
  const after = await tsCall({ method: 'GET', path: '/get-session', cookie: cookieFrom(viaTs) }, true)
  checks.push(['Rust sign-out ends a TS session', out.status === 200 && after.body === null])
  for (const [n, ok] of checks) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} cross: ${n}`)
    if (ok) pass++
    else {
      fail++
      fails.push(`cross: ${n}`)
    }
  }
  console.log(`\nauth parity: ${pass} same, ${fail} different, ${back} handed back to TS`)
  if (fails.length) console.log('different:', fails.join(' | '))
}

rsProc?.kill()
await oTs.end()
await oRs.end()
for (const db of [TS_DB, RS_DB]) {
  await admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${db}' and pid <> pg_backend_pid()`)
  if (!process.env.AUTH_KEEP) await admin.unsafe(`drop database if exists "${db}"`)
}
await admin.end()
process.exit(fail ? 1 : 0)
