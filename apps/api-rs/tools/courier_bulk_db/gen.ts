/**
 * Bulk Create shipment with per-order picks, on a scratch database, for api-rs
 * (`courier_bulk_fixtures.rs`).
 *
 * Runs api `bulkBookShipments` (the TS of the checkout in `PARCELS_WT`, loaded through
 * ../courier_parcels_db/preload.ts) with the store's own couriers (Delhivery and Xpressbees,
 * saved in `store.shipping` by each scenario's setup) against the local courier fake (never a
 * real courier) on a throwaway copy of the local database (never `commerce`). Each scenario runs
 * in one transaction that is rolled back: its setup SQL, a snapshot of every row the booking may
 * write for the orders involved, the bulk booking, the snapshot again. `bulk.json` keeps the
 * setup, the snapshot SQL, the courier's requests and answers, both snapshots and the results
 * (or the error thrown); the Rust test runs the same setup on the same database, replays the
 * answers and compares the results and every row written.
 *
 * Run from a checkout whose packages are installed (this folder copied into it, then removed):
 *   PARCELS_WT=<this checkout> PARCELS_SPA=<that checkout> \
 *     bun --no-env-file --preload <this checkout>/apps/api-rs/tools/courier_parcels_db/preload.ts \
 *     ./gen.ts postgres://app:app@localhost:5432/commerce_bulk_book
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const WT = (process.env.PARCELS_WT ?? '').replace(/\\/g, '/')
const SPA = (process.env.PARCELS_SPA ?? '').replace(/\\/g, '/')
const url = process.argv[2] ?? 'postgres://app:app@localhost:5432/commerce_bulk_book'
if (new URL(url).pathname.replace('/', '') === 'commerce') {
  throw new Error('a scratch copy only, never the commerce database')
}
const OUT = process.env.BULK_OUT ?? join(import.meta.dir, 'bulk.json')

const { createDb } = await import(`${WT}/packages/db/src/index.ts`)
const { sql } = await import(Bun.resolveSync('drizzle-orm', `${SPA}/packages/db`))
const { bulkBookShipments } = await import(
  `${WT}/packages/api/src/services/shipments-workspace.service.ts`
)
const { storeRegistries } = await import(`${WT}/packages/api/src/services/apps.service.ts`)
const { activeDeliveryConfig } = await import(
  `${WT}/packages/core/src/shipping/delivery-options/service.ts`
)
const { startCourierFake } = await import(`${WT}/apps/api-rs/tools/courier_fake.ts`)
const { installCourierFetchShim } = await import(`${WT}/apps/api-rs/tools/courier_fetch_shim.ts`)

const STORE = '01a291d0-7db4-7741-8351-91fff6736828'
const LOCATION = 'ae7abfbd-d154-4452-a9e2-223b67059660'
// #59: lines A (1 unit) and B (2 units), one parcel P1 (reset to nothing packed).
const A = '01a291d0-8f59-70a5-b4fc-0d8db306a541'
const A_LINE_A = '01a291d0-8f5c-7244-9cd5-a58bac614a7b'
const A_LINE_B = '01a291d0-8f5c-7244-9cd5-a23c356d2e76'
const A_P1 = '01a2992a-fed8-73a8-a386-a553e33d8bc5'
const A_FOL_A = '01a2992a-fedb-70ee-bec5-5a80e1affc66'
const A_FOL_B = '01a2992a-fedb-70ee-bec5-577d6ea33252'
const A_P2 = '01a29999-0000-7000-8000-000000000002'
const A_FOL_A2 = '01a29999-0000-7000-8000-0000000000a2'
// #72, #73, #69: one line, one open parcel each.
const B = '01a29931-940f-75fa-ad40-788aff23bdf9'
const B_P = '01a29931-c349-72b2-8c4f-cdd21bff6404'
const B_LINE = '01a29931-9419-760a-abd5-d38383e73681'
const C = '01a2b319-758b-7648-9f4f-f83e5ca642f8'
const C_P = '01a2b319-9037-741a-8af8-a49197909cfe'
const C_LINE = '01a2b319-8b9f-779c-a5b5-fb5e4ac04e35'
const D = '01a292d6-fb7a-7388-aa08-a27722dca7d1'
const D_P = '01a292dc-ba84-75a5-b2e2-c8070ad3ada9'
// #64: a draft with no shipping address; #1: open, no parcels planned yet.
const NO_ADDRESS = '01a291d0-90a7-774e-8c08-294141291e8b'
const NO_PARCELS = '01a291d0-8cee-7220-94fe-c14d8b002e6c'
const ORDERS = [A, B, C, D, NO_ADDRESS, NO_PARCELS]
const VARIANT_A = '01a291d0-7f6a-74d9-8a76-81a06f35ca86'
const VARIANT_B = '01a291d0-826d-7782-984b-12b45b4c0139'
const SHIP_LIVE = '01a29999-0000-7000-8000-0000000005e1'

const configs = {
  delhivery: {
    apiToken: 'test-token-not-real',
    clientName: 'PARITY',
    pickupLocationName: 'Parity WH',
    originPincode: '131028',
  },
  xpressbees: {
    email: 'parity@example.test',
    password: 'not-a-real-password',
    warehouseName: 'Parity WH',
    originPincode: '131028',
  },
  // Books each parcel under its own reference (`59`, `59-2`): the only fake whose waybills
  // differ for two parcels of one order.
  rapidshyp: {
    apiKey: 'rs-fake-key',
    storeName: 'DEFAULT',
    pickupAddressName: 'Fake Warehouse',
    originPincode: '131028',
  },
}
const shipping = (enabled: string[], inactive: string[] = []) =>
  `update store set shipping = '${JSON.stringify({ enabled, ...(inactive.length ? { inactive } : {}), providers: configs })}'::jsonb where id = '${STORE}'`
const install = (apps: string[]) =>
  `update store set apps = jsonb_set(coalesce(apps, '{}'::jsonb), '{installed}', coalesce(apps->'installed', '[]'::jsonb) || '${JSON.stringify(apps)}'::jsonb) where id = '${STORE}'`
const couriers = [
  install(['delhivery', 'xpressbees', 'rapidshyp']),
  shipping(['delhivery', 'xpressbees', 'rapidshyp']),
]
/** #59 with nothing packed, money shares on P1. */
const resetA = [
  `update order_line set fulfilled_quantity = 0 where order_id = '${A}'`,
  `update fulfillment_order_line set fulfilled_quantity = 0 where fulfillment_order_id = '${A_P1}'`,
  `update fulfillment_order set status = 'open', subtotal_paise = 1499800, shipping_paise = 4800, total_paise = 1504600, tax_paise = 229515, tax_breakdown = '{"igst": 229515}'::jsonb where id = '${A_P1}'`,
  `update "order" set fulfillment_status = 'unfulfilled' where id = '${A}'`,
]
const base = [...couriers, ...resetA]
/** #59's line A in its own parcel P2. */
const splitA = [
  `insert into fulfillment_order (id, store_id, order_id, location_id, position, status, total_paise) values ('${A_P2}', '${STORE}', '${A}', '${LOCATION}', 2, 'open', 299900)`,
  `delete from fulfillment_order_line where id = '${A_FOL_A}'`,
  `insert into fulfillment_order_line (id, store_id, fulfillment_order_id, order_line_id, quantity) values ('${A_FOL_A2}', '${STORE}', '${A_P2}', '${A_LINE_A}', 1)`,
]
const route = (serviceId: string, serviceLabel: string) => ({
  key: `delhivery:${serviceId}`,
  providerId: 'delhivery',
  channel: 'direct',
  carrier: 'Delhivery',
  serviceId,
  serviceLabel,
})
const saved = (id: string, on: ReturnType<typeof route>, insured: boolean) => ({
  fulfillmentOrderId: id,
  locationId: LOCATION,
  onHold: false,
  route: on,
  insured,
})
/** #59 checked out as a cart split across two parcels (P1 on Surface, P2 on Express, insured). */
const savedParcels = `update "order" set shipping = jsonb_set(coalesce(shipping, '{}'::jsonb), '{delivery}', '${JSON.stringify(
  {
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
      saved(A_P1, route('S', 'Delhivery Surface'), false),
      saved(A_P2, route('E', 'Delhivery Express'), true),
    ],
  },
)}'::jsonb) where id = '${A}'`
const addressOf = (order: string, set: string) =>
  `update address set ${set} where id = (select shipping_address_id from "order" where id = '${order}')`
