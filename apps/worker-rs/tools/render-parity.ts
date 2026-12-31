/**
 * Parity of the bundled render step (render/build.ts -> render.js, what the worker-rs image runs)
 * with the script (`bun render/render.ts`, what worker-rs runs from a checkout): the same JSON
 * request lines go to both, and every answer must be the same bytes (the `id` aside).
 *
 *   bun --no-env-file apps/worker-rs/render/build.ts <dir>
 *   bun --no-env-file apps/worker-rs/tools/render-parity.ts --bundle <dir>/render.js [--db <url> | --fake-db] [--show]
 *   ... or against the built image (no secrets go in: {env} is this tool's test env):
 *       --fake-db --b-cmd '["docker","run","-i","--rm","{env}","-e","DATABASE_URL=postgres://parity:parity@host.docker.internal:{dbPort}/parity","--entrypoint","/usr/local/bin/bun","<image>","--no-env-file","--no-install","/opt/render/render.js"]'
 *
 * Cases: every op of render.ts / money.ts / storage.ts. The cases that reach the database run only
 * with `--db` (a copy you can throw away: money ops write) or `--fake-db` (see below); without
 * either those ops compare their argument checks only, and the table says so. webPushRequest encrypts with a fresh key and salt each time, so its answers compare
 * by shape (endpoint, header names, body length). No outside call leaves the machine: outside
 * fetches go to WRS_OUTSIDE_FAKE (a closed local port) and nothing here sends email.
 */
import { spawn } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { createInterface } from 'node:readline'
import {
  dailyPeriod,
  monthlyPeriod,
  weeklyPeriod,
} from '../../../packages/core/src/member-account/report-periods.ts'
import {
  sampleEmailBrand,
  sampleTemplateDataByTemplate,
} from '../../../packages/notifications/src/samples.ts'

type Req = Record<string, unknown> & { op: string }

const args = process.argv.slice(2)
const flag = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const SCRIPT = new URL('../render/render.ts', import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  '$1',
)
const bundle = flag('--bundle')
const bCmd = flag('--b-cmd')
if (!bundle && !bCmd)
  throw new Error(
    'usage: render-parity.ts --bundle <render.js> | --b-cmd <json array> [--fake-db | --db <url>] [--show]',
  )
const realDb = flag('--db')
/**
 * `--fake-db`: a local server that answers every Postgres start-up with "database does not exist".
 * The database cases then run up to their first query (every module they load included: the apps,
 * the automation engine, the invoice PDFs) and compare the error answers. No data is read.
 */
const fakeDb = args.includes('--fake-db')
  ? (() => {
      const field = (code: string, text: string) => [Buffer.from(code), Buffer.from(`${text}\0`)]
      const body = Buffer.concat([
        ...field('S', 'FATAL'),
        ...field('V', 'FATAL'),
        ...field('C', '3D000'),
        ...field('M', 'database "parity" does not exist'),
        Buffer.from([0]),
      ])
      const head = Buffer.alloc(5)
      head.write('E', 0)
      head.writeInt32BE(body.length + 4, 1)
      const answer = Buffer.concat([head, body])
      return Bun.listen({
        hostname: '127.0.0.1',
        port: 0,
        socket: {
          data(socket) {
            socket.write(answer)
            socket.end()
          },
        },
      })
    })()
  : undefined
const db =
  realDb ?? (fakeDb ? `postgres://parity:parity@127.0.0.1:${fakeDb.port}/parity` : undefined)

// Test-only keys and secrets, made here: never the real ones.
const vapid = (() => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const pub = publicKey.export({ format: 'jwk' })
  const priv = privateKey.export({ format: 'jwk' })
  const raw = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(pub.x as string, 'base64url'),
    Buffer.from(pub.y as string, 'base64url'),
  ])
  return { publicKey: raw.toString('base64url'), privateKey: priv.d as string }
})()
const subscriber = (() => {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const pub = publicKey.export({ format: 'jwk' })
  const raw = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(pub.x as string, 'base64url'),
    Buffer.from(pub.y as string, 'base64url'),
  ])
  return { p256dh: raw.toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url') }
})()

const env: Record<string, string> = {
  PATH: process.env.PATH ?? '',
  SYSTEMROOT: process.env.SYSTEMROOT ?? '',
  TEMP: process.env.TEMP ?? '',
  TMP: process.env.TMP ?? '',
  DATABASE_URL: db ?? 'postgres://parity:parity@127.0.0.1:1/none',
  REDIS_URL: 'redis://127.0.0.1:1',
  SETTINGS_SECRET: 'render-parity-secret-0123456789abcdef',
  STOREFRONT_URL: 'https://shop.parity.test',
  ADMIN_URL: 'https://admin.parity.test',
  VAPID_PUBLIC_KEY: vapid.publicKey,
  VAPID_PRIVATE_KEY: vapid.privateKey,
  WRS_OUTSIDE_FAKE: 'http://127.0.0.1:9',
  WRS_FREEZE_DATE: '1',
  WRS_NOW: '2026-12-31T06:30:00.000Z',
  // Both sides in one time zone (a container runs in UTC otherwise).
  TZ: process.env.TZ ?? 'Asia/Kolkata',
}

