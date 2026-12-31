/**
 * Create shipment with parcels, on a scratch database, for api-rs (`courier_parcels_fixtures.rs`).
 *
 * Runs core `createShipmentForOrder` (the TS of the checkout in `PARCELS_WT`, see preload.ts)
 * with the Delhivery adapter against the local courier fake (never a real courier) on a throwaway
 * copy of the local database (never `commerce`). Each scenario runs in one transaction that is
 * rolled back: its setup SQL, a snapshot of every row the booking may write, the booking, the
 * snapshot again. `parcels.json` keeps the setup, the snapshot SQL, the courier's requests and
 * answers, both snapshots and the result or error; the Rust test runs the same setup and
 * snapshots on the same database, replays the answers and compares every row written.
 *
 * Run from a checkout whose packages are installed (this folder copied into it, then removed):
 *   PARCELS_WT=<this checkout> PARCELS_SPA=<that checkout> \
 *     bun --no-env-file --preload ./preload.ts ./gen.ts postgres://app:app@localhost:5432/commerce_courier_rest
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const WT = (process.env.PARCELS_WT ?? '').replace(/\\/g, '/')
const url = process.argv[2] ?? 'postgres://app:app@localhost:5432/commerce_courier_rest'
if (new URL(url).pathname.replace('/', '') === 'commerce') {
  throw new Error('a scratch copy only, never the commerce database')
}

const SPA = (process.env.PARCELS_SPA ?? '').replace(/\\/g, '/')
const { createDb } = await import(`${WT}/packages/db/src/index.ts`)
// The very drizzle the rewritten core imports (preload.ts `installedFile`).
const { sql } = await import(Bun.resolveSync('drizzle-orm', `${SPA}/packages/db`))
const { createShipmentForOrder } = await import(`${WT}/packages/core/src/shipping/shipments.ts`)
const { delhiveryFactory } = await import(`${WT}/packages/shipping-delhivery/src/factory.ts`)
const { startCourierFake } = await import(`${WT}/apps/api-rs/tools/courier_fake.ts`)
const { installCourierFetchShim } = await import(`${WT}/apps/api-rs/tools/courier_fetch_shim.ts`)

// Order #59 of the local copy: two lines (A: 1 unit, B: 2 units), one parcel P1.
const STORE = '01a291d0-7db4-7741-8351-91fff6736828'
const ORDER = '01a291d0-8f59-70a5-b4fc-0d8db306a541'
const LOCATION = 'ae7abfbd-d154-4452-a9e2-223b67059660'
const LINE_A = '01a291d0-8f5c-7244-9cd5-a58bac614a7b'
const LINE_B = '01a291d0-8f5c-7244-9cd5-a23c356d2e76'
const P1 = '01a2992a-fed8-73a8-a386-a553e33d8bc5'
const FOL_A = '01a2992a-fedb-70ee-bec5-5a80e1affc66'
const FOL_B = '01a2992a-fedb-70ee-bec5-577d6ea33252'
// Made by the setup: a second parcel holding line A, and earlier labels.
const P2 = '01a29999-0000-7000-8000-000000000002'
const FOL_A2 = '01a29999-0000-7000-8000-0000000000a2'
const SHIP_OLD = '01a29999-0000-7000-8000-00000000051d'
const SHIP_LIVE = '01a29999-0000-7000-8000-0000000005e1'

const config = {
  apiToken: 'test-token-not-real',
  clientName: 'PARITY',
  pickupLocationName: 'Parity WH',
  originPincode: '131028',
}

/** Nothing packed: both lines open in P1. */
const base = [
  `update order_line set fulfilled_quantity = 0 where order_id = '${ORDER}'`,
  `update fulfillment_order_line set fulfilled_quantity = 0 where fulfillment_order_id = '${P1}'`,
  // Money shares on P1, so a split that drops them shows.
  `update fulfillment_order set status = 'open', subtotal_paise = 1499800, shipping_paise = 4800, total_paise = 1504600, tax_paise = 229515, tax_breakdown = '{"igst": 229515}'::jsonb where id = '${P1}'`,
  `update "order" set fulfillment_status = 'unfulfilled' where id = '${ORDER}'`,
]
/** Line A moved to its own parcel P2 (worth its line), B stays in P1. */
const split = [
  ...base,
  `insert into fulfillment_order (id, store_id, order_id, location_id, position, status, total_paise) values ('${P2}', '${STORE}', '${ORDER}', '${LOCATION}', 2, 'open', 299900)`,
  `delete from fulfillment_order_line where id = '${FOL_A}'`,
  `insert into fulfillment_order_line (id, store_id, fulfillment_order_id, order_line_id, quantity) values ('${FOL_A2}', '${STORE}', '${P2}', '${LINE_A}', 1)`,
]
const packB = [
  `update order_line set fulfilled_quantity = 1 where id = '${LINE_B}'`,
  `update fulfillment_order_line set fulfilled_quantity = 1 where id = '${FOL_B}'`,
]
const packAll = (parcels: string[]) => [
  `update order_line set fulfilled_quantity = quantity where order_id = '${ORDER}'`,
  `update fulfillment_order_line set fulfilled_quantity = quantity where fulfillment_order_id in (${parcels.map((p) => `'${p}'`).join(', ')})`,
  `update fulfillment_order set status = 'fulfilled' where id in (${parcels.map((p) => `'${p}'`).join(', ')})`,
  `update "order" set fulfillment_status = 'fulfilled' where id = '${ORDER}'`,
]
const label = (id: string, parcel: string, status: string, waybill: string, ref: string) =>
  `insert into shipment (id, store_id, order_id, fulfillment_order_id, provider, waybill, provider_ref, status) values ('${id}', '${STORE}', '${ORDER}', '${parcel}', 'delhivery', '${waybill}', '${ref}', '${status}')`
