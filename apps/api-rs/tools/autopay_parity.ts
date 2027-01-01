/**
 * Parity for the UPI AutoPay webhook (`POST /api/billing/autopay-webhook`, group `autopay`): the TS
 * route handler, imported and called in process on one throwaway database, against api-rs over
 * HTTP on an identical copy, one signed Razorpay event after another. After each event it
 * compares the answer (status, body, content type), the rows of every table the webhook writes
 * (new ids and fresh times masked), the Razorpay calls (one local fake per side) and the emails
 * (the platform account on SES, one local fake per side). Never calls Razorpay or SES.
 *
 *   TS_ROOT=<checkout with node_modules and this branch's TS files> API_RS_BIN=<api-rs.exe> \
 *   AP_TEMPLATE=<a migrated database, e.g. commerce_test_ap_core> \
 *   bun --no-env-file apps/api-rs/tools/autopay_parity.ts
 *
 * The databases `autopay_pw_seed/ts/rs` are created from AP_TEMPLATE and dropped at the end.
 * Postgres: the docker-compose one (postgres/postgres owner, app/app), or PG_HOST/PG_PORT.
 */
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { FAKE_KEY_ID, FAKE_KEY_SECRET, startRazorpayFake } from './razorpay_fake'

const HERE = resolve(import.meta.dir, '../../..')
const TS_ROOT = resolve(process.env.TS_ROOT ?? HERE)
const RS = process.env.API_RS ?? 'http://127.0.0.1:4721'
const RS_OFF = process.env.API_RS_OFF ?? 'http://127.0.0.1:4722'
const TEMPLATE = process.env.AP_TEMPLATE ?? 'commerce_test_ap_core'
const PG = `${process.env.PG_HOST ?? '127.0.0.1'}:${process.env.PG_PORT ?? '5432'}`
const url = (role: 'owner' | 'app', db: string) =>
  role === 'owner' ? `postgres://postgres:postgres@${PG}/${db}` : `postgres://app:app@${PG}/${db}`

const SOURCES = [
  'apps/admin/src/app/api/billing/autopay-webhook/route.ts',
  'packages/core/src/billing/autopay.ts',
  'packages/core/src/billing/service.ts',
  'packages/core/src/billing/emails.ts',
  'packages/db/src/billing-schema.ts',
]
for (const f of SOURCES) {
  if (!readFileSync(join(TS_ROOT, f)).equals(readFileSync(join(HERE, f)))) {
    console.error(`TS_ROOT's ${f} differs from this repo's: refusing to compare`)
    process.exit(2)
  }
}

// The route imports '@/lib/db', marked `server-only`: that guard only matters inside Next.
Bun.plugin({
  name: 'server-only-shim',
  setup(b) {
    b.onLoad({ filter: /server-only[\\/]index\.js$/ }, () => ({
      contents: 'export {}',
      loader: 'js',
    }))
  },
})

const postgres = (await import(Bun.resolveSync('postgres', join(TS_ROOT, 'packages/db')))).default
const admin = postgres(url('owner', 'postgres'), { max: 1, onnotice: () => {} })
const DBS = { seed: 'autopay_pw_seed', ts: 'autopay_pw_ts', rs: 'autopay_pw_rs' }
for (const d of Object.values(DBS))
  await admin.unsafe(`drop database if exists "${d}" with (force)`)
await admin.unsafe(`create database "${DBS.seed}" template "${TEMPLATE}"`)

// Made-up values only.
const WEBHOOK_SECRET = 'autopay-parity-hook-secret'
const SETTINGS = 'autopay-parity-settings-0123456789'
const rzp = { ts: startRazorpayFake(), rs: startRazorpayFake() }
const sesSeen = { ts: [] as unknown[], rs: [] as unknown[] }
const sesFake = (side: 'ts' | 'rs') =>
  Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const body = await req.text()
      if (req.method === 'POST' && new URL(req.url).pathname === '/v2/email/outbound-emails') {
        sesSeen[side].push(JSON.parse(body))
        return Response.json({ MessageId: `msg-${side}-${sesSeen[side].length}` })
      }
      return Response.json({ message: 'not faked' }, { status: 404 })
    },
  })
