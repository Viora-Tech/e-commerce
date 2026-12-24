/**
 * Writes the Delivery options engine parity cases for `src/actions/delivery/` (the `cargo test
 * delivery` case file): seeded random stores (options of every setting, product route rules with
 * defaults, forced routes, alternatives and rule prices, route settings with cost cards and
 * insurance rates, Protect cards, both layouts), courier answers faked the way the TS tests
 * build them (`delivery-options-fixtures.ts` shapes: direct couriers, aggregators, failed and
 * not serviceable apps, missing prices and transit days), zone rates, store calendars and split
 * carts, each through the TS engine (`resolveParcelDeliveries` and `shownPrices`).
 * Pure: no database, nothing sent anywhere.
 *   bun apps/storefront-rs/tools/actions_parity/gen_delivery.ts [count] [out.json]
 */
import { writeFileSync } from 'node:fs'
import { shownPrices } from '../../../../packages/core/src/shipping/delivery-options/checkout'
import {
  type DeliveryConfig,
  DeliveryOptionInputSchema,
  RouteRuleInputSchema,
} from '../../../../packages/core/src/shipping/delivery-options/config'
import { resolveParcelDeliveries } from '../../../../packages/core/src/shipping/delivery-options/parcels'
import type { ProviderAnswer, QuotedService } from '../../../../packages/core/src/shipping/delivery-options/routes'
import type { CartItemFacts } from '../../../../packages/core/src/shipping/delivery-options/rules'

let seed = Number(process.env.SEED ?? 20261224)
function rand(): number {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const pick = <T>(a: readonly T[]): T => a[Math.floor(rand() * a.length)] as T
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1))
const maybe = (p = 0.5) => rand() < p
const some = <T>(a: readonly T[], p = 0.4) => a.filter(() => maybe(p))
const orNull = <T>(v: T, p = 0.2): T | null => (maybe(p) ? null : v)

const PRODUCTS = ['p1', 'p2', 'p3', 'p4']
const COLLECTIONS = ['c1', 'c2']
const TAGS = ['Glass', 'mouse', 'Fragile']
const TYPES = ['Mouse', 'Glasspads', 'Keyboard', 'Headset', 'Gift', null]
const CATEGORIES = ['el-7-9-11', 'el-7-8', 'aa-8', 'hb-1-2', 'zz', null]
const CARRIER_KEYS = ['delhivery', 'bluedart', 'dtdc', 'amazon', 'ekart', 'speedy-courier', 'any']
const CHANNELS = ['any', 'direct', 'aggregator', 'shiprocket', 'rapidshyp', 'delhivery', 'shipway']

function svc(o: Partial<QuotedService> & Pick<QuotedService, 'serviceId' | 'serviceLabel'>): QuotedService {
  const price = maybe(0.85) ? pick([4500, 6000, 6000, 8000, 9900, 10200, 12800, 5500, 21000, 7350]) : null
  const min = orNull(pick([1, 2, 3, 4, 5, 0, 2.5]), 0.15)
  return {
    carrier: null,
    pricePaise: price,
    codPricePaise: price !== null && maybe(0.7) ? price + pick([0, 2500, 3000, 4100]) : null,
    insurancePaise: price !== null && maybe(0.15) ? pick([1500, 2360, 0]) : null,
    minTransitDays: min,
    maxTransitDays: min === null ? null : maybe(0.1) ? min - 1 : min + int(0, 3),
    codAvailable: pick([true, true, true, false, null]),
    ...o,
  }
}