const appOn = `update store set apps = jsonb_set(coalesce(apps, '{}'::jsonb), '{installed}', coalesce(apps->'installed', '[]'::jsonb) || '["delivery-options"]'::jsonb) where id = '${STORE}'`
const route = (serviceId: string, serviceLabel: string) => ({
  key: `delhivery:${serviceId}`,
  providerId: 'delhivery',
  channel: 'direct',
  carrier: 'Delhivery',
  serviceId,
  serviceLabel,
})
const delivery = {
  optionId: 'standard',
  optionName: 'Standard',
  route: route('S', 'Delhivery Surface'),
  pickedBy: 'strategy',
  insured: false,
  insurancePaise: null,
  markupPaise: 0,
  courierCostPaise: 9000,
  promisedEarliest: null,
  promisedLatest: null,
  quoteSource: 'live',
  parcels: [
    {
      fulfillmentOrderId: P2,
      locationId: LOCATION,
      onHold: false,
      route: route('E', 'Delhivery Express'),
      insured: true,
    },
  ],
}
const saveDelivery = `update "order" set shipping = jsonb_set(coalesce(shipping, '{}'::jsonb), '{delivery}', '${JSON.stringify(delivery)}'::jsonb) where id = '${ORDER}'`

type Scenario = { name: string; setup: string[]; options: Record<string, unknown> }
/** Both products track serials (or only line B's); units of their variants with fixed ids. */
const VARIANT_A = '01a291d0-7f6a-74d9-8a76-81a06f35ca86'
const VARIANT_B = '01a291d0-826d-7782-984b-12b45b4c0139'
const unit = (n: number, variant: string, serial: string, rest = '') =>
  `insert into serial_unit (id, store_id, variant_id, serial, serial_key, status, location_id${rest ? ', order_id, order_line_id, fulfillment_order_id, sold_at' : ''}) values ('01a29999-0000-7000-8000-0000000007${String(n).padStart(2, '0')}', '${STORE}', '${variant}', '${serial}', '${serial.replace(/\s+/g, '').toUpperCase()}', ${rest ? `'sold'` : `'in_stock'`}, '${LOCATION}'${rest})`
const track = (variants: string[]) =>
  `update product set track_serials = true where id in (select product_id from variant where id in (${variants.map((v) => `'${v}'`).join(', ')}))`
const units = [
  unit(1, VARIANT_A, 'PARITY-A1'),
  unit(2, VARIANT_B, 'PARITY-B1'),
  unit(3, VARIANT_B, 'PARITY-B2'),
  unit(7, VARIANT_A, 'PARITY-A2'),
  `insert into serial_unit (id, store_id, variant_id, serial, serial_key, status) values ('01a29999-0000-7000-8000-000000000704', '${STORE}', '${VARIANT_B}', 'PARITY-W1', 'PARITY-W1', 'written_off')`,
  `insert into serial_unit (id, store_id, variant_id, serial, serial_key, status, order_id, sold_at) values ('01a29999-0000-7000-8000-000000000705', '${STORE}', '${VARIANT_B}', 'PARITY-X1', 'PARITY-X1', 'sold', (select id from "order" where store_id = '${STORE}' and id <> '${ORDER}' order by number limit 1), now())`,
]
const tracked = [track([VARIANT_A, VARIANT_B]), ...units]
const scan = (lines: [string, string[]][]) => ({
  serials: lines.map(([lineId, serials]) => ({ lineId, serials })),
})