// --- Cases ---------------------------------------------------------------------------------
const STORE = '00000000-0000-4000-8000-00000000aa01'
const ORDER = '00000000-0000-4000-8000-00000000bb01'
const cases: Req[] = []
let skipped = 0
/** `reads`: the case reaches the database; without --db it is left out (counted as skipped). */
const add = (r: Req, reads = false) => {
  if (reads && !db) skipped++
  else cases.push(r)
}

const templates = Object.keys(
  sampleTemplateDataByTemplate,
) as (keyof typeof sampleTemplateDataByTemplate)[]
for (const t of templates) {
  const data = sampleTemplateDataByTemplate[t]
  add({ op: 'emailPlain', template: t, data })
  add({ op: 'emailPlain', template: t, data: { ...data, brand: sampleEmailBrand } })
  add({ op: 'whatsapp', template: t, data, to: '919876543210', useTextMessages: false })
  add({
    op: 'whatsapp',
    template: t,
    data,
    to: '919876543210',
    phone: '+91 98765 43210',
    useTextMessages: true,
    templateLanguage: 'hi',
  })
  add({ op: 'email', storeId: STORE, template: t, data }, true)
}
add({ op: 'emailPlain', template: 'order_placed' })
add({ op: 'switchable' })
for (const raw of [
  null,
  {},
  { enabled: true },
  { enabled: true, showLink: false },
  { enabled: false, showLink: true },
  'junk',
  { enabled: 'yes' },
]) {
  add({ op: 'returnsLink', raw })
}
const totals = (orders: number, gross: number) => ({
  orders,
  trackedOrders: orders - 6,
  revenuePaise: gross - 1_248_000,
  returningOrders: 24,
  newCustomers: 38,
  sessions: 4_000,
  breakdown: {
    grossPaise: gross,
    discountsPaise: 828_000,
    returnsPaise: 420_000,
    shippingPaise: 0,
    taxPaise: 0,
  },
})
const figures = {
  storeName: 'Test Shop',
  now: totals(96, 19_680_000),
  previous: totals(84, 16_000_000),
  buckets: [1, 2, 3, 4, 5, 9, 2].map((k) => ({ salesPaise: k * 1_000_000, orders: k * 2 })),
  historyNetPaise: [12_100_000, 13_800_000, 11_200_000, 15_622_000, 18_432_000],
  sellers: [
    { title: 'Sample mouse', detail: 'Blue', units: 31, revenuePaise: 4_030_000, imageUrl: null },
  ],
  sources: [
    { channel: 'direct', orders: 12 },
    { channel: 'social', orders: 62 },
    { channel: 'whatsapp', orders: 5 },
  ],
  toShip: { orders: 7, oldestHours: 30 },
  abandoned: { carts: 41, valuePaise: 7_860_000 },
}
const at = new Date('2026-11-16T09:30:00.000+05:30')
for (const period of [dailyPeriod(at), weeklyPeriod(at), monthlyPeriod(at)]) {
  add({ op: 'composeReport', period, figures, adminUrl: 'https://admin.parity.test/' })
  add({
    op: 'composeReport',
    period,
    figures: {
      ...figures,
      toShip: null,
      sellers: [],
      buckets: figures.buckets.map((b) => ({ ...b, salesPaise: 0 })),
    },
    adminUrl: '',
  })
}
for (const steps of [
  null,
  [],
  [{ type: 'email', subject: 'Hi {{name}}', blocks: [] }],
  [
    { type: 'wait', hours: 24 },
    { type: 'email', subject: 'Back', previewText: 'x' },
  ],
  [{ type: 'whatsapp', template: { name: 'cart', language: 'en', variables: ['{{name}}'] } }],
  'junk',
]) {
  add({ op: 'automationSteps', steps })
}
const wTemplate = {
  name: 'cart_reminder',
  language: 'en',
  variables: ['{{name}}', '{{cart_total}}', 'plain'],
}
const merge = { name: 'Asha', cart_total: '₹2,048', store_name: 'Waimers' }
add({
  op: 'marketingWhatsapp',
  template: wTemplate,
  merge,
  phoneTo: '919876543210',
  useTextMessages: false,
})
add({
  op: 'marketingWhatsapp',
  template: wTemplate,
  merge: {},
  phoneTo: '',
  useTextMessages: true,
  templateLanguage: 'hi',
})
for (const template of [
  wTemplate,
  { name: 'x', language: 'en', variables: [] },
  { name: '' },
  null,
  { name: 'y', language: 'en', variables: [1] },
]) {
  add({ op: 'inboxTemplate', template })
  add({ op: 'inboxTemplate', template, to: '919876543210', useTextMessages: true })
}
for (const payload of ['{"title":"New order #1042","body":"₹2,048"}', '']) {
  add({
    op: 'webPushRequest',
    endpoint: 'https://push.parity.test/send/abc',
    keys: subscriber,
    payload,
  })
}
add({
  op: 'webPushRequest',
  endpoint: 'https://push.parity.test/send/abc',
  keys: { p256dh: 'bad', auth: 'bad' },
  payload: 'x',
})
// Ops that read (or write) the database: run only with --db; their argument checks always run.
add(
  {
    op: 'emailExtras',
    storeId: STORE,
    orderId: ORDER,
    template: 'order_placed',
    storefrontUrl: 'https://shop.parity.test',
  },
  true,
)
add({ op: 'emailExtras', storeId: STORE })
add(
  { op: 'appJob', storeId: STORE, pluginId: 'shopify-import', name: 'cleanup-snapshots', data: {} },
  true,
)
add({ op: 'automationStep', storeId: STORE, runId: ORDER }, true)
add({ op: 'automationAlert', storeId: STORE, outboxId: ORDER }, true)
add(
  {
    op: 'automationFacts',
    storeId: STORE,
    cartId: ORDER,
    name: 'Asha',
    storefrontUrl: 'https://shop.parity.test',
  },
  true,
)
add({ op: 'automationFacts' })
add(
  {
    op: 'marketingEmail',
    storeId: STORE,
    messageId: ORDER,
    to: 'a@parity.test',
    customerId: null,
    subject: 'Hi {{name}}',
    previewText: '',
    blocks: [],
    merge,
    utmCampaign: 'x',
    storefrontUrl: 'https://shop.parity.test',
  },
  true,
)
add(
  {
    op: 'marketingMessage',
    storeId: STORE,
    campaignId: ORDER,
    messageId: ORDER,
    to: 'a@parity.test',
    customerId: null,
    name: 'Asha',
    storefrontUrl: 'https://shop.parity.test',
  },
  true,
)
add(
  {
    op: 'notificationJob',
    data: {
      storeId: STORE,
      template: 'newsletter_confirm',
      to: { email: 'a@parity.test' },
      data: {},
    },
    attemptsMade: 0,
  },
  true,
)
add({ op: 'giftCards', storeId: STORE, orderId: ORDER }, true)
add(
  { op: 'notificationDeliver', data: { storeId: STORE, orderId: ORDER, template: 'order_placed' } },
  true,
)
add({ op: 'pushMessage', storeId: STORE, outboxId: ORDER }, true)
add(
  {
    op: 'pixelSend',
    data: { storeId: STORE, pixelId: ORDER, event: {} },
    attempt: 1,
    maxAttempts: 3,
  },
  true,
)
add({ op: 'channelSync', data: { storeId: STORE, provider: 'google' } }, true)
add(
  {
    op: 'storagePut',
    storeId: STORE,
    key: 'exports/x.zip',
    file: 'no-such-file.zip',
    contentType: 'application/zip',
  },
  true,
)
add({ op: 'storageDelete', storeId: STORE, key: 'exports/x.zip' }, true)
add({ op: 'storagePut' })
for (const op of [
  'unpaidExpire',
  'draftRecover',
  'manualFollowUp',
  'codSweep',
  'payOnline',
  'orderPush',
  'savedOrders',
]) {
  add({ op: `money:${op}`, storeId: STORE }, true)
  add({ op: `money:${op}` })
}
add(
  { op: 'money:balanceRequest', storeId: STORE, orderId: ORDER, nowMs: Date.parse(env.WRS_NOW) },
  true,
)
add(
  { op: 'money:balanceExpire', storeId: STORE, orderId: ORDER, nowMs: Date.parse(env.WRS_NOW) },
  true,
)
add({ op: 'money:balanceExpire', storeId: STORE })
add({ op: 'money:billing', part: 'nonsense' })
add({ op: 'money:nonsense' })
add({ op: 'nonsense' })
const NEEDS_DB = new Set([
  'email',
  'emailExtras',
  'appJob',
  'automationStep',
  'automationAlert',
  'automationFacts',
  'marketingEmail',
  'marketingMessage',
  'notificationJob',
  'giftCards',
  'notificationDeliver',
  'pushMessage',
  'pixelSend',
  'channelSync',
  'storagePut',
  'storageDelete',
])
const RANDOM = new Set(['webPushRequest'])