function answer(): ProviderAnswer {
  const kind = pick(['delhivery', 'shiprocket', 'rapidshyp', 'shipway', 'bluedart', 'speedy'] as const)
  const services: QuotedService[] =
    kind === 'delhivery'
      ? [svc({ serviceId: 'S', serviceLabel: 'Surface' }), svc({ serviceId: 'E', serviceLabel: 'Express' })]
      : kind === 'bluedart'
        ? [svc({ serviceId: 'A', serviceLabel: 'Apex' }), svc({ serviceId: 'G', serviceLabel: 'Ground' })]
        : kind === 'speedy'
          ? [svc({ serviceId: 'x1', serviceLabel: pick(['Speedy 2 kg Express', 'Next day', 'Premium Air', 'Standard']) })]
          : some(
              [
                ['10', 'Delhivery Surface'],
                ['11', 'Delhivery Express 0.5 kg'],
                ['20', 'Bluedart Air'],
                ['21', 'Blue Dart Surface 2kg'],
                ['30', 'DTDC Surface'],
                ['40', 'Amazon Shipping'],
                ['41', 'Ekart Logistics'],
                ['50', 'Ecom Express Surface'],
                ['60', 'Shadowfax Priority'],
              ],
              0.5,
            ).map(([id, label]) => svc({ serviceId: id as string, serviceLabel: label as string, carrier: maybe(0.9) ? (label as string) : null }))
  const labels = { delhivery: 'Delhivery', shiprocket: 'Shiprocket', rapidshyp: 'RapidShyp', shipway: 'Shipway', bluedart: 'Blue Dart', speedy: 'Speedy Courier' }
  const failed = maybe(0.08)
  return {
    providerId: kind === 'speedy' ? 'speedy' : kind,
    providerLabel: labels[kind],
    status: failed ? 'failed' : 'ok',
    source: pick(['live', 'cache'] as const),
    ms: orNull(int(50, 3000)),
    error: failed ? 'timeout' : null,
    serviceable: failed ? null : pick([true, true, true, true, false, null]),
    ...(maybe(0.05) ? { notServed: 'embargo' as const } : {}),
    services: failed ? [] : services,
  }
}

function selector() {
  return {
    carrier: pick(CARRIER_KEYS),
    channel: pick(CHANNELS),
    speed: pick(['any', 'standard', 'express']),
    ...(maybe(0.1) ? { serviceId: pick(['S', 'E', '20', '10', 'A']) } : {}),
  }
}

function option(i: number) {
  const input = {
    name: pick(['Standard', 'Express', 'Fast', 'Free delivery']),
    ...(maybe(0.3) ? { description: pick(['Arrives soon', null]) } : {}),
    speed: pick(['standard', 'standard', 'express']),
    routes: pick([
      { mode: 'any' },
      { mode: 'any' },
      { mode: 'allow', selectors: [selector(), selector()].slice(0, int(1, 2)) },
      { mode: 'exclude', selectors: [selector()] },
    ]),
    strategy: pick(['cheapest', 'fastest']),
    ...(maybe(0.2) ? { preferDirectWithinPaise: pick([0, 1000, 5000]) } : {}),
    ...(maybe(0.25) ? { preferCarrier: pick(['delhivery', 'bluedart', 'amazon']) } : {}),
    price: {
      source: pick(['route', 'route', 'zone', 'free']),
      markupPaise: pick([0, 0, 1000, 2500]),
      markupPercent: pick([0, 0, 10, 12.5]),
      ...(maybe(0.3) ? { freeAbovePaise: pick([50_000, 100_000, 300_000]) } : {}),
      ...(maybe(0.15) ? { minPaise: pick([4900, 9900]) } : {}),
      ...(maybe(0.15) ? { maxPaise: pick([9900, 14900]) } : {}),
      rounding: pick(['nine', 'fifty', 'ten', 'off']),
    },
    insurance: { default: pick(['on', 'off']), ...(maybe(0.3) ? { onlyAbovePaise: pick([100_000, 500_000]) } : {}) },
    eta: {
      source: pick(['route', 'route', 'fixed']),
      ...(maybe(0.5) ? { fixedMinDays: int(1, 3), fixedMaxDays: int(3, 7) } : {}),
      bufferDays: pick([0, 0, 1]),
      processingDays: pick([0, 0, 1, 2]),
      ...(maybe(0.2) ? { maxDays: pick([2, 4, 6]) } : {}),
    },
    cod: { mode: pick(['allowed', 'allowed', 'prepaid_only']), fee: pick(['included', 'separate']) },
    couriers: {
      show: pick(['one', 'one', 'list']),
      max: pick([null, null, 1, 2, 3, 5]),
      roundTo9: maybe(0.7),
      hideSlowerDearer: maybe(0.7),
      showNames: maybe(0.85),
      ...(maybe(0.2)
        ? { allow: some(['delhivery:standard', 'delhivery:express', 'bluedart:express', 'bluedart:standard', 'dtdc:standard', 'amazon:standard', 'amazon:express'], 0.6) }
        : {}),
      extra: pick(['difference', 'difference', 'full', 'none', 'own']),
    },
    enabled: maybe(0.9),
  }
  return { ...DeliveryOptionInputSchema.parse(input), id: `o${i}`, position: pick([0, 1, 2, i]) }
}

