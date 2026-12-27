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
 * Never sends email or calls Google. TS: `sendOtp` captures the code in memory; Rust: the mail
 * sender is the file fake (`AUTH_MAIL_FAKE`). Google's token endpoint is a local fake server
 * (Rust: `GOOGLE_TOKEN_URL`; TS: `fetch` to oauth2.googleapis.com is routed to it). Passkeys are
 * a software authenticator (a made-up P-256 key). Step-up (`reauth.*`) goes through the TS router
 * in process against api-rs `/api/rpc`; its code sends and code checks need Redis on the Rust side
 * (`AUTH_REDIS_URL`), else they hand back.
 *
 *   cd packages/api && API_RS_BIN=…/api-rs.exe bun --no-env-file ../../apps/api-rs/tools/auth_parity.ts
 *   AUTH_PROBE=1 prints the TS answers only (no api-rs).
 */
import { createHash, createHmac, generateKeyPairSync, sign as signData } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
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
const { deliverPlatformStaffInvite } = await import('../../../packages/core/src/accounts/staff-invite-email')

const codes: { email: string; otp: string; type: string }[] = []
const GOOGLE = { clientId: 'parity-client.apps.example', clientSecret: 'parity-google-secret' }
const MAIL_FILE = join(tmpdir(), `auth-parity-mail-${process.pid}.jsonl`)
rmSync(MAIL_FILE, { force: true })

// ---- fake Google token endpoint: the code names the made-up profile ----
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url')
const jwt = (claims: Record<string, unknown>) => `${b64u(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${b64u(JSON.stringify(claims))}.sig`
const profiles: Record<string, Record<string, unknown>> = {
  'code-new': { sub: '1001', email: 'Google.New@example.test', email_verified: true, name: 'Google New', picture: 'https://example.test/p.png' },
  'code-owner': { sub: '1002', email: 'owner@example.test', email_verified: true, name: 'Owner G' },
  'code-unver': { sub: '1003', email: 'gunver@example.test', email_verified: false, name: 'G Unverified' },
  'code-localunver': { sub: '1004', email: 'unverified@example.test', email_verified: true, name: 'X' },
  'code-noemail': { sub: '1005', name: 'No Email' },
}
const fakeGoogle = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    const form = new URLSearchParams(await req.text())
    const p = profiles[form.get('code') ?? '']
    if (!p || form.get('client_secret') !== GOOGLE.clientSecret || !form.get('code_verifier')) return Response.json({ error: 'invalid_grant' }, { status: 400 })
    return Response.json({ access_token: `ya29.${form.get('code')}`, expires_in: 3599, scope: 'openid https://www.googleapis.com/auth/userinfo.email', token_type: 'Bearer', id_token: jwt({ iss: 'https://accounts.google.com', aud: GOOGLE.clientId, ...p }) })
  },
})
const TOKEN_URL = `http://127.0.0.1:${fakeGoogle.port}/token`
const realFetch = globalThis.fetch
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.startsWith('https://oauth2.googleapis.com/token')) return realFetch(TOKEN_URL, init)
  if (/^https:\/\/([a-z0-9]+\.)?(googleapis\.com|google\.com)/.test(url)) throw new Error(`parity: real Google call refused: ${url}`)
  return realFetch(input as RequestInfo, init)
}) as typeof fetch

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
    google: GOOGLE,
    sendOtp: async (c) => {
      codes.push(c)
    },
    // Like apps/admin/src/lib/auth.ts: the platform account sends it (here a fake that keeps it).
    sendInvite: async (invite) => {
      const r = await deliverPlatformStaffInvite(
        { email: invite.email, storeName: invite.storeName ?? invite.organizationName, inviterEmail: invite.inviterEmail, roleLabel: invite.roleLabel, acceptUrl: invite.acceptUrl },
        {
          transport: {
            fromEmail: 'noreply@example.test',
            fromName: siteConfig.brand.name,
            channel: () => ({
              send: async (m: { to: { email: string }; template: string; data: unknown }) => {
                inviteMail.push({ to: m.to.email, template: m.template, data: m.data })
                return { ok: true }
              },
            }),
          },
        } as never,
      )
      if (r !== 'sent') throw new Error("Couldn't send the invite email")
    },
  })
}
const inviteMail: { to: string; template: string; data: unknown }[] = []
const authTs = mkAuth(appUrl(TS_DB))
const authRsDb = mkAuth(appUrl(RS_DB))