const scenarios: Scenario[] = [
  { name: 'whole order, its only parcel part packed', setup: [...base, ...packB], options: {} },
  { name: 'named second parcel', setup: split, options: { fulfillmentOrderId: P2 } },
  {
    name: 'named second parcel, prepaid, weight and service',
    setup: split,
    options: {
      fulfillmentOrderId: P2,
      paymentMode: 'prepaid',
      weightGrams: 750,
      serviceId: 'E',
      serviceLabel: 'Delhivery Express',
    },
  },
  {
    name: 'named parcel part packed',
    setup: [...split, ...packB],
    options: { fulfillmentOrderId: P1 },
  },
  { name: 'two live parcels, none named', setup: split, options: {} },
  {
    name: 'two live parcels, one part packed, none named',
    setup: [...split, ...packB],
    options: { insured: true },
  },
  {
    name: 'whole order packed, its label cancelled',
    setup: [...packAll([P1]), label(SHIP_OLD, P1, 'cancelled', 'OLD59', '59')],
    options: {},
  },
  {
    name: 'named parcel packed, its label cancelled',
    setup: [...split, ...packAll([P1, P2]), label(SHIP_OLD, P2, 'cancelled', 'OLD59', '59')],
    options: { fulfillmentOrderId: P2 },
  },
  {
    name: 'named parcel, another parcel live, its own label cancelled',
    setup: [
      ...split,
      `update order_line set fulfilled_quantity = 1 where id = '${LINE_A}'`,
      `update fulfillment_order_line set fulfilled_quantity = 1 where id = '${FOL_A2}'`,
      `update fulfillment_order set status = 'fulfilled' where id = '${P2}'`,
      label(SHIP_LIVE, P2, 'created', 'LIVE59', '59'),
      label(SHIP_OLD, P1, 'cancelled', 'OLD59', '59-2'),
    ],
    options: { fulfillmentOrderId: P1 },
  },
  {
    name: 'named parcel already booked',
    setup: [...split, label(SHIP_LIVE, P2, 'created', 'LIVE59', '59')],
    options: { fulfillmentOrderId: P2 },
  },
  {
    name: 'named parcel held',
    setup: [
      ...split,
      `update fulfillment_order set held_at = now(), hold_code = 'address_check', hold_reason = 'Pincode looks wrong' where id = '${P2}'`,
    ],
    options: { fulfillmentOrderId: P2 },
  },
  {
    name: 'named parcel cancelled',
    setup: [...split, `update fulfillment_order set status = 'cancelled' where id = '${P2}'`],
    options: { fulfillmentOrderId: P2 },
  },
  {
    name: 'named parcel with nothing left',
    setup: [
      ...split,
      `update order_line set fulfilled_quantity = 1 where id = '${LINE_A}'`,
      `update fulfillment_order_line set fulfilled_quantity = 1 where id = '${FOL_A2}'`,
      `update fulfillment_order set status = 'fulfilled' where id = '${P2}'`,
    ],
    options: { fulfillmentOrderId: P2 },
  },
  {
    name: 'named parcel on its own saved route, insured (Delivery options on)',
    setup: [...split, appOn, saveDelivery],
    options: { fulfillmentOrderId: P2 },
  },
  {
    name: 'named parcel part packed, saved route (Delivery options on)',
    setup: [...split, ...packB, appOn, saveDelivery],
    options: { fulfillmentOrderId: P1 },
  },
  {
    name: 'serials: whole order, both lines scanned',
    setup: [...base, ...tracked],
    options: scan([
      [LINE_A, ['parity-a1']],
      [LINE_B, ['PARITY-B1', ' parity-b2 ']],
    ]),
  },
  {
    name: 'serials: named second parcel, its line scanned',
    setup: [...split, ...tracked],
    options: { fulfillmentOrderId: P2, ...scan([[LINE_A, ['PARITY-A1']]]) },
  },
  {
    name: 'serials: named second parcel, the other parcel scanned too',
    setup: [...split, ...tracked],
    options: {
      fulfillmentOrderId: P2,
      ...scan([
        [LINE_A, ['PARITY-A1']],
        [LINE_B, ['PARITY-B1']],
      ]),
    },
  },
  {
    name: 'serials: named parcel part packed, split first',
    setup: [...split, ...packB, ...tracked],
    options: { fulfillmentOrderId: P1, ...scan([[LINE_B, ['PARITY-B2']]]) },
  },
  {
    name: 'serials: one already packed on its line, scanned again',
    setup: [
      ...base,
      ...packB,
      ...tracked,
      unit(6, VARIANT_B, 'PARITY-S1', `, '${ORDER}', '${LINE_B}', '${P1}', now()`),
    ],
    options: scan([[LINE_B, ['PARITY-S1', 'PARITY-B1']]]),
  },
  {
    name: 'serials: a live booking asked for again',
    setup: [
      ...split,
      `update order_line set fulfilled_quantity = 1 where id = '${LINE_A}'`,
      `update fulfillment_order_line set fulfilled_quantity = 1 where id = '${FOL_A2}'`,
      `update fulfillment_order set status = 'fulfilled' where id = '${P2}'`,
      label(SHIP_LIVE, P2, 'created', 'LIVE59', '59'),
      ...tracked,
    ],
    options: { fulfillmentOrderId: P2, ...scan([[LINE_A, ['PARITY-A1']]]) },
  },
  {
    name: 'serials: only blanks',
    setup: [...base, ...tracked],
    options: scan([[LINE_A, ['  ', '']]]),
  },
  {
    name: 'serials: a line whose product does not track them',
    setup: [...base, track([VARIANT_B]), ...units],
    options: scan([
      [LINE_A, ['ANYTHING']],
      [LINE_B, ['PARITY-B1']],
    ]),
  },
  {
    name: 'serials: unknown',
    setup: [...base, ...tracked],
    options: scan([[LINE_B, ['PARITY-NONE']]]),
  },
  {
    name: 'serials: wrong product',
    setup: [...base, ...tracked],
    options: scan([[LINE_B, ['PARITY-A1']]]),
  },
  {
    name: 'serials: one scanned for two items',
    setup: [...base, ...tracked],
    options: scan([
      [LINE_A, ['PARITY-A1']],
      [LINE_B, ['parity-a1']],
    ]),
  },
  {
    name: 'serials: written off',
    setup: [...base, ...tracked],
    options: scan([[LINE_B, ['PARITY-W1']]]),
  },
  {
    name: 'serials: sold with another order',
    setup: [...base, ...tracked],
    options: scan([[LINE_B, ['PARITY-X1']]]),
  },
  {
    name: 'serials: too many for the line',
    setup: [...base, ...tracked],
    options: scan([[LINE_A, ['PARITY-A1', 'PARITY-A2']]]),
  },
  {
    name: 'serials: a line not on the order',
    setup: [...base, ...tracked],
    options: scan([['01a29999-0000-7000-8000-0000000000ff', ['PARITY-A1']]]),
  },
]

