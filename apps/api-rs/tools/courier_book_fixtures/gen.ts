/**
 * Courier booking fixtures for api-rs (`courier_book_fixtures.rs`): runs each TS adapter's
 * `createShipment` against the local courier fake (`../courier_fake.ts`, never a real courier)
 * and writes what it sent, what the fake answered and what the adapter returned to
 * `bookings.json`. The Rust test replays those answers to the Rust adapter and checks that it
 * sends the same requests, byte for byte, and returns the same result.
 *
 * The booking rules of Create shipment (`plainRowService`, `rowInsurance` as booking prices it,
 * the off-route and AWB-change notes) are written to `rules.json` the same way.
 *
 * Run it from a checkout whose workspace packages are installed (packages resolve each other
 * through their own node_modules; this folder copied into it, then removed again):
 *   cd apps/api-rs/tools/courier_book_fixtures && bun --no-env-file ./gen.ts
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { awbChangedNoteBody } from '../../../../packages/core/src/shipping/awb-change'
import {
  noteOffRoute,
  plainRowService,
} from '../../../../packages/core/src/shipping/delivery-options/booking'
import { rowInsurance } from '../../../../packages/core/src/shipping/delivery-options/insurance'
import {
  DEFAULT_PROTECT_CARD,
  parcelProtect,
} from '../../../../packages/core/src/shipping/delivery-options/protect'
import type {
  CreateShipmentInput,
  ShippingProviderFactory,
} from '../../../../packages/shipping/src/types'
import { delhiveryFactory } from '../../../../packages/shipping-delhivery/src/factory'
import { rapidshypFactory } from '../../../../packages/shipping-rapidshyp/src/rapidshyp'
import { shiprocketFactory } from '../../../../packages/shipping-shiprocket/src/shiprocket'
import { shipwayFactory } from '../../../../packages/shipping-shipway/src/factory'
import { startCourierFake } from '../courier_fake'
import { installCourierFetchShim } from '../courier_fetch_shim'

type Pair = {
  host: string
  method: string
  path: string
  query: string
  headers: Record<string, string>
  body: string
  status: number
  contentType: string
  /** The answer's bytes, base64. */
  answer: string
}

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

const configs: Record<string, Record<string, string>> = {
  delhivery: {
    apiToken: 'test-token-not-real',
    clientName: 'PARITY',
    pickupLocationName: 'Parity WH',
    originPincode: '131028',
  },
  shiprocket: {
    email: 'parity@example.test',
    password: 'not-a-real-password',
    pickupLocationName: 'Parity WH',
    originPincode: '131028',
  },
  rapidshyp: {
    apiKey: 'rs-fake-key',
    storeName: 'DEFAULT',
    pickupAddressName: 'Fake Warehouse',
    originPincode: '131028',
  },
  shipway: {
    email: 'parity@example.test',
    licenseKey: 'sw-fake-licence',
    warehouseId: '1234',
    originPincode: '131028',
  },
}

const factories: Record<string, ShippingProviderFactory<unknown>> = {
  delhivery: delhiveryFactory as ShippingProviderFactory<unknown>,
  shiprocket: shiprocketFactory as ShippingProviderFactory<unknown>,
  rapidshyp: rapidshypFactory as ShippingProviderFactory<unknown>,
  shipway: shipwayFactory as ShippingProviderFactory<unknown>,
}

/** A booking as Create shipment builds it (courier_book.rs `prepare`): whole order, domestic. */
function input(name: string, extra: Partial<CreateShipmentInput> = {}): CreateShipmentInput {
  return {
    orderId: '0190a000-0000-7000-8000-00000000c0de',
    orderNumber: 2590,
    invoiceNumber: 'WM/26-27/0412',
    shipmentNumber: 1,
    usedOrderRefs: [],
    to: {
      name,
      line1: '12 MG Road',
      line2: 'Near the park',
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560001',
      country: 'IN',
      phone: '9876543210',
      email: 'shopper@example.test',
    },
    from: {
      name: 'Waimers Warehouse',
      line1: 'Plot 4, Sector 7',
      city: 'Sonipat',
      state: 'HR',
      pincode: '131028',
      country: 'IN',
      phone: '9999900000',
    },
    lines: [
      { title: 'Glass Mouse Pad / Black', quantity: 1, unitPricePaise: 349900, sku: 'GP-BLK' },
      { title: 'Mouse Skates', quantity: 2, unitPricePaise: 79900, unitWeightGrams: 20 },
    ],
    paymentMode: 'prepaid',
    codAmountPaise: 0,
    valuePaise: 509700,
    insured: false,
    weightGrams: 900,
    dimensionsCm: { length: 40, width: 35, height: 5 },
    exporterGstin: '06ABCDE1234F1Z5',
    ...extra,
  } as CreateShipmentInput
}

