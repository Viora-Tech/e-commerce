/**
 * Built-form posts parity: `POST /forms/<slug>/submit` done by the Rust server
 * (`src/actions/forms.rs`) against Next's `submitCustomForm` (lib/custom-form-view.ts, its few
 * lines copied here around the real `checkSubmission` / `saveSubmission` / `publicFormBySlug`,
 * `storeAppsSettings`, `clientIp` and the Redis rate limiter), on a SCRATCH copy of the local
 * database only (DATABASE_URL = the `app` login on the copy; the store must have the Forms app).
 *
 * Each case sends the same bytes twice, each side from its own IP (`cf-connecting-ip`,
 * TRUSTED_PROXY=cloudflare): once to TS, once to Rust. A Rust hand-back (501 + x-rs-fallback)
 * is then done by TS, as Next does. Compared per case: the status, the exact JSON text, and every
 * row each side wrote (the submission row: form, data with the `at` times blanked, files,
 * submitter name and email, ip pattern; its outbox event: type and payload). The rate limit is
 * checked on one shared bucket (TS and Rust count the same posts). No file storage is touched:
 * TS's files go to an in-memory fake, and Rust hands every post with a file back.
 *
 * Run (repo root): RS_BIN=<built storefront-rs> DATABASE_URL=postgres://app:...@localhost/<copy>
 *   FORMS_STORE=<store id> FORMS_OTHER_STORE=<store without the app> bunx vitest run
 *   --config apps/storefront-rs/tools/actions_parity/forms.vitest.config.mts
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { createDb, withStore } from '@commerce/db'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  checkRateLimit,
  clientIp,
  createRedisRateLimitStore,
  rateLimitKey,
  storeAppsSettings,
} from '../../../../packages/core/src/index'
import {
  checkSubmission,
  createCustomForm,
  FORM_LIMITS,
  FORMS_ID,
  type FormFileStorage,
  type IncomingFile,
  publicFormBySlug,
  saveSubmission,
} from '../../../../packages/plugin-forms/src/server'
import { sharedRedis } from '../../../../packages/queue/src/index'

process.env.TRUSTED_PROXY = 'cloudflare'
const app = createDb(process.env.DATABASE_URL as string)
const STORE = process.env.FORMS_STORE as string
const OTHER = process.env.FORMS_OTHER_STORE as string
const PORT = Number(process.env.RS_FORMS_PORT ?? 4641)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
const redis = sharedRedis(process.env.REDIS_URL ?? 'redis://localhost:6379')
const limiter = createRedisRateLimitStore(redis)
const RUN = Math.floor(Math.random() * 200) + 20
const tally = { cases: 0, rustDid: 0, fallbacks: {} as Record<string, number>, rows: 0, mismatches: 0 }
const SUFFIX = Math.random().toString(36).slice(2, 7)

let rust: ChildProcess | null = null

// ---------- Next's submitCustomForm, around the real code ----------

const SUBMIT_RULE = { limit: 5, windowMs: 10 * 60_000 }
const HONEYPOT = 'company_website_url'
const memoryStorage: FormFileStorage = {
  put: async () => {},
  get: async () => null,
  delete: async () => {},
}

type Answer = { status: number; body: string }

async function tsSubmit(storeId: string, slug: string, request: Request): Promise<Answer> {
  const run = async () => {
    const ip = clientIp(request.headers)
    const length = Number(request.headers.get('content-length') ?? 0)
    if (length > FORM_LIMITS.postBytes + 512 * 1024) {
      return { ok: false, error: 'invalid', fields: { _files: 'filesTotal' } } as const
    }
    const limited = await checkRateLimit(
      limiter,
      rateLimitKey('custom-form:ip', `${storeId}:${ip}`),
      SUBMIT_RULE,
    )
    if (!limited.ok) return { ok: false, error: 'limited' } as const
    const body = await request.formData().catch(() => null)
    if (!body) return { ok: false, error: 'failed' } as const
    const trap = body.get(HONEYPOT)
    if (typeof trap === 'string' && trap.trim() !== '') return { ok: true } as const
    const values: Record<string, string> = {}
    const files: IncomingFile[] = []
    for (const [key, value] of body.entries()) {
      if (typeof value === 'string') values[key] = value
      else if (value.size > 0 && files.length < 40) {
        files.push({
          key,
          name: value.name,
          type: value.type,
          bytes: new Uint8Array(await value.arrayBuffer()),
        })
      }
    }
    return withStore(app, storeId, async (tx) => {
      if (!(await storeAppsSettings(tx, storeId)).installed.includes(FORMS_ID)) {
        return { ok: false, error: 'closed' } as const
      }
      const form = await publicFormBySlug(tx, slug)
      if (form?.status !== 'active') return { ok: false, error: 'closed' } as const
      const checked = checkSubmission(form.fields, values, files)
      if (!checked.ok) return { ok: false, error: 'invalid', fields: checked.errors } as const
      const storage = checked.files.length > 0 ? memoryStorage : null
      await saveSubmission(tx, storeId, form, { data: checked.data, files: checked.files, ip }, storage)
      return { ok: true } as const
    })
  }
  try {
    const result = await run()
    const status = result.ok ? 200 : result.error === 'limited' ? 429 : 422
    return { status, body: JSON.stringify(result) }
  } catch (err) {
    return { status: 500, body: `thrown: ${(err as Error).message.slice(0, 80)}` }
  }
}

// ---------- posts ----------

type Part = { name: string; value: string } | { name: string; filename: string; type: string; bytes: Uint8Array }

const enc = new TextEncoder()

function multipart(parts: Part[], boundary = '----WebKitFormBoundaryRsForms7x'): { type: string; bytes: Uint8Array } {
  const chunks: Uint8Array[] = []
  for (const p of parts) {
    if ('value' in p) {
      chunks.push(enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"\r\n\r\n${p.value}\r\n`))
    } else {
      chunks.push(
        enc.encode(
          `--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"; filename="${p.filename}"\r\nContent-Type: ${p.type}\r\n\r\n`,
        ),
      )
      chunks.push(p.bytes, enc.encode('\r\n'))
    }
  }
  chunks.push(enc.encode(`--${boundary}--\r\n`))
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const bytes = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    bytes.set(c, at)
    at += c.length
  }
  return { type: `multipart/form-data; boundary=${boundary}`, bytes }
}

type Post = { type: string; bytes: Uint8Array }

const request = (post: Post, ip: string) =>
  new Request('http://shop.test/forms/x/submit', {
    method: 'POST',
    headers: {
      'content-type': post.type,
      'content-length': String(post.bytes.length),
      'cf-connecting-ip': ip,
    },
    body: post.bytes,
  })

async function rustSubmit(storeId: string, slug: string, post: Post, ip: string): Promise<Answer & { why: string | null }> {
  const res = await fetch(`${BASE}/forms/${slug}/submit`, {
    method: 'POST',
    headers: { 'content-type': post.type, 'x-store-id': storeId, 'cf-connecting-ip': ip },
    body: post.bytes,
  })
  const body = await res.text()
  if (res.status === 501) {
    const why = res.headers.get('x-rs-fallback') ?? 'unknown'
    // As Next does: its own route takes the post.
    return { ...(await tsSubmit(storeId, slug, request(post, ip))), why }
  }
  return { status: res.status, body, why: null }
}

// ---------- rows ----------

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function blankTimes(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(blankTimes)
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [
        k,
        k === 'at' && typeof x === 'string' && ISO.test(x) ? '<at>' : blankTimes(x),
      ]),
    )
  }
  return v
}

async function rowsOf(storeId: string, ip: string) {
  return withStore(app, storeId, async (tx) => {
    const subs = (await tx.execute(
      sql`select id, form_id, data, files, submitter_name, submitter_email, ip from custom_form_submission where ip = ${ip} order by created_at, id`,
    )) as unknown as Record<string, unknown>[]
    const out = []
    for (const s of subs) {
      const events = (await tx.execute(
        sql`select type, payload from outbox_event where payload->>'formSubmissionId' = ${String(s.id)}`,
      )) as unknown as { type: string; payload: Record<string, unknown> }[]
      out.push({
        form: s.form_id,
        data: blankTimes(s.data),
        // A file's storage name is a fresh random uuid on each side.
        files: (s.files as { path: string }[]).map((f) => ({
          ...f,
          path: f.path.replace(/[0-9a-f-]{36}(\.\w+)$/, '<uuid>$1'),
        })),
        name: s.submitter_name,
        email: s.submitter_email,
        events: events.map((e) => ({ type: e.type, payload: { ...e.payload, formSubmissionId: '<own id>' } })),
        eventIdsMatch: events.every((e) => e.payload.formSubmissionId === s.id),
      })
    }
    return out
  })
}

// ---------- the forms ----------

const slugs: Record<string, string> = {}

async function makeForm(name: string, status: 'active' | 'closed' | 'draft', fields: unknown[]) {
  const slug = `rsf-${name}-${SUFFIX}`
  await withStore(app, STORE, (tx) =>
    createCustomForm(tx, STORE, { title: `RS ${name}`, slug, description: '', fields, settings: {}, status }),
  )
  slugs[name] = slug
}

let caseNo = 0

/** One case: the same post (or posts) through TS and through Rust, compared. */
async function same(label: string, name: string, posts: Post[], storeId = STORE) {
  caseNo++
  const slug = slugs[name] ?? name
  const tsIp = `10.${RUN}.${caseNo}.1`
  const rsIp = `10.${RUN}.${caseNo}.2`
  const ts: Answer[] = []
  const rs: Answer[] = []
  for (const p of posts) ts.push(await tsSubmit(storeId, slug, request(p, tsIp)))
  for (const p of posts) {
    const r = await rustSubmit(storeId, slug, p, rsIp)
    if (r.why) tally.fallbacks[r.why] = (tally.fallbacks[r.why] ?? 0) + 1
    else tally.rustDid++
    rs.push({ status: r.status, body: r.body })
  }
  const tsRows = await rowsOf(storeId, tsIp)
  const rsRows = await rowsOf(storeId, rsIp)
  tally.cases++
  tally.rows += rsRows.length
  const ok = JSON.stringify(ts) === JSON.stringify(rs) && JSON.stringify(tsRows) === JSON.stringify(rsRows)
  if (!ok) {
    tally.mismatches++
    console.log(`MISMATCH ${label}\n TS ${JSON.stringify(ts)} ${JSON.stringify(tsRows)}\n RS ${JSON.stringify(rs)} ${JSON.stringify(rsRows)}`)
  }
  expect({ label, answers: rs, rows: rsRows }).toEqual({ label, answers: ts, rows: tsRows })
  return { ts, rs }
}

