/**
 * Parity for kit batch B (second helper): Stock › Serial numbers reads and the draft GST
 * estimate. `PARITY_ONLY=serialsB` runs the section below; `PARITY_ONLY=sweep SWEEP=serials.list,...`
 * runs the generic sweep over the same seeded rows. Every row seeded here is removed again
 * (cleanup runs children first) and every changed store value is put back.
 */
import { randomBytes } from 'node:crypto'

type Who = { label: string; headers: Headers }
// biome-ignore lint/suspicious/noExplicitAny: the owner postgres client of parity.ts
type Sql = any
export type Ctx = {
  owner: Sql
  cleanup: (() => Promise<unknown>)[]
  compare: (name: string, path: string, input: unknown, who: Who) => Promise<void>
  redis: { del: (key: string) => Promise<unknown> }
}

const UNKNOWN = '00000000-0000-4000-8000-000000000000'

/** Fixture rows for the serial reads; ids by name. */
export async function seedB(c: Ctx, storeId: string) {
  const { owner, cleanup } = c
  const sfx = randomBytes(3).toString('hex').toUpperCase()
  const [base] = await owner`select su.variant_id, v.product_id, su.location_id, su.order_id, su.order_line_id from serial_unit su join variant v on v.id = su.variant_id where su.store_id = ${storeId} and su.status = 'sold' limit 1`
  const [other] = await owner`select v.id from variant v join product p on p.id = v.product_id where v.store_id = ${storeId} and v.product_id <> ${base.product_id} order by v.id limit 1`
  const [{ n }] = await owner`select coalesce(max(number), 0)::int + 1000 as n from "order" where store_id = ${storeId}`
  const ids: Record<string, string> = {}
  const order = async (key: string, num: number, placed: string, delivered: string | null) => {
    const [o] = await owner`insert into "order" (id, store_id, number, total_paise, subtotal_paise, placed_at, delivered_at, email, phone)
      values (gen_random_uuid(), ${storeId}, ${num}, 300000, 300000, ${placed}, ${delivered}, ${`${key.toLowerCase()}@parity.test`}, '+91 98765 43210') returning id`
    ids[key] = o.id
    return o.id as string
  }
  const o2 = await order('O2', n, '2025-01-10T08:00:00Z', null)
  const o3 = await order('O3', n + 1, '2025-06-01T08:00:00Z', '2025-06-03T10:00:00.123456Z')
  const o4 = await order('O4', n + 2, '2023-01-01T08:00:00Z', null)
  cleanup.push(() => owner`delete from "order" where id = any(${[o2, o3, o4]})`)
  const [l2] = await owner`insert into order_line (id, store_id, order_id, variant_id, quantity, fulfilled_quantity, unit_price_paise, title)
    values (gen_random_uuid(), ${storeId}, ${o2}, ${base.variant_id}, 3, 3, 100000, 'Parity line') returning id`
  ids.L2 = l2.id
  cleanup.push(() => owner`delete from order_line where id = ${l2.id}`)
  const [s2] = await owner`insert into shipment (id, store_id, order_id, provider, waybill, status, tracking)
    values (gen_random_uuid(), ${storeId}, ${o2}, 'delhivery', ${`PAR${sfx}`}, 'delivered', ${owner.json({ events: [{ status: 'in_transit', at: '2025-01-11T10:00:00Z' }, { status: 'delivered', at: '2025-01-12T15:30:00+05:30' }] })}) returning id`
  cleanup.push(() => owner`delete from shipment where id = ${s2.id}`)
  const [{ rn }] = await owner`select coalesce(max(number), 0)::int + 1000 as rn from return_request where store_id = ${storeId}`
  const [rx] = await owner`insert into return_request (id, store_id, order_id, number, kind, status, exchange_order_id, received_at)
    values (gen_random_uuid(), ${storeId}, ${o2}, ${rn}, 'warranty', 'resolved', ${o3}, now()) returning id`
  const [rr] = await owner`insert into return_request (id, store_id, order_id, number, kind, status, received_at, serial_number)
    values (gen_random_uuid(), ${storeId}, ${o2}, ${rn + 1}, 'return', 'received', now(), ${` par${sfx.toLowerCase()}-a `}) returning id`
  const [rq] = await owner`insert into return_request (id, store_id, order_id, number, kind, status)
    values (gen_random_uuid(), ${storeId}, ${o2}, ${rn + 2}, 'warranty', 'requested') returning id`
  ids.RX = rx.id
  ids.RR = rr.id
  ids.RQ = rq.id
  await owner`insert into return_request_line (id, store_id, return_request_id, order_line_id, quantity) values
    (gen_random_uuid(), ${storeId}, ${rr.id}, ${l2.id}, 1), (gen_random_uuid(), ${storeId}, ${rq.id}, ${l2.id}, 2)`
  cleanup.push(async () => {
    await owner`delete from return_request_line where return_request_id = any(${[rx.id, rr.id, rq.id]})`
    await owner`delete from return_request where id = any(${[rx.id, rr.id, rq.id]})`
  })
  const [{ pn }] = await owner`select coalesce(max(number), 0)::int + 1000 as pn from purchase_order where store_id = ${storeId}`
  const [po] = await owner`insert into purchase_order (id, store_id, location_id, supplier_name, number) values (gen_random_uuid(), ${storeId}, ${base.location_id}, 'Parity Supplier', ${pn}) returning id`
  const [pol] = await owner`insert into purchase_order_line (id, store_id, purchase_order_id, variant_id, quantity) values (gen_random_uuid(), ${storeId}, ${po.id}, ${base.variant_id}, 5) returning id`
  const [por] = await owner`insert into purchase_order_receipt (id, store_id, purchase_order_id, location_id, received_at) values (gen_random_uuid(), ${storeId}, ${po.id}, ${base.location_id}, '2025-01-05T05:00:00Z') returning id`
  ids.PO = po.id
  cleanup.push(async () => {
    await owner`delete from purchase_order_receipt where id = ${por.id}`
    await owner`delete from purchase_order_line where id = ${pol.id}`
    await owner`delete from purchase_order where id = ${po.id}`
  })
  const unitIds = () => Object.entries(ids).filter(([k]) => k.length === 1).map(([, v]) => v)
  cleanup.push(async () => {
    await owner`delete from serial_event where serial_unit_id = any(${unitIds()})`
    await owner`update serial_unit set replaced_by_id = null where id = any(${unitIds()})`
    await owner`delete from serial_unit where id = any(${unitIds()})`
  })
  const unit = async (key: string, serial: string, status: string, extra: Record<string, unknown>) => {
    const [u] = await owner`insert into serial_unit (id, store_id, variant_id, serial, serial_key, status, location_id, order_id, order_line_id, sold_at, return_request_id, purchase_order_line_id, purchase_order_receipt_id)
      values (gen_random_uuid(), ${storeId}, ${(extra.variant as string) ?? base.variant_id}, ${serial}, ${serial.replace(/\s+/g, '').toUpperCase()}, ${status}, ${(extra.location as string) ?? null},
        ${(extra.order as string) ?? null}, ${(extra.line as string) ?? null}, ${(extra.soldAt as string) ?? null}, ${(extra.ret as string) ?? null}, ${(extra.pol as string) ?? null}, ${(extra.por as string) ?? null}) returning id`
    ids[key] = u.id
    return u.id as string
  }
  const a = await unit('A', `PAR${sfx}-A`, 'sold', { order: o2, line: l2.id, soldAt: '2025-01-11T09:00:00Z' })
  const b = await unit('B', `PAR${sfx}-B`, 'replaced', { order: o2, line: l2.id, soldAt: '2025-01-11T09:00:00Z' })
  await owner`update serial_unit set replaced_by_id = ${a} where id = ${b}`
  const cu = await unit('C', `PAR${sfx}-C`, 'returned', { order: o2, line: l2.id, soldAt: '2025-01-11T09:00:00Z', ret: rr.id })
  await unit('D', `PAR${sfx}-D`, 'sold', { order: o3, soldAt: '2025-06-02T09:00:00Z' })
  await unit('E', `PAR${sfx}-E`, 'sold', { order: o4, soldAt: '2023-01-02T09:00:00Z' })
  await unit('F', `PAR${sfx}-F`, 'written_off', {})
  await unit('G', `PAR${sfx}-G`, 'written_off', { order: o4, soldAt: '2023-01-02T09:00:00Z' })
  await unit('H', `par lower ${sfx}`, 'in_stock', { location: base.location_id })
  await unit('I', `PAR${sfx}-I`, 'in_stock', { location: base.location_id, pol: pol.id, por: por.id })
  await unit('J', `PAR${sfx}-A`, 'in_stock', { variant: other.id })
  await unit('K', `PAR${sfx}-K`, 'sold', { order: base.order_id, line: base.order_line_id, soldAt: '2026-12-21T09:00:00Z' })
  await owner`insert into serial_event (id, store_id, serial_unit_id, kind, return_request_id, order_id, note, author) values
    (gen_random_uuid(), ${storeId}, ${cu}, 'returned', ${rr.id}, ${o2}, 'came back', 'parity@test'),
    (gen_random_uuid(), ${storeId}, ${a}, 'packed', null, ${o2}, null, null),
    (gen_random_uuid(), ${storeId}, ${a}, 'received', null, null, 'in', 'parity@test')`
  await owner`update serial_event set purchase_order_id = ${po.id} where serial_unit_id = ${a} and kind = 'received'`
  // Our own numbers: a batch for the product (prefix RIN-) with number 2 already made.
  const [bt] = await owner`insert into serial_batch (id, store_id, request_id, variant_id, prefix, last_number, sticker_size, paper)
    values (gen_random_uuid(), ${storeId}, gen_random_uuid(), ${base.variant_id}, 'PARX-', 1, 'small', 'a4') returning id`
  await owner`insert into serial_number (id, store_id, batch_id, position, serial, serial_key) values (gen_random_uuid(), ${storeId}, ${bt.id}, 1, 'PARX-00002', 'PARX-00002')`
  cleanup.push(async () => {
    await owner`delete from serial_number where batch_id = ${bt.id}`
    await owner`delete from serial_batch where id = ${bt.id}`
  })
  return { ids, sfx, base, other: other.id as string }
}

