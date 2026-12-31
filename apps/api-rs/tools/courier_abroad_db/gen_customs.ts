/**
 * What customs is told a parcel going abroad is worth, on a scratch database, for api-rs
 * (`courier_abroad_fixtures.rs`).
 *
 * Runs core `issuedInvoice` + `customsValues` (the TS of the checkout in `PARCELS_WT`, loaded
 * through ../courier_parcels_db/preload.ts) on a throwaway copy of the local database (never
 * `commerce`). Each scenario runs in one transaction that is rolled back: its setup SQL (order
 * #59 changed: money, lines, parcels, payments, issued invoices), then the two calls with the
 * scenario's parcel and booked lines. `customs.json` keeps the setup, the call and the answer;
 * the Rust test runs the same setup on the same database and compares.
 *
 *   PARCELS_WT=<this checkout> PARCELS_SPA=<a checkout with node_modules> \
 *     bun --no-env-file --preload ../courier_parcels_db/preload.ts ./gen_customs.ts \
 *     postgres://app:app@localhost:5432/commerce_abroad
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const WT = (process.env.PARCELS_WT ?? '').replace(/\\/g, '/')
const SPA = (process.env.PARCELS_SPA ?? '').replace(/\\/g, '/')
const url = process.argv[2] ?? 'postgres://app:app@localhost:5432/commerce_abroad'
if (new URL(url).pathname.replace('/', '') === 'commerce') {
  throw new Error('a scratch copy only, never the commerce database')
}
const { createDb } = await import(`${WT}/packages/db/src/index.ts`)
const { sql } = await import(Bun.resolveSync('drizzle-orm', `${SPA}/packages/db`))
const { customsValues } = await import(`${WT}/packages/core/src/shipping/customs-value.ts`)
const { issuedInvoice } = await import(`${WT}/packages/core/src/shipping/invoice-number.ts`)

// Order #59 of the local copy: line A (1 × ₹2,999), line B (2 × ₹5,999), one parcel P1,
// total ₹15,046 with a ₹49 COD fee, paid by one rupee payment.
const STORE = '01a291d0-7db4-7741-8351-91fff6736828'
const ORDER = '01a291d0-8f59-70a5-b4fc-0d8db306a541'
const ADDRESS = '01a291d0-8f57-7517-9074-84f7985de3e9'
const LOCATION = 'ae7abfbd-d154-4452-a9e2-223b67059660'
const LINE_A = '01a291d0-8f5c-7244-9cd5-a58bac614a7b'
const LINE_B = '01a291d0-8f5c-7244-9cd5-a23c356d2e76'
const P1 = '01a2992a-fed8-73a8-a386-a553e33d8bc5'
const FOL_A = '01a2992a-fedb-70ee-bec5-5a80e1affc66'
const P2 = '01a29999-0000-7000-8000-000000000002'
const FOL_A2 = '01a29999-0000-7000-8000-0000000000a2'
const PAY = '01a29999-0000-7000-8000-0000000000b1'
const PAY2 = '01a29999-0000-7000-8000-0000000000b2'
const INV = (n: number) => `01a29999-0000-7000-8000-0000000000c${n}`

/** Delivered in London; the parcel's real issued invoice set aside (one scenario keeps it). */
const toLondon = `update address set country = 'GB', state_code = 'LND', pincode = 'SW1A 1AA' where id = '${ADDRESS}'`
const noInvoice = `update invoice set status = 'cancelled' where order_id = '${ORDER}'`
const abroad = [toLondon, noInvoice]
/** Line A moved to its own parcel P2, B stays in P1. */
const split = [
  `insert into fulfillment_order (id, store_id, order_id, location_id, position, status) values ('${P2}', '${STORE}', '${ORDER}', '${LOCATION}', 2, 'open')`,
  `delete from fulfillment_order_line where id = '${FOL_A}'`,
  `insert into fulfillment_order_line (id, store_id, fulfillment_order_id, order_line_id, quantity) values ('${FOL_A2}', '${STORE}', '${P2}', '${LINE_A}', 1)`,
]
const money = (m: { total: number; shipping?: number; discount?: number; fee?: number }) =>
  `update "order" set total_paise = ${m.total}, shipping_paise = ${m.shipping ?? 0}, discount_paise = ${m.discount ?? 0}, payment_adjustment_paise = ${m.fee ?? 0} where id = '${ORDER}'`