/** Every row the booking may write, as JSON; `$ORDER` and `$STORE` are filled in by each side. */
const snapshots: { table: string; sql: string }[] = [
  { table: 'order', sql: `select to_jsonb(t) as j from "order" t where t.id = '$ORDER'` },
  { table: 'order_line', sql: `select to_jsonb(t) as j from order_line t where t.order_id = '$ORDER'` },
  {
    table: 'fulfillment_order',
    sql: `select to_jsonb(t) as j from fulfillment_order t where t.order_id = '$ORDER'`,
  },
  {
    table: 'fulfillment_order_line',
    sql: `select to_jsonb(t) as j from fulfillment_order_line t where t.fulfillment_order_id in (select id from fulfillment_order where order_id = '$ORDER') or t.order_line_id in (select id from order_line where order_id = '$ORDER')`,
  },
  { table: 'shipment', sql: `select to_jsonb(t) as j from shipment t where t.order_id = '$ORDER'` },
  { table: 'order_note', sql: `select to_jsonb(t) as j from order_note t where t.order_id = '$ORDER'` },
  {
    table: 'inventory_level',
    sql: `select to_jsonb(t) as j from inventory_level t where t.variant_id in (select variant_id from order_line where order_id = '$ORDER')`,
  },
  {
    table: 'inventory_adjustment',
    sql: `select to_jsonb(t) as j from inventory_adjustment t where t.variant_id in (select variant_id from order_line where order_id = '$ORDER')`,
  },
  {
    table: 'outbox_event',
    sql: `select to_jsonb(t) as j from outbox_event t where t.store_id = '$STORE' and t.payload->>'orderId' = '$ORDER'`,
  },
  {
    table: 'shipment_pickup',
    sql: `select to_jsonb(t) as j from shipment_pickup t where t.store_id = '$STORE'`,
  },
  {
    table: 'serial_unit',
    sql: `select to_jsonb(t) as j from serial_unit t where t.order_id = '$ORDER' or t.serial like 'PARITY-%'`,
  },
  {
    table: 'serial_event',
    sql: `select to_jsonb(t) as j from serial_event t where t.serial_unit_id in (select id from serial_unit where order_id = '$ORDER' or serial like 'PARITY-%')`,
  },
  {
    table: 'courier_order',
    sql: `select to_jsonb(t) as j from courier_order t where t.order_id = '$ORDER'`,
  },
]
const fill = (q: string) => q.replaceAll('$ORDER', ORDER).replaceAll('$STORE', STORE)

