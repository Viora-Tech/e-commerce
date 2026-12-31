/**
 * Courier webhook parity cases for `src/actions/webhooks_pay/courier.rs`, written to
 * courier-cases.json: (1) saved courier configs through each real factory's `validateConfig`
 * (passes or not, and the webhook secret it keeps); (2) webhook calls through each real
 * adapter's `parseWebhook` (the notices, or the error kind it throws); (3) stored
 * `store.shipping` values through `parseShippingSettings` (the enabled list it keeps).
 * Made-up secrets only; nothing is sent anywhere (parseWebhook is pure).
 *   bun apps/storefront-rs/tools/actions_parity/gen_courier.ts
 */
import { createHmac } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { parseShippingSettings } from '../../../../packages/core/src/shipping/settings'
import { delhiveryFactory } from '../../../../packages/shipping-delhivery/src/index'
import { ekartFactory } from '../../../../packages/shipping-ekart/src/index'
import { shadowfaxFactory } from '../../../../packages/shipping-shadowfax/src/index'
import { shiprocketFactory } from '../../../../packages/shipping-shiprocket/src/index'
import { shipwayFactory } from '../../../../packages/shipping-shipway/src/index'
import { xpressbeesFactory } from '../../../../packages/shipping-xpressbees/src/index'

// biome-ignore lint/suspicious/noExplicitAny: the factories differ only in their config type
const factories: Record<string, any> = {
  delhivery: delhiveryFactory,
  ekart: ekartFactory,
  shadowfax: shadowfaxFactory,
  shiprocket: shiprocketFactory,
  shipway: shipwayFactory,
  xpressbees: xpressbeesFactory,
}

const SECRET = 'hook-secret-1'
const base: Record<string, Record<string, string>> = {
  delhivery: { apiToken: 't', clientName: 'C', pickupLocationName: 'W', originPincode: '110001', webhookSecret: SECRET },
  shiprocket: { email: 'a@b.in', password: 'p', pickupLocationName: 'W', originPincode: '110001', webhookSecret: SECRET },
  shipway: { email: 'a@b.in', licenseKey: 'k', warehouseId: '12', originPincode: '110001', webhookSecret: SECRET },
  ekart: { clientId: 'c', username: 'u', password: 'p', originPincode: '110001', sellerName: 'S', sellerAddress: 'A', webhookSecret: SECRET },
  shadowfax: { apiToken: 't', originPincode: '110001', webhookSecret: SECRET },
  xpressbees: { email: 'a@b.in', password: 'p', warehouseName: 'W', originPincode: '110001', webhookSecret: SECRET },
}

// ---- 1. validateConfig ----
const configCases: { provider: string; config: Record<string, string>; ok: boolean; webhookSecret: string | null }[] = []
const tweaks: Record<string, string>[] = [
  {},
  { originPincode: '010001' },
  { originPincode: ' 110-001 ' },
  { originPincode: '11000' },
  { baseUrl: 'https://api.example.com' },
  { baseUrl: 'http://x' },
  { baseUrl: 'not a url' },
  { baseUrl: '   ' },
  { webhookSecret: '  ' },
  { webhookSecret: ' padded-secret ' },
  { webhookSecret: 'abc' },
  { webhookSecret: 'x'.repeat(31) },
  { email: 'a@b' },
  { email: ' a@b.in ' },
  { email: 'a@@b.in' },
  { email: 'a@b.c.in' },
  { email: 'x@y@z.in' },
  { email: 'a@.in' },
  { email: 'a@b.' },
  { password: '  ' },
  { apiToken: '' },
  { warehouseId: 'W12' },
  { warehouseId: ' 7 ' },
  { returnWarehouseId: 'x' },
  { returnReasonId: '3' },
  { sellerGstin: '07aaaaa0000a1z5' },
  { sellerGstin: 'short' },
  { clientName: ' ' },
  { pickupLocationName: '' },
  { warehouseName: ' ' },
  { licenseKey: '' },
  { sellerAddress: '' },
]
const urls: Record<string, string> = {
  delhivery: 'https://staging-express.delhivery.com',
  shiprocket: 'https://apiv2.shiprocket.in:8443',
  shipway: 'https://app.shipway.com/api',
  ekart: 'https://user:pw@app.ekartlogistics.in',
  shadowfax: 'https://dale.shadowfax.in',
  xpressbees: 'https://shipment.xpressbees.com.evil.io',
}
for (const [id, f] of Object.entries(factories)) {
  for (const t of [...tweaks, { baseUrl: urls[id] as string }, { baseUrl: `https://API.${id === 'ekart' ? 'ekartlogistics.in' : `${id}.com`}:443/x` }]) {
    const config = { ...base[id], ...t }
    const r = f.validateConfig(config)
    configCases.push({ provider: id, config, ok: r.ok, webhookSecret: r.ok ? (r.config.webhookSecret ?? null) : null })
  }
}

