import type {
  CredentialCheck,
  RateOption,
  RateQuery,
  RateQuote,
  Serviceability,
  ServiceabilityQuery,
  ShippingProvider,
} from '@commerce/shipping'
import { describe, expect, it } from 'vitest'
import {
  type CourierRateRow,
  chooseCourier,
  compareCourierRates,
  datedCourierRows,
  lostServiceList,
  quoteInTurns,
  rateOptionLabel,
} from './courier-rates'
import { type BookingContext, bookingPlan } from './delivery-options/booking'

const query: RateQuery = {
  originPincode: '131028',
  destinationPincode: '560001',
  weightGrams: 500,
  declaredValuePaise: 199900,
  paymentMode: 'prepaid',
}

/** A minimal ShippingProvider for these pure-function tests. */
function fakeProvider(
  id: string,
  label: string,
  opts: {
    quote?: RateQuote | null | (() => Promise<RateQuote | null>)
    serviceability?: Partial<Serviceability>
  } = {},
): ShippingProvider {
  return {
    id,
    label,
    async quoteRate(): Promise<RateQuote | null> {
      if (typeof opts.quote === 'function') return opts.quote()
      return opts.quote ?? null
    },
    async checkServiceability(_q: ServiceabilityQuery): Promise<Serviceability> {
      return {
        provider: id,
        serviceable: true,
        codAvailable: false,
        prepaidAvailable: true,
        minTransitDays: null,
        maxTransitDays: null,
        reason: null,
        ...opts.serviceability,
      }
    },
    async createShipment() {
      throw new Error('not used in these tests')
    },
    async track() {
      throw new Error('not used in these tests')
    },
    async cancel() {},
    async verifyCredentials(): Promise<CredentialCheck> {
      return { ok: true, message: 'ok' }
    },
  }
}

describe("the merchant's own account inside an aggregator", () => {
  const option = (serviceId: string, serviceLabel: string, pricePaise: number): RateOption => ({
    serviceId,
    serviceLabel,
    carrier: null,
    pricePaise,
    minTransitDays: 3,
    maxTransitDays: 4,
    codAvailable: true,
    charges: [],
    chargeableWeightGrams: 500,
  })
  const shipway = (
    ownAccounts: NonNullable<ShippingProvider['ownAccounts']>,
  ): ShippingProvider => ({
    ...fakeProvider('shipway', 'Shipway'),
    quoteOptions: async () => [{ ...option('1', 'Shadowfax', 9000), carrier: 'Shadowfax' }],
    ownAccounts,
  })
  const own = async () => [
    { serviceId: '321568', title: 'Waimers Delhivery Surface', courierName: 'Delhivery' },
    { serviceId: '321569', title: 'Waimers Delhivery Express', courierName: 'Delhivery' },
  ]
  const delhivery: ShippingProvider = {
    ...fakeProvider('delhivery', 'Delhivery'),
    quoteOptions: async () => [option('S', 'Surface', 5900), option('E', 'Express', 7900)],
  }

  it('is priced from the direct courier app, and never badged over it', async () => {
    const rows = await compareCourierRates([shipway(own), delhivery], query)
    const mine = rows.filter((r) => r.ownAccount)
    expect(mine.map((r) => [r.optionKey, r.providerLabel, r.pricePaise, r.badges])).toEqual([
      ['shipway:321568', 'Waimers Delhivery Surface (Shipway)', 5900, []],
      ['shipway:321569', 'Waimers Delhivery Express (Shipway)', 7900, []],
    ])
    expect(rows.find((r) => r.badges.includes('cheapest'))?.optionKey).toBe('delhivery:S')
  })

  it('has no price without the direct app, and takes its refusal of the PIN code', async () => {
    const alone = await compareCourierRates([shipway(own)], query)
    expect(alone.filter((r) => r.ownAccount).map((r) => r.pricePaise)).toEqual([null, null])
    const refuses = fakeProvider('delhivery', 'Delhivery', {
      serviceability: { serviceable: false, reason: 'No service' },
    })
    const rows = await compareCourierRates([shipway(own), refuses], query)
    expect(rows.filter((r) => r.ownAccount).map((r) => r.problem)).toEqual([
      'not_serviceable',
      'not_serviceable',
    ])
  })

  it('is left out when the aggregator does not answer', async () => {
    const down = async () => {
      throw new Error('timeout')
    }
    const rows = await compareCourierRates([shipway(down), delhivery], query)
    expect(rows.map((r) => r.providerId)).toEqual(['shipway', 'delhivery', 'delhivery'])
  })
})