const fake = await startCourierFake(0)
installCourierFetchShim(fake.url, fake.hosts)
const shimmed = globalThis.fetch
let answers: { url: string; status: number; contentType: string; answer: string }[] = []
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const res = await shimmed(input, init)
  const bytes = new Uint8Array(await res.clone().arrayBuffer())
  answers.push({
    url: String(input instanceof Request ? input.url : input),
    status: res.status,
    contentType: res.headers.get('content-type') ?? '',
    answer: Buffer.from(bytes).toString('base64'),
  })
  return res
}) as typeof fetch

const db = createDb(url, { max: 2 })
class Rollback extends Error {}
type Tx = { execute: (q: unknown) => Promise<unknown> }
const snap = async (tx: Tx) => {
  const out: Record<string, unknown[]> = {}
  for (const s of snapshots) {
    const rows = (await tx.execute(sql.raw(fill(s.sql)))) as { j: unknown }[]
    out[s.table] = rows.map((r) => r.j)
  }
  return out
}

const made = delhiveryFactory.validateConfig(config)
if (!made.ok) throw new Error('delhivery config')
const out = []
for (const sc of scenarios) {
  fake.reset()
  answers = []
  // A fresh adapter per scenario: nothing an earlier booking kept carries over.
  const provider = delhiveryFactory.create(made.config)
  let record: Record<string, unknown> = {}
  try {
    await db.transaction(async (tx: Tx) => {
      await tx.execute(
        sql`select set_config('app.store_id', ${STORE}, true), set_config('app.actor_name', 'fixture', true)`,
      )
      for (const st of sc.setup) await tx.execute(sql.raw(st))
      const before = await snap(tx)
      let result: unknown = null
      let error: unknown = null
      try {
        const row = (await createShipmentForOrder(
          { storeId: STORE, tx } as never,
          provider,
          ORDER,
          // `packSerials`: the scans and who made them, none without lines.
          Array.isArray(sc.options.serials)
            ? {
                ...sc.options,
                serials: sc.options.serials.length
                  ? { lines: sc.options.serials, by: 'fixture@example.test' }
                  : undefined,
              }
            : sc.options,
        )) as { id: string; waybill: string }
        result = { id: row.id, waybill: row.waybill }
      } catch (e) {
        const err = e as Error & { code?: string; serial?: string }
        error = {
          name: err.name,
          code: err.code ?? null,
          message: err.message,
          ...(err.name === 'SerialError' ? { serial: err.serial ?? null } : {}),
        }
      }
      // A failed booking rolls everything back in TS; only what it said is kept.
      const after = error ? null : await snap(tx)
      record = { before, after, result, error }
      throw new Rollback()
    })
  } catch (e) {
    if (!(e instanceof Rollback)) throw e
  }
  const sent = fake.requests().filter((r: { side: string }) => r.side === 'ts')
  if (sent.length !== answers.length) {
    throw new Error(`${sc.name}: ${sent.length} sent, ${answers.length} answered`)
  }
  const pairs = sent.map(
    (
      r: {
        host: string
        method: string
        path: string
        query: string
        headers: Record<string, string>
        body: string
      },
      k: number,
    ) => {
      const a = answers[k] as (typeof answers)[number]
      if (!a.url.includes(r.path)) throw new Error(`${sc.name}: answer ${k} is for ${a.url}`)
      return {
        host: r.host,
        method: r.method,
        path: r.path,
        query: r.query,
        headers: r.headers,
        body: r.body,
        status: a.status,
        contentType: a.contentType,
        answer: a.answer,
      }
    },
  )
  out.push({ name: sc.name, setup: sc.setup, options: sc.options, pairs, ...record })
  console.log(`${sc.name}: ${record.error ? `error ${JSON.stringify(record.error)}` : 'booked'}`)
}
fake.stop()
await db.$client.end()

const file = {
  courier: 'delhivery',
  config,
  order: ORDER,
  store: STORE,
  snapshots,
  scenarios: out,
}
writeFileSync(join(import.meta.dir, 'parcels.json'), `${JSON.stringify(file, null, 1)}\n`)
console.log(`wrote ${out.length} scenarios`)