const cases: { name: string; courier: string; input: CreateShipmentInput }[] = [
  {
    name: 'delhivery surface, prepaid',
    courier: 'delhivery',
    input: input('Asha Rao', { serviceId: 'S', serviceLabel: 'Delhivery Surface' }),
  },
  {
    name: 'delhivery express, cod, insured',
    courier: 'delhivery',
    input: input('Asha Rao', {
      serviceId: 'E',
      serviceLabel: 'Delhivery Express',
      paymentMode: 'cod',
      codAmountPaise: 509700,
      insured: true,
    }),
  },
  {
    name: 'shiprocket, picked service',
    courier: 'shiprocket',
    input: input('Asha Rao', {
      serviceId: '10',
      serviceLabel: 'Delhivery Surface',
      quotedPricePaise: 8500,
    }),
  },
  {
    name: 'rapidshyp, picked service',
    courier: 'rapidshyp',
    input: input('Asha Rao', { serviceId: '6001', serviceLabel: 'Delhivery Surface' }),
  },
  {
    name: 'rapidshyp, no service (wrapper)',
    courier: 'rapidshyp',
    input: input('Asha Rao', { insured: true }),
  },
  {
    name: 'rapidshyp, cod',
    courier: 'rapidshyp',
    input: input('Asha Rao', {
      serviceId: '6001',
      serviceLabel: 'Delhivery Surface',
      paymentMode: 'cod',
      codAmountPaise: 509700,
    }),
  },
  {
    name: 'rapidshyp, order id taken',
    courier: 'rapidshyp',
    input: input('Taken Rao', { serviceId: '6001', serviceLabel: 'Delhivery Surface' }),
  },
  {
    name: 'rapidshyp, no awb',
    courier: 'rapidshyp',
    input: input('Noawb Rao', { serviceId: '6001', serviceLabel: 'Delhivery Surface' }),
  },
  {
    name: 'shipway, picked carrier',
    courier: 'shipway',
    input: input('Asha Rao', { serviceId: '7377', serviceLabel: 'Delhivery Surface' }),
  },
]

const out = []
for (const c of cases) {
  fake.reset()
  answers = []
  const made = factories[c.courier]?.validateConfig(configs[c.courier])
  if (!made?.ok) throw new Error(`config for ${c.courier}: ${JSON.stringify(made)}`)
  const provider = factories[c.courier]?.create(made.config)
  if (!provider) throw new Error(`no provider ${c.courier}`)
  let result: unknown = null
  let error: unknown = null
  try {
    result = await provider.createShipment(c.input)
  } catch (e) {
    const err = e as Record<string, unknown> & Error
    error = {
      name: err.name,
      message: err.message,
      kind: err.kind ?? null,
      status: err.status ?? null,
      reason: err.reason ?? null,
      detail: err.detail ?? null,
    }
  }
  const sent = fake.requests().filter((r) => r.side === 'ts')
  if (sent.length !== answers.length) {
    throw new Error(`${c.name}: ${sent.length} sent, ${answers.length} answered`)
  }
  const pairs: Pair[] = sent.map((r, k) => {
    const a = answers[k] as (typeof answers)[number]
    if (!a.url.includes(r.path)) {
      throw new Error(`${c.name}: answer ${k} is for ${a.url}, not ${r.path}`)
    }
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
  })
  out.push({
    name: c.name,
    courier: c.courier,
    config: configs[c.courier],
    input: c.input,
    today: new Date().toISOString().slice(0, 10),
    pairs,
    result,
    error,
  })
}
fake.stop()

// ---- Create shipment's booking rules ----------------------------------------------------------