describe('compareCourierRates', () => {
  it('ranks a quoting courier by price and a serviceability-only courier by transit time', async () => {
    const shiprocket = fakeProvider('shiprocket', 'Shiprocket', {
      quote: { pricePaise: 6000, minTransitDays: 3, maxTransitDays: 3 },
    })
    const delhivery = fakeProvider('delhivery', 'Delhivery', {
      serviceability: { minTransitDays: 2, maxTransitDays: 2, codAvailable: true },
    })
    const rows = await compareCourierRates([shiprocket, delhivery], query)
    const sr = rows.find((r) => r.providerId === 'shiprocket')
    const dl = rows.find((r) => r.providerId === 'delhivery')
    expect(sr).toMatchObject({
      pricePaise: 6000,
      minTransitDays: 3,
      badges: ['cheapest', 'recommended'],
    })
    expect(dl).toMatchObject({
      pricePaise: null,
      minTransitDays: 2,
      codAvailable: true,
      badges: ['fastest'],
    })
  })

  it('a courier that throws still gets a row instead of blanking the table', async () => {
    const ok = fakeProvider('shiprocket', 'Shiprocket', {
      quote: { pricePaise: 6000, minTransitDays: 3, maxTransitDays: 3 },
    })
    const brokenBase = fakeProvider('delhivery', 'Delhivery')
    const broken: ShippingProvider = {
      id: brokenBase.id,
      label: brokenBase.label,
      async checkServiceability() {
        throw new Error('boom')
      },
      createShipment: brokenBase.createShipment,
      track: brokenBase.track,
      cancel: brokenBase.cancel,
      verifyCredentials: brokenBase.verifyCredentials,
    }
    const rows = await compareCourierRates([ok, broken], query)
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.providerId === 'delhivery')).toMatchObject({
      pricePaise: null,
      minTransitDays: null,
      badges: [],
    })
  })

  it('an unserviceable route gets nulls, not a fabricated quote', async () => {
    const p = fakeProvider('delhivery', 'Delhivery', { serviceability: { serviceable: false } })
    const rows = await compareCourierRates([p], query)
    expect(rows[0]).toMatchObject({ pricePaise: null, minTransitDays: null, badges: [] })
  })

  it('recommends the fastest when nobody quotes a price', async () => {
    const a = fakeProvider('a', 'A', { serviceability: { minTransitDays: 4, maxTransitDays: 4 } })
    const b = fakeProvider('b', 'B', { serviceability: { minTransitDays: 2, maxTransitDays: 2 } })
    const rows = await compareCourierRates([a, b], query)
    expect(rows.find((r) => r.providerId === 'b')?.badges).toContain('recommended')
  })
})

