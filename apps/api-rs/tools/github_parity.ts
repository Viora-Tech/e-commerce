/**
 * Parity for `POST /api/github/webhook` (group `github-webhook`, `src/next_routes/github.rs`): the
 * TS route (imported and called in process) against api-rs over HTTP, delivery by delivery, on
 * two throwaway copies of `<base>` (`<base>_gh_ts`, `<base>_gh_rs`) with the same made-up bug
 * reports. Each case compares status, `content-type`, body, every `bug_report` row (fresh times
 * masked) and the Redis state (the seen ids and the rate count). A hand-back (501
 * `x-api-rs: fallback`) is replayed through the TS route on the RS copy, as the admin-spa server
 * does. No GitHub call: no `GITHUB_ISSUES_TOKEN`, no `ADMIN_URL` mail (reports that would be told
 * hand back before any write in Rust, and TS on both copies runs the same code).
 *
 *   cd apps/api-rs/tools
 *   PARCELS_WT=<this checkout> PARCELS_SPA=<installed checkout> GH_BASE_DB=<base> \
 *     bun --no-env-file --preload ./v1_db/preload.ts ./github_parity.ts setup
 *   (start api-rs: DATABASE_URL=postgres://app:app@localhost:5432/<base>_gh_rs,
 *    REDIS_URL=<PARITY_REDIS_RS>, API_RS_ROUTES=github-webhook, GITHUB_WEBHOOK_SECRET as below)
 *     ... ./github_parity.ts run    (API_RS, default http://127.0.0.1:4702)
 *     ... ./github_parity.ts drop
 */
import { createHmac } from 'node:crypto'
import { join } from 'node:path'

const WT = (process.env.PARCELS_WT ?? '').replace(/\\/g, '/')
const SPA = (process.env.PARCELS_SPA ?? '').replace(/\\/g, '/')
if (!WT || !SPA) throw new Error('PARCELS_WT and PARCELS_SPA must be set')
const MODE = process.argv[2] ?? 'run'
const BASE = process.env.GH_BASE_DB ?? 'commerce_apirs'
const TS_DB = `${BASE}_gh_ts`
const RS_DB = `${BASE}_gh_rs`
const PG = 'localhost:5432'
const ownerUrl = (db: string) => `postgres://postgres:postgres@${PG}/${db}`
const appUrl = (db: string) => `postgres://app:app@${PG}/${db}`
const REDIS_TS = process.env.PARITY_REDIS_TS ?? 'redis://127.0.0.1:6379/9'
const REDIS_RS = process.env.PARITY_REDIS_RS ?? 'redis://127.0.0.1:6379/10'
const RS = process.env.API_RS ?? 'http://127.0.0.1:4702'
export const SECRET = 'gh-parity-webhook-secret-0123456789'

const postgres = (await import(Bun.resolveSync('postgres', join(SPA, 'packages/db')))).default
const IORedis = (await import(Bun.resolveSync('ioredis', join(SPA, 'packages/queue')))).default

const rid = (n: number) => `0d0e8f0e-0000-4000-8000-${String(n).padStart(12, '0')}`
/** Made-up reports: (n, issue, status, reply, replyAt, commentId, fixSha). */
const REPORTS: [
  number,
  number,
  string,
  string | null,
  string | null,
  string | null,
  string | null,
][] = [
  [1, 9001, 'received', null, null, null, null],
  [2, 9001, 'in_progress', 'Looking', '2026-12-30T10:00:00.000Z', '501', null],
  [3, 9002, 'fixed', null, null, null, 'abc123'],
  [4, 9003, 'wont_fix', 'No', '2026-12-31T10:00:00.000Z', '700', null],
  [5, 9004, 'live', null, null, null, null],
  [6, 9005, 'received', null, null, null, null],
  [7, 9006, 'fixed', null, null, null, 'beef01'],
]

async function keys(url: string) {
  const r = new IORedis(url, { maxRetriesPerRequest: 1 })
  const k: string[] = [
    ...(await r.keys('ratelimit:github-webhook:*')),
    ...(await r.keys('github-webhook:*')),
  ]
  if (k.length) await r.del(...k)
  r.disconnect()
}