/** Fixture variants for the draft GST estimate. */
async function seedTax(c: Ctx, storeId: string) {
  const { owner, cleanup } = c
  const tag = randomBytes(3).toString('hex')
  const [p] = await owner`insert into product (id, store_id, handle, title, gst_rate_percent) values (gen_random_uuid(), ${storeId}, ${`parity-gst-${tag}`}, 'Parity GST', 5) returning id`
  const [g] = await owner`insert into product (id, store_id, handle, title, is_gift_card) values (gen_random_uuid(), ${storeId}, ${`parity-gift-${tag}`}, 'Parity gift', true) returning id`
  const v: Record<string, string> = {}
  for (const [k, pid, price, gst, taxable] of [
    ['five', p.id, 105000, null, true],
    ['high', p.id, 128000, 28, true],
    ['free', p.id, 50000, 12, false],
    ['noprice', p.id, null, null, true],
    ['gift', g.id, 100000, null, true],
  ] as const) {
    const [r] = await owner`insert into variant (id, store_id, product_id, title, price_paise, gst_rate_percent, taxable, position)
      values (gen_random_uuid(), ${storeId}, ${pid}, ${k}, ${price}, ${gst}, ${taxable}, 0) returning id`
    v[k] = r.id
  }
  cleanup.push(async () => {
    await owner`delete from inventory_level where variant_id = any(${Object.values(v)})`
    await owner`delete from variant where id = any(${Object.values(v)})`
    await owner`delete from product where id = any(${[p.id, g.id]})`
  })
  return v
}


