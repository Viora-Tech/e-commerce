/** SOURCE OF TRUTH: the signed-in shopper's counts for imported themes (database) — WHAT: orders, spend and saved addresses are this customer's own / WHY: the subqueries once compared each row's own id, so every count read 0 (24 Dec 2026) */
import { createDb, customer, customerAddress, order, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { loadLiquidCustomer } from './customer-data'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('loadLiquidCustomer', () => {
  it("counts the shopper's own placed orders, spend and saved addresses", async () => {
    const [s] = await owner.insert(store).values({ slug: 'waimers', name: 'Waimers' }).returning()
    const storeId = s?.id as string
    const [asha, ravi] = await owner
      .insert(customer)
      .values([
        { storeId, name: 'Asha', email: 'asha@example.com' },
        { storeId, name: 'Ravi', email: 'ravi@example.com' },
      ])
      .returning()
    const ashaId = asha?.id as string
    const at = {
      line1: '1 Sector 5',
      city: 'Gurugram',
      stateCode: 'HR',
      pincode: '122001',
      phone: '5550001111',
    }
    await owner.insert(customerAddress).values([
      { storeId, customerId: ashaId, name: 'Home', ...at },
      { storeId, customerId: ashaId, name: 'Work', ...at },
      { storeId, customerId: ravi?.id as string, name: 'Ravi', ...at },
    ])
    const placed = {
      storeId,
      subtotalPaise: 100_000,
      totalPaise: 100_000,
      paymentStatus: 'paid' as const,
    }
    await owner.insert(order).values([
      { ...placed, number: 1001, customerId: ashaId, status: 'open' },
      { ...placed, number: 1002, customerId: ashaId, status: 'open' },
      { ...placed, number: 1003, customerId: ashaId, status: 'cancelled' },
      { ...placed, number: 1004, customerId: ravi?.id as string, status: 'open' },
    ])
    const who = {
      id: ashaId,
      email: 'asha@example.com',
      name: 'Asha',
      phone: null,
      acceptsMarketing: false,
      acceptsWhatsapp: false,
      acceptsSms: false,
    }
    const row = await withStore(app, storeId, (tx) => loadLiquidCustomer(tx, who, null))
    expect(row).toMatchObject({ ordersCount: 2, addressesCount: 2 })
    expect(row?.totalSpent).toBeGreaterThan(0)
  })
})
