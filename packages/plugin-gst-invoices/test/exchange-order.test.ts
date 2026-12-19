/** SOURCE OF TRUTH: no GST paper by itself for the free order of an exchange or a warranty claim — WHAT: the queue leaves it out, staff can still add it by hand, and a draft made from an ordinary return behaves as before / WHY: whether one is needed is the owner's accountant's call */
import { createDb, order, returnRequest, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { enqueueOrderParcels, isExchangeOrder } from '../src/queue'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

it.each([
  ['exchange', true],
  ['warranty', true],
  ['return', false],
] as const)('the free order of a %s: left out of the queue = %s', async (kind, out) => {
  const [s] = await owner
    .insert(store)
    .values({ slug: `gst-${kind}`, name: 'Waimers' })
    .returning()
  const storeId = s?.id as string
  const [old, made] = await owner
    .insert(order)
    .values([
      { storeId, number: 1, status: 'completed', subtotalPaise: 100, totalPaise: 100 },
      { storeId, number: 2, status: 'open', subtotalPaise: 0, totalPaise: 0 },
    ])
    .returning()
  await owner.insert(returnRequest).values({
    storeId,
    orderId: old?.id as string,
    number: 1,
    kind,
    status: 'resolved',
    resolution: 'exchange',
    exchangeOrderId: made?.id as string,
  })
  await withStore(app, storeId, async (tx) => {
    expect(await isExchangeOrder(tx, made?.id as string)).toBe(out)
    expect(await isExchangeOrder(tx, old?.id as string)).toBe(false)
    if (out)
      expect(await enqueueOrderParcels(tx, storeId, made?.id as string, 'fulfilled')).toEqual([])
  })
})