const ses = { ts: sesFake('ts'), rs: sesFake('rs') }
const common = {
  PLATFORM_RAZORPAY_KEY_ID: FAKE_KEY_ID,
  PLATFORM_RAZORPAY_KEY_SECRET: FAKE_KEY_SECRET,
  PLATFORM_RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
  SETTINGS_SECRET: SETTINGS,
  STOREFRONT_URL: 'http://localhost:3100',
  SENDER_EMAIL_PROVIDER: 'ses',
  SENDER_EMAIL_FALLBACK: 'none',
  SES_REGION: 'ap-south-1',
  SES_ACCESS_KEY_ID: 'AKIAFAKEAUTOPAY',
  SES_SECRET_ACCESS_KEY: 'fake-autopay-secret',
  PLATFORM_EMAIL_FROM: 'billing@platform.example.test',
  PLATFORM_EMAIL_NAME: 'Koomerce',
  REDIS_URL: 'redis://127.0.0.1:1',
  NODE_ENV: 'test',
}

// ---- seed (TS helpers), then two identical copies
process.env.DATABASE_URL = url('app', DBS.seed)
process.env.DATABASE_URL_OWNER = url('owner', DBS.seed)
const dbm = await import(join(TS_ROOT, 'packages/db/src/index.ts'))
const seeds = await import(join(TS_ROOT, 'packages/core/src/testing/usage-seed.ts'))
const core = await import(join(TS_ROOT, 'packages/core/src/index.ts'))
const { eq } = await import(Bun.resolveSync('drizzle-orm', join(TS_ROOT, 'packages/db')))
const seedOwner = dbm.createDb(url('owner', DBS.seed))
const seedApp = dbm.createDb(url('app', DBS.seed))
const salesStoreId: string = await seeds.seedSalesStore(seedOwner)
const storeId: string = await seeds.seedStore(seedOwner, 'asha')
const trialStore: string = await seeds.seedStore(seedOwner, 'bina')
const billing = {
  salesStoreId,
  settingsSecret: SETTINGS,
  salesStorefrontUrl: 'http://localhost:3100',
}
await seedOwner
  .update(dbm.store)
  .set({ contactEmail: 'owner@asha.example.test' })
  .where(eq(dbm.store.id, storeId))
// Paid time left until a fixed day in the future: the first charge's period starts there.
await seeds.seedPaidPeriod(
  seedOwner,
  storeId,
  'starter',
  new Date('2026-12-20T00:00:00Z'),
  new Date('2027-01-20T00:00:00Z'),
)
await seedOwner.insert(dbm.autopayMandate).values([
  { storeId, plan: 'starter', interval: 'month', subscriptionId: 'sub_pw_a', status: 'created' },
  {
    storeId: trialStore,
    plan: 'growth',
    interval: 'month',
    subscriptionId: 'sub_pw_b',
    status: 'active',
  },
])
// Last month's per-order fees, due on their own pay link: they ride on the first plan bill.
const fee = await core.placeSalesOrder(seedApp, billing, storeId, {
  lines: [{ sku: 'usage-fee-starter', unitPricePaise: 11_800 }],
  note: () => 'fees',
})
await seedOwner
  .insert(dbm.usageBill)
  .values({
    storeId,
    month: '2026-11',
    ordersCounted: 10,
    feeOrders: 10,
    feePaise: 10_000,
    totalPaise: 11_800,
    salesOrderId: fee.id,
    salesOrderNumber: fee.number,
    status: 'due',
  })
// A half-made charge (the bill committed, the capture did not) for pay_pw_half on bina's store.
await core.createPlanBill(
  seedApp,
  trialStore,
  {
    plan: 'growth',
    interval: 'month',
    periodStart: new Date('2027-02-01T00:00:00Z'),
    autopayPaymentId: 'pay_pw_half',
    actorName: core.AUTOPAY_ACTOR,
  },
  billing,
)
await seedOwner.$client.end()
await seedApp.$client.end()
await admin.unsafe(`create database "${DBS.ts}" template "${DBS.seed}"`)
await admin.unsafe(`create database "${DBS.rs}" template "${DBS.seed}"`)