const unit = (n: number, variant: string, serial: string) =>
  `insert into serial_unit (id, store_id, variant_id, serial, serial_key, status, location_id) values ('01a29999-0000-7000-8000-0000000007${String(n).padStart(2, '0')}', '${STORE}', '${variant}', '${serial}', '${serial.toUpperCase()}', 'in_stock', '${LOCATION}')`
const tracked = [
  `update product set track_serials = true where id in (select product_id from variant where id in ('${VARIANT_A}', '${VARIANT_B}'))`,
  unit(1, VARIANT_A, 'PARITY-A1'),
  unit(2, VARIANT_B, 'PARITY-B1'),
  unit(3, VARIANT_B, 'PARITY-B2'),
  unit(4, VARIANT_A, 'PARITY-A2'),
]
const label = (id: string, order: string, parcel: string, status: string, waybill: string) =>
  `insert into shipment (id, store_id, order_id, fulfillment_order_id, provider, waybill, provider_ref, status, label_url) values ('${id}', '${STORE}', '${order}', '${parcel}', 'xpressbees', '${waybill}', '${waybill}', '${status}', 'https://example.test/label/${waybill}.pdf')`

/** The Delivery options app on: installed with one option switched on (`activeDeliveryConfig`). */
const OPTION = '01a29999-0000-7000-8000-00000000d001'
const appOn = [
  install(['delivery-options']),
  `insert into delivery_option (id, store_id, name, position, config) values ('${OPTION}', '${STORE}', 'Standard', 0, '{"enabled": true}'::jsonb)`,
]
const optionOff = `update delivery_option set config = '{"enabled": false}'::jsonb where id = '${OPTION}'`
/** A Delhivery Surface route saved at checkout through the app. */
const savedRoute = (order: string) =>
  `update "order" set shipping = jsonb_set(coalesce(shipping, '{}'::jsonb), '{delivery}', '${JSON.stringify(
    {
      optionId: OPTION,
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
    },
  )}'::jsonb) where id = '${order}'`
