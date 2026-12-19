/** SOURCE OF TRUTH: what a shopper sees of a claim — its own steps, result and reason; never the staff's test note, the claim to the brand, costs or GST facts */
import { createDb } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { seedSwapShop, storeRunner } from './aftercare.fixture'
import { sendBrandClaim } from './brand-claim'
import { approveReturn, receiveReturn, rejectReturn } from './service'
import { shopperRequests } from './shopper-aftercare'
import { requestWarranty, saveTestResult } from './warranty'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const inStore = storeRunner(app)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

it('shows the claim, its result and the reason, and nothing the staff keep to themselves', async () => {
  const s = await seedSwapShop(owner, app, { warranty: { enabled: true } })
  const views = await inStore(s.storeId, async (ctx) => {
    const r = await requestWarranty(ctx, {
      orderId: s.orderId,
      orderLineId: s.lineId,
      problem: 'clicks',
      serialNumber: 'ZD24-1',
      requestedBy: 'customer',
      customerId: s.customerId,
    })
    await approveReturn(ctx, r.id)
    await receiveReturn(ctx, r.id, { condition: 'damaged', restock: false })
    await saveTestResult(ctx, r.id, { result: 'not_covered', note: 'STAFF ONLY water marks' })
    await sendBrandClaim(ctx, { id: r.id, brand: 'SECRETBRAND', askedPaise: 12345 })
    await rejectReturn(ctx, r.id, 'There is water inside.')
    return shopperRequests(ctx, s.orderId)
  })
  expect(views).toHaveLength(1)
  expect(views[0]).toMatchObject({
    kind: 'warranty',
    status: 'rejected',
    declined: 'There is water inside.',
    testResult: 'not_covered',
    serialNumber: 'ZD24-1',
  })
  expect(views[0]?.steps.map((x) => x.key)).toContain('tested')
  const seen = JSON.stringify(views)
  for (const hidden of ['STAFF ONLY', 'SECRETBRAND', '12345', 'testNote', 'brand', 'cost']) {
    expect(seen).not.toContain(hidden)
  }
})