if (MODE === 'setup' || MODE === 'drop') {
  const admin = postgres(ownerUrl('postgres'), { max: 1 })
  for (const db of [TS_DB, RS_DB]) {
    await admin.unsafe(
      `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${db}' and pid <> pg_backend_pid()`,
    )
    await admin.unsafe(`drop database if exists "${db}"`)
  }
  if (MODE === 'setup') {
    for (const db of [TS_DB, RS_DB]) {
      await admin.unsafe(`create database "${db}" template "${BASE}"`)
      const sql = postgres(ownerUrl(db), { max: 1 })
      const [a] =
        await sql`select s.id, sm.user_id from store s join store_member sm on sm.store_id = s.id order by s.created_at limit 1`
      for (const [n, issue, status, reply, at, cid, sha] of REPORTS)
        await sql`insert into bug_report (id, store_id, reporter_user_id, reporter_email, reporter_name, title, description, page, github_issue_number, status, staff_reply, staff_reply_at, staff_reply_comment_id, fix_commit_sha, closed_at, status_changed_at, created_at, updated_at)
          values (${rid(n)}, ${a?.id}, ${a?.user_id}, 'gh@example.test', 'GH parity', ${`Report ${n}`}, 'x', '/orders', ${issue}, ${status}, ${reply}, ${at}, ${cid}, ${sha}, ${status === 'fixed' ? '2026-12-29T10:00:00Z' : null}, '2026-12-28T10:00:00Z', ${`2026-12-28T10:00:0${n}Z`}, '2026-12-28T10:00:00Z')`
      await sql.end()
    }
  }
  await admin.end()
  for (const u of [REDIS_TS, REDIS_RS]) await keys(u)
  console.log(MODE === 'setup' ? `made ${TS_DB} and ${RS_DB}` : `dropped ${TS_DB} and ${RS_DB}`)
  process.exit(0)
}

// ---- run ----
process.env.DATABASE_URL = appUrl(TS_DB)
process.env.DATABASE_URL_OWNER = ownerUrl(TS_DB)
process.env.REDIS_URL = REDIS_TS
process.env.AUTH_SECRET = 'api-rs-gh-parity-secret-0123456789abcdef'
process.env.SETTINGS_SECRET = 'dev-only-settings-secret'
process.env.GITHUB_WEBHOOK_SECRET = SECRET
process.env.GITHUB_ISSUES_REPO = 'Acme/issues'
process.env.GITHUB_CODE_REPO = 'Acme/code'
delete process.env.GITHUB_ISSUES_TOKEN
process.env.NODE_ENV = 'development'
;(await import(Bun.resolveSync('evlog', join(SPA, 'packages/api')))).initLogger({ enabled: false })
const { createDb } = await import('../../../packages/db/src/client')
const route = await import(`${WT}/apps/admin/src/app/api/github/webhook/route.ts`)
const dbTs = createDb(appUrl(TS_DB))
const dbRs = createDb(appUrl(RS_DB))
const redisTs = new IORedis(REDIS_TS, { maxRetriesPerRequest: null })
const redisRs = new IORedis(REDIS_RS, { maxRetriesPerRequest: null })
const sqlTs = postgres(ownerUrl(TS_DB), { max: 1 })
const sqlRs = postgres(ownerUrl(RS_DB), { max: 1 })
const g = globalThis as { __commerceDb?: unknown; __commerceRedis?: unknown }
async function tsOn(side: 'ts' | 'rs', req: Request) {
  g.__commerceDb = side === 'ts' ? dbTs : dbRs
  g.__commerceRedis = side === 'ts' ? redisTs : redisRs
  return route.POST(req) as Promise<Response>
}
const health = await fetch(`${RS}/healthz`)
  .then((r) => r.ok)
  .catch(() => false)
if (!health) throw new Error(`api-rs is not answering at ${RS}`)

type Case = {
  label: string
  event: string
  body?: string
  payload?: unknown
  sig?: string | null
  delivery?: string
}
const sign = (body: string) =>
  `sha256=${createHmac('sha256', SECRET).update(body, 'utf8').digest('hex')}`
function request(c: Case, base: string) {
  const body = c.body ?? JSON.stringify(c.payload ?? {})
  const h = new Headers({ 'content-type': 'application/json', 'x-github-event': c.event })
  const sig = c.sig === undefined ? sign(body) : c.sig
  if (sig !== null) h.set('x-hub-signature-256', sig)
  if (c.delivery) h.set('x-github-delivery', c.delivery)
  return new Request(`${base}/api/github/webhook`, { method: 'POST', headers: h, body })
}
/** The route runs on Node (Next), where `Response.json` says `application/json` and a string body
 * `text/plain;charset=UTF-8`; this harness runs it on Bun, which words both differently. */
const nodeType = (t: string | null) =>
  t === null
    ? 'text/plain;charset=UTF-8'
    : t === 'application/json;charset=utf-8'
      ? 'application/json'
      : t
