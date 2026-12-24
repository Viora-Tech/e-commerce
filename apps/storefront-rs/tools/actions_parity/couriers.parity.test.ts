/**
 * Courier tracking webhook parity: the same calls through the TypeScript worker route
 * (`shipmentWebhooks` in apps/worker/src/shipments-webhook.ts, the real Hono app: registries,
 * decrypted settings, each courier's validateConfig + parseWebhook, `handleShipmentWebhook`) and
 * through the Rust route (`/rs/actions/webhooks/shipments/...`), each on its own fresh copy of the
 * same fixture in the TEST database. Answers and the shipment_webhook_event / shipment / order /
 * outbox_event rows must be equal.
 *
 * A call naming a new waybill we hold makes the worker re-read tracking from the courier's API,
 * so those posts go to Rust only: it must answer 501 and write nothing (the worker takes over).
 *
 *   RS_BIN=<target>/debug/storefront-rs.exe TEST_WORKERS=1 bunx vitest run --maxWorkers=1 \
 *     --config apps/storefront-rs/tools/actions_parity/vitest.config.mts couriers.parity
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { createDb, order, outboxEvent, shipment, shipmentWebhookEvent, store } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createMemoryRateLimitStore } from '../../../../packages/core/src/rate-limit/memory-store'
import { encryptSecret } from '../../../../packages/core/src/secrets'
import { shipmentWebhooks } from '../../../worker/src/shipments-webhook'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_COURIER_PORT ?? 4636)
const SECRET = 'rs-courier-parity-settings-secret'

let rust: ChildProcess | null = null
const tally = { scenarios: 0, posts: 0, rows: 0, rustOnly: 0, mismatches: 0 }
const report: string[] = []

beforeAll(async () => {
  const bin = process.env.RS_BIN
  if (!bin) throw new Error('RS_BIN: path to the built storefront-rs binary')
  rust = spawn(bin, [], {
    env: {
      ...process.env,
      DATABASE_URL_DIRECT: process.env.DATABASE_URL,
      SETTINGS_SECRET: SECRET,
      SETTINGS_SECRET_PREVIOUS: '',
      RS_ALLOW_UNSIGNED: '1',
      TRUSTED_PROXY: 'cloudflare',
      PORT: String(PORT),
      CACHE_SECS: '0',
      POOL: '4',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let i = 0; i < 100; i++) {
    const ok = await fetch(`http://127.0.0.1:${PORT}/healthz`).then(
      (r) => r.ok,
      () => false,
    )
    if (ok) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('storefront-rs did not start')
})

afterAll(async () => {
  rust?.kill()
  console.log(`COURIER PARITY ${JSON.stringify(tally)}`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `${report.join('\n')}\nTALLY ${JSON.stringify(tally)}\n`)
  await owner.$client.end()
  await app.$client.end()
})

const S = '22222222-2222-4222-8222-222222222222'
const S_BARE = '22222222-2222-4222-8222-333333333333'
const S_BROKEN = '22222222-2222-4222-8222-444444444444'
const ORDER = '00000000-0000-4000-8000-000000000201'
const SHIP = '00000000-0000-4000-8000-000000000301'
const SHIP_OTHER = '00000000-0000-4000-8000-000000000302'
const FIXED = new Set([S, S_BARE, S_BROKEN, ORDER, SHIP, SHIP_OTHER])
const HOOK = 'courier-hook-secret'

async function seed() {
  const enc = (v: string) => encryptSecret(v, SECRET)
  const pin = { originPincode: '131001' }
  await owner.insert(store).values([
    {
      id: S,
      slug: 'rsc',
      name: 'RSC',
      apps: { installed: ['delhivery', 'shiprocket', 'shipway', 'ekart', 'shadowfax', 'xpressbees', 'rapidshyp'] },
      shipping: {
        enabled: ['delhivery', 'shiprocket', 'shipway', 'ekart', 'shadowfax', 'xpressbees', 'rapidshyp'],
        inactive: ['shadowfax'],
        providers: {
          delhivery: { apiToken: enc('t'), clientName: 'C', pickupLocationName: 'W', ...pin, webhookSecret: enc(HOOK) },
          shiprocket: { email: 'a@b.in', password: enc('p'), pickupLocationName: 'W', ...pin, webhookSecret: enc(HOOK) },
          shipway: { email: 'a@b.in', licenseKey: enc('k'), warehouseId: '12', ...pin, webhookSecret: enc(HOOK) },
          // Saved without its required seller name: not connected.
          ekart: { clientId: 'c', username: 'u', password: enc('p'), ...pin, sellerAddress: 'A', webhookSecret: enc(HOOK) },
          shadowfax: { apiToken: enc('t'), ...pin, webhookSecret: enc(HOOK) },
          // No webhook secret saved: every call refused.
          xpressbees: { email: 'a@b.in', password: enc('p'), warehouseName: 'W', ...pin },
          rapidshyp: { apiKey: enc('k'), ...pin },
        },
        policy: { originPincode: '131001', cutoff: '15:00', workingDays: [1, 2, 3, 4, 5, 6] },
        courierRule: { mode: 'per_zone', zones: [{ stateCodes: ['HR'], providerId: 'shipway' }], fallback: 'cheapest' },
        boxPresets: [{ id: 'b1', name: 'Small', lengthCm: 20, widthCm: 15, heightCm: 5, weightGrams: 200, isDefault: true }],
      },
    },
    { id: S_BARE, slug: 'rsc2', name: 'RSC2', shipping: { enabled: ['delhivery'], providers: { delhivery: { apiToken: 't', clientName: 'C', pickupLocationName: 'W', ...pin, webhookSecret: HOOK } } } },
    // A secret sealed with another key: decrypting throws (worker 500).
    {
      id: S_BROKEN,
      slug: 'rsc3',
      name: 'RSC3',
      apps: { installed: ['delhivery'] },
      shipping: { enabled: ['delhivery'], providers: { delhivery: { apiToken: encryptSecret('t', 'another-key-entirely'), clientName: 'C', pickupLocationName: 'W', ...pin, webhookSecret: HOOK } } },
    },
  ])
  await owner.insert(order).values({ id: ORDER, storeId: S, number: 1001, subtotalPaise: 100000, totalPaise: 100000, status: 'open' })
  await owner.insert(shipment).values([
    { id: SHIP, storeId: S, orderId: ORDER, provider: 'delhivery', waybill: 'DL-HELD' },
    { id: SHIP_OTHER, storeId: S, orderId: ORDER, provider: 'shipway', waybill: 'SW-OTHER-COURIER' },
  ])
}

type Post = { path: string; body: string; headers?: Record<string, string>; label: string }
const dl = (label: string, body: unknown, token = HOOK, store = S): Post => ({
  label,
  path: `/delhivery/${store}`,
  body: typeof body === 'string' ? body : JSON.stringify(body),
  headers: { 'x-webhook-token': token },
})
const scan = (awb: string, at = '2026-12-01T10:00:00') => ({ Shipment: { AWB: awb, Status: { Status: 'In Transit' }, StatusDateTime: at } })

const SCENARIOS: { name: string; posts: Post[]; rustOnly?: number[] }[] = [
  { name: 'Delhivery: unknown waybill, then the same scan again', posts: [dl('first', scan('DL-NOBODY')), dl('again', scan('DL-NOBODY'))] },
  { name: 'Delhivery: several scans, one for another courier\'s shipment', posts: [dl('batch', [scan('DL-X1'), scan('SW-OTHER-COURIER'), { AWB: '' }, scan('DL-X1', 'later')])] },
  { name: 'Delhivery: empty and unusable bodies', posts: [dl('empty array', []), dl('null', 'null'), dl('no awb', { foo: 1 })] },
  { name: 'Delhivery: not JSON', posts: [dl('not json', 'nope')] },
  { name: 'Shiprocket via the neutral alias', posts: [
    { label: 'alias', path: `/c/sr/${S}`, body: JSON.stringify({ awb: 'SR1', current_status: 'DELIVERED', current_timestamp: 't' }), headers: { 'x-api-key': HOOK } },
    { label: 'unknown code', path: `/c/zz/${S}`, body: '{}', headers: { 'x-api-key': HOOK } },
  ] },
  { name: 'Shipway: token in the query', posts: [
    { label: 'query token', path: `/shipway/${S}?token=${encodeURIComponent(HOOK)}`, body: JSON.stringify([{ awbno: ' SW9 ', current_status: 'X', status_time: '1' }]) },
    { label: 'wrong token', path: `/shipway/${S}?token=nope`, body: JSON.stringify({ awbno: 'SW9' }) },
  ] },
  { name: 'Shadowfax switched off still tracks', posts: [{ label: 'switched off', path: `/shadowfax/${S}`, body: JSON.stringify({ awb_number: 'SF1', event: 'x' }), headers: { authorization: `Token ${HOOK}` } }] },
  { name: 'refusals', posts: [
    dl('wrong token', scan('DL-NOBODY'), 'nope'),
    dl('store without the app', scan('DL-NOBODY'), HOOK, S_BARE),
    dl('unknown store', scan('DL-NOBODY'), HOOK, '99999999-9999-4999-8999-999999999999'),
    dl('not a uuid', scan('DL-NOBODY'), HOOK, 'abc'),
    { label: 'ekart config invalid', path: `/ekart/${S}`, body: '{}', headers: {} },
    { label: 'xpressbees without a secret', path: `/xpressbees/${S}`, body: '{"awb":"x"}', headers: { 'x-webhook-token': '' } },
    { label: 'rapidshyp has no webhook', path: `/rapidshyp/${S}`, body: '{}', headers: {} },
    { label: 'courier not enabled', path: `/dtdc/${S}`, body: '{}', headers: {} },
  ] },
  { name: 'settings that cannot be decrypted', posts: [dl('broken key', scan('DL-NOBODY'), HOOK, S_BROKEN)] },
  // The worker would ask Delhivery for tracking here: Rust hands over, nothing written.
  { name: 'held waybill (Rust hands over)', posts: [dl('held', [scan('DL-NOBODY2'), scan('DL-HELD')])], rustOnly: [0] },
]

let ipSeq = 0
async function sendRust(p: Post) {
  ipSeq += 1
  const r = await fetch(`http://127.0.0.1:${PORT}/rs/actions/webhooks/shipments${p.path}`, {
    method: 'POST',
    body: p.body,
    headers: { ...(p.headers ?? {}), 'cf-connecting-ip': `10.8.${ipSeq >> 8}.${ipSeq & 255}` },
  })
  return { status: r.status, body: await r.text(), fallback: r.headers.get('x-rs-fallback') }
}

async function sendTs(p: Post, limiter: ReturnType<typeof createMemoryRateLimitStore>) {
  const r = await shipmentWebhooks(app, SECRET, limiter).request(`/webhooks/shipments${p.path}`, {
    method: 'POST',
    body: p.body,
    headers: p.headers ?? {},
  })
  return { status: r.status, body: await r.text() }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function norm(v: unknown): unknown {
  if (v instanceof Date) return 'set'
  if (typeof v === 'string' && UUID.test(v)) return FIXED.has(v.toLowerCase()) ? v.toLowerCase() : 'new'
  if (Array.isArray(v)) return v.map(norm)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)]))
  return v
}

async function snapshot() {
  const t = {
    shipment_webhook_event: await owner.select().from(shipmentWebhookEvent),
    shipment: await owner.select().from(shipment),
    order: await owner.select().from(order),
    outbox_event: await owner.select().from(outboxEvent),
  }
  return Object.fromEntries(Object.entries(t).map(([k, rows]) => [k, rows.map((r) => JSON.stringify(norm(r))).sort()]))
}
const parse = (b: string) => {
  try {
    return JSON.parse(b)
  } catch {
    return b
  }
}

describe('courier webhooks: TS worker vs Rust', () => {
  for (const sc of SCENARIOS) {
    it(sc.name, async () => {
      tally.scenarios += 1
      await resetDb(owner)
      await seed()
      const before = await snapshot()
      const rustAnswers = []
      for (const p of sc.posts) rustAnswers.push(await sendRust(p))
      const rustRows = await snapshot()
      if (sc.rustOnly) {
        tally.rustOnly += sc.rustOnly.length
        for (const i of sc.rustOnly) expect(rustAnswers[i]?.status).toBe(501)
        expect(rustRows).toEqual(before)
        report.push(`${sc.name}: rust ${rustAnswers.map((a) => `${a.status} (${a.fallback})`).join(', ')}, nothing written`)
        return
      }
      await resetDb(owner)
      await seed()
      const limiter = createMemoryRateLimitStore()
      const tsAnswers = []
      for (const p of sc.posts) tsAnswers.push(await sendTs(p, limiter))
      const tsRows = await snapshot()
      tally.posts += sc.posts.length
      tally.rows += Object.values(tsRows).reduce((n, r) => n + r.length, 0)
      const answers = rustAnswers.map((a, i) => ({ post: sc.posts[i]?.label, rust: [a.status, parse(a.body)], ts: [tsAnswers[i]?.status, parse(tsAnswers[i]?.body ?? '')] }))
      const same = isDeepStrictEqual(rustRows, tsRows) && answers.every((a) => isDeepStrictEqual(a.rust, a.ts))
      if (!same) tally.mismatches += 1
      report.push(`${sc.name}: ${same ? 'same' : 'DIFFERENT'} (${answers.map((a) => `${a.post} ${a.ts[0]}`).join(', ')})`)
      for (const a of answers) expect(a.rust, `${sc.name} / ${a.post}`).toEqual(a.ts)
      for (const k of Object.keys(tsRows)) expect(rustRows[k], `${sc.name} / ${k}`).toEqual(tsRows[k])
    })
  }
})