describe('compareCourierRates problems', () => {
  it('marks a courier that never answered as unreachable, with the app wording', async () => {
    const base = fakeProvider('rapidshyp', 'RapidShyp')
    const down: ShippingProvider = {
      ...base,
      async quoteRate() {
        throw new Error('socket hang up')
      },
      async checkServiceability() {
        throw new Error('socket hang up')
      },
    }
    const [row] = await compareCourierRates([down], query)
    expect(row).toMatchObject({ problem: 'unreachable', problemDetail: 'socket hang up' })
    expect(row?.badges).toEqual([])
  })

  it('a PIN code the courier does not reach is a problem row with its reason', async () => {
    const p = fakeProvider('delhivery', 'Delhivery', {
      quote: { pricePaise: 4000, minTransitDays: 2, maxTransitDays: 3 },
      serviceability: { serviceable: false, reason: 'Pincode not serviceable' },
    })
    const [row] = await compareCourierRates([p], query)
    expect(row).toMatchObject({
      problem: 'not_serviceable',
      problemDetail: 'Pincode not serviceable',
      pricePaise: null,
      badges: [],
    })
  })

  it('a COD parcel never recommends a courier without COD there, even if cheapest', async () => {
    const cheapNoCod = fakeProvider('a', 'A', {
      quote: { pricePaise: 3000, minTransitDays: 2, maxTransitDays: 2 },
      serviceability: { codAvailable: false },
    })
    const dearCod = fakeProvider('b', 'B', {
      quote: { pricePaise: 5000, minTransitDays: 4, maxTransitDays: 5 },
      serviceability: { codAvailable: true },
    })
    const rows = await compareCourierRates([cheapNoCod, dearCod], {
      ...query,
      paymentMode: 'cod',
    })
    expect(rows.find((r) => r.providerId === 'a')).toMatchObject({ problem: 'no_cod', badges: [] })
    expect(rows.find((r) => r.providerId === 'b')?.badges).toEqual([
      'cheapest',
      'fastest',
      'recommended',
    ])
  })

  it('the same courier without COD is fine for a prepaid parcel', async () => {
    const p = fakeProvider('a', 'A', {
      quote: { pricePaise: 3000, minTransitDays: 2, maxTransitDays: 2 },
      serviceability: { codAvailable: false },
    })
    const [row] = await compareCourierRates([p], query)
    expect(row).toMatchObject({ problem: null, codAvailable: false })
    expect(row?.badges).toContain('recommended')
  })

  it('a courier with no rate call still gets a bookable row, priced on booking', async () => {
    const base = fakeProvider('delhivery', 'Delhivery', {
      serviceability: { minTransitDays: 3, maxTransitDays: 4, codAvailable: true },
    })
    const { quoteRate: _unused, ...noRates } = base
    const [row] = await compareCourierRates([noRates], query)
    expect(row).toMatchObject({ pricePaise: null, problem: null, minTransitDays: 3 })
    expect(row?.badges).toContain('recommended')
  })

  it('recommends the only courier that can take the parcel when nobody quotes or times', async () => {
    const a = fakeProvider('a', 'A', { serviceability: { serviceable: false } })
    const b = fakeProvider('b', 'B')
    const rows = await compareCourierRates([a, b], query)
    expect(rows.find((r) => r.providerId === 'b')?.badges).toEqual(['recommended'])
  })
})

describe('datedCourierRows', () => {
  const policy = {
    cutoff: '14:00',
    timeZone: 'Asia/Kolkata',
    workingDays: [1, 2, 3, 4, 5, 6],
    deliveryDays: [1, 2, 3, 4, 5, 6, 7],
    holidays: [],
    defaultMinTransitDays: 3,
    defaultMaxTransitDays: 6,
  }
  // Tuesday 13 Oct 2026, 10:00 IST: dispatches today.
  const now = new Date('2026-10-13T04:30:00Z')
  const row = (over: Partial<CourierRateRow>): CourierRateRow => ({
    optionKey: 'x',
    providerId: 'x',
    providerName: 'X',
    providerLabel: 'X',
    serviceId: null,
    charges: [],
    chargeableWeightGrams: null,
    pricePaise: null,
    minTransitDays: null,
    maxTransitDays: null,
    codAvailable: null,
    problem: null,
    problemDetail: null,
    deliveryBy: null,
    etaFromSettings: false,
    badges: [],
    ...over,
  })

  it('dates a courier from its own transit days', () => {
    const [r] = datedCourierRows([row({ minTransitDays: 2, maxTransitDays: 3 })], policy, now)
    expect(r).toMatchObject({ deliveryBy: '2026-10-16', etaFromSettings: false })
  })

  it("falls back to the store's usual transit days and says so", () => {
    const [r] = datedCourierRows([row({})], policy, now)
    expect(r).toMatchObject({ deliveryBy: '2026-10-19', etaFromSettings: true })
  })

  it('leaves a courier that cannot take the parcel undated', () => {
    const [r] = datedCourierRows([row({ problem: 'not_serviceable' })], policy, now)
    expect(r?.deliveryBy).toBeNull()
  })
})

