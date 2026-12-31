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
import { bluedartFactory } from '../../../../packages/shipping-bluedart/src/bluedart'
import { delhiveryFactory } from '../../../../packages/shipping-delhivery/src/factory'
import { dtdcFactory } from '../../../../packages/shipping-dtdc/src/dtdc'
import { ekartFactory } from '../../../../packages/shipping-ekart/src/ekart'
import { indiaPostFactory } from '../../../../packages/shipping-indiapost/src/india-post'
import { rapidshypFactory } from '../../../../packages/shipping-rapidshyp/src/rapidshyp'
import { shadowfaxFactory } from '../../../../packages/shipping-shadowfax/src/shadowfax'
import { shiprocketFactory } from '../../../../packages/shipping-shiprocket/src/shiprocket'
import { shipwayFactory } from '../../../../packages/shipping-shipway/src/factory'
import { xpressbeesFactory } from '../../../../packages/shipping-xpressbees/src/xpressbees'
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
  xpressbees: {
    email: 'parity@example.test',
    password: 'not-a-real-password',
    warehouseName: 'Parity WH',
    originPincode: '131028',
  },
  'xpressbees-expired': {
    email: 'expired@example.test',
    password: 'not-a-real-password',
    warehouseName: 'Parity WH',
    originPincode: '131028',
  },
  ekart: {
    clientId: 'parity',
    username: 'parity-user',
    password: 'not-a-real-password',
    originPincode: '131028',
    pickupAlias: 'Parity WH',
    sellerName: 'Waimers',
    sellerAddress: 'Plot 4, Sector 7, Sonipat',
    sellerGstin: '06abcde1234f1z5',
  },
  shadowfax: {
    apiToken: 'sf-fake-key',
    originPincode: '131028',
    sellerGstin: '06ABCDE1234F1Z5',
  },
  'india-post': {
    originPincode: '110001',
    dataGovApiKey: 'fake-key',
    codEnabled: 'true',
    codFeeRupees: '25',
  },
  'india-post-plain': {
    originPincode: '110001',
  },
  // An account no other fixture uses: Blue Dart keeps its token per account, per process.
  bluedart: {
    clientId: 'book-client',
    clientSecret: 'not-a-real-secret',
    loginId: 'BOOKLOGIN',
    licenceKey: 'not-a-real-licence',
    customerCode: '099960',
    originArea: 'del',
    originPincode: '131028',
    pickupAddress: 'Plot 4, Sector 7, Sonipat',
    pickupPhone: '9999900000',
  },
  'bluedart-surface': {
    clientId: 'book-client',
    clientSecret: 'not-a-real-secret',
    loginId: 'BOOKLOGIN',
    licenceKey: 'not-a-real-licence',
    customerCode: '099960',
    originArea: 'DEL',
    originPincode: '131028',
    surfaceMode: 'true',
    registerPickup: 'false',
  },
  dtdc: {
    apiKey: 'dtdc-fake-key',
    customerCode: 'GL1234',
    originPincode: '131028',
  },
  'dtdc-service': {
    apiKey: 'dtdc-fake-key',
    customerCode: 'GL1234',
    originPincode: '131028',
    serviceType: 'PRIORITY',
  },
}