function rule(i: number, optionIds: string[]) {
  const kind = pick(['products', 'products', 'collections', 'tags', 'types', 'all'] as const)
  const values =
    kind === 'all' ? [] : kind === 'products' ? some(PRODUCTS, 0.5) : kind === 'collections' ? some(COLLECTIONS, 0.6) : kind === 'tags' ? some(TAGS, 0.6) : some(['mouse', 'GLASSPADS', 'keyboard'], 0.6)
  const variants = kind === 'products' && maybe(0.3) && values[0] ? { [values[0]]: [`${values[0]}-v1`] } : undefined
  const mode = pick(['option', 'option', 'free', 'fixed'])
  const input = {
    name: `Rule ${i}`,
    target: { kind, values, ...(variants ? { variants } : {}) },
    optionIds: maybe(0.7) || optionIds.length === 0 ? 'all' : some(optionIds, 0.6).concat(optionIds.slice(0, 1)),
    routes: [selector(), selector(), { carrier: 'any' }].slice(0, int(1, 3)),
    ...(maybe(0.4) ? { defaultRoute: selector() } : {}),
    forceRoute: maybe(0.3),
    alternatives: maybe(0.3) ? [selector(), selector()].slice(0, int(1, 2)) : [],
    insurance: pick(['follow_option', 'follow_option', 'required']),
    ...(maybe(0.8)
      ? {
          price: {
            mode,
            ...(mode === 'fixed' ? { fixedPaise: pick([0, 4900, 9900]) } : {}),
            ...(maybe(0.25) ? { freeAbovePaise: pick([100_000, 200_000]) } : {}),
            ...(mode === 'fixed' && maybe(0.4) ? { courierPaise: { [pick(['delhivery', 'bluedart', 'amazon'])]: pick([7900, 13900]) } } : {}),
            ...(maybe(0.2) ? { packingPaise: pick([0, 2000, 3500]) } : {}),
          },
        }
      : {}),
    enabled: maybe(0.9),
  }
  const parsed = RouteRuleInputSchema.safeParse(input)
  return parsed.success ? { ...parsed.data, id: `r${i}`, position: int(0, 4) } : null
}

function item(): CartItemFacts {
  const productId = pick(PRODUCTS)
  return {
    productId,
    ...(maybe(0.8) ? { variantId: `${productId}-v${int(1, 2)}` } : {}),
    collectionIds: some(COLLECTIONS),
    tags: some(TAGS),
    productType: pick(TYPES),
    ...(maybe(0.7) ? { categoryId: pick(CATEGORIES) } : {}),
  }
}

function zoneRate(i: number) {
  const list = pick([4900, 9900, 0, 7500])
  return {
    rateId: `rate${i}`,
    name: `Rate ${i}`,
    zoneId: 'z1',
    zoneName: 'India',
    listPricePaise: list,
    pricePaise: maybe(0.2) ? 0 : list,
    codSurchargePaise: orNull(3000),
    minTransitDays: orNull(3),
    maxTransitDays: orNull(6),
  }
}