type Scenario = {
  name: string
  setup: string[]
  input: Record<string, unknown>
  /** api-rs hands this call back to TS (before any courier is asked): why, in its words. */
  rsHandsBack?: string
  /** Whether TS sees the Delivery options app on after the setup (checked, so a setup that
      silently fails to switch it on cannot pass). */
  appOn?: boolean
}
const picks = (m: Record<string, string>) => ({ courierOverrides: m })

const scenarios: Scenario[] = [
  {
    name: 'two orders, two couriers picked, parcels quoted',
    setup: base,
    input: {
      orderIds: [A, B],
      insured: false,
      ...picks({ [A]: 'delhivery', [B]: 'xpressbees' }),
      parcelIds: { [A]: A_P1, [B]: B_P },
      perOrder: { [A]: { insured: false }, [B]: { insured: false } },
    },
  },
  {
    name: 'four orders, the second refused by its courier, the rest book',
    setup: [...base, addressOf(C, `pincode = '682301'`)],
    input: {
      orderIds: [B, C, D, A],
      ...picks({ [A]: 'xpressbees', [B]: 'xpressbees', [C]: 'delhivery', [D]: 'xpressbees' }),
      perOrder: { [A]: { insured: true }, [B]: { insured: false }, [C]: { insured: false } },
    },
  },
  {
    name: 'Xpressbees refuses one, its service and name kept on the refusal mark',
    setup: [...base, addressOf(D, `name = 'REFUSE'`)],
    input: {
      orderIds: [D, B],
      ...picks({ [D]: 'xpressbees', [B]: 'xpressbees' }),
      serviceOverrides: { [D]: '6', [B]: '1' },
      serviceLabels: { [D]: '  Air Xpressbees 0.5 K.G  ', [B]: 'Surface Xpressbees 0.5 K.G' },
      perOrder: { [D]: { insured: false, quotedChargePaise: 8250 }, [B]: { insured: false } },
    },
  },
  {
    name: 'a courier switched off and one not installed',
    setup: [...couriers, shipping(['delhivery', 'xpressbees'], ['xpressbees']), ...resetA],
    input: {
      orderIds: [B, C, A],
      ...picks({ [A]: 'delhivery', [B]: 'xpressbees', [C]: 'shiprocket' }),
      perOrder: { [A]: { insured: false } },
    },
  },
  {
    name: 'service, weight, box, prepaid and the quoted charge per order',
    setup: base,
    input: {
      orderIds: [A, C],
      weightGrams: 900,
      dimensionsCm: { length: 30, width: 20, height: 10 },
      ...picks({ [A]: 'delhivery', [C]: 'xpressbees' }),
      serviceOverrides: { [A]: 'E' },
      serviceLabels: { [A]: 'Delhivery Express' },
      perOrder: {
        [A]: {
          weightGrams: 750,
          dimensionsCm: { length: 25, width: 15, height: 8 },
          paymentMode: 'prepaid',
          insured: true,
          quotedChargePaise: 9000,
        },
        [C]: { insured: false, paymentMode: 'cod' },
      },
    },
  },
  {
    name: 'part of the parcel ships now: split first, its share as cash to collect',
    setup: base,
    input: {
      orderIds: [A, B],
      ...picks({ [A]: 'delhivery', [B]: 'xpressbees' }),
      parcelIds: { [A]: A_P1, [B]: B_P },
      perOrder: {
        [A]: {
          insured: false,
          codAmountPaise: 500000,
          keep: [
            { orderLineId: A_LINE_A, quantity: 1 },
            { orderLineId: A_LINE_B, quantity: 1 },
          ],
          splitReason: 'not_ready',
          notifyCustomer: true,
        },
        [B]: { insured: false },
      },
    },
  },
  {
    name: 'split refusals: no parcel picked, too many, nothing left',
    setup: base,
    input: {
      orderIds: [A, B, C],
      ...picks({ [A]: 'delhivery', [B]: 'xpressbees', [C]: 'xpressbees' }),
      parcelIds: { [B]: B_P, [C]: C_P },
      perOrder: {
        [A]: { keep: [{ orderLineId: A_LINE_A, quantity: 1 }] },
        [B]: { keep: [{ orderLineId: B_LINE, quantity: 2 }] },
        [C]: { keep: [{ orderLineId: C_LINE, quantity: 1 }], splitReason: 'other' },
      },
    },
  },
  {
    name: 'split, then the courier refuses: the split stays',
    setup: [...base, addressOf(A, `pincode = '682301'`)],
    input: {
      orderIds: [A, B],
      ...picks({ [A]: 'delhivery', [B]: 'xpressbees' }),
      parcelIds: { [A]: A_P1 },
      perOrder: {
        [A]: {
          keep: [
            { orderLineId: A_LINE_A, quantity: 0 },
            { orderLineId: A_LINE_B, quantity: 2 },
          ],
          splitReason: 'customer_asked',
        },
      },
    },
  },
  {
    name: 'serials scanned per order, one refused, the next books',
    setup: [...base, ...tracked],
    input: {
      orderIds: [A, B],
      ...picks({ [A]: 'delhivery', [B]: 'xpressbees' }),
      perOrder: {
        [A]: {
          serials: [
            { lineId: A_LINE_A, serials: ['parity-a1'] },
            { lineId: A_LINE_B, serials: ['PARITY-B1', ' parity-b2 '] },
          ],
        },
        [B]: { serials: [{ lineId: B_LINE, serials: ['PARITY-NONE'] }] },
      },
    },
  },
  {
    name: 'a cart split at checkout: each parcel booked, each with its own scans',
    setup: [...base, ...splitA, savedParcels, ...tracked],
    input: {
      orderIds: [A],
      ...picks({ [A]: 'rapidshyp' }),
      perOrder: {
        [A]: {
          serials: [
            { lineId: A_LINE_A, serials: ['PARITY-A1', 'PARITY-A2'] },
            { lineId: A_LINE_B, serials: ['PARITY-B1'] },
          ],
        },
      },
    },
  },
  {
    name: 'a cart split at checkout, one parcel booked already, one held',
    setup: [
      ...base,
      ...splitA,
      savedParcels,
      label(SHIP_LIVE, A, A_P1, 'created', 'XBLIVE59'),
      `update fulfillment_order set held_at = now(), hold_code = 'address_check', hold_reason = 'Check' where id = '${A_P2}'`,
    ],
    input: { orderIds: [A, B], ...picks({ [A]: 'xpressbees', [B]: 'xpressbees' }) },
  },
  {
    name: 'a live booking asked for again, a held parcel, no shipping address',
    setup: [
      ...base,
      label(SHIP_LIVE, B, B_P, 'created', 'XBLIVE72'),
      `update fulfillment_order set held_at = now(), hold_code = 'address_check', hold_reason = 'Check' where id = '${C_P}'`,
    ],
    input: {
      orderIds: [NO_ADDRESS, B, C, D],
      ...picks({
        [B]: 'xpressbees',
        [C]: 'xpressbees',
        [D]: 'xpressbees',
        [NO_ADDRESS]: 'xpressbees',
      }),
      parcelIds: { [B]: B_P },
    },
  },
  {
    name: 'a live Xpressbees booking asked for again with RapidShyp picked',
    setup: [...base, label(SHIP_LIVE, B, B_P, 'created', 'XBLIVE72')],
    input: { orderIds: [B], ...picks({ [B]: 'rapidshyp' }), perOrder: { [B]: { insured: false } } },
  },
  // The Delivery options app on: TS skips its one-courier shortcut and books per order; a
  // courier picked for the order wins over the route saved at checkout.
  {
    name: 'Delivery options on, one courier, only the pick',
    setup: [...couriers, shipping(['xpressbees']), ...resetA, ...appOn],
    input: { orderIds: [B, C], ...picks({ [B]: 'xpressbees', [C]: 'xpressbees' }) },
    appOn: true,
  },
  {
    name: 'Delivery options on, a Delhivery route saved at checkout, Xpressbees picked',
    setup: [...base, ...appOn, savedRoute(B)],
    input: {
      orderIds: [B],
      ...picks({ [B]: 'xpressbees' }),
      perOrder: { [B]: { insured: true, weightGrams: 900 } },
    },
    appOn: true,
  },
  {
    name: 'Delivery options on with an option switched off only (the shortcut stays)',
    setup: [...couriers, shipping(['xpressbees']), ...resetA, ...appOn, optionOff],
    input: { orderIds: [B], ...picks({ [B]: 'xpressbees' }) },
    rsHandsBack: 'one courier and nothing else picked',
  },
  {
    name: 'hands back: Delivery options on, a saved route and no courier picked',
    setup: [...base, ...appOn, savedRoute(B)],
    input: {
      orderIds: [A, B],
      ...picks({ [A]: 'xpressbees' }),
      perOrder: { [A]: { insured: false } },
    },
    rsHandsBack: 'no courier picked',
    appOn: true,
  },
  {
    name: 'no courier on',
    setup: [...couriers, shipping([]), ...resetA],
    input: { orderIds: [A], ...picks({ [A]: 'delhivery' }), perOrder: { [A]: { insured: false } } },
  },
  // Handed back by api-rs, before any courier is asked.
  {
    name: 'hands back: an order with no courier picked',
    setup: base,
    input: {
      orderIds: [A, B],
      ...picks({ [A]: 'delhivery' }),
      perOrder: { [A]: { insured: false } },
    },
    rsHandsBack: 'no courier picked',
  },
  {
    name: 'hands back: one courier and only the pick',
    setup: [...couriers, shipping(['xpressbees']), ...resetA],
    input: { orderIds: [B], ...picks({ [B]: 'xpressbees' }) },
    rsHandsBack: 'one courier and nothing else picked',
  },
  {
    name: 'hands back: the third order has no parcels yet',
    setup: base,
    input: {
      orderIds: [A, B, NO_PARCELS],
      ...picks({ [A]: 'delhivery', [B]: 'xpressbees', [NO_PARCELS]: 'xpressbees' }),
      perOrder: { [A]: { insured: false } },
    },
    rsHandsBack: 'order without parcels',
  },
  {
    name: 'hands back: an imported order',
    setup: [...base, `update "order" set imported_from = 'shopify' where id = '${B}'`],
    input: { orderIds: [A, B], ...picks({ [A]: 'delhivery', [B]: 'xpressbees' }), perOrder: {} },
    rsHandsBack: 'imported order',
  },
  {
    name: 'hands back: the last order goes abroad',
    setup: [...base, addressOf(C, `country = 'US', pincode = '10001', state_code = 'NY'`)],
    input: {
      orderIds: [A, B, C],
      ...picks({ [A]: 'delhivery', [B]: 'xpressbees', [C]: 'xpressbees' }),
      perOrder: { [A]: { insured: false } },
    },
    rsHandsBack: 'going abroad',
  },
]