describe('chooseCourier', () => {
  const shiprocket = fakeProvider('shiprocket', 'Shiprocket')
  const delhivery = fakeProvider('delhivery', 'Delhivery')
  const providers = [delhivery, shiprocket]
  const unbadged = {
    serviceId: null,
    charges: [] as CourierRateRow['charges'],
    chargeableWeightGrams: null,
    problem: null,
    problemDetail: null,
    deliveryBy: null,
    etaFromSettings: false,
  } as const
  const rows: CourierRateRow[] = [
    {
      ...unbadged,
      optionKey: 'delhivery',
      providerId: 'delhivery',
      providerName: 'Delhivery',
      providerLabel: 'Delhivery',
      pricePaise: null,
      minTransitDays: 2,
      maxTransitDays: 2,
      codAvailable: true,
      badges: ['fastest'],
    },
    {
      ...unbadged,
      optionKey: 'shiprocket',
      providerId: 'shiprocket',
      providerName: 'Shiprocket',
      providerLabel: 'Shiprocket',
      pricePaise: 6000,
      minTransitDays: 3,
      maxTransitDays: 3,
      codAvailable: null,
      badges: ['cheapest', 'recommended'],
    },
  ]

  it('cheapest picks the cheapest-badged row', () => {
    expect(chooseCourier(rows, providers, { mode: 'cheapest' })?.id).toBe('shiprocket')
  })

  it('fastest picks the fastest-badged row', () => {
    expect(chooseCourier(rows, providers, { mode: 'fastest' })?.id).toBe('delhivery')
  })

  it('preferred picks that courier even if not cheapest', () => {
    expect(chooseCourier(rows, providers, { mode: 'preferred', providerId: 'delhivery' })?.id).toBe(
      'delhivery',
    )
  })

  it('preferred falls back to the first connected courier when not connected', () => {
    expect(chooseCourier(rows, providers, { mode: 'preferred', providerId: 'ghost' })?.id).toBe(
      'delhivery',
    )
  })

  it('per_zone matches the destination state', () => {
    const rule = {
      mode: 'per_zone' as const,
      zones: [{ stateCodes: ['KA'], providerId: 'shiprocket' }],
      fallback: 'cheapest' as const,
    }
    expect(chooseCourier(rows, providers, rule, { stateCode: 'KA' })?.id).toBe('shiprocket')
    expect(chooseCourier(rows, providers, rule, { stateCode: 'HR' })?.id).toBe('shiprocket')
  })

  it('empty rows falls back to the first connected courier', () => {
    expect(chooseCourier([], providers, { mode: 'cheapest' })?.id).toBe('delhivery')
  })

  it('no connected couriers returns null', () => {
    expect(chooseCourier([], [], { mode: 'cheapest' })).toBeNull()
  })
})