// ---- the two sides
Object.assign(process.env, common, {
  DATABASE_URL: url('app', DBS.ts),
  DATABASE_URL_OWNER: url('owner', DBS.ts),
  PLATFORM_SALES_STORE_ID: salesStoreId,
  RAZORPAY_BASE_URL: rzp.ts.url,
  AWS_ENDPOINT_URL_SESV2: `http://127.0.0.1:${ses.ts.port}`,
})
const spawned: ReturnType<typeof Bun.spawn>[] = []
const rsEnv = (extra: Record<string, string>) => {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    ...common,
    ...extra,
  }
  return env
}
if (process.env.API_RS_BIN) {
  const start = (port: string, extra: Record<string, string>) =>
    spawned.push(
      Bun.spawn([process.env.API_RS_BIN as string], {
        env: rsEnv({
          PORT: port,
          AUTH_SECRET: 'autopay-parity-auth-0123456789',
          DATABASE_URL: url('app', DBS.rs),
          PLATFORM_SALES_STORE_ID: salesStoreId,
          RAZORPAY_BASE_URL: rzp.rs.url,
          AWS_ENDPOINT_URL_SESV2: `http://127.0.0.1:${ses.rs.port}`,
          ...extra,
        }),
        stdout: 'ignore',
        stderr: 'inherit',
      }),
    )
  start(new URL(RS).port, { API_RS_ROUTES: 'autopay' })
  // A second one with the group off, and one with AutoPay's keys missing.
  start(new URL(RS_OFF).port, { API_RS_ROUTES: '' })
  start(String(Number(new URL(RS_OFF).port) + 1), {
    API_RS_ROUTES: 'autopay',
    PLATFORM_RAZORPAY_WEBHOOK_SECRET: '',
  })
  for (let i = 0; i < 150; i++) {
    const up = await Promise.all(
      [RS, RS_OFF].map((u) =>
        fetch(`${u}/healthz`)
          .then(() => true)
          .catch(() => false),
      ),
    )
    if (up.every(Boolean)) break
    await Bun.sleep(100)
  }
}
const route = await import(join(TS_ROOT, 'apps/admin/src/app/api/billing/autopay-webhook/route.ts'))
const ownerOf = {
  ts: postgres(url('owner', DBS.ts), { max: 1 }),
  rs: postgres(url('owner', DBS.rs), { max: 1 }),
}

// ---- comparing
const TABLES = [
  'autopay_mandate',
  'plan_payment',
  'order',
  'order_line',
  'payment',
  'usage_bill',
  'outbox_event',
  'store_activity',
  'order_note',
  'inventory_adjustment',
  'store_plan',
]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const UUID_IN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/
const seedIds = new Set<string>()
async function dump(side: 'ts' | 'rs') {
  const out: Record<string, unknown[]> = {}
  for (const t of TABLES) {
    const rows = await ownerOf[side].unsafe(`select to_jsonb(x) as j from "${t}" x`)
    out[t] = rows.map((r: { j: unknown }) => r.j)
  }
  return out
}
{
  const d = await dump('ts')
  for (const rows of Object.values(d))
    for (const r of rows as Record<string, unknown>[])
      if (typeof r.id === 'string') seedIds.add(r.id)
}
const started = Date.now()
/** New ids by first appearance, fresh times (this run) as one word; rows sorted. */
function masked(d: Record<string, unknown[]>): Record<string, string[]> {
  const ids = new Map<string, string>()
  const mask = (v: unknown): unknown => {
    if (typeof v === 'string') {
      if (UUID.test(v) && !seedIds.has(v)) {
        if (!ids.has(v)) ids.set(v, `<new${ids.size}>`)
        return ids.get(v)
      }
      // New ids inside text (`draft_<id>`, `attempt_<id>:2`, `<id>:2`).
      if (UUID_IN.test(v)) {
        return v.replace(new RegExp(UUID_IN.source, 'g'), (u) => {
          if (seedIds.has(u)) return u
          if (!ids.has(u)) ids.set(u, `<new${ids.size}>`)
          return ids.get(u) as string
        })
      }
      const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? Date.parse(v) : Number.NaN
      if (!Number.isNaN(t) && t >= started - 60_000) return '<fresh>'
      // A fresh time inside a note or summary (period dates are fixed, so none here).
      return v
    }
    if (Array.isArray(v)) return v.map(mask)
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mask(x)]))
    return v
  }
  const out: Record<string, string[]> = {}
  for (const [t, rows] of Object.entries(d)) {
    // Stable order first: by the row with every new id and fresh time blanked (random ids would
    // order rows made in the same millisecond differently on each side), then numbered.
    const blank = (x: unknown) => {
      if (typeof x !== 'string') return x
      if (UUID.test(x) ? !seedIds.has(x) : UUID_IN.test(x)) return '<id>'
      const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(x) ? Date.parse(x) : Number.NaN
      return !Number.isNaN(t) && t >= started - 60_000 ? '<fresh>' : x
    }
    const key = (r: unknown) => JSON.stringify(r, (_k, x) => blank(x))
    const sorted = [...rows].sort((a, b) => key(a).localeCompare(key(b)))
    out[t] = sorted.map((r) => JSON.stringify(mask(r))).sort()
  }
  return out
}