// --- Run -----------------------------------------------------------------------------------
async function run(cmd: string[]): Promise<Map<number, string>> {
  const child = spawn(cmd[0] as string, cmd.slice(1), { env, stdio: ['pipe', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (d) => {
    stderr += d
  })
  const out = new Map<number, string>()
  const done = new Promise<void>((resolve) => {
    createInterface({ input: child.stdout }).on('line', (line) => {
      const m = /^\{"id":(-?\d+),/.exec(line)
      if (!m) return
      out.set(Number(m[1]), line.slice(m[0].length))
      if (out.size === cases.length) resolve()
    })
    child.on('exit', () => resolve())
  })
  // All at once, as worker-rs's concurrent jobs ask; answers are matched by id.
  for (const [i, c] of cases.entries()) child.stdin.write(`${JSON.stringify({ id: i, ...c })}\n`)
  const timer = setTimeout(() => child.kill(), 300_000)
  await done
  clearTimeout(timer)
  child.stdin.end()
  if (out.size < cases.length)
    console.error(`${cmd.join(' ')}: ${out.size}/${cases.length} answers\n${stderr.slice(-2000)}`)
  return out
}

function shape(line: string): string {
  const v = JSON.parse(`{${line}`) as {
    ok?: boolean
    endpoint?: string
    headers?: Record<string, string>
    body?: string
    error?: string
  }
  return JSON.stringify({
    ok: v.ok,
    endpoint: v.endpoint,
    headers: Object.keys(v.headers ?? {}).sort(),
    bodyLength: v.body?.length,
    error: v.error,
  })
}

const bun = process.execPath
const [a, b] = await Promise.all([
  run([bun, '--no-env-file', SCRIPT]),
  // In --b-cmd, {env} expands to `-e NAME` for every variable above (docker run passes them on) and
  // {dbPort} to the --fake-db port.
  run(
    bCmd
      ? (JSON.parse(bCmd) as string[]).flatMap((x) =>
          x === '{env}'
            ? Object.keys(env)
                .filter((k) => !['PATH', 'SYSTEMROOT', 'TEMP', 'TMP', 'DATABASE_URL'].includes(k))
                .flatMap((k) => ['-e', k])
            : [x.replace('{dbPort}', String(fakeDb?.port ?? ''))],
        )
      : [bun, '--no-env-file', bundle as string],
  ),
])

type Row = { cases: number; same: number; okAnswers: number; differ: number[] }
const rows = new Map<string, Row>()
for (const [i, c] of cases.entries()) {
  const key = c.op
  const row = rows.get(key) ?? { cases: 0, same: 0, okAnswers: 0, differ: [] }
  rows.set(key, row)
  row.cases++
  const x = a.get(i)
  const y = b.get(i)
  const same =
    x !== undefined && y !== undefined && (RANDOM.has(c.op) ? shape(x) === shape(y) : x === y)
  if (same) row.same++
  else row.differ.push(i)
  if (x?.startsWith('"ok":true')) row.okAnswers++
}
let bad = 0
console.log(`${'op'.padEnd(24)} cases  same  ok-answers  compared`)
for (const [op, r] of rows) {
  const reads = NEEDS_DB.has(op) || (op.startsWith('money:') && op !== 'money:nonsense')
  const how = RANDOM.has(op)
    ? 'by shape (random key + salt)'
    : reads && !db
      ? 'bytes; argument checks only (no --db)'
      : reads && fakeDb
        ? 'bytes; up to the first query (--fake-db)'
        : 'bytes'
  console.log(
    `${op.padEnd(24)} ${String(r.cases).padStart(5)} ${String(r.same).padStart(5)} ${String(r.okAnswers).padStart(11)}  ${how}`,
  )
  if (args.includes('--show')) {
    const first = cases.findIndex((c) => c.op === op)
    console.log(`  e.g. ${(a.get(first) ?? '(no answer)').slice(0, 160)}`)
  }
  for (const i of r.differ.slice(0, 3)) {
    bad++
    console.log(
      `  DIFFERS case ${i}:\n    script: ${(a.get(i) ?? '(no answer)').slice(0, 400)}\n    bundle: ${(b.get(i) ?? '(no answer)').slice(0, 400)}`,
    )
  }
  bad += Math.max(0, r.differ.length - 3)
}
if (skipped) console.log(`${skipped} cases that read the database left out (no --db)`)
console.log(bad ? `${bad} answers differ` : `all ${cases.length} answers the same`)
fakeDb?.stop(true)
process.exit(bad ? 1 : 0)