const rupeesOnly = `update payment set status = 'failed' where order_id = '${ORDER}'`
const pay = (
  id: string,
  p: { currency: string; paise: number; minor?: number | null; settled?: number | null; status?: string; refundNeeded?: boolean; provider?: string; multi?: boolean },
) =>
  `insert into payment (id, store_id, order_id, provider, provider_ref, status, amount_paise, currency, amount_minor, settled_base_paise, refund_needed, multi_capture) values ('${id}', '${STORE}', '${ORDER}', '${p.provider ?? 'stripe'}', '${id}', '${p.status ?? 'captured'}', ${p.paise}, '${p.currency}', ${p.minor ?? 'null'}, ${p.settled ?? 'null'}, ${p.refundNeeded ? 'true' : 'false'}, ${p.multi ? 'true' : 'false'})`
const placed = (at: string) => `update "order" set placed_at = '${at}' where id = '${ORDER}'`
const AFTER = placed('2026-12-23T10:00:00+05:30')
const shown = (s: { currency: string; total: number; shipping?: number | null; discount?: number | null; a?: number | null; b?: number | null }) => [
  `update "order" set presentment_currency = '${s.currency}', presentment_total_minor = ${s.total}, presentment_shipping_minor = ${s.shipping ?? 'null'}, presentment_discount_minor = ${s.discount ?? 'null'} where id = '${ORDER}'`,
  `update order_line set presentment_unit_price_minor = ${s.a ?? 'null'} where id = '${LINE_A}'`,
  `update order_line set presentment_unit_price_minor = ${s.b ?? 'null'} where id = '${LINE_B}'`,
]
const invoice = (n: number, snapshot: unknown, o: { parcel?: string; status?: string; kind?: string; number?: string | null; created?: string } = {}) =>
  `insert into invoice (id, store_id, order_id, fulfillment_order_id, kind, number, status, snapshot, buyer_name, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise, created_at) values ('${INV(n)}', '${STORE}', '${ORDER}', ${o.parcel ? `'${o.parcel}'` : 'null'}, '${o.kind ?? 'tax_invoice'}', ${o.number === null ? 'null' : `'${o.number ?? `VI/EXP/26-27/00${n}`}'`}, '${o.status ?? 'issued'}', '${JSON.stringify(snapshot).replaceAll("'", "''")}'::jsonb, 'Parity Buyer', 0, 0, 0, 0, 0, '${o.created ?? `2026-12-2${n % 8}T10:00:00Z`}')`
const goods = (lines: Record<string, unknown>[], totals?: unknown, inCurrency?: unknown) => ({
  lines,
  ...(totals !== undefined ? { totals } : {}),
  ...(inCurrency !== undefined ? { inCurrency } : {}),
})
const rate = (line: string, r: number | null) => `update order_line set gst_rate_percent = ${r ?? 'null'} where id = '${line}'`
const parcelMoney = (p: string, m: { total: number | null; shipping?: number | null; discount?: number | null; fee?: number | null }) =>
  `update fulfillment_order set total_paise = ${m.total ?? 'null'}, shipping_paise = ${m.shipping ?? 'null'}, discount_paise = ${m.discount ?? 'null'}, adjustment_paise = ${m.fee ?? 'null'} where id = '${p}'`

type Booked = { id: string; quantity: number }
type Scenario = { name: string; setup: string[]; parcel: string | null; booked: Booked[] }
const both: Booked[] = [
  { id: LINE_A, quantity: 1 },
  { id: LINE_B, quantity: 2 },
]
const gbp = (p: Partial<Parameters<typeof pay>[1]> = {}) =>
  pay(PAY, { currency: 'GBP', paise: 1504600, minor: 13299, settled: 1490000, ...p })