/** Extra rows for wave 2: an order to pack, parcels re-charged and on pickups, sessions. */
async function seedWave2(c: Ctx, storeId: string, b: Awaited<ReturnType<typeof seedB>>) {
  const { owner, cleanup } = c
  const { ids, sfx, base } = b
  const [{ n }] = await owner`select coalesce(max(number), 0)::int + 1 as n from "order" where store_id = ${storeId}`
  const [o5] = await owner`insert into "order" (id, store_id, number, total_paise, subtotal_paise, placed_at, email, phone, visitor_id)
    values (gen_random_uuid(), ${storeId}, ${n}, 200000, 200000, now() - interval '1 day', 'o2@parity.test', '98765-43210', ${`par-v-${sfx}`}) returning id`
  const [o6] = await owner`insert into "order" (id, store_id, number, total_paise, subtotal_paise, placed_at, email)
    values (gen_random_uuid(), ${storeId}, ${n + 1}, 100000, 100000, now() - interval '2 days', ' O2@Parity.test ') returning id`
  ids.O5 = o5.id
  ids.O6 = o6.id
  const [l5] = await owner`insert into order_line (id, store_id, order_id, variant_id, quantity, fulfilled_quantity, unit_price_paise, title)
    values (gen_random_uuid(), ${storeId}, ${o5.id}, ${base.variant_id}, 2, 0, 100000, 'Parity pack line') returning id`
  ids.L5 = l5.id
  const [fo] = await owner`insert into fulfillment_order (id, store_id, order_id, location_id) values (gen_random_uuid(), ${storeId}, ${o5.id}, ${base.location_id}) returning id`
  await owner`insert into fulfillment_order_line (id, store_id, fulfillment_order_id, order_line_id, quantity, fulfilled_quantity) values (gen_random_uuid(), ${storeId}, ${fo.id}, ${l5.id}, 1, 0)`
  ids.FO = fo.id
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10)
  const [pk] = await owner`insert into shipment_pickup (id, store_id, provider, scheduled_for, time_from, status, pickup_location_name, expected_package_count)
    values (gen_random_uuid(), ${storeId}, 'delhivery', ${day(1)}, '10:00', 'scheduled', ' Parity WH ', 3),
           (gen_random_uuid(), ${storeId}, 'delhivery', ${day(-3)}, '11:00', 'scheduled', 'Old place', 1) returning id`
  const pickups = (await owner`select id from shipment_pickup where store_id = ${storeId} and pickup_location_name in (' Parity WH ', 'Old place')`).map((r: { id: string }) => r.id)
  const ship = async (order: string, provider: string, status: string, extra: Record<string, unknown>) => {
    const [r] = await owner`insert into shipment (id, store_id, order_id, provider, waybill, status, tracking, courier_charge_paise, booked_charge_paise, billed_charge_paise, weight_grams, charged_weight_grams, billed_at, pickup_id, carrier)
      values (gen_random_uuid(), ${storeId}, ${order}, ${provider}, ${`PW${sfx}${Math.floor(Math.random() * 1e6)}`}, ${status}, ${owner.json((extra.tracking as object) ?? {})}, ${(extra.charge as number) ?? null}, ${(extra.booked as number) ?? null}, ${(extra.billed as number) ?? null},
        ${(extra.weight as number) ?? null}, ${(extra.charged as number) ?? null}, ${(extra.billedAt as string) ?? null}, ${(extra.pickup as string) ?? null}, ${(extra.carrier as string) ?? null}) returning id`
    return r.id as string
  }
  const ships = [
    await ship(ids.O2, 'delhivery', 'in_transit', { tracking: { expectedDate: '2020-01-01' }, charge: 9000, booked: 20000, billed: 25000, weight: 500, charged: 1000, billedAt: '2026-12-20T10:00:00Z' }),
    await ship(ids.O2, 'delhivery', 'rto', { booked: 20000, billed: 20050, weight: 500, charged: 600, billedAt: '2026-12-21T10:00:00Z' }),
    await ship(ids.O2, 'delhivery', 'cancelled', { booked: 100, billed: 99999 }),
    await ship(o6.id, 'shiprocket', 'created', { carrier: '' }),
    await ship(o6.id, 'delhivery', 'created', { pickup: pickups.find((x: string) => x !== pk.id) }),
    await ship(o6.id, 'rapidshyp', 'created', { pickup: pk.id }),
  ]
  await owner`insert into marketing_session (id, store_id, visitor_id, channel, source, referrer, started_at) values
    (gen_random_uuid(), ${storeId}, ${`par-v-${sfx}`}, 'paid_social', 'facebook', 'https://m.facebook.com/', now() - interval '5 days 3 hours'),
    (gen_random_uuid(), ${storeId}, ${`par-v-${sfx}`}, 'direct', null, null, now() - interval '2 days'),
    (gen_random_uuid(), ${storeId}, ${`par-v-${sfx}`}, 'direct', null, null, now())`
  await owner`update return_request set status = 'approved', fee_paise = 4900 where id = ${ids.RQ}`
  const [loc] = await owner`select courier_pickup::text as cp from location where id = ${base.location_id}`
  cleanup.push(async () => {
    await owner`update location set courier_pickup = (${loc.cp}::text)::jsonb where id = ${base.location_id}`
    await owner`delete from marketing_session where visitor_id = ${`par-v-${sfx}`}`
    await owner`delete from shipment where id = any(${ships})`
    await owner`delete from shipment_pickup where id = any(${pickups})`
    await owner`delete from fulfillment_order_line where fulfillment_order_id = ${fo.id}`
    await owner`delete from fulfillment_order where id = ${fo.id}`
    await owner`delete from order_line where id = ${l5.id}`
    await owner`delete from "order" where id = any(${[o5.id, o6.id]})`
  })
}