// ---- 2. parseWebhook ----
type Hook = { provider: string; label: string; secret: string | null; rawBody: string; headers: Record<string, string>; query: Record<string, string>; expected: unknown }
const hooks: Hook[] = []
const hmacHex = (b: string, k = SECRET) => createHmac('sha256', k).update(b).digest('hex')
const hmacB64 = (b: string, k = SECRET) => createHmac('sha256', k).update(b).digest('base64')

async function hook(provider: string, label: string, body: unknown, headers: Record<string, string>, query: Record<string, string> = {}, secret: string | null = SECRET) {
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body)
  const cfg = { ...base[provider], webhookSecret: secret ?? '' }
  const r = factories[provider].validateConfig(cfg)
  if (!r.ok) throw new Error(`fixture config invalid: ${provider}`)
  const p = factories[provider].create(r.config)
  let expected: unknown
  try {
    expected = { notices: await p.parseWebhook({ rawBody, headers, query }) }
  } catch (e) {
    expected = { error: (e as { kind?: string }).kind ?? 'other' }
  }
  hooks.push({ provider, label, secret, rawBody, headers, query, expected })
}

const tok = { 'x-webhook-token': SECRET }
const dScan = { Shipment: { AWB: '1234567890', Status: { Status: 'In Transit', StatusDateTime: '2026-12-01T10:00:00' }, StatusDateTime: '2026-12-01T10:00:00' } }
await hook('delhivery', 'wrapped scan', dScan, tok)
await hook('delhivery', 'authorization header', dScan, { authorization: SECRET })
await hook('delhivery', 'both headers, token wins', dScan, { 'x-webhook-token': 'wrong', authorization: SECRET })
await hook('delhivery', 'wrong token', dScan, { 'x-webhook-token': 'nope' })
await hook('delhivery', 'no token', dScan, {})
await hook('delhivery', 'no secret configured', dScan, tok, {}, null)
await hook('delhivery', 'flat scan, status object no stamp', { awb: 'A1', Status: { Status: 'Delivered' } }, tok)
await hook('delhivery', 'status string', { waybill: 'A2', Status: 'Pending' }, tok)
await hook('delhivery', 'StatusType only', { shipment: { waybill: 'A3', Status: { StatusType: 'UD' } } }, tok)
await hook('delhivery', 'numeric stamp', { AWB: 'A4', StatusDateTime: 1733040000 }, tok)
await hook('delhivery', 'null stamp falls to next', { AWB: 'A5', StatusDateTime: null, statusDateTime: '2026-01-01', Status: 'X' }, tok)
await hook('delhivery', 'array of scans, some unusable', [dScan, { AWB: '' }, null, 5, 'x', { Shipment: { AWB: 9 } }, { Shipment: 'str', waybill: 'A6' }], tok)
await hook('delhivery', 'numeric awb skipped', { AWB: 12345 }, tok)
await hook('delhivery', 'Shipment null uses shipment', { Shipment: null, shipment: { AWB: 'A7' } }, tok)
await hook('delhivery', 'status is a number', { AWB: 'A8', Status: 5 }, tok)
await hook('delhivery', 'status object with object status', { AWB: 'A9', Status: { Status: { a: 1 } } }, tok)
await hook('delhivery', 'status object with false status', { AWB: 'A10', Status: { Status: false } }, tok)
await hook('delhivery', 'not json', 'not json', tok)
await hook('delhivery', 'empty body', '', tok)
await hook('delhivery', 'json null', 'null', tok)
await hook('delhivery', 'empty array', '[]', tok)
const sr = { awb: '19041424751540', current_status: 'DELIVERED', current_timestamp: '2026-12-01 10:00:00' }
await hook('shiprocket', 'x-api-key', sr, { 'x-api-key': SECRET })
await hook('shiprocket', 'x-webhook-token', sr, tok)
await hook('shiprocket', 'authorization', sr, { authorization: SECRET })
await hook('shiprocket', 'api key wrong though token right', sr, { 'x-api-key': 'bad', ...tok })
await hook('shiprocket', 'token with spaces is not trimmed', sr, { 'x-api-key': ` ${SECRET}` })
await hook('shiprocket', 'awb_code + status + updated_at', { awb_code: 'S2', status: 'RTO', updated_at: 17 }, tok)
await hook('shiprocket', 'AWB, nothing else', { AWB: 'S3' }, tok)
await hook('shiprocket', 'array', [sr, { awb: 7 }, { awb: '' }, { awb: null, awb_code: 'S4', current_status: null, status: 'X' }], tok)
await hook('shiprocket', 'status object', { awb: 'S5', current_status: { a: 1 }, current_timestamp: [1, null, 2] }, tok)
await hook('shiprocket', 'float stamp', { awb: 'S6', current_timestamp: 1.5e21, current_status: 0.1 }, tok)
await hook('shiprocket', 'bad json', '{', tok)
await hook('shiprocket', 'no secret', sr, tok, {}, null)
const sw = { awbno: ' 1490110234 ', current_status: 'DEL', status_time: '2026-12-01 10:00' }
await hook('shipway', 'query token', sw, {}, { token: SECRET })
await hook('shipway', 'query token padded', sw, {}, { token: ` ${SECRET} ` })
await hook('shipway', 'header token', sw, tok)
await hook('shipway', 'query wins over header', sw, tok, { token: 'bad' })
await hook('shipway', 'empty query token, header ignored', sw, tok, { token: '' })
await hook('shipway', 'no token', sw, {})
await hook('shipway', 'scans_ fields', { awbno: 'W2', scans_current_status: 'RTO', scans_current_status_time: 5 }, {}, { token: SECRET })
await hook('shipway', 'numeric awb', { awbno: 1490110235 }, {}, { token: SECRET })
await hook('shipway', 'blank awb', [{ awbno: '  ' }, { awbno: null }, {}, sw], {}, { token: SECRET })
await hook('shipway', 'object awb', { awbno: { x: 1 } }, {}, { token: SECRET })
await hook('shipway', 'bad json', 'x', {}, { token: SECRET })
const ek = { id: 'EK1', status: 'delivered', ctime: 1733040000000 }
const ekRaw = JSON.stringify(ek)
const ekArr = JSON.stringify([ek, { id: 5 }, { id: '' }, { id: 'EK2' }])
await hook('ekart', 'hex signature', ekRaw, { 'x-ekart-signature': hmacHex(ekRaw) })
await hook('ekart', 'upper hex, SHA256= prefix', ekRaw, { 'x-hmac-sha256': `SHA256=${hmacHex(ekRaw).toUpperCase()}` })
await hook('ekart', 'base64 on x-signature', ekRaw, { 'x-signature': hmacB64(ekRaw) })
await hook('ekart', 'sha256: prefix with space', ekRaw, { 'x-ekart-webhook-signature': `sha256: ${hmacHex(ekRaw)}` })
await hook('ekart', 'first header blank, next used', ekRaw, { 'x-ekart-signature': '  ', 'x-signature': hmacHex(ekRaw) })
await hook('ekart', 'first header wrong', ekRaw, { 'x-ekart-signature': 'abc', 'x-signature': hmacHex(ekRaw) })
await hook('ekart', 'no signature', ekRaw, {})
await hook('ekart', 'array', ekArr, { 'x-signature': hmacHex(ekArr) })
await hook('ekart', 'signed non-json', 'zz', { 'x-signature': hmacHex('zz') })
const sf = { awb_number: 'SF1', event: 'delivered', event_timestamp: '2026-12-01T10:00:00Z' }
await hook('shadowfax', 'Token prefix', sf, { authorization: `Token ${SECRET}` })
await hook('shadowfax', 'lower token prefix, tab', sf, { authorization: `token\t${SECRET}` })
await hook('shadowfax', 'bare key', sf, { authorization: SECRET })
await hook('shadowfax', 'Tokenkey glued', sf, { authorization: `Token${SECRET}` })
await hook('shadowfax', 'wrong', sf, { authorization: 'Token nope' })
await hook('shadowfax', 'status instead of event', { awb_number: 'SF2', status: 'rto' }, { authorization: SECRET })
await hook('shadowfax', 'array with junk', [sf, { awb_number: 3 }, true, { awb_number: 'SF3', event: null, status: 0 }], { authorization: SECRET })
const xb = { awb_number: 'XB1', status_code: 'DL', event_time: '2026-12-01 10:00' }
const xbRaw = JSON.stringify(xb)
await hook('xpressbees', 'base64 hmac', xbRaw, { 'x-hmac-sha256': hmacB64(xbRaw) })
await hook('xpressbees', 'hex on second header', xbRaw, { 'x-xpressbees-signature': hmacHex(xbRaw) })
await hook('xpressbees', 'wrong signature, right token: refused', xbRaw, { 'x-hmac-sha256': 'bad', 'x-webhook-token': SECRET })
await hook('xpressbees', 'token only', xbRaw, { 'x-webhook-token': SECRET })
await hook('xpressbees', 'secret header padded', xbRaw, { 'x-webhook-secret': `  ${SECRET} ` })
await hook('xpressbees', 'nothing', xbRaw, {})
await hook('xpressbees', 'awb + status + updated_at', { awb: 'XB2', status: 4, updated_at: '2026' }, { 'x-webhook-token': SECRET })