const ids = ORDERS.map((o) => `'${o}'`).join(', ')
/** Every row a bulk booking may write for the orders involved, as JSON. */
const snapshots: { table: string; sql: string }[] = [
  { table: 'order', sql: `select to_jsonb(t) as j from "order" t where t.id in (${ids})` },
  { table: 'order_line', sql: `select to_jsonb(t) as j from order_line t where t.order_id in (${ids})` },
  {
    table: 'fulfillment_order',
    sql: `select to_jsonb(t) as j from fulfillment_order t where t.order_id in (${ids})`,
  },
  {
    table: 'fulfillment_order_line',
    sql: `select to_jsonb(t) as j from fulfillment_order_line t where t.fulfillment_order_id in (select id from fulfillment_order where order_id in (${ids})) or t.order_line_id in (select id from order_line where order_id in (${ids}))`,
  },
  { table: 'shipment', sql: `select to_jsonb(t) as j from shipment t where t.order_id in (${ids})` },
  { table: 'order_note', sql: `select to_jsonb(t) as j from order_note t where t.order_id in (${ids})` },
  {
    table: 'inventory_level',
    sql: `select to_jsonb(t) as j from inventory_level t where t.variant_id in (select variant_id from order_line where order_id in (${ids}))`,
  },
  {
    table: 'inventory_adjustment',
    sql: `select to_jsonb(t) as j from inventory_adjustment t where t.variant_id in (select variant_id from order_line where order_id in (${ids}))`,
  },
  {
    table: 'outbox_event',
    sql: `select to_jsonb(t) as j from outbox_event t where t.store_id = '${STORE}' and t.payload->>'orderId' in (${ids})`,
  },
  {
    table: 'shipment_pickup',
    sql: `select to_jsonb(t) as j from shipment_pickup t where t.store_id = '${STORE}'`,
  },
  {
    table: 'serial_unit',
    sql: `select to_jsonb(t) as j from serial_unit t where t.order_id in (${ids}) or t.serial like 'PARITY-%'`,
  },
  {
    table: 'serial_event',
    sql: `select to_jsonb(t) as j from serial_event t where t.serial_unit_id in (select id from serial_unit where order_id in (${ids}) or serial like 'PARITY-%')`,
  },
  {
    table: 'courier_order',
    sql: `select to_jsonb(t) as j from courier_order t where t.order_id in (${ids})`,
  },
  {
    table: 'courier_refusal',
    sql: `select to_jsonb(t) as j from courier_refusal t where t.store_id = '${STORE}'`,
  },
  {
    table: 'app_installation',
    sql: `select to_jsonb(t) as j from app_installation t where t.store_id = '${STORE}'`,
  },
]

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
    const rows = (await tx.execute(sql.raw(s.sql))) as { j: unknown }[]
    out[s.table] = rows.map((r) => r.j)
  }
  return out
}