const sign = (raw: string) => createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex')
const event = (name: string, sub: string, pay?: string) =>
  JSON.stringify({
    entity: 'event',
    event: name,
    payload: {
      subscription: { entity: { id: sub, entity: 'subscription' } },
      ...(pay ? { payment: { entity: { id: pay, entity: 'payment', amount: 118_000 } } } : {}),
    },
    created_at: 1_798_761_600,
  })

let pass = 0
let fail = 0
const handBacks: string[] = []
async function tsAnswer(raw: string, signature: string | null) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (signature !== null) headers['x-razorpay-signature'] = signature
  try {
    const req = new Request('http://localhost:3200/api/billing/autopay-webhook', {
      method: 'POST',
      headers,
      body: raw,
    })
    // Live, the route runs in Next on Node, whose Request.text() drops a leading BOM (the fetch
    // spec's UTF-8 decode); Bun's keeps it. Read the body the way Node does.
    const text = req.text.bind(req)
    Object.defineProperty(req, 'text', { value: async () => (await text()).replace(/^\uFEFF/, '') })
    const r: Response = await route.POST(req)
    // Node's Response.json() says `application/json`; Bun's adds `;charset=utf-8`.
    const type = r.headers
      .get('content-type')
      ?.replace(/^application\/json;charset=utf-8$/, 'application/json')
    return {
      status: r.status,
      type: type ?? (r.status === 404 || r.status === 401 ? 'text/plain;charset=UTF-8' : null),
      body: await r.text(),
    }
  } catch (e) {
    return { status: 500, type: null, body: `thrown: ${(e as Error).name}` }
  }
}
async function rsAnswer(base: string, raw: string, signature: string | null) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (signature !== null) headers['x-razorpay-signature'] = signature
  const r = await fetch(`${base}/api/billing/autopay-webhook`, {
    method: 'POST',
    headers,
    body: raw,
  })
  return {
    status: r.status,
    type: r.headers.get('content-type'),
    body: await r.text(),
    fallback: r.headers.get('x-api-rs') === 'fallback',
  }
}

async function step(
  label: string,
  raw: string,
  signature: string | null = sign(raw),
  opts: { expectHandBack?: boolean } = {},
) {
  const before = {
    ts: [rzp.ts.log.length, sesSeen.ts.length],
    rs: [rzp.rs.log.length, sesSeen.rs.length],
  }
  const want = await tsAnswer(raw, signature)
  const got = await rsAnswer(RS, raw, signature)
  if (got.fallback) {
    // What the admin does with a hand-back: TS answers on Rust's copy too.
    handBacks.push(`${label}: ${got.body.slice(0, 160)}`)
    const ok = opts.expectHandBack === true
    if (ok) pass++
    else fail++
    console.log(
      `${ok ? 'ok  ' : 'DIFF'} ${label}: handed back (${got.body.slice(0, 120)}); TS ${want.status} ${want.body}`,
    )
    if (want.status !== 500) {
      console.log('  !! TS did not throw, yet Rust handed back')
    }
    return
  }
  const answerSame = want.status === got.status && want.body === got.body && want.type === got.type
  const [dt, dr] = await Promise.all([dump('ts'), dump('rs')])
  const [mt, mr] = [masked(dt), masked(dr)]
  const tableDiffs = TABLES.filter((t) => JSON.stringify(mt[t]) !== JSON.stringify(mr[t]))
  const calls = (side: 'ts' | 'rs') =>
    rzp[side].log
      .slice(before[side][0])
      .map((c) => `${c.method} ${c.path} ${JSON.stringify(c.body)} auth:${c.authOk}`)
  const mails = (side: 'ts' | 'rs') => JSON.stringify(sesSeen[side].slice(before[side][1]))
  const callsSame = JSON.stringify(calls('ts')) === JSON.stringify(calls('rs'))
  const mailsSame = mails('ts') === mails('rs')
  const same =
    answerSame && tableDiffs.length === 0 && callsSame && mailsSame && !opts.expectHandBack
  if (same) pass++
  else fail++
  console.log(
    `${same ? 'ok  ' : 'DIFF'} ${label}: ${want.status} ${want.body}${calls('ts').length ? ` | razorpay ${calls('ts').length}` : ''}${sesSeen.ts.length > before.ts[1] ? ` | email ${sesSeen.ts.length - before.ts[1]}` : ''}`,
  )
  if (!answerSame)
    console.log(`  answer ts ${JSON.stringify(want)}\n         rs ${JSON.stringify(got)}`)
  for (const t of tableDiffs) {
    const a = new Set(mt[t])
    const b = new Set(mr[t])
    console.log(
      `  table ${t}\n    ts only ${JSON.stringify([...a].filter((x) => !b.has(x))).slice(0, 1500)}\n    rs only ${JSON.stringify([...b].filter((x) => !a.has(x))).slice(0, 1500)}`,
    )
  }
  if (!callsSame)
    console.log(
      `  razorpay ts ${JSON.stringify(calls('ts'))}\n           rs ${JSON.stringify(calls('rs'))}`,
    )
  if (!mailsSame)
    console.log(
      `  email ts ${mails('ts').slice(0, 3000)}\n        rs ${mails('rs').slice(0, 3000)}`,
    )
}