const factories: Record<string, ShippingProviderFactory<unknown>> = {
  delhivery: delhiveryFactory as ShippingProviderFactory<unknown>,
  shiprocket: shiprocketFactory as ShippingProviderFactory<unknown>,
  rapidshyp: rapidshypFactory as ShippingProviderFactory<unknown>,
  shipway: shipwayFactory as ShippingProviderFactory<unknown>,
  xpressbees: xpressbeesFactory as ShippingProviderFactory<unknown>,
  ekart: ekartFactory as ShippingProviderFactory<unknown>,
  shadowfax: shadowfaxFactory as ShippingProviderFactory<unknown>,
  'india-post': indiaPostFactory as ShippingProviderFactory<unknown>,
  bluedart: bluedartFactory as ShippingProviderFactory<unknown>,
  dtdc: dtdcFactory as ShippingProviderFactory<unknown>,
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

/** `config` names another entry of `configs` (same courier, another account). */
const cases: { name: string; courier: string; config?: string; input: CreateShipmentInput }[] = [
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
  // Xpressbees, Ekart, Shadowfax, India Post (31 Dec): plain, on a saved route (a service
  // named), insured, cash on delivery, and each refusal the fake knows.
  { name: 'xpressbees, plain', courier: 'xpressbees', input: input('Asha Rao') },
  {
    name: 'xpressbees, routed, cod, insured',
    courier: 'xpressbees',
    input: input('Asha Rao', {
      serviceId: '6',
      serviceLabel: 'Air Xpressbees 0.5 K.G',
      paymentMode: 'cod',
      codAmountPaise: 509700,
      insured: true,
    }),
  },
  { name: 'xpressbees, rejected', courier: 'xpressbees', input: input('Reject Rao') },
  { name: 'xpressbees, no awb', courier: 'xpressbees', input: input('Noawb Rao') },
  { name: 'xpressbees, http 400', courier: 'xpressbees', input: input('Refuse Rao') },
  { name: 'xpressbees, down', courier: 'xpressbees', input: input('Down Rao') },
  {
    name: 'xpressbees, token refused once',
    courier: 'xpressbees',
    config: 'xpressbees-expired',
    input: input('Asha Rao', { serviceId: '1', serviceLabel: 'Surface Xpressbees 0.5 K.G' }),
  },
  { name: 'ekart, plain', courier: 'ekart', input: input('Asha Rao') },
  {
    name: 'ekart, routed, cod, insured',
    courier: 'ekart',
    input: input('Asha Rao', {
      serviceId: 'Express',
      serviceLabel: 'Ekart Express',
      paymentMode: 'cod',
      codAmountPaise: 509700,
      insured: true,
    }),
  },
  { name: 'ekart, no wbn', courier: 'ekart', input: input('Nowbn Rao') },
  { name: 'ekart, refused', courier: 'ekart', input: input('Refuse Rao') },
  { name: 'ekart, refused without a remark', courier: 'ekart', input: input('Noremark Rao') },
  { name: 'ekart, http 400', courier: 'ekart', input: input('Bad Rao') },
  { name: 'shadowfax, plain', courier: 'shadowfax', input: input('Asha Rao') },
  {
    name: 'shadowfax, routed, cod, insured',
    courier: 'shadowfax',
    input: input('Asha Rao', {
      serviceId: 'surface',
      serviceLabel: 'Shadowfax Surface',
      paymentMode: 'cod',
      codAmountPaise: 509700,
      insured: true,
    }),
  },
  { name: 'shadowfax, no label', courier: 'shadowfax', input: input('Nolabel Rao') },
  { name: 'shadowfax, failure in a 200', courier: 'shadowfax', input: input('Fail200 Rao') },
  { name: 'shadowfax, http 400', courier: 'shadowfax', input: input('Refuse Rao') },
  { name: 'shadowfax, no errors', courier: 'shadowfax', input: input('Noerrors Rao') },
  {
    name: 'india post, speed post, priced from the directory',
    courier: 'india-post',
    input: input('Asha Rao', {
      serviceId: 'speed_post',
      serviceLabel: 'India Post Speed Post',
      trackingNumber: ' ee 123 456 785 in ',
    }),
  },
  {
    name: 'india post, registered, cod, insured',
    courier: 'india-post',
    input: input('Asha Rao', {
      serviceId: 'speed_post_registered',
      serviceLabel: 'India Post Speed Post (registered)',
      paymentMode: 'cod',
      codAmountPaise: 509700,
      insured: true,
      trackingNumber: 'EE123456785IN',
    }),
  },
  {
    name: 'india post, no key (bundled directory)',
    courier: 'india-post',
    config: 'india-post-plain',
    input: input('Asha Rao', { trackingNumber: 'EE123456785IN', insured: true }),
  },
  {
    name: 'india post, cod off',
    courier: 'india-post',
    config: 'india-post-plain',
    input: input('Asha Rao', {
      trackingNumber: 'EE123456785IN',
      paymentMode: 'cod',
      codAmountPaise: 509700,
    }),
  },
  {
    name: 'india post, bad check digit',
    courier: 'india-post',
    input: input('Asha Rao', { trackingNumber: 'EE123456789IN' }),
  },
  {
    name: 'india post, no article number',
    courier: 'india-post',
    input: input('Asha Rao'),
  },
  // Blue Dart and DTDC (31 Dec): the label comes back as a PDF (`labelDocument`), which Create
  // shipment stores; here its bytes are compared (base64).
  { name: 'bluedart, plain', courier: 'bluedart', input: input('Asha Rao') },
  {
    name: 'bluedart, surface account, routed, cod, insured',
    courier: 'bluedart',
    config: 'bluedart-surface',
    input: input('Asha Rao', {
      serviceId: 'E',
      serviceLabel: 'Blue Dart Surface',
      paymentMode: 'cod',
      codAmountPaise: 509700,
      insured: true,
    }),
  },
  { name: 'bluedart, label as bytes', courier: 'bluedart', input: input('Bytes Rao') },
  { name: 'bluedart, no label', courier: 'bluedart', input: input('Nolabel Rao') },
  { name: 'bluedart, IsError', courier: 'bluedart', input: input('Iserror Rao') },
  { name: 'bluedart, origin area', courier: 'bluedart', input: input('Area Rao') },
  { name: 'bluedart, no awb', courier: 'bluedart', input: input('Noawb Rao') },
  { name: 'bluedart, down', courier: 'bluedart', input: input('Down Rao') },
  { name: 'dtdc, plain', courier: 'dtdc', input: input('Asha Rao') },
  {
    name: 'dtdc, own service type, cod, insured',
    courier: 'dtdc',
    config: 'dtdc-service',
    input: input('Asha Rao', {
      serviceId: 'B2C PRIORITY',
      serviceLabel: 'DTDC Priority',
      paymentMode: 'cod',
      codAmountPaise: 509700,
      insured: true,
    }),
  },
  { name: 'dtdc, label as json', courier: 'dtdc', input: input('Jsonlabel Rao') },
  { name: 'dtdc, no label', courier: 'dtdc', input: input('Nolabel Rao') },
  { name: 'dtdc, refused', courier: 'dtdc', input: input('Refuse Rao') },
  { name: 'dtdc, refused without a reason', courier: 'dtdc', input: input('Noreason Rao') },
  { name: 'dtdc, down', courier: 'dtdc', input: input('Down Rao') },
]

const out = []
for (const c of cases) {
  fake.reset()
  answers = []
  const config = configs[c.config ?? c.courier]
  const made = factories[c.courier]?.validateConfig(config)
  if (!made?.ok) throw new Error(`config for ${c.courier}: ${JSON.stringify(made)}`)
  const provider = factories[c.courier]?.create(made.config)
  if (!provider) throw new Error(`no provider ${c.courier}`)
  let result: unknown = null
  let error: unknown = null
  try {
    result = await provider.createShipment(c.input)
    // The label PDF as api-rs carries it (`{ contentType, bodyBase64 }`), bytes unchanged.
    const doc = (result as { labelDocument?: { contentType: string; body: Uint8Array } })
      .labelDocument
    if (doc) {
      const { body, ...rest } = doc
      result = {
        ...(result as object),
        labelDocument: { ...rest, bodyBase64: Buffer.from(body).toString('base64') },
      }
    }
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
    config,
    input: c.input,
    today: new Date().toISOString().slice(0, 10),
    pairs,
    result,
    error,
  })
}
fake.stop()