// api-rs keeps its rate limits in Redis. AUTH_REDIS_URL must name its own database (`/<n>`, not
// 0); the limit keys this tool causes are cleared there first so a rerun starts at zero.
const REDIS_URL = process.env.AUTH_REDIS_URL ?? ''
const redisDb = /\/(\d+)$/.exec(REDIS_URL)?.[1]
const redis = REDIS_URL && redisDb && redisDb !== '0' ? new Bun.RedisClient(REDIS_URL) : null
if (REDIS_URL && !redis) throw new Error('AUTH_REDIS_URL must end in /<db> with db not 0')
if (redis) {
  for (const pattern of ['ratelimit:admin-otp-send:*', 'ratelimit:admin-social-sign-in:*', 'ratelimit:step-up-*', 'ba-ratelimit:*', 'ratelimit:member-*']) {
    const keys = (await redis.send('KEYS', [pattern])) as string[]
    if (keys.length) await redis.send('DEL', keys)
  }
}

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
      REDIS_URL: REDIS_URL,
      AUTH_MAIL_FAKE: MAIL_FILE,
      PLATFORM_EMAIL_NAME: siteConfig.brand.name,
      MERCHANT_GOOGLE_CLIENT_ID: GOOGLE.clientId,
      MERCHANT_GOOGLE_CLIENT_SECRET: GOOGLE.clientSecret,
      GOOGLE_TOKEN_URL: TOKEN_URL,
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
  const res = await fetch(mkRequest(RS, r), { redirect: 'manual' })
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
const maskUrl = (v: string) => v.replace(/([?&](?:state|code_challenge)=)[^&]+/g, '$1<rand>')
function mask(v: unknown, key = ''): unknown {
  if (Array.isArray(v)) return v.map((x) => mask(x, key))
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, mask(x, k)]))
  }
  if (typeof v === 'string') {
    if (ISO.test(v)) return '<date>'
    if (key === 'url' || key === 'location') return maskUrl(v)
    if (['challenge', 'token'].includes(key)) return `<${key}>`
    if ((key === 'id' || key === 'userId') && RAND32.test(v)) return '<rand-id>'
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
  // Random ids and challenges are masked and the rows sorted after masking, so two copies that
  // did the same things compare equal however their random values sort.
  const u = await sql`select case when id like 'authp%' then id else '<new>' end as id, name, email, email_verified, image from "user" where email like '%@example.test' order by email`
  const s = await sql`select x.email as user, s.active_organization_id, s.ip_address, s.user_agent,
      s.id like 'authp%' as fixture, s.token like 'authp%' as fixed_token,
      round(extract(epoch from (s.expires_at - now())) / 60) as expires_min,
      s.updated_at > now() - interval '1 minute' as touched, s.reauthenticated_at > now() - interval '1 minute' as reauthed
    from session s join "user" x on x.id = s.user_id where x.email like '%@example.test'
    order by x.email, s.id like 'authp%' desc, case when s.id like 'authp%' then s.id end, s.created_at`
  const v = await sql`select identifier, value, round(extract(epoch from (expires_at - now())) / 60) as expires_min
    from verification where identifier like '%example.test%' or created_at > now() - interval '10 minutes'`
  const p = await sql`select case when p.id like 'authp%' then p.id else '<new>' end as id, p.name, p.counter, p.credential_id, p.public_key, p.device_type, p.backed_up, p.transports, p.aaguid, u.email
    from passkey p join "user" u on u.id = p.user_id where u.email like '%@example.test' order by p.credential_id, p.id`
  const a = await sql`select a.provider_id, a.account_id, u.email, a.access_token is not null as has_access, a.refresh_token, a.id_token is not null as has_id_token,
      a.access_token_expires_at is not null as has_expiry, a.scope
    from account a join "user" u on u.id = a.user_id where u.email like '%@example.test' order by u.email, a.provider_id`
  const m = await sql`select u.email as user, session_id is not null as has_session, method, ip_masked, user_agent, city, country
    from member_sign_in ms join "user" u on u.id = ms.user_id where u.email like '%@example.test' order by ms.created_at, u.email`
  const inv = await sql`select i.email, i.role, i.status, iu.email as inviter, round(extract(epoch from (i.expires_at - now())) / 3600) as expires_h,
      r.name as store_role, si.email as store_email
    from invitation i join "user" iu on iu.id = i.inviter_id left join store_invitation si on si.invitation_id = i.id left join role r on r.id = si.role_id
    where i.email like '%@example.test' order by i.email, i.status, i.created_at`
  const mem = await sql`select u.email, m.organization_id, m.role from member m join "user" u on u.id = m.user_id where u.email like '%@example.test' order by u.email, m.organization_id`
  const roles = await sql`select r.slug, r.name, r.description, r.is_system,
      (select coalesce(array_agg(rp.permission order by rp.permission), '{}') from role_permission rp where rp.role_id = r.id) as grants,
      (select coalesce(array_agg(ra.permission order by ra.permission), '{}') from role_approval ra where ra.role_id = r.id) as ticks
    from role r join store s on s.id = r.store_id where s.organization_id = ${ORG} and r.is_system order by r.slug`
  const sm = await sql`select u.email, r.slug as role, sm.status, (sm.invited_by is not null) as invited from store_member sm join "user" u on u.id = sm.user_id join role r on r.id = sm.role_id where u.email like '%@example.test' order by u.email`
  const maskVerif = v
    .map((r: Record<string, unknown>) => {
      const id = String(r.identifier)
      const value = String(r.value)
      const json = value.startsWith('{') ? (JSON.parse(value) as Record<string, unknown>) : null
      if (json) {
        for (const k of ['expectedChallenge', 'codeVerifier', 'oauthState', 'hash']) if (typeof json[k] === 'string') json[k] = `<${k}>`
        if (typeof json.expiresAt === 'number') json.expiresAt = '<ms>'
      }
      return {
        identifier: /^[A-Za-z0-9_-]{32}$/.test(id) ? '<challenge-token>' : id.replace(/^auth-state:.*/, 'auth-state:<state>'),
        value: json ? mask(json) : value.replace(/^\d{6}:/, '<otp>:'),
        expires_min: r.expires_min,
      }
    })
    .sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1))
  return { users: u, sessions: s, verification: maskVerif, passkeys: p, accounts: a, signIns: m, invitations: inv, members: mem, storeMembers: sm, roles }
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
  // TS here runs without the admin route's wrapper, Rust with its limits: start each code send
  // from an empty bucket so a long run of cases never meets the 10-per-IP limit on one side only.
  if (redis && r.path.startsWith('/email-otp/send-verification-otp')) {
    const keys = (await redis.send('KEYS', ['ratelimit:admin-otp-send:*'])) as string[]
    if (keys.length) await redis.send('DEL', keys)
  }
  const before = PROBE ? null : JSON.stringify(await snap(oRs))
  const ts = await tsCall(r)
  if (PROBE) {
    console.log(`\n== ${c.name}\n`, JSON.stringify({ status: ts.status, headers: ts.headers, body: ts.body, cookies: ts.cookies }, null, 1))
    return
  }
  const rs = await rsCall(r)
  const a = { status: ts.status, empty: ts.empty, body: mask(ts.body), cookies: ts.cookies.map(maskCookie), headers: mask(ts.headers) }
  const b = { status: rs.status, empty: rs.empty, body: mask(rs.body), cookies: rs.cookies.map(maskCookie), headers: mask(rs.headers) }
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
  { name: 'otp send: sign-in', req: { method: 'POST', path: '/email-otp/send-verification-otp', body: { email: 'Owner@Example.test', type: 'sign-in' } } },
  { name: 'otp send: sign-in, new address', req: { method: 'POST', path: '/email-otp/send-verification-otp', body: { email: 'brand.new@example.test', type: 'sign-in' } } },
  { name: 'otp send: verification, no user', req: { method: 'POST', path: '/email-otp/send-verification-otp', body: { email: 'ghost@example.test', type: 'email-verification' } } },
  { name: 'otp send: bad email', req: { method: 'POST', path: '/email-otp/send-verification-otp', body: { email: 'not-an-email', type: 'sign-in' } } },
  // better-call answers 404 (no body) for a trailing slash; Rust must not serve the route.
  { name: 'trailing slash: get-session', req: { method: 'GET', path: '/get-session/', cookie: sessCookie(tok('fresh')) } },
  { name: 'trailing slash: send code', req: { method: 'POST', path: '/email-otp/send-verification-otp/', body: { email: 'owner@example.test', type: 'sign-in' } } },
  { name: 'otp send: no type', req: { method: 'POST', path: '/email-otp/send-verification-otp', body: { email: 'owner@example.test' } } },
  { name: 'otp send: email a number, bad type', req: { method: 'POST', path: '/email-otp/send-verification-otp', body: { email: 5, type: 'nope' } } },
  { name: 'otp send: change-email', req: { method: 'POST', path: '/email-otp/send-verification-otp', body: { email: 'owner@example.test', type: 'change-email' } } },
  { name: 'otp send: cross-site navigation', req: { method: 'POST', path: '/email-otp/send-verification-otp', body: { email: 'owner@example.test', type: 'sign-in' }, headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', origin: 'https://evil.example' } } },
  { name: 'otp send: foreign origin', req: { method: 'POST', path: '/email-otp/send-verification-otp', body: { email: 'owner@example.test', type: 'sign-in' }, headers: { origin: 'https://evil.example' } } },
  { name: 'otp sign-in: wrong code', req: { method: 'POST', path: '/sign-in/email-otp', body: { email: 'staff@example.test', otp: '000000' } } },
  { name: 'otp sign-in: no code', req: { method: 'POST', path: '/sign-in/email-otp', body: { email: 'nobody@example.test', otp: '123456' } } },
  { name: 'otp sign-in: empty body', req: { method: 'POST', path: '/sign-in/email-otp', body: {} } },
  { name: 'otp sign-in: otp a number, name null', req: { method: 'POST', path: '/sign-in/email-otp', body: { email: 'staff@example.test', otp: 5, name: null } } },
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
  // odd shapes hand back
  { name: 'verify-authentication: empty response (TS)', req: { method: 'POST', path: '/passkey/verify-authentication', body: { response: {} } } },
  { name: 'verify-authentication: no challenge cookie', req: { method: 'POST', path: '/passkey/verify-authentication', body: { response: { id: 'Y3JlZDE', rawId: 'Y3JlZDE', type: 'public-key', response: { clientDataJSON: b64u('{}'), authenticatorData: b64u('x'.repeat(37)), signature: 'AA' } } } } },
  // Google start
  { name: 'social: start', req: { method: 'POST', path: '/sign-in/social', body: { provider: 'google', callbackURL: '/orders' } } },
  { name: 'social: untrusted callback', req: { method: 'POST', path: '/sign-in/social', body: { provider: 'google', callbackURL: 'https://evil.example/x' } } },
  { name: 'social: protocol-relative callback', req: { method: 'POST', path: '/sign-in/social', body: { provider: 'google', callbackURL: '//evil.example' } } },
  { name: 'social: disableRedirect', req: { method: 'POST', path: '/sign-in/social', body: { provider: 'google', callbackURL: 'http://localhost:3300/x', disableRedirect: true } } },
  { name: 'callback: no state', req: { method: 'GET', path: '/callback/google?code=code-new' } },
  { name: 'callback: unknown state', req: { method: 'GET', path: '/callback/google?code=code-new&state=nope' } },
]

await otpRow('staff@example.test', '246810')
await otpRow('newbie@example.test', '135791')
await otpRow('unverified@example.test', '112233')
await otpRow('late@example.test', '999999', 0, -1)
await otpRow('tries@example.test', '444444', 3)

for (const c of cases) await run(c)

// ---- flows: several requests per side (fresh challenges and states), then one comparison ----
async function flow(name: string, steps: (call: (r: Req) => Promise<Res>) => Promise<Res>) {
  if (PROBE) return
  const before = JSON.stringify(await snap(oRs))
  const ts = await steps((r) => tsCall(r))
  const backs: string[] = []
  const rs = await steps(async (r) => {
    const x = await rsCall(r)
    if (x.fallback) backs.push(x.fallback)
    return x
  })
  const a = { status: ts.status, empty: ts.empty, body: mask(ts.body), cookies: ts.cookies.map(maskCookie), headers: mask(ts.headers) }
  const b = { status: rs.status, empty: rs.empty, body: mask(rs.body), cookies: rs.cookies.map(maskCookie), headers: mask(rs.headers) }
  const [dbA, dbB] = [await snap(oTs), await snap(oRs)]
  if (backs.length) {
    back++
    console.log(`FALLBACK ${name}: ${backs.join('; ')}${before !== JSON.stringify(dbB) && !eq(dbA, dbB) ? ' (replay differs!)' : ''}`)
  } else if (eq(a, b) && eq(dbA, dbB)) {
    pass++
    console.log(`ok   ${name}`)
  } else {
    fail++
    fails.push(name)
    console.log(`FAIL ${name}`)
    if (!eq(a, b)) console.log('  TS:', JSON.stringify(a), '\n  RS:', JSON.stringify(b))
    if (!eq(dbA, dbB)) console.log('  DB TS:', JSON.stringify(dbA), '\n  DB RS:', JSON.stringify(dbB))
  }
}
const check = (name: string, ok: boolean, note = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${note ? ` (${note})` : ''}`)
  if (ok) pass++
  else {
    fail++
    fails.push(name)
  }
}

// The sign-in code email Rust wrote to the fake sender equals TS's own render for the code it stored.
if (!PROBE) {
  const { renderEmail } = await import('../../../packages/notifications/src/templates/index.ts')
  const mails = (() => {
    try {
      return readFileSync(MAIL_FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { to: string; template: string; subject: string; text: string; html: string })
    } catch {
      return []
    }
  })()
  const [row] = await oRs`select value from verification where identifier = 'sign-in-otp-owner@example.test' order by created_at desc limit 1`
  const code = String(row?.value ?? '').split(':')[0] ?? ''
  const mail = mails.find((m) => m.to === 'owner@example.test')
  const want = await renderEmail('login_code', { storeName: siteConfig.brand.name, customerName: '', totalLabel: '', lines: [], paymentMethodLabel: '', code })
  check('otp send: Rust email = TS render', !!mail && mail.template === 'login_code' && mail.subject === want.subject && mail.text === want.text && mail.html === want.html, mail ? '' : 'no email captured')
  check('otp send: no email for an unknown address on verification', !mails.some((m) => m.to === 'ghost@example.test'))
  // No cf-connecting-ip (and TRUSTED_PROXY=none): the admin route's limit still counts, in the
  // shared 'unknown' bucket, and per email; it is never switched off.
  if (redis) {
    const byIp = Number(await redis.send('ZCARD', ['ratelimit:admin-otp-send:ip:unknown']))
    const byEmail = Number(await redis.send('ZCARD', ['ratelimit:admin-otp-send:email:owner@example.test']))
    check('send code without cf-connecting-ip: counted per IP bucket and per email', byIp > 0 && byEmail > 0, byIp > 0 && byEmail > 0 ? '' : `ip ${byIp}, email ${byEmail}`)
  }
}

// ---- passkeys: a software authenticator (made-up P-256 key) ----
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string }
const COSE = Buffer.concat([
  Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
  Buffer.from(jwk.x, 'base64url'),
  Buffer.from([0x22, 0x58, 0x20]),
  Buffer.from(jwk.y, 'base64url'),
])
const CRED = Buffer.from('parity-credential-0001')
const RP_HASH = createHash('sha256').update(new URL(BASE_URL).hostname).digest()
const u32 = (n: number) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
const authData = (flags: number, counter: number, attested: boolean) =>
  Buffer.concat([RP_HASH, Buffer.from([flags]), u32(counter), attested ? Buffer.concat([Buffer.alloc(16), Buffer.from([0, CRED.length]), CRED, COSE]) : Buffer.alloc(0)])
const cborText = (t: string) => Buffer.concat([Buffer.from([0x60 + t.length]), Buffer.from(t)])
const cborBytes = (b: Buffer) => Buffer.concat([b.length < 256 ? Buffer.from([0x58, b.length]) : Buffer.from([0x59, b.length >> 8, b.length & 255]), b])
const clientData = (type: string, challenge: string, origin = ORIGIN) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))
const registration = (challenge: string) => {
  const att = Buffer.concat([Buffer.from([0xa3]), cborText('fmt'), cborText('none'), cborText('attStmt'), Buffer.from([0xa0]), cborText('authData'), cborBytes(authData(0x45, 0, true))])
  return {
    id: b64u(CRED),
    rawId: b64u(CRED),
    type: 'public-key',
    response: { clientDataJSON: b64u(clientData('webauthn.create', challenge)), attestationObject: b64u(att), transports: ['internal', 'hybrid'] },
    clientExtensionResults: {},
    authenticatorAttachment: 'platform',
  }
}
const assertion = (challenge: string, counter: number, opts: { flags?: number; origin?: string; tamper?: boolean } = {}) => {
  const ad = authData(opts.flags ?? 0x05, counter, false)
  const cd = clientData('webauthn.get', challenge, opts.origin)
  const sig = signData('sha256', Buffer.concat([ad, createHash('sha256').update(cd).digest()]), { key: privateKey, dsaEncoding: 'der' })
  if (opts.tamper) sig[sig.length - 1] ^= 1
  return {
    id: b64u(CRED),
    rawId: b64u(CRED),
    type: 'public-key',
    response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(sig), userHandle: b64u('authp_staff') },
    clientExtensionResults: {},
  }
}
const challengeOf = (res: Res) => String((res.body as { challenge?: string } | null)?.challenge ?? '')
const pkCookie = (res: Res) => cookieFrom(res, 'better-auth.better-auth-passkey')
const staff = sessCookie(tok('staff'))

await flow('passkey: register', async (call) => {
  const opt = await call({ method: 'GET', path: '/passkey/generate-register-options', cookie: staff })
  return call({ method: 'POST', path: '/passkey/verify-registration', body: { response: registration(challengeOf(opt)), name: ' Parity key ' }, cookie: `${staff}; ${pkCookie(opt)}` })
})
await flow('passkey: register, wrong challenge', async (call) => {
  const opt = await call({ method: 'GET', path: '/passkey/generate-register-options', cookie: staff })
  return call({ method: 'POST', path: '/passkey/verify-registration', body: { response: registration('not-the-challenge') }, cookie: `${staff}; ${pkCookie(opt)}` })
})
const signIn = (counter: number, opts: Parameters<typeof assertion>[2] = {}) => async (call: (r: Req) => Promise<Res>) => {
  const opt = await call({ method: 'GET', path: '/passkey/generate-authenticate-options' })
  return call({ method: 'POST', path: '/passkey/verify-authentication', body: { response: assertion(challengeOf(opt), counter, opts) }, cookie: pkCookie(opt) })
}
await flow('passkey: sign in', signIn(1))
await flow('passkey: sign in, counter replayed', signIn(1))
await flow('passkey: sign in, bad signature', signIn(2, { tamper: true }))
await flow('passkey: sign in, other origin', signIn(3, { origin: 'https://evil.example' }))
await flow('passkey: sign in, challenge reused', async (call) => {
  const opt = await call({ method: 'GET', path: '/passkey/generate-authenticate-options' })
  const body = { response: assertion(challengeOf(opt), 4) }
  await call({ method: 'POST', path: '/passkey/verify-authentication', body, cookie: pkCookie(opt) })
  return call({ method: 'POST', path: '/passkey/verify-authentication', body: { response: assertion(challengeOf(opt), 5) }, cookie: pkCookie(opt) })
})
await flow('passkey: sign in, challenge expired', async (call) => {
  const opt = await call({ method: 'GET', path: '/passkey/generate-authenticate-options' })
  await both((sql) => sql`update verification set expires_at = now() - interval '1 minute' where value like '%"type":"authentication"%'`)
  return call({ method: 'POST', path: '/passkey/verify-authentication', body: { response: assertion(challengeOf(opt), 6) }, cookie: pkCookie(opt) })
})

// ---- Google: start on each side, then the callback with the fake token server's code ----
const google = (code: string | null, opts: { noCookie?: boolean; error?: string } = {}) => async (call: (r: Req) => Promise<Res>) => {
  const start = await call({ method: 'POST', path: '/sign-in/social', body: { provider: 'google', callbackURL: '/orders', newUserCallbackURL: '/welcome', errorCallbackURL: '/login' } })
  const state = new URL(String((start.body as { url?: string } | null)?.url ?? 'https://x.invalid/')).searchParams.get('state') ?? ''
  const q = new URLSearchParams({ state })
  if (code) q.set('code', code)
  if (opts.error) q.set('error', opts.error)
  return call({ method: 'GET', path: `/callback/google?${q}`, cookie: opts.noCookie ? undefined : cookieFrom(start, 'better-auth.state') })
}
await flow('google: new member', google('code-new'))
await flow('google: link to verified member', google('code-owner'))
await flow('google: linked member again', google('code-owner'))
await flow('google: Google says unverified', google('code-unver'))
await flow('google: member email unverified', google('code-localunver'))
await flow('google: no email', google('code-noemail'))
await flow('google: bad code', google('code-bad'))
await flow('google: no code', google(null))
await flow('google: Google error', google(null, { error: 'access_denied' }))
await flow('google: state cookie missing', google('code-new', { noCookie: true }))
if (!PROBE) {
  const { symmetricDecrypt } = await import(Bun.resolveSync('better-auth/crypto', join(API_DIR, '../auth')))
  const [acc] = await oRs`select a.access_token from account a join "user" u on u.id = a.user_id where u.email = 'owner@example.test' and a.provider_id = 'google'`
  const plain = acc ? await symmetricDecrypt({ key: SECRET, data: String(acc.access_token) }).catch(() => null) : null
  check('google: Rust-encrypted token opens with TS symmetricDecrypt', plain === 'ya29.code-owner')
}

// ---- step-up (`reauth.*`): TS router in process vs api-rs /api/rpc ----
if (!PROBE) {
  const from = (spec: string) => import(Bun.resolveSync(spec, API_DIR))
  const { call: orpcCall, ORPCError } = await from('@orpc/server')
  // The package entry first: importing the router file alone trips an import cycle (oauthConsent).
  await import('../../../packages/api/src/index')
  const { appRouter } = await import('../../../packages/api/src/routers/_app')
  const { procedureAt } = await import('../../../packages/api/src/mcp/action-catalogue')
  const dbTs = createDb(appUrl(TS_DB))
  const tsMail: unknown[] = []
  const platformEmail = {
    transport: {
      fromEmail: 'noreply@example.test',
      fromName: siteConfig.brand.name,
      channel: () => ({
        send: async (m: unknown) => {
          tsMail.push(m)
          return { ok: true }
        },
      }),
    },
  }
  const noLimit = { hit: async (_k: string, _w: number, now: number) => ({ count: 1, oldestMs: now }) }
  const dbRs = createDb(appUrl(RS_DB))
  // The TS router in process as `cookie`, on either copy (a Rust hand-back is replayed through TS
  // on the RS copy, like the admin does, so the copies stay comparable).
  const tsOn = (db: unknown, auth: unknown, cookie: string) => async (path: string, input: unknown): Promise<{ status: number; body?: unknown; fallback?: string }> => {
    try {
      const out = await orpcCall(procedureAt(appRouter, path), input, {
        context: { db, auth, headers: new Headers({ cookie, 'user-agent': 'auth-parity/1.0' }), rateLimit: noLimit, platformEmail, appUrl: BASE_URL, notifications: { add: async () => undefined } },
        path: path.split('.'),
      } as never)
      return { status: 200, body: { json: out } }
    } catch (e) {
      if (e instanceof ORPCError) return { status: (e as { status: number }).status, body: { json: JSON.parse(JSON.stringify((e as { toJSON(): unknown }).toJSON())) } }
      return { status: 500, body: { error: String(e) } }
    }
  }
  const rsRpc = async (path: string, input: unknown) => {
    const res = await fetch(`${RS}/api/rpc/${path.replaceAll('.', '/')}`, {
      method: 'POST',
      headers: { cookie: staff, 'user-agent': 'auth-parity/1.0', 'content-type': 'application/json' },
      body: JSON.stringify(input === undefined ? {} : { json: input, meta: [] }),
    })
    const text = await res.text()
    if (res.headers.get('x-api-rs') === 'fallback') return { ...(await tsOn(dbRs, authRsDb, staff)(path, input)), fallback: res.headers.get('x-api-rs-reason') ?? text }
    return { status: res.status, body: JSON.parse(text) as unknown }
  }
  const tsRpc = tsOn(dbTs, authTs, staff)
  const stepFlow = async (name: string, steps: (rpc: (p: string, i: unknown) => Promise<{ status: number; body?: unknown; fallback?: string }>) => Promise<{ status: number; body?: unknown; fallback?: string }>) => {
    const ts = await steps(tsRpc)
    const backs: string[] = []
    const rs = await steps(async (p, i) => {
      const r = await rsRpc(p, i)
      if (r.fallback) backs.push(r.fallback)
      return r
    })
    const [dbA, dbB] = [await snap(oTs), await snap(oRs)]
    if (backs.length) {
      back++
      console.log(`FALLBACK ${name}: ${backs.join('; ')}`)
      return
    }
    const a = { status: ts.status, body: mask(ts.body) }
    const b = { status: rs.status, body: mask(rs.body) }
    if (eq(a, b) && eq(dbA, dbB)) {
      pass++
      console.log(`ok   ${name}`)
    } else {
      fail++
      fails.push(name)
      console.log(`FAIL ${name}\n  TS: ${JSON.stringify(a)}\n  RS: ${JSON.stringify(b)}`)
      if (!eq(dbA, dbB)) console.log('  DB TS:', JSON.stringify(dbA), '\n  DB RS:', JSON.stringify(dbB))
    }
  }
  await stepFlow('step-up: status', (rpc) => rpc('reauth.status', undefined))
  await stepFlow('step-up: verify with nothing', (rpc) => rpc('reauth.verify', {}))
  await stepFlow('step-up: passkey options', (rpc) => rpc('reauth.passkeyOptions', undefined))
  const stepPasskey = (counter: number, flags = 0x05) => async (rpc: (p: string, i: unknown) => Promise<{ status: number; body?: unknown }>) => {
    const opt = await rpc('reauth.passkeyOptions', undefined)
    const challenge = String((opt.body as { json?: { challenge?: string } })?.json?.challenge ?? '')
    return rpc('reauth.verify', { passkeyResponse: assertion(challenge, counter, { flags }) })
  }
  await stepFlow('step-up: passkey without user verification', stepPasskey(20, 0x01))
  await stepFlow('step-up: passkey', stepPasskey(21))
  await stepFlow('step-up: status after', (rpc) => rpc('reauth.status', undefined))
  await stepFlow('step-up: passkey response null', (rpc) => rpc('reauth.verify', { passkeyResponse: null }))
  // These two need Redis on the Rust side (AUTH_REDIS_URL); without it they hand back.
  await stepFlow('step-up: send code', (rpc) => rpc('reauth.sendOtp', undefined))
  await stepFlow('step-up: wrong code', (rpc) => rpc('reauth.verify', { otp: '000000' }))

  // ---- staff invitations: staff.invite (owner) then invitations.accept (the invitee) ----
  const SID = st?.id as string
  await both(async (sql) => {
    await sql`insert into "user" (id, name, email, email_verified, created_at, updated_at) values
      ('authp_inv', 'Invitee', 'invitee@example.test', true, ${T0}, ${T0}), ('authp_inv2', 'Invitee 2', 'invitee2@example.test', true, ${T0}, ${T0}),
      ('authp_inv3', 'Invitee 3', 'invitee3@example.test', true, ${T0}, ${T0})`
    await sql`insert into session (id, expires_at, token, created_at, updated_at, ip_address, user_agent, user_id, active_organization_id) values
      ('authp_s_inv', now() + interval '7 days' - interval '1 hour', ${tok('inv')}, now() - interval '1 hour', now() - interval '1 hour', '', 'parity', 'authp_inv', null),
      ('authp_s_inv2', now() + interval '7 days' - interval '1 hour', ${tok('inv2')}, now() - interval '1 hour', now() - interval '1 hour', '', 'parity', 'authp_inv2', null),
      ('authp_s_inv3', now() + interval '7 days' - interval '1 hour', ${tok('inv3')}, now() - interval '1 hour', now() - interval '1 hour', '', 'parity', 'authp_inv3', null)`
    // An invitation from before store roles were recorded (no store_invitation row).
    await sql`insert into invitation (id, organization_id, email, role, status, expires_at, inviter_id, created_at)
      values ('authpinvnorole', ${ORG}, 'invitee3@example.test', 'member', 'pending', now() + interval '2 days', 'authp_owner', now())`
    const [own] = await sql`select id from role where store_id = ${SID} and slug = 'owner'`
    await sql`insert into store_member (id, store_id, user_id, role_id, status) select gen_random_uuid(), ${SID}, 'authp_owner', ${own?.id ?? null}, 'active'
      where not exists (select 1 from store_member where store_id = ${SID} and user_id = 'authp_owner')`
    await sql`insert into store_plan (id, store_id, plan, status, unlimited) select gen_random_uuid(), ${SID}, 'growth', 'active', true where not exists (select 1 from store_plan where store_id = ${SID})`
  })
  const roleOf = async (slug: string) => String((await oTs`select id from role where store_id = ${SID} and slug = ${slug}`)[0]?.id ?? '00000000-0000-4000-8000-000000000000')
  const [staffRole, ownerRole] = [await roleOf('staff'), await roleOf('owner')]
  const rpcAs = (cookie: string) => ({
    ts: tsOn(dbTs, authTs, cookie),
    rs: async (path: string, input: unknown): Promise<{ status: number; body?: unknown; fallback?: string }> => {
      const res = await fetch(`${RS}/api/rpc/${path.replaceAll('.', '/')}`, {
        method: 'POST',
        headers: { cookie, 'user-agent': 'auth-parity/1.0', 'content-type': 'application/json' },
        body: JSON.stringify(input === undefined ? {} : { json: input, meta: [] }),
      })
      const text = await res.text()
      if (res.headers.get('x-api-rs') === 'fallback') return { ...(await tsOn(dbRs, authRsDb, cookie)(path, input)), fallback: res.headers.get('x-api-rs-reason') ?? text }
      return { status: res.status, body: JSON.parse(text) as unknown }
    },
  })
  type Rpc = (p: string, i: unknown) => Promise<{ status: number; body?: unknown; fallback?: string }>
  const ownerC = sessCookie(tok('fresh'))
  const [inv1, inv2, ownerAs] = [rpcAs(sessCookie(tok('inv'))), rpcAs(sessCookie(tok('inv2'))), rpcAs(ownerC)]
  const invFlow = async (name: string, steps: (as: (who: ReturnType<typeof rpcAs>) => Rpc) => Promise<{ status: number; body?: unknown; fallback?: string }>) => {
    const ts = await steps((who) => who.ts)
    const backs: string[] = []
    const rs = await steps((who) => async (p, i) => {
      const r = await who.rs(p, i)
      if (r.fallback) backs.push(r.fallback)
      return r
    })
    const [dbA, dbB] = [await snap(oTs), await snap(oRs)]
    if (backs.length) {
      back++
      console.log(`FALLBACK ${name}: ${backs.join('; ')}`)
      return
    }
    const a = { status: ts.status, body: mask(ts.body) }
    const b = { status: rs.status, body: mask(rs.body) }
    if (eq(a, b) && eq(dbA, dbB)) {
      pass++
      console.log(`ok   ${name}`)
    } else {
      fail++
      fails.push(name)
      console.log(`FAIL ${name}\n  TS: ${JSON.stringify(a)}\n  RS: ${JSON.stringify(b)}`)
      if (!eq(dbA, dbB)) console.log('  DB TS:', JSON.stringify(dbA), '\n  DB RS:', JSON.stringify(dbB))
    }
  }
  const invite = (email: string, roleId = staffRole) => (as: (w: ReturnType<typeof rpcAs>) => Rpc) => as(ownerAs)('staff.invite', { email, roleId })
  const idOf = (r: { body?: unknown }) => String((r.body as { json?: { id?: string } })?.json?.id ?? 'none')
  await invFlow('invite: unknown role', invite('invitee@example.test', '00000000-0000-4000-8000-000000000000'))
  await invFlow('invite: owner role', invite('invitee@example.test', ownerRole))
  await invFlow('invite: bad email', invite('not-an-email'))
  await invFlow('invite: bad role id, email missing', (as) => as(ownerAs)('staff.invite', { roleId: 'not-a-uuid' }))
  await invFlow('invite: already a member', invite('staff@example.test'))
  await invFlow('invite: by a plain member', (as) => as(rpcAs(staff))('staff.invite', { email: 'invitee@example.test', roleId: staffRole }))
  let firstMail = ''
  await invFlow('invite: invitee', async (as) => {
    const r = await invite('Invitee@Example.test')(as)
    firstMail ||= JSON.stringify(tsMail.at(-1) ?? null)
    return r
  })
  await invFlow('invite: invitee again', invite('invitee@example.test'))
  await invFlow('accept: missing invitation', (as) => as(inv1)('invitations.accept', { id: 'nope' }))
  await invFlow('accept: wrong person, then the invitee, then again', async (as) => {
    const [row] = await (as(inv1) === inv1.ts ? oTs : oRs)`select id from invitation where email = 'invitee@example.test' and status = 'pending'`
    const id = String(row?.id ?? 'none')
    const wrong = await as(inv2)('invitations.accept', { id })
    const ok = await as(inv1)('invitations.accept', { id })
    const again = await as(inv1)('invitations.accept', { id })
    return { status: wrong.status * 1000000 + ok.status * 1000 + again.status, body: { wrong: wrong.body, ok: ok.body, again: again.body } }
  })
  await invFlow('invite + accept: second invitee', async (as) => {
    const r = await invite('invitee2@example.test')(as)
    return as(inv2)('invitations.accept', { id: idOf(r) })
  })
  await invFlow('accept: invitation without a recorded role (system roles seeded)', (as) =>
    as(rpcAs(sessCookie(tok('inv3'))))('invitations.accept', { id: 'authpinvnorole' }),
  )
  void firstMail
  // The invitation email Rust wrote to the fake sender equals TS's own render of what TS sent.
  {
    const { renderEmail } = await import('../../../packages/notifications/src/templates/index.ts')
    const rsMails = readFileSync(MAIL_FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { to: string; template: string; subject: string; text: string; html: string })
    const tsSent = inviteMail.find((m) => m.to === 'invitee@example.test')
    const rsSent = rsMails.find((m) => m.to === 'invitee@example.test' && m.template === 'staff_invite')
    const want = tsSent ? await renderEmail('staff_invite', tsSent.data as never) : null
    const unId = (t: string) => t.replace(/accept-invitation\/[A-Za-z0-9]{32}/g, 'accept-invitation/<id>')
    check(
      'invite email: Rust email = TS render',
      !!want && !!rsSent && unId(rsSent.subject) === unId(want.subject) && unId(rsSent.text) === unId(want.text) && unId(rsSent.html) === unId(want.html),
      !want ? 'TS sent none' : !rsSent ? 'Rust sent none' : '',
    )
  }

  // ---- Account → change email and Delete my account (ba/account_more.rs, unswept when written) ----
  // The codes are random on each side, so a case writes a known code over the stored one on that
  // side's own copy before it confirms. The emails Rust wrote to the fake sender are compared with
  // TS's own render of the same values. The delete needs SETTINGS_SECRET (TS reads it; Rust hands
  // back without it) and every limit needs AUTH_REDIS_URL on the Rust side.
  await both(async (sql) => {
    await sql`insert into "user" (id, name, email, email_verified, created_at, updated_at) values
      ('authp_chg', 'Changer', 'chg@example.test', true, ${T0}, ${T0}), ('authp_del', 'Leaver', 'del@example.test', true, ${T0}, ${T0})`
    await sql`insert into member (id, organization_id, user_id, role, created_at) values ('authp_m_del', ${ORG}, 'authp_del', 'member', ${T0})`
    await sql`insert into store_member (id, store_id, user_id, role_id, status)
      select gen_random_uuid(), ${SID}, 'authp_del', r.id, 'active' from role r where r.store_id = ${SID} and r.slug = 'staff' limit 1`
    await sql`insert into session (id, expires_at, token, created_at, updated_at, ip_address, user_agent, user_id, active_organization_id) values
      ('authp_s_chg', now() + interval '7 days' - interval '1 hour', ${tok('chg')}, now() - interval '1 hour', now() - interval '1 hour', '', 'parity', 'authp_chg', null),
      ('authp_s_del', now() + interval '7 days' - interval '1 hour', ${tok('del')}, now() - interval '1 hour', now() - interval '1 hour', '', 'parity', 'authp_del', ${ORG})`
  })
  const chg = rpcAs(sessCookie(tok('chg')))
  const del = rpcAs(sessCookie(tok('del')))
  await invFlow('change email: not an email (zod)', (as) => as(chg)('account.requestEmailChange', { newEmail: 'nope' }))
  await invFlow('change email: own address', (as) => as(chg)('account.requestEmailChange', { newEmail: 'CHG@example.test' }))
  await invFlow('change email: an address someone uses (no code goes out)', (as) => as(chg)('account.requestEmailChange', { newEmail: 'staff@example.test' }))
  await invFlow('change email: code to the new address', (as) => as(chg)('account.requestEmailChange', { newEmail: 'Chg-New@Example.test' }))
  await invFlow('change email: confirm, 5 digits (zod)', (as) => as(chg)('account.confirmEmailChange', { newEmail: 'chg-new@example.test', otp: '12345' }))
  await invFlow('change email: confirm, wrong code', (as) => as(chg)('account.confirmEmailChange', { newEmail: 'chg-new@example.test', otp: '000000' }))
  await invFlow('change email: confirm, own address', (as) => as(chg)('account.confirmEmailChange', { newEmail: 'chg@example.test', otp: '123456' }))
  await invFlow('change email: confirm, no code asked for', (as) => as(chg)('account.confirmEmailChange', { newEmail: 'other@example.test', otp: '123456' }))
  await invFlow('change email: confirm', async (as) => {
    await (as(chg) === chg.ts ? oTs : oRs)`update verification set value = '424242:1' where identifier = 'change-email-otp-chg@example.test-chg-new@example.test'`
    return as(chg)('account.confirmEmailChange', { newEmail: 'Chg-New@example.test', otp: ' 424242 ' })
  })
  await invFlow('change email: confirm again', (as) => as(chg)('account.confirmEmailChange', { newEmail: 'chg-new@example.test', otp: '424242' }))
  await invFlow('delete account: owner asks for a code', (as) => as(ownerAs)('account.sendDeletionCode', undefined))
  await invFlow('delete account: code', (as) => as(del)('account.sendDeletionCode', undefined))
  await invFlow('delete account: typed email differs', (as) => as(del)('account.deleteAccount', { email: 'someone@example.test', otp: '123456' }))
  await invFlow('delete account: 7 digits (zod)', (as) => as(del)('account.deleteAccount', { email: 'del@example.test', otp: '1234567' }))
  await invFlow('delete account: wrong code', (as) => as(del)('account.deleteAccount', { email: ' DEL@example.test ', otp: '000000' }))
  await invFlow('delete account: owner, typed right', (as) => as(ownerAs)('account.deleteAccount', { email: 'owner@example.test', otp: '123456' }))
  await invFlow('delete account: right code', async (as) => {
    await (as(del) === del.ts ? oTs : oRs)`update verification set value = '515151:1' where identifier = 'email-verification-otp-del@example.test'`
    return as(del)('account.deleteAccount', { email: 'del@example.test', otp: '515151' })
  })
  {
    const { renderEmail } = await import('../../../packages/notifications/src/templates/index.ts')
    const rsMails = readFileSync(MAIL_FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { to: string; template: string; subject: string; text: string; html: string })
    const noOrder = { customerName: '', totalLabel: '', lines: [], paymentMethodLabel: '' }
    const sent = tsMail as { to: { email: string }; template: string; data: Record<string, unknown> }[]
    for (const [template, to] of [['email_change_code', 'chg-new@example.test'], ['email_changed', 'chg@example.test'], ['account_deletion_code', 'del@example.test']] as const) {
      const m = rsMails.find((x) => x.to === to && x.template === template)
      const code = /^(\d{6}) /.exec(m?.subject ?? '')?.[1] ?? ''
      const data = template === 'email_changed' ? { ...noOrder, storeName: siteConfig.brand.name, emailChange: { newEmail: 'c\u2022\u2022\u2022@example.test' } } : { ...noOrder, storeName: siteConfig.brand.name, code }
      const want = await renderEmail(template, data as never)
      // TS's own send (the change code goes through Better Auth's hook instead: `codes`).
      const tsSaw = template === 'email_change_code' ? codes.some((c) => c.email === to && c.type === 'change-email') : sent.some((x) => x.to.email === to && x.template === template)
      check(
        `${template} email: Rust email = TS render, TS sent one too`,
        !!m && m.subject === want.subject && m.text === want.text && m.html === want.html && tsSaw,
        !m ? 'Rust sent none' : !tsSaw ? 'TS sent none' : 'bytes differ',
      )
    }
  }
}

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
fakeGoogle.stop(true)
redis?.close()
rmSync(MAIL_FILE, { force: true })
await oTs.end()
await oRs.end()
for (const db of [TS_DB, RS_DB]) {
  await admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${db}' and pid <> pg_backend_pid()`)
  if (!process.env.AUTH_KEEP) await admin.unsafe(`drop database if exists "${db}"`)
}
await admin.end()
process.exit(fail ? 1 : 0)