async function offChecks() {
  const raw = event('subscription.activated', 'sub_pw_a')
  const off = await rsAnswer(RS_OFF, raw, sign(raw))
  const okOff = off.status === 501 && off.fallback
  console.log(
    `${okOff ? 'ok  ' : 'DIFF'} group off (API_RS_ROUTES without autopay): ${off.status} fallback=${off.fallback}`,
  )
  okOff ? pass++ : fail++
  // Keys missing: TS answers 404 'AutoPay is off' (run with the secret removed, then put back).
  const saved = process.env.PLATFORM_RAZORPAY_WEBHOOK_SECRET
  delete process.env.PLATFORM_RAZORPAY_WEBHOOK_SECRET
  const want = await tsAnswer(raw, sign(raw))
  process.env.PLATFORM_RAZORPAY_WEBHOOK_SECRET = saved
  const got = await rsAnswer(`http://127.0.0.1:${Number(new URL(RS_OFF).port) + 1}`, raw, sign(raw))
  const same = want.status === got.status && want.body === got.body && want.type === got.type
  console.log(
    `${same ? 'ok  ' : 'DIFF'} AutoPay off (no webhook secret): ${want.status} ${want.body}${same ? '' : ` | rs ${JSON.stringify(got)}`}`,
  )
  same ? pass++ : fail++
}

