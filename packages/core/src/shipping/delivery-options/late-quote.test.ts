/** SOURCE OF TRUTH: late courier answer tests — WHAT: the first ask waits 3 s, an answer that lands after checkout gave up is found again when the order is placed, and gives a backup order its delivery cost (one parcel and split), never a price when none landed / WHY: backup orders showed a false loss (order #2599, 15 Dec 2026). */
import type { ShippingProvider } from '@commerce/shipping'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  answer,
  config,
  delhivery,
  find,
  input,
  quote,
} from '../../testing/delivery-options-fixtures'
import { withParcelIds } from './booking'
import { orderDeliveryFor } from './checkout'
import { landedAnswers, lateQuoteFor } from './late-quote'
import { resolveParcelDeliveries } from './parcels'
import { gatherProviderAnswers, type QuoteCache } from './quotes'
import { resolveDeliveryOptions } from './resolve'
import type { ProviderAnswer } from './routes'

const QUERY = {
  originPincode: '110001',
  destinationPincode: '605001',
  weightGrams: 500,
  valuePaise: 150_000,
  wantCod: false,
}

function memoryCache(): QuoteCache {
  const store = new Map<string, unknown>()
  return {
    get: async <T>(key: string) => (store.get(key) as T | undefined) ?? null,
    set: async (key, value) => {
      store.set(key, value)
    },
  }
}

/** A courier answering Surface ₹59 after `ms`. */
const slow = (ms: number) =>
  ({
    id: 'delhivery',
    label: 'Delhivery',
    checkServiceability: async () => ({ provider: 'delhivery', serviceable: true }),
    quoteOptions: () =>
      new Promise((resolve) =>
        setTimeout(
          () =>
            resolve([
              {
                serviceId: 'S',
                serviceLabel: 'Surface',
                carrier: null,
                pricePaise: 5900,
                minTransitDays: 4,
                maxTransitDays: 5,
                codAvailable: true,
                charges: [],
              },
            ]),
          ms,
        ),
      ),
  }) as unknown as ShippingProvider

const ask = (ms: number, cache: QuoteCache) =>
  gatherProviderAnswers([slow(ms)], QUERY, { storeId: 's1', cache })

const CHOICE = { optionId: 'std', routeKey: null, insured: false }
const missed: ProviderAnswer = answer('delhivery', 'Delhivery', [], {
  status: 'failed',
  serviceable: null,
  error: 'No answer within 3000 ms',
})

afterEach(() => vi.useRealTimers())

describe('waiting for couriers nothing is cached for', () => {
  it('takes an answer at 2.9 s and gives up at 3 s', async () => {
    vi.useFakeTimers()
    const inTime = ask(2_900, memoryCache())
    const tooLate = ask(3_100, memoryCache())
    await vi.advanceTimersByTimeAsync(3_000)
    expect((await inTime)[0]).toMatchObject({ status: 'ok', source: 'live' })
    expect((await tooLate)[0]).toMatchObject({ status: 'failed' })
  })
})

describe('landedAnswers', () => {
  it('finds the answer that landed after checkout gave up', async () => {
    vi.useFakeTimers()
    const cache = memoryCache()
    const asked = ask(4_000, cache)
    await vi.advanceTimersByTimeAsync(3_000)
    const answers = await asked
    expect(await landedAnswers(cache, [answers])).toBeNull()
    await vi.advanceTimersByTimeAsync(1_500)
    const late = await landedAnswers(cache, [answers])
    expect(late?.[0]?.[0]).toMatchObject({ status: 'ok', services: [{ pricePaise: 5900 }] })
  })

  it('is null when every courier answered in time, or the cache is down', async () => {
    const cache = memoryCache()
    const answers = await ask(1, cache)
    expect(await landedAnswers(cache, [answers])).toBeNull()
    const down = { ...cache, get: async () => Promise.reject(new Error('redis')) }
    expect(await landedAnswers(down, [[{ ...missed, lateKey: 'k' }]])).toBeNull()
  })
})

describe('lateQuoteFor', () => {
  const late = (answers: ProviderAnswer[], payment: 'prepaid' | 'cod' = 'prepaid') =>
    lateQuoteFor(resolveDeliveryOptions(input({ answers })), CHOICE, payment, config())

  it('gives what the courier checkout would have picked costs, for the way it is paid', () => {
    // The order itself is on backup: the Shipping rate, no route.
    const backup = resolveDeliveryOptions(input({ answers: [missed] }))
    expect(find(backup, 'std')?.source).toBe('backup')
    expect(late([delhivery()])).toEqual({ courierCostPaise: 6000 })
    expect(late([delhivery()], 'cod')).toEqual({ courierCostPaise: 9000 })
  })

  it('gives nothing while the couriers are still missing', () => {
    expect(late([missed])).toBeNull()
  })

  it('keeps each parcel of a split cart, found again by its fulfilment order', () => {
    const keys = ['loc-a:open', 'loc-b:open']
    const base = input()
    const parcel = (answers: ProviderAnswer[]) => ({ cart: base.cart, answers })
    const dear = answer('delhivery', 'Delhivery', [quote('S', 'Surface', 11_000, [4, 5])])
    const result = resolveParcelDeliveries(
      base,
      [parcel([delhivery()]), parcel([dear])],
      base.cart.valuePaise * 2,
    )
    const quoted = lateQuoteFor(result, CHOICE, 'prepaid', config(), keys, [['v1'], ['v2']])
    expect(quoted).toMatchObject({
      courierCostPaise: 17_000,
      parcels: [
        { locationId: 'loc-a', courierCostPaise: 6000, variantIds: ['v1'] },
        { locationId: 'loc-b', courierCostPaise: 11_000, variantIds: ['v2'] },
      ],
    })
    // The order saved on backup, with the late quote beside it: no route to book.
    const placed = orderDeliveryFor(
      resolveDeliveryOptions(input({ answers: [missed] })),
      CHOICE,
      'prepaid',
      null,
      config(),
    )
    if (!placed.ok || !quoted) throw new Error('expected an order')
    const stamped = withParcelIds({ ...placed.delivery, lateQuote: quoted }, [
      { id: 'fo-a', locationId: 'loc-a', status: 'open', variantIds: ['v1'] },
      { id: 'fo-b', locationId: 'loc-b', status: 'open', variantIds: ['v2'] },
    ])
    expect(stamped?.route).toBeNull()
    expect(stamped?.parcels).toBeUndefined()
    expect(stamped?.lateQuote?.parcels?.map((p) => p.fulfillmentOrderId)).toEqual(['fo-a', 'fo-b'])
  })
})