function caseOf() {
  const options = Array.from({ length: int(1, 3) }, (_, i) => option(i))
  const rules = Array.from({ length: int(0, 4) }, (_, i) => rule(i, options.map((o) => o.id))).filter((r) => r !== null)
  const settingKeys = ['delhivery:S', 'shiprocket:20', 'carrier:delhivery|channel:any', 'carrier:bluedart|channel:shiprocket', 'carrier:dtdc|channel:aggregator', 'carrier:speedy-courier|channel:direct', 'rapidshyp:40']
  const config: DeliveryConfig = {
    ...(maybe(0.7) ? { layout: pick(['fixed', 'list'] as const) } : {}),
    options,
    rules: rules as DeliveryConfig['rules'],
    routeSettings: some(settingKeys, 0.3).map((key) => ({
      key,
      ...(maybe(0.4) ? { insures: maybe() } : {}),
      ...(maybe(0.3) ? { insurancePercent: pick([0.5, 1, 0]) } : {}),
      ...(maybe(0.2) ? { insuranceMinPaise: pick([2500, 5000]) } : {}),
      ...(maybe(0.3) ? { costCard: { firstHalfKgPaise: 4000, extraHalfKgPaise: pick([0, 2000]), codFeePaise: pick([0, 3500]) } } : {}),
      enabled: maybe(0.85),
      ...(maybe(0.2) ? { showName: maybe() } : {}),
    })),
    ...(maybe(0.4)
      ? { protect: { ratesBps: maybe() ? { computers: 30, multi: 50 } : {}, typeOverrides: maybe() ? [{ productType: 'gift', category: 'toys' as const }] : [], couriers: {} } }
      : {}),
    version: 'v1',
  }
  const zoneKind = pick(['not_configured', 'no_rates', 'rates', 'rates'] as const)
  const zone = zoneKind === 'rates' ? { kind: zoneKind, options: Array.from({ length: int(1, 3) }, (_, i) => zoneRate(i)) } : { kind: zoneKind }
  const policy = {
    cutoff: pick(['18:00', '18:00', '00:00', '9:30', '23:59', 'noon']),
    timeZone: pick(['Asia/Kolkata', 'Asia/Kolkata', 'America/New_York', 'Not/AZone', 'UTC']),
    workingDays: pick([[1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6, 7], [1, 2, 3, 4, 5], [], [8, 1.5]]),
    ...(maybe(0.5) ? { deliveryDays: pick([[1, 2, 3, 4, 5, 6, 7], [1, 2, 3, 4, 5, 6], []]) } : {}),
    holidays: some(['2026-12-25', '01-26', '2026-12-31', '12-28', 'junk', '2026-02-31'], 0.3),
    defaultMinTransitDays: pick([3, 4]),
    defaultMaxTransitDays: pick([6, 7]),
    codAllowed: maybe(0.85),
    ...(maybe(0.2) ? { couriersOff: some(['delhivery', 'shiprocket', 'bluedart'], 0.5) } : {}),
  }
  const now = new Date(Date.UTC(2026, 11, int(20, 31), int(0, 23), pick([0, 29, 30, 59])))
  const parcels = Array.from({ length: pick([1, 1, 1, 2, 3]) }, () => {
    const items = Array.from({ length: int(1, 3) }, item)
    const answers = Array.from({ length: pick([0, 1, 2, 2, 3]) }, answer)
    return { cart: { valuePaise: pick([49_900, 129_900, 450_000, 1_000]), weightGrams: pick([200, 501, 1200, 3000]), items }, answers }
  })
  const orderValuePaise = parcels.reduce((s, p) => s + p.cart.valuePaise, 0)
  const insure = pick([undefined, undefined, true, false])
  const declineInsurance = pick([undefined, undefined, true])
  const base = { config, zone, policy, now, ...(insure !== undefined ? { insure } : {}), ...(declineInsurance ? { declineInsurance } : {}) }
  // biome-ignore lint/suspicious/noExplicitAny: generated inputs
  const result = resolveParcelDeliveries(base as any, parcels, orderValuePaise)
  return { base: { ...base, now: now.toISOString() }, parcels, orderValuePaise, result, shown: shownPrices(result) }
}

const count = Number(process.argv[2] ?? 3000)
const out = process.argv[3] ?? new URL('./delivery-cases.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const cases = Array.from({ length: count }, caseOf)
const tally = cases.reduce(
  (t, c) => ({ options: t.options + c.result.options.length, shown: t.shown + Object.keys(c.shown).length }),
  { options: 0, shown: 0 },
)
writeFileSync(out, JSON.stringify(cases))
console.log(`wrote ${count} cases (${tally.options} cards, ${tally.shown} shown prices) to ${out}`)