const seen = async (r: Response, bun = false) => ({
  status: r.status,
  type: bun ? nodeType(r.headers.get('content-type')) : r.headers.get('content-type'),
  body: await r.text(),
})
const rows = async (sql: typeof sqlTs) =>
  JSON.stringify(
    (
      await sql`select id, status, staff_reply, staff_reply_at, staff_reply_comment_id, fix_commit_sha, closed_at, live_at, status_changed_at, synced_at, updated_at from bug_report where id::text like '0d0e8f0e-%' order by id`
    ).map((r) => {
      const fresh = (d: Date | null) =>
        d && Math.abs(Date.now() - d.getTime()) < 10 * 60_000 ? '<now>' : (d?.toISOString() ?? null)
      return {
        ...r,
        status_changed_at: fresh(r.status_changed_at),
        synced_at: fresh(r.synced_at),
        updated_at: fresh(r.updated_at),
        staff_reply_at: fresh(r.staff_reply_at),
        live_at: fresh(r.live_at),
      }
    }),
  )
const redisState = async (r: InstanceType<typeof IORedis>) =>
  `seen=${(await r.zrange('github-webhook:seen', 0, -1)).join(',')} rate=${await r.zcard('ratelimit:github-webhook:deliveries')}`

let pass = 0
let fail = 0
let backs = 0
async function compare(c: Case) {
  const ts = await seen(await tsOn('ts', request(c, 'http://localhost:3200')), true)
  const raw = await fetch(request(c, RS))
  let rs: Awaited<ReturnType<typeof seen>>
  let back = ''
  if (raw.status === 501 && raw.headers.get('x-api-rs') === 'fallback') {
    back = raw.headers.get('x-api-rs-reason') ?? '?'
    await raw.text()
    backs++
    rs = await seen(await tsOn('rs', request(c, 'http://localhost:3200')), true)
  } else rs = await seen(raw)
  const probs: string[] = []
  if (JSON.stringify(ts) !== JSON.stringify(rs))
    probs.push(`answer ts ${JSON.stringify(ts)} rs ${JSON.stringify(rs)}`)
  const [a, b] = [await rows(sqlTs), await rows(sqlRs)]
  if (a !== b) probs.push(`rows\n    ts ${a}\n    rs ${b}`)
  const [x, y] = [await redisState(redisTs), await redisState(redisRs)]
  if (x !== y) probs.push(`redis ts ${x} rs ${y}`)
  const label = `${c.label}${back ? ` [hand-back: ${back}]` : ''}`
  if (probs.length) {
    fail++
    console.log(`DIFF ${label}\n  ${probs.join('\n  ')}`)
  } else {
    pass++
    console.log(`ok   ${label} ${ts.status} ${ts.body.slice(0, 80)}`)
  }
}