describe('compareCourierRates with per-service options', () => {
  const option = (over: Partial<RateOption>): RateOption => ({
    serviceId: 'S',
    serviceLabel: 'Surface',
    carrier: null,
    pricePaise: 9000,
    minTransitDays: 4,
    maxTransitDays: 4,
    codAvailable: null,
    charges: [],
    chargeableWeightGrams: null,
    ...over,
  })
  const withOptions = (
    id: string,
    label: string,
    options: RateOption[] | Error,
    serviceability: Partial<Serviceability> = {},
  ): ShippingProvider => ({
    ...fakeProvider(id, label, {
      quote: { pricePaise: 1, minTransitDays: 1, maxTransitDays: 1 },
      serviceability,
    }),
    async quoteOptions() {
      if (options instanceof Error) throw options
      return options
    },
  })

  it('names direct services after the courier and aggregator ones after the carrier', () => {
    expect(rateOptionLabel('Delhivery', option({ serviceLabel: 'Express' }))).toBe(
      'Delhivery Express',
    )
    expect(
      rateOptionLabel('Shiprocket', option({ serviceLabel: 'Bluedart Air', carrier: 'Bluedart' })),
    ).toBe('Bluedart Air (Shiprocket)')
  })

  it('lists every service as its own bookable row with its charges', async () => {
    const delhivery = withOptions('delhivery', 'Delhivery', [
      option({ charges: [{ kind: 'freight', pricePaise: 7000 }] }),
      option({ serviceId: 'E', serviceLabel: 'Express', pricePaise: 14000, minTransitDays: 2 }),
    ])
    const shiprocket = withOptions('shiprocket', 'Shiprocket', [
      option({
        serviceId: '10',
        serviceLabel: 'Delhivery Surface',
        carrier: 'Delhivery Surface',
        pricePaise: 8000,
        codAvailable: true,
      }),
    ])
    const rows = await compareCourierRates([delhivery, shiprocket], query)
    expect(rows.map((r) => [r.optionKey, r.providerLabel, r.serviceId])).toEqual([
      ['delhivery:S', 'Delhivery Surface', 'S'],
      ['delhivery:E', 'Delhivery Express', 'E'],
      ['shiprocket:10', 'Delhivery Surface (Shiprocket)', '10'],
    ])
    expect(rows[0]?.charges).toEqual([{ kind: 'freight', pricePaise: 7000 }])
    expect(rows.find((r) => r.badges.includes('cheapest'))?.optionKey).toBe('shiprocket:10')
    expect(rows.find((r) => r.badges.includes('fastest'))?.optionKey).toBe('delhivery:E')
  })

  it('takes COD support from serviceability when the options do not say', async () => {
    const p = withOptions('delhivery', 'Delhivery', [option({})], { codAvailable: false })
    const rows = await compareCourierRates([p], { ...query, paymentMode: 'cod' })
    expect(rows[0]).toMatchObject({ codAvailable: false, problem: 'no_cod' })
  })

  it('falls back to one row when the options fail or the PIN code is not served', async () => {
    const failing = withOptions('a', 'A', new Error('down'))
    const unserved = withOptions('b', 'B', [option({})], { serviceable: false, reason: 'No' })
    const rows = await compareCourierRates([failing, unserved], query)
    expect(rows.map((r) => [r.optionKey, r.serviceId, r.problem])).toEqual([
      ['a', null, null],
      ['b', null, 'not_serviceable'],
    ])
  })
})