const scenarios: Scenario[] = [
  { name: 'the parcel\'s real issued invoice', setup: [toLondon], parcel: P1, booked: both },
  { name: 'the parcel\'s real issued invoice, booked as the whole order', setup: [toLondon], parcel: null, booked: both },
  { name: 'rupees, no invoice, the order parcel', setup: [...abroad], parcel: P1, booked: both },
  { name: 'rupees, no invoice, no parcel', setup: [...abroad], parcel: null, booked: both },
  { name: 'rupees, a discount and delivery', setup: [...abroad, money({ total: 1519700, shipping: 30000, discount: 15000, fee: 4900 })], parcel: P1, booked: both },
  { name: 'rupees, a prepaid discount (negative fee)', setup: [...abroad, money({ total: 1474700, shipping: 0, discount: 10000, fee: -15000 })], parcel: P1, booked: both },
  { name: 'rupees, two GST rates', setup: [...abroad, rate(LINE_A, 5), rate(LINE_B, 12), money({ total: 1509700, shipping: 20000, discount: 7777, fee: 0 })], parcel: P1, booked: both },
  { name: 'rupees, one line rated, the store rate for the other', setup: [...abroad, rate(LINE_A, 28), money({ total: 1498701, shipping: 0, discount: 999, fee: 0 })], parcel: null, booked: both },
  { name: 'rupees, the parcel has its own money', setup: [...abroad, parcelMoney(P1, { total: 1400000, shipping: 5000, discount: 105000, fee: null })], parcel: P1, booked: both },
  { name: 'rupees, two parcels, the second booked', setup: [...abroad, ...split, money({ total: 1534700, shipping: 30000, discount: 0, fee: 4900 })], parcel: P2, booked: [{ id: LINE_A, quantity: 1 }] },
  { name: 'rupees, two parcels, the first booked', setup: [...abroad, ...split, money({ total: 1534700, shipping: 30000, discount: 3333, fee: 4900 })], parcel: P1, booked: [{ id: LINE_B, quantity: 2 }] },
  { name: 'rupees, two parcels, one with its own money', setup: [...abroad, ...split, parcelMoney(P2, { total: 250000, shipping: 1000 })], parcel: P2, booked: [{ id: LINE_A, quantity: 1 }] },
  { name: 'rupees, part of a line booked', setup: [...abroad, money({ total: 1500000, discount: 4600, fee: 4900 })], parcel: P1, booked: [{ id: LINE_B, quantity: 1 }] },
  { name: 'rupees, a booked line not in the parcel', setup: [...abroad, ...split], parcel: P2, booked: [{ id: LINE_B, quantity: 1 }] },
  { name: 'free replacement: nothing to declare', setup: [...abroad, `update order_line set unit_price_paise = 0 where order_id = '${ORDER}'`, money({ total: 0 })], parcel: P1, booked: both },
  {
    name: 'issued invoice for the order, every line',
    setup: [...abroad, invoice(1, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 280000 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 1150001 }, { charge: 'shipping', totalPaise: 7000 }]))],
    parcel: P1,
    booked: both,
  },
  {
    name: 'issued invoice, a line in two rows, part booked',
    setup: [...abroad, invoice(1, goods([{ orderLineId: LINE_B, quantity: 1, totalPaise: 500001 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 1000000 }]))],
    parcel: P1,
    booked: [{ id: LINE_B, quantity: 2 }],
  },
  {
    name: 'issued invoice missing a line: worked out again',
    setup: [...abroad, invoice(1, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 280000 }]))],
    parcel: P1,
    booked: both,
  },
  {
    name: 'issued invoice of another parcel, and an older one of the order',
    setup: [...abroad, ...split, invoice(1, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 111100 }]), { parcel: P2, created: '2026-12-25T10:00:00Z' }), invoice(2, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 222200 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 333300 }]), { created: '2026-12-21T10:00:00Z' })],
    parcel: P1,
    booked: [{ id: LINE_B, quantity: 2 }],
  },
  {
    name: 'issued invoice of the parcel wins',
    setup: [...abroad, ...split, invoice(1, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 111100 }]), { parcel: P2, created: '2026-12-20T10:00:00Z' }), invoice(2, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 222200 }]), { created: '2026-12-26T10:00:00Z' })],
    parcel: P2,
    booked: [{ id: LINE_A, quantity: 1 }],
  },
  {
    name: 'only a cancelled invoice, a draft and a credit note',
    setup: [...abroad, invoice(1, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 1 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 1 }]), { status: 'cancelled' }), invoice(2, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 2 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 2 }]), { number: null }), invoice(3, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 3 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 3 }]), { kind: 'credit_note' })],
    parcel: P1,
    booked: both,
  },
  {
    name: 'issued invoice in the customer currency',
    setup: [...abroad, invoice(1, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 999 }], { totalPaise: 1504600 }, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 2650 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 10651 }, { charge: 'shipping', totalPaise: 1 }], { totalPaise: 13302 })))],
    parcel: P1,
    booked: both,
  },
  {
    name: 'issued invoice in another currency with no totals: worked out again',
    setup: [...abroad, invoice(1, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 999 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 999 }], { totalPaise: 0 }, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 2650 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 10651 }], { totalPaise: 13302 })))],
    parcel: P1,
    booked: both,
  },
  {
    name: 'issued invoice whose goods come to nothing',
    setup: [...abroad, invoice(1, goods([{ orderLineId: LINE_A, quantity: 1, totalPaise: 0 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 0 }]))],
    parcel: P1,
    booked: both,
  },
  {
    name: 'issued invoice with odd rows (no id, text numbers, upper-case id)',
    setup: [...abroad, invoice(1, goods([{ quantity: 1, totalPaise: 5 }, { orderLineId: LINE_A, quantity: '1', totalPaise: 280000 }, 'text', { orderLineId: LINE_A.toUpperCase(), quantity: 1, totalPaise: 7 }, { orderLineId: LINE_A, quantity: 1, totalPaise: 290000 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 1100000, charge: false }]))],
    parcel: P1,
    booked: both,
  },
  {
    name: 'issued invoice with a quantity of zero',
    setup: [...abroad, invoice(1, goods([{ orderLineId: LINE_A, quantity: 0, totalPaise: 280000 }, { orderLineId: LINE_B, quantity: 2, totalPaise: 1100000 }]))],
    parcel: P1,
    booked: both,
  },
  { name: 'paid in pounds before 22 Dec, settled', setup: [...abroad, rupeesOnly, gbp()], parcel: P1, booked: both },
  { name: 'paid in pounds before 22 Dec, not settled yet', setup: [...abroad, rupeesOnly, gbp({ settled: null })], parcel: P1, booked: both },
  { name: 'paid in pounds, delivery takes the difference', setup: [...abroad, rupeesOnly, money({ total: 1534700, shipping: 30000, fee: 4900 }), gbp({ paise: 1534700, minor: 13500, settled: 1560000 })], parcel: P1, booked: both },
  { name: 'paid in pounds, less came in than the goods', setup: [...abroad, rupeesOnly, money({ total: 1534700, shipping: 30000, fee: 4900 }), gbp({ paise: 1534700, minor: 13500, settled: 1200000 })], parcel: null, booked: both },
  { name: 'paid in pounds and a rupee gift card', setup: [...abroad, rupeesOnly, gbp({ paise: 1404600, settled: 1390000 }), pay(PAY2, { currency: 'INR', paise: 100000, provider: 'gift_card' })], parcel: P1, booked: both },
  { name: 'pounds, flagged to give back', setup: [...abroad, rupeesOnly, gbp({ refundNeeded: true })], parcel: P1, booked: both },
  { name: 'after 22 Dec, pounds, as placed', setup: [...abroad, rupeesOnly, AFTER, gbp(), ...shown({ currency: 'gbp', total: 13299, a: 2650, b: 5300 })], parcel: P1, booked: both },
  { name: 'after 22 Dec, pounds, as placed, no parcel', setup: [...abroad, rupeesOnly, AFTER, gbp(), ...shown({ currency: 'GBP', total: 13299, a: 2650, b: 5300 })], parcel: null, booked: both },
  { name: 'after 22 Dec, pounds, edited since (other total)', setup: [...abroad, rupeesOnly, AFTER, gbp(), ...shown({ currency: 'GBP', total: 13000, a: 2650, b: 5300 })], parcel: P1, booked: both },
  { name: 'after 22 Dec, pounds, a price not shown', setup: [...abroad, rupeesOnly, AFTER, gbp(), ...shown({ currency: 'GBP', total: 13299, a: 2650, b: null })], parcel: P1, booked: both },
  {
    name: 'after 22 Dec, pounds, delivery and discount shown',
    setup: [...abroad, rupeesOnly, AFTER, money({ total: 1519700, shipping: 30000, discount: 15000, fee: 4900 }), gbp({ paise: 1519700, minor: 13450, settled: 1500000 }), ...shown({ currency: 'GBP', total: 13450, shipping: 265, discount: 133, a: 2650, b: 5300 })],
    parcel: P1,
    booked: both,
  },
  {
    name: 'after 22 Dec, pounds, rounding onto the goods (no delivery)',
    setup: [...abroad, rupeesOnly, AFTER, money({ total: 1499700, fee: 0 }), gbp({ paise: 1499700, minor: 13260, settled: 1480000 }), ...shown({ currency: 'GBP', total: 13260, a: 2649, b: 5299 })],
    parcel: P1,
    booked: both,
  },
  {
    name: 'after 22 Dec, pounds, two parcels',
    setup: [...abroad, ...split, rupeesOnly, AFTER, money({ total: 1534700, shipping: 30000, fee: 4900 }), gbp({ paise: 1534700, minor: 13560, settled: 1520000 }), ...shown({ currency: 'GBP', total: 13560, shipping: 265, a: 2650, b: 5300 })],
    parcel: P2,
    booked: [{ id: LINE_A, quantity: 1 }],
  },
  {
    name: 'after 22 Dec, pounds, two parcels, the first, part booked',
    setup: [...abroad, ...split, rupeesOnly, AFTER, money({ total: 1534700, shipping: 30000, discount: 2000, fee: 6900 }), gbp({ paise: 1534700, minor: 13560, settled: null }), ...shown({ currency: 'GBP', total: 13560, shipping: 265, a: 2650, b: 5300 })],
    parcel: P1,
    booked: [{ id: LINE_B, quantity: 1 }],
  },
  { name: 'after 22 Dec, yen', setup: [...abroad, rupeesOnly, AFTER, pay(PAY, { currency: 'JPY', paise: 1504600, minor: 27003, settled: 1490000 }), ...shown({ currency: 'JPY', total: 27003, a: 5400, b: 10780 })], parcel: P1, booked: both },
  { name: 'after 22 Dec, dinars', setup: [...abroad, rupeesOnly, AFTER, pay(PAY, { currency: 'KWD', paise: 1504600, minor: 55123, settled: 1490000 })], parcel: P1, booked: both },
  { name: 'after 22 Dec, a currency we do not format', setup: [...abroad, rupeesOnly, AFTER, pay(PAY, { currency: 'XYZ', paise: 1504600, minor: 13299, settled: 1490000 })], parcel: P1, booked: both },
  { name: 'after 22 Dec, two foreign payments', setup: [...abroad, rupeesOnly, AFTER, gbp({ paise: 1000000, minor: 8800, settled: 990000, multi: true }), pay(PAY2, { currency: 'GBP', paise: 504600, minor: 4499, settled: 500000, multi: true })], parcel: P1, booked: both },
  { name: 'after 22 Dec, paid less than the order', setup: [...abroad, rupeesOnly, AFTER, gbp({ paise: 1404600 })], parcel: P1, booked: both },
  { name: 'after 22 Dec, the amounts do not add up', setup: [...abroad, rupeesOnly, AFTER, gbp(), ...shown({ currency: 'GBP', total: 13299, a: 9650, b: 1300 })], parcel: P1, booked: both },
  { name: 'after 22 Dec, pounds, delivered in India', setup: [noInvoice, rupeesOnly, AFTER, gbp()], parcel: P1, booked: both },
  { name: 'after 22 Dec, pounds, a refunded payment counts', setup: [...abroad, rupeesOnly, AFTER, gbp({ status: 'refunded' }), ...shown({ currency: 'GBP', total: 13299, a: 2650, b: 5300 })], parcel: P1, booked: both },
  { name: 'just before 22 Dec IST, pounds', setup: [...abroad, rupeesOnly, placed('2026-12-21T18:29:59.999Z'), gbp(), ...shown({ currency: 'GBP', total: 13299, a: 2650, b: 5300 })], parcel: P1, booked: both },
  { name: 'exactly 22 Dec 00:00 IST, pounds', setup: [...abroad, rupeesOnly, placed('2026-12-21T18:30:00.000Z'), gbp(), ...shown({ currency: 'GBP', total: 13299, a: 2650, b: 5300 })], parcel: P1, booked: both },
  { name: 'pounds, an amount in pounds missing', setup: [...abroad, rupeesOnly, AFTER, gbp({ minor: null })], parcel: P1, booked: both },
]