const iss = (action: string, number: unknown, extra: Record<string, unknown> = {}) => ({
  action,
  issue: { number, ...extra },
  repository: { full_name: 'acme/ISSUES' },
})
const cmt = (
  action: string,
  number: number,
  id: unknown,
  body: string,
  assoc = 'MEMBER',
  at: string | undefined = '2027-01-01T09:00:00Z',
) => ({
  action,
  issue: { number },
  comment: { id, body, author_association: assoc, created_at: at },
  repository: { full_name: 'Acme/issues' },
})
const cases: Case[] = [
  { label: 'no signature', event: 'issues', payload: iss('closed', 9001), sig: null },
  { label: 'wrong signature', event: 'issues', payload: iss('closed', 9001), sig: 'sha256=00' },
  { label: 'sha1 prefix', event: 'issues', payload: iss('closed', 9001), sig: 'sha1=abc' },
  { label: 'signed, not JSON', event: 'issues', body: '{nope' },
  { label: 'signed, BOM body', event: 'issues', body: '\uFEFF{}' },
  { label: 'unknown event', event: 'star', payload: {} },
  {
    label: 'another repository',
    event: 'issues',
    payload: { ...iss('closed', 9001), repository: { full_name: 'x/y' } },
  },
  { label: 'issues.opened (ignored)', event: 'issues', payload: iss('opened', 9001) },
  { label: 'issue number 1.5', event: 'issues', payload: iss('labeled', 1.5, {}) },
  {
    label: 'labeled in-progress: received moves',
    event: 'issues',
    payload: { ...iss('labeled', 9001), label: { name: 'In-Progress' } },
    delivery: 'd-1',
  },
  {
    label: 'same delivery again (duplicate)',
    event: 'issues',
    payload: { ...iss('labeled', 9001), label: { name: 'In-Progress' } },
    delivery: 'd-1',
  },
  {
    label: 'labeled wontfix',
    event: 'issues',
    payload: { ...iss('labeled', 9001), label: { name: 'wontfix' } },
    delivery: 'd-2',
  },
  {
    label: 'reopened a fixed report',
    event: 'issues',
    payload: iss('reopened', 9002),
    delivery: 'd-3',
  },
  {
    label: 'closed → fixed (needs GitHub + notify)',
    event: 'issues',
    payload: iss('closed', 9001, { closed_at: '2027-01-01T08:00:00Z' }),
    delivery: 'd-4',
  },
  {
    label: 'closed → fixed, a report moves (GitHub + notify)',
    event: 'issues',
    payload: iss('closed', 9005, { closed_at: '2027-01-01T08:00:00Z' }),
    delivery: 'd-4b',
  },
  {
    label: 'closed not planned → wont_fix',
    event: 'issues',
    payload: iss('closed', 9004, { state_reason: 'not_planned' }),
    delivery: 'd-5',
  },
  {
    label: 'comment created by team',
    event: 'issue_comment',
    payload: cmt('created', 9003, 801, '  It is fixed in the next release.  '),
    delivery: 'd-6',
  },
  {
    label: 'comment internal',
    event: 'issue_comment',
    payload: cmt('created', 9003, 802, 'Internal: check logs'),
  },
  {
    label: 'comment by outsider',
    event: 'issue_comment',
    payload: cmt('created', 9003, 803, 'me too', 'NONE'),
  },
  {
    label: 'comment with a secret',
    event: 'issue_comment',
    payload: cmt('created', 9001, 804, 'token=abcdef123456 and code 123456 Bearer xyz.abc'),
  },
  {
    label: 'comment edited (same id)',
    event: 'issue_comment',
    payload: cmt('edited', 9003, 801, 'Edited text'),
  },
  {
    label: 'older comment created',
    event: 'issue_comment',
    payload: cmt('created', 9003, 805, 'older', 'OWNER', '2026-01-01T00:00:00Z'),
  },
  {
    label: 'comment no created_at',
    event: 'issue_comment',
    payload: cmt('created', 9004, 806, 'no time', 'COLLABORATOR', undefined),
  },
  {
    label: 'comment odd time',
    event: 'issue_comment',
    payload: cmt('created', 9004, 807, 'odd', 'MEMBER', '2027-01-01 10:00'),
  },
  {
    label: 'comment non-ASCII',
    event: 'issue_comment',
    payload: cmt('created', 9004, 808, 'Fixed ✅'),
  },
  { label: 'comment deleted', event: 'issue_comment', payload: cmt('deleted', 9003, 801, '') },
  {
    label: 'comment on a pull request',
    event: 'issue_comment',
    payload: { ...cmt('created', 9003, 809, 'x'), issue: { number: 9003, pull_request: {} } },
  },
  {
    label: 'push to main with a fixed report',
    event: 'push',
    payload: {
      ref: 'refs/heads/main',
      after: 'def456',
      commits: [{ id: 'abc123' }],
      repository: { full_name: 'Acme/code' },
    },
  },
  {
    label: 'push to another branch',
    event: 'push',
    payload: { ref: 'refs/heads/dev', after: 'x', repository: { full_name: 'Acme/code' } },
  },
  {
    label: 'merged PR into main',
    event: 'pull_request',
    payload: {
      action: 'closed',
      pull_request: { merged: true, base: { ref: 'main' }, merge_commit_sha: 'fff' },
      repository: { full_name: 'Acme/code' },
    },
  },
  {
    label: 'unknown issue',
    event: 'issues',
    payload: { ...iss('labeled', 123456), label: { name: 'wontfix' } },
  },
]
for (const c of cases) await compare(c)
// A release with no fixed report left: answered by Rust.
for (const sql of [sqlTs, sqlRs])
  await sql`update bug_report set status = 'live' where status = 'fixed' and id::text like '0d0e8f0e-%'`
await compare({
  label: 'push to main, nothing fixed waiting',
  event: 'push',
  payload: {
    ref: 'refs/heads/main',
    after: 'eee',
    commits: [],
    repository: { full_name: 'Acme/code' },
  },
})
// The rate limit: 300 already in the window on both sides, then one more.
const now = Date.now()
for (const r of [redisTs, redisRs]) {
  await r.del('ratelimit:github-webhook:deliveries')
  for (let i = 0; i < 300; i++)
    await r.zadd(
      'ratelimit:github-webhook:deliveries',
      now - 20_000 + i,
      `${now - 20_000 + i}-seed${i}`,
    )
}
await compare({ label: 'rate limit: 301st', event: 'star', payload: {} })
console.log(`\n${pass} same, ${fail} different, ${backs} handed back`)
for (const u of [REDIS_TS, REDIS_RS]) await keys(u)
await Promise.all([sqlTs.end(), sqlRs.end()])
redisTs.disconnect()
redisRs.disconnect()
process.exit(fail ? 1 : 0)