/** What Create shipment reads off each provider before booking (`plainRowService`'s
 *  `PlainCourier`, the pickup name, `cancelSavedOrder`), as TS has it. */
const facts = Object.entries(configs).map(([key, config]) => {
  const courier = key in factories ? key : key.replace(/-(expired|plain|surface|service)$/, '')
  const factory = factories[courier] as ShippingProviderFactory<unknown>
  const made = factory.validateConfig(config)
  if (!made.ok) throw new Error(`config ${key}`)
  const p = factory.create(made.config) as unknown as Record<string, unknown>
  return {
    courier,
    config,
    id: p.id,
    label: p.label,
    defaultServiceId: p.defaultServiceId ?? null,
    services: p.services ?? null,
    defaultPickupLocationName: p.defaultPickupLocationName ?? null,
    cancelSavedOrder: typeof p.cancelSavedOrder === 'function',
  }
})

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
  ...facts
    .filter((f) =>
      ['xpressbees', 'ekart', 'shadowfax', 'india-post', 'bluedart', 'dtdc'].includes(f.courier),
    )
    .filter((f, k, all) => all.findIndex((g) => g.courier === f.courier) === k)
    .flatMap((f) => {
      const provider = {
        id: f.id,
        label: f.label,
        ...(f.defaultServiceId ? { defaultServiceId: f.defaultServiceId } : {}),
        ...(f.services ? { services: f.services } : {}),
      }
      const id = f.id as string
      return [
        { provider, route: null, ruleDefault: null },
        { provider, route: route(id, 'S1', 'Surface', 'Own'), ruleDefault: null },
        { provider, route: route('delhivery', 'E', 'Express', 'Delhivery'), ruleDefault: null },
        {
          provider,
          route: null,
          ruleDefault: { carrier: 'any', channel: id, speed: 'any', serviceId: 'S9' },
        },
        { provider, route: null, ruleDefault: { carrier: 'any', channel: 'any', speed: 'surface' } },
      ]
    }),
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
  booked('xpressbees', 'Xpressbees', '6', 'Air Xpressbees 0.5 K.G', null, 509700),
  booked('ekart', 'Ekart', 'Express', 'Ekart Express', null, 509700),
  booked('ekart', 'Ekart', null, null, null, 2899900),
  booked('shadowfax', 'Shadowfax', 'surface', 'Shadowfax Surface', null, 509700),
  booked('india-post', 'India Post', 'speed_post', 'India Post Speed Post', null, 509700),
  booked('india-post', 'India Post', null, null, null, 240000),
  booked('bluedart', 'Blue Dart', 'E', 'Blue Dart Surface', null, 509700),
  booked('bluedart', 'Blue Dart', null, null, null, 2899900),
  booked('dtdc', 'DTDC', 'B2C PRIORITY', 'DTDC Priority', null, 509700),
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
  {
    route: route('delhivery', 'S', 'Surface', 'Delhivery'),
    bookedWith: 'Xpressbees',
    bookedService: undefined,
  },
  {
    route: route('ekart', 'Express', 'Ekart Express', 'Ekart'),
    bookedWith: 'Shadowfax',
    bookedService: 'Shadowfax Surface',
  },
  {
    route: route('shiprocket', '10', 'Delhivery Surface', 'Delhivery'),
    bookedWith: 'India Post',
    bookedService: 'India Post Speed Post',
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
const rules = { plain, insurance, awb, offRoute, facts }
writeFileSync(join(dir, 'rules.json'), `${JSON.stringify(rules, null, 1)}\n`)
console.log(`wrote ${out.length} bookings and the booking rules`)