const text = (o: Record<string, string>): Part[] => Object.entries(o).map(([name, value]) => ({ name, value }))
const post = (o: Record<string, string>, extra: Part[] = []) => multipart([...text(o), ...extra])
const strokes = (s: number[][][]) => JSON.stringify(s)
const GOOD_SIG = strokes([[[10, 10], [120, 40], [200, 20]]])

const full = {
  company_name: 'Viora India',
  contact_person_name: 'Asha Rao',
  details: 'Line one\r\nLine two',
  email: 'asha@example.in',
  phone: '+91 98765 43210',
  model: 'Wooting 80HE',
  site: 'https://example.in/a?b=1',
  ok: 'yes',
  sign: GOOD_SIG,
  'sign.name': '  Asha Rao ',
}

beforeAll(async () => {
  const bin = process.env.RS_BIN
  if (!bin || !STORE || !OTHER) throw new Error('RS_BIN, FORMS_STORE and FORMS_OTHER_STORE are needed')
  await makeForm('all', 'active', [
    { label: 'Company Name', type: 'text', required: true },
    { label: 'Contact Person Name', type: 'text' },
    { label: 'Details', key: 'details', type: 'textarea' },
    { label: 'Email', type: 'email', required: true },
    { label: 'Phone', type: 'phone' },
    { label: 'Model', type: 'select', options: ['Wooting 80HE', 'Kunai', 'Ünïcode'] },
    { label: 'Site', type: 'url' },
    { label: 'Invoice', type: 'file' },
    { label: 'Ok', type: 'agreement', required: true, help: 'I, {contact_person_name}, confirm {company_name} agrees ({nope}) {{company_name}}.' },
    { label: 'Sign', type: 'signature', required: true },
  ])
  await makeForm('optional', 'active', [
    { label: 'Your name', type: 'text' },
    { label: 'Note', type: 'textarea' },
    { label: 'Agree', type: 'agreement' },
    { label: 'Signature', type: 'signature' },
    { label: 'Mail', type: 'email' },
  ])
  await makeForm('needfile', 'active', [
    { label: 'Name', type: 'text' },
    { label: 'Proof', type: 'file', required: true, maxFiles: 1, maxFileMb: 2 },
  ])
  await makeForm('numbers', 'active', [
    { label: 'b', type: 'text', required: true },
    { label: '10', type: 'text', required: true },
    { label: '2', type: 'email', required: true },
    { label: 'Contact', type: 'text', required: true },
  ])
  await makeForm('proto', 'active', [{ label: 'Constructor', type: 'text' }])
  await makeForm('closed', 'closed', [{ label: 'Name', type: 'text' }])
  await makeForm('draft', 'draft', [{ label: 'Name', type: 'text' }])
  rust = spawn(bin, [], {
    env: {
      ...process.env,
      DATABASE_URL_DIRECT: process.env.DATABASE_URL,
      RS_ALLOW_UNSIGNED: '1',
      SETTINGS_SECRET: 'rs-forms-parity-not-real',
      TRUSTED_PROXY: 'cloudflare',
      PORT: String(PORT),
      CACHE_SECS: '0',
      POOL: '4',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let i = 0; i < 300; i++) {
    const up = await fetch(`http://127.0.0.1:${PORT}/healthz`).then(
      (r) => r.ok,
      () => false,
    )
    if (up) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('storefront-rs did not start')
})

afterAll(async () => {
  rust?.kill()
  console.log(`FORMS PARITY ${JSON.stringify(tally)}`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `TALLY forms ${JSON.stringify(tally)}\n`)
  const keys = await redis.keys(`ratelimit:custom-form:ip:*:10.${RUN}.*`)
  if (keys.length) await redis.del(...keys)
  redis.disconnect()
  await app.$client.end()
})

describe('built-form posts: Rust = Next', () => {
  it('keeps a full post with the same rows and outbox event', async () => {
    const { rs } = await same('full', 'all', [post(full)])
    expect(rs[0]?.status).toBe(200)
  })

  it('refuses an empty post with the same field codes', async () => {
    await same('empty', 'all', [post({})])
    await same('blank values', 'all', [post({ company_name: '   ', email: '\u00a0', ok: '', sign: '[]' })])
  })

  it('checks each kind of answer like TS', async () => {
    const bad: Record<string, string>[] = [
      { email: 'asha@example' },
      { email: 'a b@c.de' },
      { email: 'á@exämple.in' },
      { phone: '12345' },
      { phone: '١٢٣٤٥٦٧' },
      { phone: '(+91) 98765-43210' },
      { phone: '+91\u00a098765\u200a43210' },
      { model: 'kunai' },
      { model: ' Kunai ' },
      { model: 'Ünïcode' },
      { site: 'example.in' },
      { site: 'ftp://example.in' },
      { site: 'http:/example.in' },
      { site: 'HTTPS://EXAMPLE.IN' },
      { site: 'https://exa mple.in' },
      { site: 'https://例え.jp' },
      { site: 'javascript:alert(1)' },
      { ok: 'YES' },
      { ok: ' yes ' },
      { ok: 'no' },
      { company_name: '\u0085Viora' },
      { company_name: '\ufeffViora\u3000' },
    ]
    for (const b of bad) await same(`answer ${JSON.stringify(b)}`, 'all', [post({ ...full, ...b })])
  })

  it('reads signatures like contracts', async () => {
    const sigs: Record<string, string>[] = [
      { sign: strokes([[[0, 0], [10, 0]]]) },
      { sign: strokes([[[0, 0], [100, 0]]]), 'sign.name': 'A' },
      { sign: strokes([[[0, 0], [100, 0]]]), 'sign.name': '' },
      { sign: '[[[0.0,0],[1e2,0]]]' },
      { sign: '[[[0,0],[601,0]]]' },
      { sign: '[[[0,0],[100,-1]]]' },
      { sign: '[[[0,0,0],[100,0]]]' },
      { sign: '[[[0,0],[100.5,0]]]' },
      { sign: '[[]]' },
      { sign: 'not json' },
      { sign: '{"a":1}' },
      { sign: strokes(Array.from({ length: 61 }, () => [[0, 0], [100, 0]])) },
      { sign: strokes(Array.from({ length: 9 }, () => Array.from({ length: 450 }, (_, i) => [i % 600, i % 200]))) },
      { sign: ` ${GOOD_SIG}\n` },
      { 'sign.name': 'Ásha 😀' },
    ]
    for (const s of sigs) await same(`signature ${JSON.stringify(s).slice(0, 80)}`, 'all', [post({ ...full, ...s })])
    const noSig: Record<string, string> = { ...full }
    delete noSig.sign
    delete noSig['sign.name']
    await same('signature missing', 'all', [post(noSig)])
    await same('optional nothing', 'optional', [post({})])
    await same('optional name only', 'optional', [post({ 'signature.name': 'Asha' })])
    await same('optional drawn', 'optional', [post({ signature: GOOD_SIG, 'signature.name': 'Asha', agree: 'yes' })])
  })

  it('cuts long answers like TS', async () => {
    await same('long text', 'all', [post({ ...full, company_name: 'x'.repeat(700), details: 'é'.repeat(6000) })])
    await same('emoji', 'all', [post({ ...full, company_name: '😀 Viora 🇮🇳', details: 'tab\there' })])
    await same('cut in a pair', 'all', [post({ ...full, company_name: `${'a'.repeat(499)}😀` })])
    await same('name over 200', 'optional', [post({ 'your_name': 'n'.repeat(300), mail: `${'m'.repeat(260)}@x.in` })])
  })

  it('keeps the last of a repeated key and drops unknown keys', async () => {
    await same('repeat + unknown', 'all', [
      multipart([...text({ ...full }), { name: 'company_name', value: 'Second' }, { name: 'extra', value: 'dropped' }]),
    ])
  })

  it('takes the honeypot like TS', async () => {
    await same('honeypot', 'all', [post({ ...full, [HONEYPOT]: 'http://spam' })])
    await same('honeypot blank', 'all', [post({ ...full, [HONEYPOT]: '  ' })])
    await same('honeypot on a closed form', 'closed', [post({ [HONEYPOT]: 'x' })])
  })

  it('answers closed like TS', async () => {
    await same('closed', 'closed', [post({ name: 'A' })])
    await same('draft', 'draft', [post({ name: 'A' })])
    await same('no such form', 'rsf-none', [post({ name: 'A' })])
    await same('no Forms app', 'rsf-none', [post({ name: 'A' })], OTHER)
  })

  it('orders error keys like a JS object', async () => {
    await same('numbers', 'numbers', [post({})])
    await same('numbers partly', 'numbers', [post({ '2': 'bad', b: 'x' })])
  })

  it('hands back what Rust leaves to Next', async () => {
    const pdf = enc.encode('%PDF-1.4 tiny')
    await same('file', 'needfile', [post({ name: 'A' }, [{ name: 'proof', filename: 'a.pdf', type: 'application/pdf', bytes: pdf }])])
    await same('empty file part', 'needfile', [post({ name: 'A' }, [{ name: 'proof', filename: '', type: 'application/octet-stream', bytes: new Uint8Array() }])])
    await same('empty file, optional field', 'all', [post(full, [{ name: 'invoice', filename: '', type: 'application/octet-stream', bytes: new Uint8Array() }])])
    const url = enc.encode(new URLSearchParams(full).toString())
    await same('urlencoded', 'all', [{ type: 'application/x-www-form-urlencoded', bytes: url }])
    await same('proto key', 'proto', [post({ constructor: 'x' })])
    await same('proto key missing', 'proto', [post({})])
    await same('broken multipart', 'all', [{ type: 'multipart/form-data; boundary=zz', bytes: enc.encode('--zz\r\nnope') }])
  })

  it('counts posts in one bucket with TS', async () => {
    await same('rate limit', 'optional', Array.from({ length: 7 }, () => post({ note: 'hi' })))
    // Mixed: 3 by TS, then Rust from the same IP: the third Rust post is the sixth.
    caseNo++
    const ip = `10.${RUN}.${caseNo}.9`
    const answers: number[] = []
    for (let i = 0; i < 3; i++) answers.push((await tsSubmit(STORE, slugs.optional as string, request(post({ note: 'a' }), ip))).status)
    for (let i = 0; i < 3; i++) answers.push((await rustSubmit(STORE, slugs.optional as string, post({ note: 'b' }), ip)).status)
    expect(answers).toEqual([200, 200, 200, 200, 200, 429])
  })
})