export function sectionsB(c: Ctx): Record<string, (who: Who, storeId: string, people: Who[]) => Promise<void>> {
  return {
    returnsB: async (who, storeId, people) => {
      const { owner, cleanup, compare } = c
      const b = await seedB(c, storeId)
      await seedWave2(c, storeId, b)
      const { ids, sfx } = b
      // Money on O2: a captured payment partly refunded, a failed refund, and one needing a refund.
      const pay = async (amount: number, status: string, needed: boolean, provider = 'razorpay') => {
        const [p] = await owner`insert into payment (id, store_id, order_id, provider, provider_ref, amount_paise, status, refund_needed)
          values (gen_random_uuid(), ${storeId}, ${ids.O2}, ${provider}, ${`par_${randomBytes(4).toString('hex')}`}, ${amount}, ${status}, ${needed}) returning id`
        return p.id as string
      }
      // One capture per order (unique index): the others are refunded ones, still counted.
      const pays: string[] = []
      cleanup.push(async () => {
        await owner`delete from refund where payment_id = any(${pays})`
        await owner`delete from payment where id = any(${pays})`
      })
      const p1 = await pay(200000, 'captured', false)
      pays.push(p1)
      pays.push(await pay(100000, 'refunded', false, 'cod'))
      pays.push(await pay(50000, 'refunded', true))
      await owner`insert into refund (id, store_id, order_id, payment_id, amount_paise, status) values
        (gen_random_uuid(), ${storeId}, ${ids.O2}, ${p1}, 30000, 'processed'), (gen_random_uuid(), ${storeId}, ${ids.O2}, ${p1}, 99999, 'failed')`
      const [{ rn }] = await owner`select coalesce(max(number), 0)::int + 1 as rn from return_request where store_id = ${storeId}`
      const [rto] = await owner`insert into return_request (id, store_id, order_id, number, kind, status, received_at)
        values (gen_random_uuid(), ${storeId}, ${ids.O2}, ${rn}, 'rto', 'received', now()) returning id`
      await owner`insert into return_request_line (id, store_id, return_request_id, order_line_id, quantity) values (gen_random_uuid(), ${storeId}, ${rto.id}, ${ids.L2}, 3)`
      const [ex] = await owner`insert into return_request (id, store_id, order_id, number, kind, status, exchange_order_id)
        values (gen_random_uuid(), ${storeId}, ${ids.O2}, ${rn + 1}, 'exchange', 'approved', ${ids.O6}) returning id`
      await owner`insert into return_request_line (id, store_id, return_request_id, order_line_id, quantity, exchange_variant_id) values (gen_random_uuid(), ${storeId}, ${ex.id}, ${ids.L2}, 1, ${b.other})`
      cleanup.push(async () => {
        await owner`delete from return_request_line where return_request_id = any(${[rto.id, ex.id]})`
        await owner`delete from return_request where id = any(${[rto.id, ex.id]})`
      })
      const [st] = await owner`select returns::text as r, shipping::text as s, timezone from store where id = ${storeId}`
      cleanup.push(() => owner`update store set returns = (${st.r}::text)::jsonb, shipping = (${st.s}::text)::jsonb where id = ${storeId}`)
      const orders = [['O2 (returns, delivered parcel)', ids.O2], ['O3 delivered', ids.O3], ['O4 never delivered', ids.O4], ['O5 to pack', ids.O5], ['unknown', UNKNOWN]] as const
      const rets = [['received return', ids.RR], ['approved with fee', ids.RQ], ['resolved claim + exchange', ids.RX], ['rto whole order', rto.id], ['exchange wish', ex.id], ['unknown', UNKNOWN]] as const
      const run = async (tag: string) => {
        for (const [label, id] of orders) await compare(`returns.forOrder ${label}${tag}`, 'returns.forOrder', { orderId: id }, who)
        for (const [label, id] of rets) await compare(`returns.get ${label}${tag}`, 'returns.get', { id }, who)
      }
      await run('')
      for (const [label, id] of (await owner`select id from "order" where store_id = ${storeId} and id in (select order_id from return_request) and id <> all(${[ids.O2]}) limit 5`).map((r: { id: string }) => ['real', r.id] as const))
        await compare(`returns.forOrder ${label} ${String(id).slice(0, 8)}`, 'returns.forOrder', { orderId: id }, who)
      for (const r of await owner`select id from return_request where store_id = ${storeId} and order_id <> ${ids.O2} limit 5`)
        await compare(`returns.get real ${String(r.id).slice(0, 8)}`, 'returns.get', { id: r.id }, who)
      await owner`update store set returns = '{"enabled": true, "windowDays": 3650, "refundFee": {"codPaise": 4900, "prepaidPercent": 2.5}}' where id = ${storeId}`
      await run(' (open window, fees)')
      await owner`update order_line set fulfilled_quantity = 1 where id = ${ids.L2}`
      await compare('returns.get rto part of order', 'returns.get', { id: rto.id }, who)
      await compare('returns.forOrder O2 one shipped', 'returns.forOrder', { orderId: ids.O2 }, who)
      await owner`update order_line set fulfilled_quantity = 3 where id = ${ids.L2}`
      await owner`update store set returns = '"broken"' where id = ${storeId}`
      await compare('returns.forOrder broken policy', 'returns.forOrder', { orderId: ids.O2 }, who)
      await owner`update store set returns = (${st.r}::text)::jsonb, shipping = jsonb_set(coalesce(shipping, '{}'), '{enabled}', '["fake"]') where id = ${storeId}`
      await compare('returns.get demo courier collects returns (hands back)', 'returns.get', { id: ids.RR }, who)
      await owner`update store set shipping = jsonb_set(jsonb_set(coalesce(shipping, '{}'), '{enabled}', '["fake"]'), '{inactive}', '["fake"]') where id = ${storeId}`
      await compare('returns.get demo courier switched off', 'returns.get', { id: ids.RR }, who)
      await owner`update store set shipping = (${st.s}::text)::jsonb where id = ${storeId}`
      await compare('returns.forOrder missing (falls back)', 'returns.forOrder', {}, who)
      await compare('returns.get bad id (falls back)', 'returns.get', { id: 'x' }, who)
      void sfx
      for (const p of people.slice(1)) {
        await compare(`returns.forOrder [${p.label}]`, 'returns.forOrder', { orderId: ids.O2 }, p)
        await compare(`returns.get [${p.label}]`, 'returns.get', { id: ids.RR }, p)
      }
    },
    wave2B: async (who, storeId, people) => {
      const { owner, compare } = c
      const b = await seedB(c, storeId)
      await seedWave2(c, storeId, b)
      const { ids, sfx, base } = b
      // orders.sessions/sameBoxChoices/replacementCandidates/checkoutDropOff, analytics.checkoutDropOff and
      // shipments.courierOverview/courierPickupPlaces/weightDisputes/productRecharges stay in TS: its
      // activity log records each call as a change (a write api-rs does not make).
      const cases: [string, string, unknown][] = [
        ['serials.find', 'exact', { serial: `PAR${sfx}-A` }],
        ['serials.find', 'spaced lower', { serial: ` par lower ${sfx.toLowerCase()} ` }],
        ['serials.find', 'blank', { serial: '  ' }],
        ['serials.find', 'unknown', { serial: 'NOPE' }],
        ['serials.find', 'missing (falls back)', {}],
        ['serials.getReceivingNumbers', 'seeded PO', { purchaseOrderId: ids.PO }],
        ['serials.getReceivingNumbers', 'unknown', { purchaseOrderId: UNKNOWN }],
        ['serials.getForOrder', 'packed order', { orderId: ids.O2 }],
        ['serials.getForOrder', 'to pack', { orderId: ids.O5 }],
        ['serials.getForOrder', 'to pack, fulfillment order', { orderId: ids.O5, fulfillmentOrderId: ids.FO }],
        ['serials.getForOrder', 'unknown fulfillment order', { orderId: ids.O5, fulfillmentOrderId: UNKNOWN }],
        ['serials.getForOrder', 'scanned', { orderId: ids.O5, scanned: [{ lineId: ids.L5, serials: [` par lower ${sfx} `, `PAR${sfx}-I`, `par${sfx}-i`, 'NOPE', ''] }] }],
        ['serials.getForOrder', 'base order', { orderId: base.order_id }],
        ['serials.getForOrder', 'no tracked items', { orderId: ids.O4 }],
        ['serials.getForOrder', 'unknown order', { orderId: UNKNOWN }],
        ['serials.getForOrder', 'bad scanned (falls back)', { orderId: ids.O5, scanned: [{ lineId: 'x', serials: [] }] }],
        ['serials.checkPackScan', 'ok', { orderId: ids.O5, serial: `PAR${sfx}-I` }],
        ['serials.checkPackScan', 'already scanned', { orderId: ids.O5, serial: `PAR${sfx}-I`, scanned: [{ lineId: ids.L5, serials: [`par${sfx}-i`] }] }],
        ['serials.checkPackScan', 'enough via fulfillment order', { orderId: ids.O5, fulfillmentOrderId: ids.FO, serial: `PAR${sfx}-I`, scanned: [{ lineId: ids.L5, serials: [` par lower ${sfx} `] }] }],
        ['serials.checkPackScan', 'sold', { orderId: ids.O5, serial: `PAR${sfx}-A` }],
        ['serials.checkPackScan', 'replaced', { orderId: ids.O5, serial: `PAR${sfx}-B` }],
        ['serials.checkPackScan', 'returned', { orderId: ids.O5, serial: `PAR${sfx}-C` }],
        ['serials.checkPackScan', 'written off', { orderId: ids.O5, serial: `PAR${sfx}-F` }],
        ['serials.checkPackScan', 'unknown serial', { orderId: ids.O5, serial: 'NOPE-9' }],
        ['serials.checkPackScan', 'wrong product', { orderId: ids.O4, serial: `PAR${sfx}-I` }],
        ['serials.checkPackScan', 'blank serial', { orderId: ids.O5, serial: ' ' }],
        ['serials.checkPackScan', 'unknown order', { orderId: UNKNOWN, serial: 'X' }],
        ['serials.checkPackScan', 'no serial (falls back)', { orderId: ids.O5 }],
        ['shipments.listUnpicked', 'plain', undefined],
        ['returns.list', 'default', {}],
        ['returns.list', 'none (falls back)', undefined],
        ['returns.list', 'warranty', { kind: 'warranty' }],
        ['returns.list', 'statuses', { status: ['approved', 'received'] }],
        ['returns.list', 'empty statuses', { status: [] }],
        ['returns.list', 'reasons + resolutions', { reasons: ['damaged'], resolutions: ['refund'] }],
        ['returns.list', 'search email', { search: 'o2@parity' }],
        ['returns.list', 'search R- number', { search: ' r-1 ' }],
        ['returns.list', 'search #70', { search: '#70' }],
        ['returns.list', 'search 1e3 (hands back)', { search: '1e3' }],
        ['returns.list', 'dates', { requestedFrom: '2026-01-01T00:00:00Z', requestedTo: '2027-01-01T00:00:00.000Z' }],
        ['returns.list', 'page 2', { page: 2, perPage: 2 }],
        ['returns.list', 'bad status (falls back)', { status: ['gone'] }],
        ['products.generateHandle', 'new', { title: 'Parity Brand New Thing!!' }],
        ['products.generateHandle', 'taken', { title: 'Parity GST' }],
        ['products.generateHandle', 'symbols only', { title: '!!!' }],
        ['products.generateHandle', 'accents (hands back)', { title: 'Café Noir' }],
        ['products.generateHandle', 'empty (falls back)', { title: '' }],
      ]
      await owner`update location set courier_pickup = ${owner.json({ pickupName: ' Parity WH ' })} where id = ${base.location_id}`
      for (const [path, label, input] of cases) await compare(`${path} ${label}`, path, input, who)
      const [sold] = await owner`select order_id from serial_unit where store_id = ${storeId} and status = 'sold' and order_id is not null order by order_id desc limit 1`
      if (sold) await compare('serials.getForOrder real order', 'serials.getForOrder', { orderId: sold.order_id }, who)
      for (const p of people.slice(1)) {
        await compare(`serials.getForOrder [${p.label}]`, 'serials.getForOrder', { orderId: ids.O5 }, p)
        await compare(`serials.find [${p.label}]`, 'serials.find', { serial: `PAR${sfx}-A` }, p)
        await compare(`returns.list [${p.label}]`, 'returns.list', {}, p)
        await compare(`products.generateHandle [${p.label}]`, 'products.generateHandle', { title: 'x' }, p)
      }
    },
    serialsB: async (who, storeId, people) => {
      const { owner, cleanup, compare } = c
      const { ids, sfx, base, other } = await seedB(c, storeId)
      const lists: [string, unknown][] = [
        ['none (falls back)', undefined],
        ['{}', {}],
        ...['all', 'in_stock', 'sold', 'replaced', 'returned'].map((t) => [`tab ${t}`, { tab: t }] as [string, unknown]),
        ...['newest', 'oldest', 'serial', 'serial_desc'].map((s) => [`sort ${s}`, { sort: s }] as [string, unknown]),
        ['search serial part', { search: sfx.toLowerCase() }],
        ['search spaced key', { search: ` par lower ${sfx.toLowerCase()} ` }],
        ['search order number', { search: '#70' }],
        ['search email', { search: 'o2@parity' }],
        ['search phone', { search: '98765 43210' }],
        ['search like chars', { search: '%_' }],
        ['search blank', { search: '   ' }],
        ['product', { productId: base.product_id }],
        ['location', { locationId: base.location_id }],
        ['purchase order', { purchaseOrderId: ids.PO }],
        ['unknown product', { productId: UNKNOWN }],
        ['page 2 of 3', { page: 2, perPage: 3 }],
        ['bad tab (falls back)', { tab: 'gone' }],
        ['perPage too big (falls back)', { perPage: 101 }],
      ]
      for (const [label, input] of lists) await compare(`serials.list ${label}`, 'serials.list', input, who)
      for (const [label, input] of lists.slice(0, 16)) {
        await c.redis.del(`ratelimit:heavy:export:${storeId}`)
        await compare(`serials.exportRows ${label}`, 'serials.exportRows', input, who)
      }
      const gets = Object.entries(ids).filter(([k]) => k.length === 1)
      for (const [k, id] of gets) await compare(`serials.get ${k}`, 'serials.get', { id }, who)
      await compare('serials.get unknown', 'serials.get', { id: UNKNOWN }, who)
      const [real] = await owner`select id from serial_unit where store_id = ${storeId} and status = 'sold' and id <> all(${gets.map(([, v]) => v)}) limit 1`
      if (real) await compare('serials.get real sold unit', 'serials.get', { id: real.id }, who)
      // Warranty rules: brand, then a collection rule with no warranty, then a product rule in days.
      const ruleIds: string[] = []
      const rule = async (label: string, values: Record<string, unknown>) => {
        const [r] = await owner`insert into warranty_rule (id, store_id, kind, brand, product_id, collection_id, length, unit, ask_serial, created_at)
          values (gen_random_uuid(), ${storeId}, ${values.kind}, ${values.brand ?? null}, ${values.product ?? null}, ${values.collection ?? null}, ${values.length ?? null}, ${values.unit ?? null}, false, now() + ${`${Object.keys(ids).length} seconds`}::interval) returning id`
        cleanup.push(() => owner`delete from warranty_rule where id = ${r.id}`)
        ruleIds.push(r.id)
        await compare(`serials.list after ${label}`, 'serials.list', { perPage: 100 }, who)
        await compare(`serials.get A after ${label}`, 'serials.get', { id: ids.A }, who)
      }
      await rule('brand rule 24 months', { kind: 'brand', brand: ' dysphoria ', length: 24, unit: 'months' })
      await rule('product rule 400 days', { kind: 'product', product: base.product_id, length: 400, unit: 'days' })
      const [col] = await owner`select collection_id from collection_product where product_id = ${base.product_id} limit 1`
      if (col) await rule('collection rule none', { kind: 'collection', collection: col.collection_id, length: 0, unit: 'years' })
      await owner`delete from warranty_rule where id = any(${ruleIds})`
      // Claims off: the usual length is not set by anyone.
      const [st] = await owner`select returns::text as r, timezone from store where id = ${storeId}`
      cleanup.push(() => owner`update store set returns = (${st.r}::text)::jsonb, timezone = ${st.timezone} where id = ${storeId}`)
      await owner`update store set returns = jsonb_set(coalesce(returns, '{}'), '{warranty,enabled}', 'false') where id = ${storeId}`
      await compare('serials.list claims off', 'serials.list', { perPage: 100 }, who)
      await owner`update store set returns = '{"warranty": {"enabled": true, "length": 3, "unit": "years"}}' where id = ${storeId}`
      await compare('serials.list 3 years', 'serials.list', { perPage: 100 }, who)
      await owner`update store set returns = '"broken"' where id = ${storeId}`
      await compare('serials.list broken policy', 'serials.list', { perPage: 100 }, who)
      await owner`update store set returns = (${st.r}::text)::jsonb, timezone = 'America/New_York' where id = ${storeId}`
      await compare('serials.list other time zone (hands back)', 'serials.list', { perPage: 100 }, who)
      await owner`update store set timezone = ${st.timezone} where id = ${storeId}`
      // Tracking scan shapes.
      const [sh] = await owner`select id, tracking::text as t from shipment where order_id = ${ids.O2}`
      for (const [label, tracking] of [
        ['scan without time', { events: [{ status: 'delivered' }] }],
        ['scan time zero', { events: [{ status: 'delivered', at: 0 }] }],
        ['scan time millis', { events: [{ status: 'delivered', at: 1736700000000 }] }],
        ['no delivered scan', { events: [{ status: 'in_transit', at: '2025-01-11T10:00:00Z' }] }],
        ['scan local time (hands back)', { events: [{ status: 'delivered', at: '2025-01-12 15:30' }] }],
      ] as const) {
        await owner`update shipment set tracking = ${owner.json(tracking)} where id = ${sh.id}`
        await compare(`serials.get A ${label}`, 'serials.get', { id: ids.A }, who)
      }
      await owner`update shipment set tracking = (${sh.t}::text)::jsonb where id = ${sh.id}`
      // A claim's serial.
      const claims: [string, unknown][] = [
        ['return with claim serial', { returnId: ids.RR }],
        ['return, typed serial', { returnId: ids.RR, serial: `PAR${sfx}-B` }],
        ['return, other order serial', { returnId: ids.RR, serial: `PAR${sfx}-K` }],
        ['return, unknown serial', { returnId: ids.RR, serial: 'NOPE-1' }],
        ['return, blank serial', { returnId: ids.RR, serial: '  ' }],
        ['return without lines', { returnId: ids.RX }],
        ['order only, no serial', { orderId: ids.O2 }],
        ['order + line + serial', { orderId: ids.O2, orderLineId: ids.L2, serial: ` par${sfx.toLowerCase()}-a ` }],
        ['order without tracked items', { orderId: ids.O4, serial: 'X1' }],
        ['shared serial other brand', { orderId: ids.O4, serial: `PAR${sfx}-A` }],
        ['unknown return', { returnId: UNKNOWN }],
        ['unknown order', { orderId: UNKNOWN, serial: 'A' }],
        ['neither (falls back)', {}],
      ]
      for (const [label, input] of claims) await compare(`serials.checkClaim ${label}`, 'serials.checkClaim', input, who)
      for (const [label, id] of [['received return', ids.RR], ['requested claim', ids.RQ], ['no lines', ids.RX], ['unknown', UNKNOWN]] as const)
        await compare(`serials.getForReturn ${label}`, 'serials.getForReturn', { returnId: id }, who)
      for (const [, r] of (await owner`select id from return_request where store_id = ${storeId} and id <> all(${[ids.RR, ids.RQ, ids.RX]})`).entries())
        await compare(`serials.getForReturn real ${String(r.id).slice(0, 8)}`, 'serials.getForReturn', { returnId: r.id }, who)
      // Number plans.
      const plans: [string, unknown][] = [
        ['saved prefix', { variantId: base.variant_id }],
        ['saved prefix, 3', { variantId: base.variant_id, count: 3 }],
        ['typed prefix', { variantId: base.variant_id, prefix: ' par x ' }],
        ['bad prefix', { variantId: base.variant_id, prefix: '-bad!' }],
        ['long prefix', { variantId: base.variant_id, prefix: 'ABCDEFGHIJKLMN' }],
        ['other product, suggested', { variantId: other }],
        ['unknown variant', { variantId: UNKNOWN }],
        ['count too big (falls back)', { variantId: base.variant_id, count: 1001 }],
      ]
      for (const [label, input] of plans) await compare(`serials.getNumberPlan ${label}`, 'serials.getNumberPlan', input, who)
      // Roles.
      for (const p of people.slice(1)) {
        await compare(`serials.list [${p.label}]`, 'serials.list', { search: 'o2@parity' }, p)
        await compare(`serials.get A [${p.label}]`, 'serials.get', { id: ids.A }, p)
        await compare(`serials.checkClaim [${p.label}]`, 'serials.checkClaim', { returnId: ids.RR }, p)
        await compare(`serials.getNumberPlan [${p.label}]`, 'serials.getNumberPlan', { variantId: base.variant_id }, p)
        await compare(`serials.getForReturn [${p.label}]`, 'serials.getForReturn', { returnId: ids.RR }, p)
        await c.redis.del(`ratelimit:heavy:export:${storeId}`)
        await compare(`serials.exportRows [${p.label}]`, 'serials.exportRows', {}, p)
      }

      // Draft GST estimate.
      const v = await seedTax(c, storeId)
      // A custom line makes TS create the store's custom-item product (a read that writes): undone.
      const [hadCustom] = await owner`select id from product where store_id = ${storeId} and handle = '__custom-item'`
      if (!hadCustom)
        cleanup.push(async () => {
          const made = await owner`select id from product where store_id = ${storeId} and handle = '__custom-item'`
          const pids = made.map((r: { id: string }) => r.id)
          await owner`delete from inventory_level where variant_id in (select id from variant where product_id = any(${pids}))`
          await owner`delete from variant where product_id = any(${pids})`
          await owner`delete from product where id = any(${pids})`
        })
      const line = (k: string, quantity = 1, unitPricePaise?: number) => ({ variantId: v[k], quantity, ...(unitPricePaise === undefined ? {} : { unitPricePaise }) })
      const gst: [string, unknown][] = [
        ['no lines', { totalPaise: 1000 }],
        ['zero total', { lines: [line('five')], totalPaise: 0 }],
        ['one line', { lines: [line('five')], totalPaise: 105000 }],
        ['mixed rates + shipping', { lines: [line('five', 2), line('high')], totalPaise: 350000, reductionPaise: 0 }],
        ['mixed + discount', { lines: [line('five', 3), line('high', 1), line('free')], totalPaise: 300000, reductionPaise: 49999 }],
        ['reduction past goods', { lines: [line('five')], totalPaise: 1000, reductionPaise: 999999 }],
        ['untaxed + gift', { lines: [line('free'), line('gift')], totalPaise: 150000 }],
        ['typed price', { lines: [line('noprice', 2, 33333)], totalPaise: 66666 }],
        ['no price (hands back)', { lines: [line('noprice')], totalPaise: 1000 }],
        ['unknown variant', { lines: [{ variantId: UNKNOWN, quantity: 1 }], totalPaise: 1000 }],
        ['state given', { lines: [line('high')], totalPaise: 128000, stateCode: ' hr ' }],
        ['country IN lower', { lines: [line('high')], totalPaise: 128000, countryCode: 'in' }],
        ['country abroad', { lines: [line('high')], totalPaise: 128000, countryCode: ' us ' }],
        ['country null', { lines: [line('high')], totalPaise: 128000, countryCode: null, stateCode: null }],
        ['custom line (hands back)', { lines: [{ custom: { title: 'Engraving' }, quantity: 1, unitPricePaise: 500 }], totalPaise: 500 }],
        ['line without variant (hands back)', { lines: [{ quantity: 1 }], totalPaise: 500 }],
        ['quantity 0 (falls back)', { lines: [line('five', 0)], totalPaise: 500 }],
        ['country 3 letters (falls back)', { totalPaise: 500, countryCode: 'IND' }],
        ['no total (falls back)', { lines: [] }],
      ]
      for (const [label, input] of gst) await compare(`orders.estimateDraftGst ${label}`, 'orders.estimateDraftGst', input, who)
      const [inv] = await owner`select id, settings::text as s from invoice_settings where store_id = ${storeId}`
      if (inv) {
        cleanup.push(() => owner`update invoice_settings set settings = (${inv.s}::text)::jsonb where id = ${inv.id}`)
        await owner`update invoice_settings set settings = settings || '{"exportMode": "igst"}' where id = ${inv.id}`
        await compare('orders.estimateDraftGst abroad, IGST paid', 'orders.estimateDraftGst', { lines: [line('high'), line('five')], totalPaise: 240000, countryCode: 'US' }, who)
        await owner`update invoice_settings set settings = (${inv.s}::text)::jsonb where id = ${inv.id}`
      }
      const [sa] = await owner`select apps::text as a, gst_rate_percent from store where id = ${storeId}`
      cleanup.push(() => owner`update store set apps = (${sa.a}::text)::jsonb, gst_rate_percent = ${sa.gst_rate_percent} where id = ${storeId}`)
      await owner`update store set apps = jsonb_set(coalesce(apps, '{}'), '{settings,core}', '{"tax": {"composition": true}}') where id = ${storeId}`
      await compare('orders.estimateDraftGst composition', 'orders.estimateDraftGst', { lines: [line('high')], totalPaise: 128000 }, who)
      await owner`update store set apps = (${sa.a}::text)::jsonb, gst_rate_percent = 12 where id = ${storeId}`
      await compare('orders.estimateDraftGst store rate 12', 'orders.estimateDraftGst', { lines: [line('gift'), line('noprice', 1, 1000)], totalPaise: 101000 }, who)
      await owner`update store set gst_rate_percent = ${sa.gst_rate_percent} where id = ${storeId}`
      for (const p of people.slice(1))
        await compare(`orders.estimateDraftGst [${p.label}]`, 'orders.estimateDraftGst', { lines: [line('five')], totalPaise: 105000 }, p)
    },
  }
}