// ---- 3. parseShippingSettings ----
const settingsCases: { raw: unknown; enabled: string[] }[] = []
const policy = {
  originPincode: '131001',
  cutoff: '14:00',
  timeZone: 'Asia/Kolkata',
  workingDays: [1, 2, 3, 4, 5, 6],
  deliveryDays: [1, 2, 3, 4, 5, 6, 7],
  holidays: ['2026-12-25', '01-26'],
  defaultMinTransitDays: 2,
  defaultMaxTransitDays: 6,
  codAllowed: true,
  insuranceThresholdPaise: 500000,
  insureByDefault: false,
  sendToPanelOnFailure: false,
  lowWalletBalancePaise: 50000,
  warehouse: { name: 'W', line1: 'L', line2: '', city: 'C', state: 'HR', phone: '9' },
}
const box = { id: 'b1', name: 'Small', kind: 'box', lengthCm: 20.5, widthCm: 15, heightCm: 5, weightGrams: 200, isDefault: true, costPaise: null }
const okBase = { enabled: ['delhivery', 'shipway'], providers: { delhivery: { apiToken: 'x' } } }
const variants: unknown[] = [
  null,
  'x',
  {},
  okBase,
  { ...okBase, inactive: ['shipway'] },
  { ...okBase, inactive: null },
  { ...okBase, enabled: ['delhivery', ''] },
  { ...okBase, enabled: null },
  { ...okBase, providers: { delhivery: { apiToken: 5 } } },
  { ...okBase, providers: null },
  { ...okBase, policy },
  { ...okBase, policy: { ...policy, originPincode: '012345' } },
  { ...okBase, policy: { ...policy, cutoff: '2pm' } },
  { ...okBase, policy: { ...policy, cutoff: '123:00' } },
  { ...okBase, policy: { ...policy, workingDays: [] } },
  { ...okBase, policy: { ...policy, deliveryDays: [] } },
  { ...okBase, policy: { ...policy, workingDays: [0] } },
  { ...okBase, policy: { ...policy, defaultMaxTransitDays: 31 } },
  { ...okBase, policy: { ...policy, defaultMinTransitDays: 2.5 } },
  { ...okBase, policy: { ...policy, insuranceThresholdPaise: -1 } },
  { ...okBase, policy: { ...policy, warehouse: { name: 1 } } },
  { ...okBase, policy: { ...policy, extra: 'ignored' } },
  { ...okBase, policy: null },
  { ...okBase, courierRule: { mode: 'fastest' } },
  { ...okBase, courierRule: { mode: 'preferred', providerId: 'delhivery' } },
  { ...okBase, courierRule: { mode: 'preferred' } },
  { ...okBase, courierRule: { mode: 'per_zone', zones: [{ stateCodes: [' hr ', 'DL'], providerId: 'shipway' }], fallback: 'fastest' } },
  { ...okBase, courierRule: { mode: 'per_zone', zones: [{ stateCodes: [], providerId: 'shipway' }] } },
  { ...okBase, courierRule: { mode: 'per_zone', zones: [{ stateCodes: ['HRY'], providerId: 'shipway' }] } },
  { ...okBase, courierRule: { mode: 'per_zone' } },
  { ...okBase, courierRule: { mode: 'nope' } },
  { ...okBase, boxPresets: [box] },
  { ...okBase, boxPresets: [{ ...box, kind: undefined, costPaise: 1200 }] },
  { ...okBase, boxPresets: [{ ...box, name: '' }] },
  { ...okBase, boxPresets: [{ ...box, weightGrams: 0.5 }] },
  { ...okBase, boxPresets: [{ ...box, lengthCm: 201 }] },
  { ...okBase, boxPresets: [{ ...box, kind: 'tube' }] },
  { ...okBase, routing: { maxParcels: 3 } },
  { ...okBase, routing: { maxParcels: 6 } },
  { ...okBase, routing: {} },
]
for (const raw of variants) settingsCases.push({ raw: JSON.parse(JSON.stringify(raw ?? null)), enabled: parseShippingSettings(raw).enabled })

writeFileSync(new URL('./courier-cases.json', import.meta.url), `${JSON.stringify({ configs: configCases, hooks, settings: settingsCases }, null, 1)}\n`)
console.log(`${configCases.length} configs, ${hooks.length} hooks, ${settingsCases.length} settings`)