describe('a courier that lost its service list (bulk Create shipment, 10 Dec)', () => {
  const surface: RateOption = {
    serviceId: 'S',
    serviceLabel: 'Surface',
    carrier: null,
    pricePaise: 4510,
    minTransitDays: 4,
    maxTransitDays: 4,
    codAvailable: null,
    charges: [],
    chargeableWeightGrams: 320,
  }
  /** Delhivery whose Surface/Express list fails on the first ask (the batch's burst) only. */
  function flaky(failures: number) {
    let calls = 0
    const provider: ShippingProvider = {
      ...fakeProvider('delhivery', 'Delhivery', {
        quote: { pricePaise: 6145, minTransitDays: null, maxTransitDays: null },
      }),
      async quoteOptions() {
        calls += 1
        if (calls <= failures) throw new Error('Delhivery is rate limiting us.')
        return [surface, { ...surface, serviceId: 'E', serviceLabel: 'Express', pricePaise: 6145 }]
      },
    }
    return provider
  }

  it('spots the plain row a failed service list falls back to', async () => {
    const p = flaky(1)
    const lost = await compareCourierRates([p], query)
    expect(lost.map((r) => r.optionKey)).toEqual(['delhivery'])
    expect(lostServiceList(lost, [p])).toBe(true)
    const listed = await compareCourierRates([p], query)
    expect(listed.map((r) => r.optionKey)).toEqual(['delhivery:S', 'delhivery:E'])
    expect(lostServiceList(listed, [p])).toBe(false)
  })

  it('is no loss for a courier without a service list, or one that said no', async () => {
    const single = fakeProvider('indiapost', 'India Post', {
      quote: { pricePaise: 5000, minTransitDays: 5, maxTransitDays: 5 },
    })
    expect(lostServiceList(await compareCourierRates([single], query), [single])).toBe(false)
    const unserved: ShippingProvider = {
      ...fakeProvider('delhivery', 'Delhivery', { serviceability: { serviceable: false } }),
      async quoteOptions() {
        return [surface]
      },
    }
    expect(lostServiceList(await compareCourierRates([unserved], query), [unserved])).toBe(false)
  })

  it('asks a few parcels at a time, then once more alone for each one that lost a list', async () => {
    let running = 0
    let most = 0
    const asked: number[] = []
    const answers = await quoteInTurns(
      [1, 2, 3, 4, 5, 6, 7],
      3,
      async (n) => {
        running += 1
        most = Math.max(most, running)
        asked.push(n)
        await new Promise((r) => setTimeout(r, 1))
        running -= 1
        // Parcels 2 and 5 lose a courier's list on the first ask only.
        return { n, lost: (n === 2 || n === 5) && asked.filter((x) => x === n).length === 1 }
      },
      (a) => a.lost,
    )
    expect(most).toBe(3)
    expect(answers).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => ({ n, lost: false })))
    expect(asked.slice(7)).toEqual([2, 5])
  })

  it('keeps the first answer when the second ask fails too', async () => {
    let calls = 0
    const answers = await quoteInTurns(
      ['a'],
      3,
      async () => {
        calls += 1
        if (calls > 1) throw new Error('down')
        return { lost: true }
      },
      (a) => a.lost,
    )
    expect(answers).toEqual([{ lost: true }])
  })

  it('a batch of 6 where 2 orders lose Delhivery\'s list: every order books the shopper\'s "delhivery:S"', async () => {
    // Orders to PINs ending 2 and 5 lose the Surface/Express list on their first ask only.
    const firstAsk = new Set<string>()
    const delhivery: ShippingProvider = {
      ...fakeProvider('delhivery', 'Delhivery', {
        quote: { pricePaise: 6145, minTransitDays: null, maxTransitDays: null },
      }),
      async quoteOptions(q) {
        const pin = q.destinationPincode
        const first = !firstAsk.has(pin)
        firstAsk.add(pin)
        if (first && (pin.endsWith('2') || pin.endsWith('5'))) throw new Error('429')
        return [surface, { ...surface, serviceId: 'E', serviceLabel: 'Express', pricePaise: 6145 }]
      },
    }
    const ctx: BookingContext = {
      delivery: {
        optionId: 'std',
        optionName: 'Standard',
        route: {
          key: 'delhivery:S',
          providerId: 'delhivery',
          channel: 'direct',
          carrier: 'Delhivery',
          serviceId: 'S',
          serviceLabel: 'Surface',
        },
        pickedBy: 'shopper',
        insured: false,
        insurancePaise: null,
        markupPaise: 0,
        courierCostPaise: 4510,
        promisedEarliest: null,
        promisedLatest: null,
        quoteSource: 'live',
      },
      option: null,
      rules: [],
      settings: [],
    }
    const pins = ['560001', '560002', '560003', '560004', '560005', '560006']
    const results = await quoteInTurns(
      pins,
      4,
      async (pin) => {
        const rows = await compareCourierRates([delhivery], { ...query, destinationPincode: pin })
        const plan = bookingPlan(rows, ctx, { insured: false })
        return {
          pin,
          rows: rows.map((r) =>
            r.optionKey === plan.chosenKey ? { ...r, chosenAtCheckout: true } : r,
          ),
          problem: plan.chosenProblem,
        }
      },
      (res) => lostServiceList(res.rows, [delhivery]),
    )
    expect(results.map((r) => r.pin)).toEqual(pins)
    for (const r of results) {
      expect(r.problem).toBeNull()
      expect(r.rows.find((row) => row.chosenAtCheckout)?.optionKey).toBe('delhivery:S')
    }
  })
})