const out = []
for (const sc of scenarios) {
  fake.reset()
  answers = []
  let record: Record<string, unknown> = {}
  try {
    await db.transaction(async (tx: Tx) => {
      await tx.execute(
        sql`select set_config('app.store_id', ${STORE}, true), set_config('app.actor_name', 'fixture', true)`,
      )
      for (const st of sc.setup) await tx.execute(sql.raw(st))
      const on = (await activeDeliveryConfig(tx as never, STORE)) !== null
      if (on !== (sc.appOn ?? false)) throw new Error(`${sc.name}: Delivery options app on = ${on}`)
      const before = await snap(tx)
      let result: unknown = null
      let error: unknown = null
      try {
        const { shipping: registry } = await storeRegistries(tx as never, STORE)
        result = await bulkBookShipments(tx as never, STORE, registry, 'fixture-secret-not-used', {
          ...sc.input,
          author: 'fixture@example.test',
        })
      } catch (e) {
        const err = e as Error & { code?: string }
        error = { name: err.name, code: err.code ?? null, message: err.message }
      }
      if (process.env.BULK_DEBUG) console.log(sc.name, JSON.stringify(result ?? error))
      // A thrown call rolls back in TS; a bulk answer commits whatever each order wrote.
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
      return { ...r, status: a.status, contentType: a.contentType, answer: a.answer }
    },
  )
  out.push({ ...sc, pairs, ...record })
  console.log(`${sc.name}: ${JSON.stringify(record.error ?? record.result)}`)
}
fake.stop()
await db.$client.end()

writeFileSync(
  OUT,
  `${JSON.stringify({ store: STORE, orders: ORDERS, snapshots, scenarios: out }, null, 1)}\n`,
)
console.log(`wrote ${out.length} scenarios`)