const delhivery = {
  id: 'delhivery',
  label: 'Delhivery',
  defaultServiceId: 'S',
  services: [
    { serviceId: 'S', serviceLabel: 'Surface' },
    { serviceId: 'E', serviceLabel: 'Express' },
  ],
}
const rapidshyp = { id: 'rapidshyp', label: 'RapidShyp' }
const route = (providerId: string, serviceId: string, serviceLabel: string, carrier: string) => ({
  key: `${providerId}:${serviceId}`,
  providerId,
  serviceId,
  serviceLabel,
  carrier,
})
const plain = [
  { provider: delhivery, route: null, ruleDefault: null },
  {
    provider: delhivery,
    route: route('delhivery', 'E', 'Express', 'Delhivery'),
    ruleDefault: null,
  },
  {
    provider: delhivery,
    route: route('rapidshyp', '6001', 'Delhivery Surface', 'Delhivery'),
    ruleDefault: null,
  },
  {
    provider: delhivery,
    route: null,
    ruleDefault: { carrier: 'delhivery', channel: 'direct', speed: 'express' },
  },
  {
    provider: delhivery,
    route: null,
    ruleDefault: { carrier: 'delhivery', channel: 'delhivery', speed: 'any', serviceId: 'E' },
  },
  {
    provider: delhivery,
    route: null,
    ruleDefault: { carrier: 'bluedart', channel: 'any', speed: 'any' },
  },
  {
    provider: delhivery,
    route: null,
    ruleDefault: { carrier: 'any', channel: 'any', speed: 'surface' },
  },
  { provider: rapidshyp, route: null, ruleDefault: null },
  {
    provider: rapidshyp,
    route: null,
    ruleDefault: { carrier: 'delhivery', channel: 'rapidshyp', speed: 'any', serviceId: '6001' },
  },
  {
    provider: rapidshyp,
    route: route('rapidshyp', '6001', 'Delhivery Surface', 'Delhivery'),
    ruleDefault: null,
  },
].map((p) => ({
  ...p,
  answer: plainRowService(p.provider as never, {
    route: p.route,
    ruleDefault: p.ruleDefault as never,
  }),
}))

const glass = [{ categoryId: null, productType: 'Mouse Pad' }]
/** A booked service as `bookingInsurancePaise` prices it (carrier: aggregators only). */
const booked = (
  providerId: string,
  providerName: string,
  serviceId: string | null,
  serviceLabel: string | null,
  carrier: string | null,
  value: number,
) => ({ providerId, providerName, serviceId, serviceLabel, carrier, value })
const insurance = [
  booked('delhivery', 'Delhivery', 'S', 'Delhivery Surface', null, 509700),
  booked('delhivery', 'Delhivery', 'E', 'Delhivery Express', null, 2899900),
  booked('rapidshyp', 'RapidShyp', '6001', 'Delhivery Surface', 'Delhivery', 509700),
  booked('rapidshyp', 'RapidShyp', null, null, null, 333),
  booked('shiprocket', 'Shiprocket', '10', 'Delhivery Surface', 'Delhivery', 509700),
  booked('shipway', 'Shipway', '7377', 'Delhivery Surface', 'Delhivery', 240000),
  booked('shipway', 'Shipway', '7377', 'Delhivery Surface', 'Delhivery', 260000),
  booked('xpressbees', 'Xpressbees', null, null, null, 509700),
].map((r) => {
  const protect = parcelProtect(glass as never, DEFAULT_PROTECT_CARD)
  const found = rowInsurance(
    {
      providerId: r.providerId,
      providerName: r.providerName,
      serviceId: r.serviceId,
      serviceLabel: r.serviceLabel,
      carrier: r.carrier,
      charges: [],
      pricePaise: null,
      minTransitDays: null,
      maxTransitDays: null,
      codAvailable: null,
      problem: null,
    },
    { settings: [], protect, card: DEFAULT_PROTECT_CARD, hasUsedItems: false },
    r.value,
  )
  return { ...r, protect, pricePaise: found?.pricePaise ?? null }
})

const awb = [{ courier: 'RapidShyp', from: 'RSB123', to: 'RSB123-NEW' }].map((a) => ({
  ...a,
  body: awbChangedNoteBody(a.courier, a.from, a.to),
}))

/** `noteOffRoute` with a stand-in transaction that keeps the row it would insert. */
const offRoute = []
for (const c of [
  {
    route: route('delhivery', 'S', 'Surface', 'Delhivery'),
    bookedWith: 'RapidShyp',
    bookedService: ' Delhivery Air ',
  },
  {
    route: route('rapidshyp', '6001', 'Delhivery Surface', 'Delhivery'),
    bookedWith: 'Delhivery',
    bookedService: undefined,
  },
  {
    route: { key: 'x', providerId: 'shipway', serviceId: '1', serviceLabel: null, carrier: null },
    bookedWith: 'Shipway',
    bookedService: '',
  },
]) {
  let row: { body?: string } = {}
  const values = async (v: { body: string }) => {
    row = v
  }
  const ctx = { storeId: 's', tx: { insert: () => ({ values }) } }
  await noteOffRoute(ctx as never, 'o', c.route as never, c.bookedWith, c.bookedService)
  offRoute.push({ ...c, bookedService: c.bookedService ?? null, body: row.body })
}

const dir = import.meta.dir
writeFileSync(join(dir, 'bookings.json'), `${JSON.stringify(out, null, 1)}\n`)
const rules = { plain, insurance, awb, offRoute }
writeFileSync(join(dir, 'rules.json'), `${JSON.stringify(rules, null, 1)}\n`)
console.log(`wrote ${out.length} bookings and the booking rules`)