describe('compareCourierRates coverage', () => {
  const abroad: RateQuery = { ...query, destinationPincode: '76449', destinationCountry: 'US' }

  /** A quoting courier that counts its serviceability calls. */
  function counting(id: string, calls: string[], coverage?: ShippingProvider['coverage']) {
    const base = fakeProvider(id, id, {
      quote: { pricePaise: 5000, minTransitDays: 3, maxTransitDays: 3 },
    })
    const provider: ShippingProvider = {
      ...base,
      ...(coverage ? { coverage } : {}),
      async checkServiceability(q) {
        calls.push(id)
        return base.checkServiceability(q)
      },
    }
    return provider
  }

  it('never asks a domestic courier about a foreign address, or an export courier about India', async () => {
    const calls: string[] = []
    const domestic = counting('delhivery', calls)
    const exports = counting('dhl-express', calls, 'international')

    const foreign = await compareCourierRates([domestic, exports], abroad)
    expect(foreign.find((r) => r.providerId === 'delhivery')).toMatchObject({
      problem: 'not_serviceable',
      problemDetail: 'Delivers within India only.',
    })
    expect(foreign.find((r) => r.providerId === 'dhl-express')).toMatchObject({
      problem: null,
      pricePaise: 5000,
    })
    expect(calls).toEqual(['dhl-express'])

    const home = await compareCourierRates([domestic, exports], query)
    expect(home.find((r) => r.providerId === 'dhl-express')).toMatchObject({
      problem: 'not_serviceable',
      problemDetail: 'Ships from India to other countries only.',
    })
    expect(calls).toEqual(['dhl-express', 'delhivery'])
  })

  it('passes the destination country and city on to serviceability', async () => {
    const seen: ServiceabilityQuery[] = []
    const base = fakeProvider('fedex', 'FedEx')
    const fedex: ShippingProvider = {
      ...base,
      coverage: 'international',
      async checkServiceability(q) {
        seen.push(q)
        return base.checkServiceability(q)
      },
    }
    await compareCourierRates([fedex], { ...abroad, destinationCity: 'Graford' })
    expect(seen[0]).toMatchObject({ destinationCountry: 'US', destinationCity: 'Graford' })
  })

  it('lists an export courier with no rate API (ShipGlobal) as "rate on booking" abroad', async () => {
    const { quoteRate: _noRates, ...base } = fakeProvider('shipglobal', 'ShipGlobal')
    const shipglobal: ShippingProvider = {
      ...base,
      coverage: 'international',
      tracksManually: true,
    }
    const dhl = counting('dhl-express', [], 'international')
    const rows = await compareCourierRates([dhl, shipglobal], abroad)
    expect(rows.find((r) => r.providerId === 'shipglobal')).toMatchObject({
      problem: null,
      pricePaise: null,
      serviceId: null,
      codAvailable: false,
    })
    const home = await compareCourierRates([shipglobal], query)
    expect(home[0]).toMatchObject({ problem: 'not_serviceable' })
  })
})