const db = createDb(url, { max: 2 })
class Rollback extends Error {}
type Tx = { execute: (q: unknown) => Promise<unknown> }
const out = []
for (const sc of scenarios) {
  let record: Record<string, unknown> = {}
  try {
    await db.transaction(async (tx: Tx) => {
      await tx.execute(sql`select set_config('app.store_id', ${STORE}, true)`)
      for (const st of sc.setup) await tx.execute(sql.raw(st))
      const ctx = { storeId: STORE, tx } as never
      try {
        const invoiceRow = await issuedInvoice(ctx, ORDER, sc.parcel)
        const values = (await customsValues(
          ctx,
          { orderId: ORDER, parcelId: sc.parcel, invoice: invoiceRow },
          sc.booked,
        )) as Map<string, number>
        record = { invoice: invoiceRow?.number ?? null, values: [...values.entries()], error: null }
      } catch (e) {
        record = { error: { name: (e as Error).name, message: (e as Error).message } }
      }
      throw new Rollback()
    })
  } catch (e) {
    if (!(e instanceof Rollback)) throw e
  }
  out.push({ ...sc, ...record })
  console.log(`${sc.name}: ${JSON.stringify(record)}`)
}
await db.$client.end()
const file = { store: STORE, order: ORDER, scenarios: out }
writeFileSync(join(import.meta.dir, 'customs.json'), `${JSON.stringify(file, null, 1)}\n`)
console.log(`wrote ${out.length} scenarios`)