try {
  await offChecks()
  const act = event('subscription.activated', 'sub_pw_a')
  await step('unsigned', act, null)
  await step('wrong signature', act, 'deadbeef')
  await step('signature in capitals', act, sign(act).toUpperCase())
  await step(
    'signed, then the body changed',
    event('subscription.cancelled', 'sub_pw_a'),
    sign(act),
  )
  await step('signed, not JSON (TS 500)', '{"event":"subscription.charged",', undefined, {
    expectHandBack: true,
  })
  for (const [label, raw] of [
    ['null', 'null'],
    ['a number', '5'],
    ['a list', '[]'],
    ['no event', JSON.stringify({ payload: { subscription: { entity: { id: 'sub_pw_a' } } } })],
    [
      'event not text',
      JSON.stringify({ event: 7, payload: { subscription: { entity: { id: 'sub_pw_a' } } } }),
    ],
    [
      'event constructor',
      JSON.stringify({
        event: 'constructor',
        payload: { subscription: { entity: { id: 'sub_pw_a' } } },
      }),
    ],
    [
      'subscription id a number',
      JSON.stringify({
        event: 'subscription.activated',
        payload: { subscription: { entity: { id: 5 } } },
      }),
    ],
    ['unknown subscription', event('subscription.activated', 'sub_pw_nobody')],
    ['pending (Razorpay retrying a failed charge)', event('subscription.pending', 'sub_pw_a')],
    ['charged without a payment', event('subscription.charged', 'sub_pw_a')],
  ] as const)
    await step(`shape: ${label}`, raw)
  await step('BOM before the body', `\uFEFF${act}`)
  await step('activated', act)
  await step('activated again (no change)', act)
  await step(
    'charged pay_1 (fees ride along, fee order cancelled)',
    event('subscription.charged', 'sub_pw_a', 'pay_pw_1'),
  )
  await step('charged pay_1 again', event('subscription.charged', 'sub_pw_a', 'pay_pw_1'))
  await step('charged pay_2', event('subscription.charged', 'sub_pw_a', 'pay_pw_2'))
  await step(
    'charged pay_1 replayed after pay_2',
    event('subscription.charged', 'sub_pw_a', 'pay_pw_1'),
  )
  await step('charged pay_2 replayed', event('subscription.charged', 'sub_pw_a', 'pay_pw_2'))
  await step('halted (autopay_failed email)', event('subscription.halted', 'sub_pw_a'))
  await step('halted again (no email)', event('subscription.halted', 'sub_pw_a'))
  await step('paused while halted', event('subscription.paused', 'sub_pw_a'))
  await step(
    'charged pay_3 on the halted mandate (back on)',
    event('subscription.charged', 'sub_pw_a', 'pay_pw_3'),
  )
  await step(
    'resume a half-made charge (bill exists, capture missing)',
    event('subscription.charged', 'sub_pw_b', 'pay_pw_half'),
  )
  await step('the half-made charge again', event('subscription.charged', 'sub_pw_b', 'pay_pw_half'))
  await step('cancelled', event('subscription.cancelled', 'sub_pw_a'))
  await step('late activated on the cancelled mandate (cancel at Razorpay)', act)
  await step('late halted on the cancelled mandate', event('subscription.halted', 'sub_pw_a'))
  await step(
    'charged pay_4 on the cancelled mandate (billed, cancel at Razorpay)',
    event('subscription.charged', 'sub_pw_a', 'pay_pw_4'),
  )
  await step('charged pay_4 again', event('subscription.charged', 'sub_pw_a', 'pay_pw_4'))
  // The same charge four times at once on each side: one bill, one capture; the step after it
  // sends it a fifth time and compares everything.
  {
    const raw = event('subscription.charged', 'sub_pw_b', 'pay_pw_5')
    const [ta, ra] = await Promise.all([
      Promise.all([1, 2, 3, 4].map(() => tsAnswer(raw, sign(raw)))),
      Promise.all([1, 2, 3, 4].map(() => rsAnswer(RS, raw, sign(raw)))),
    ])
    const words = (xs: { status: number; body: string }[]) =>
      xs
        .map((x) => `${x.status} ${x.body}`)
        .sort()
        .join(' | ')
    const bills = async (side: 'ts' | 'rs') =>
      (
        await ownerOf[
          side
        ]`select count(*)::int as n from plan_payment where autopay_payment_id = 'pay_pw_5'`
      )[0]?.n
    const [bt, br] = [await bills('ts'), await bills('rs')]
    const ok = words(ta) === words(ra) && bt === 1 && br === 1
    if (ok) pass++
    else fail++
    console.log(
      `${ok ? 'ok  ' : 'DIFF'} charged pay_5 four times at once: bills ts ${bt} rs ${br}; answers ts ${words(ta)}; rs ${words(ra)}`,
    )
  }
  await step('charged pay_5 after the burst', event('subscription.charged', 'sub_pw_b', 'pay_pw_5'))
  await step('completed on the other store', event('subscription.completed', 'sub_pw_b'))
} finally {
  console.log(
    `\n${pass} the same, ${fail} different${handBacks.length ? `\nhand-backs:\n  ${handBacks.join('\n  ')}` : ''}`,
  )
  for (const p of spawned) p.kill()
  rzp.ts.stop()
  rzp.rs.stop()
  ses.ts.stop(true)
  ses.rs.stop(true)
  await ownerOf.ts.end()
  await ownerOf.rs.end()
  const g = globalThis as unknown as { __commerceDb?: { $client: { end(): Promise<void> } } }
  await g.__commerceDb?.$client.end()
  if (process.env.AP_KEEP !== '1')
    for (const d of Object.values(DBS))
      await admin.unsafe(`drop database if exists "${d}" with (force)`)
  await admin.end()
  process.exit(fail === 0 ? 0 : 1)
}
