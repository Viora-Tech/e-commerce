/** SOURCE OF TRUTH: place order's delivery price with a late courier answer — WHAT: an order on backup keeps the Shipping rate it was shown and no route, and saves what the late courier costs beside it; an order with a route, or with no late answer, saves nothing more / WHY: the late answer is for Profit only and must never change what the shopper pays (order #2599). */
import { createDb, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { answer, delhivery, input } from '../../testing/delivery-options-fixtures'
import { PRESET_OPTIONS } from './config'
import { priceOrderDelivery } from './order'
import type { ProviderAnswer } from './routes'
import { saveDeliveryOption } from './service'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const missed = answer('delhivery', 'Delhivery', [], { status: 'failed', serviceable: null })

async function placed(answers: ProviderAnswer[], late: ProviderAnswer[][] | null) {
  const [s] = await owner
    .insert(store)
    .values({ slug: 'w', name: 'Waimers', apps: { installed: ['delivery-options'] } })
    .returning()
  const storeId = s?.id as string
  return withStore(app, storeId, async (tx) => {
    const option = await saveDeliveryOption(tx, storeId, null, PRESET_OPTIONS[0])
    return priceOrderDelivery(
      { storeId, tx },
      {
        choice: { optionId: option.id, routeKey: null, insured: false },
        answers,
        shown: null,
        late,
      },
      { lines: [], valuePaise: 150_000, zone: input().zone, payment: 'prepaid' },
    )
  })
}

describe('an order placed on backup', () => {
  it('charges the Shipping rate shown and keeps the late courier cost beside it', async () => {
    const without = await placed([missed], null)
    await resetDb(owner)
    const out = await placed([missed], [[delhivery()]])
    expect(out?.shipping.pricePaise).toBe(without?.shipping.pricePaise)
    expect(out?.shipping.pricePaise).toBe(4900)
    expect(out?.delivery).toMatchObject({
      route: null,
      pickedBy: 'backup',
      courierCostPaise: null,
      lateQuote: { courierCostPaise: 6000 },
    })
    expect(without?.delivery).not.toHaveProperty('lateQuote')
  })

  it('a courier that answered in time keeps its own quote', async () => {
    const out = await placed([delhivery()], [[delhivery()]])
    expect(out?.delivery.courierCostPaise).toBe(6000)
    expect(out?.delivery).not.toHaveProperty('lateQuote')
  })
})
