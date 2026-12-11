/** SOURCE OF TRUTH: tests for markImportedOrderPaid — WHAT: an imported order Shopify left "pending" is marked paid (shipped too), with one manual payment, a timeline note and nothing else / WHY: order #1317 */
import {
  createDb,
  inventoryLevel,
  order,
  orderLine,
  orderNote,
  outboxEvent,
  payment,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { canMarkImportedPaid } from './edit-rules'
import { ImportedOrderNotPayable, markImportedOrderPaid } from './imported-paid'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const STAFF = 'owner@waimers.in'

async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'Waimers' }).returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'pad', title: 'Glasspad', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p?.id as string, title: 'Black', pricePaise: 700000 })
    .returning()
  if (!v) throw new Error('seed')
  await owner.insert(inventoryLevel).values({ storeId: s.id, variantId: v.id, onHand: 10 })
  return { storeId: s.id, variantId: v.id }
}

/** Like #1317: imported from Shopify as "pending", fulfilled, ₹14,000 due, no payment row. */
async function pendingImport(
  storeId: string,
  variantId: string,
  over: Partial<typeof order.$inferInsert> = {},
) {
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: 1317,
      status: 'open',
      paymentStatus: 'unpaid',
      fulfillmentStatus: 'fulfilled',
      subtotalPaise: 1400000,
      totalPaise: 1400000,
      email: 'shopper@example.in',
      importedFrom: 'shopify',
      importMeta: {
        name: '#1317',
        financialStatus: 'pending',
        fulfillmentStatus: 'fulfilled',
        paymentMethod: 'Bank Deposit',
      },
      ...over,
    })
    .returning()
  if (!o) throw new Error('seed')
  await owner.insert(orderLine).values({
    storeId,
    orderId: o.id,
    variantId,
    title: 'Glasspad',
    variantTitle: 'Black',
    quantity: 2,
    unitPricePaise: 700000,
    fulfilledQuantity: 2,
  })
  return o.id
}

const mark = (storeId: string, orderId: string) =>
  withStore(app, storeId, (tx) => markImportedOrderPaid({ storeId, tx }, orderId, STAFF))

describe('markImportedOrderPaid', () => {
  it('records the balance as one manual payment and reads paid, with nothing else', async () => {
    const { storeId, variantId } = await seed()
    const id = await pendingImport(storeId, variantId)

    const after = await mark(storeId, id)

    expect(after.paymentStatus).toBe('paid')
    expect(after.status).toBe('completed')
    expect(after.fulfillmentStatus).toBe('fulfilled')
    expect(after.importedFrom).toBe('shopify')
    expect(after.importMeta?.financialStatus).toBe('paid')
    expect(after.checkoutPaidAt).not.toBeNull()
    const pays = await owner.select().from(payment).where(eq(payment.orderId, id))
    expect(pays).toHaveLength(1)
    expect(pays[0]).toMatchObject({ provider: 'manual', status: 'captured', amountPaise: 1400000 })
    expect(pays[0]?.providerRef.startsWith(`manual_${id}_`)).toBe(true)
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes).toHaveLength(1)
    expect(notes[0]?.author).toBe(STAFF)
    expect(notes[0]?.body).toContain(`Marked as paid by ${STAFF}`)
    expect(notes[0]?.body).toContain('14,000')
    // No notification, invoice or app hook: nothing goes to the outbox.
    expect(await owner.select().from(outboxEvent)).toHaveLength(0)
    const [level] = await owner
      .select()
      .from(inventoryLevel)
      .where(eq(inventoryLevel.variantId, variantId))
    expect(level?.onHand).toBe(10)
  })

  it('records only what is left when part was paid', async () => {
    const { storeId, variantId } = await seed()
    const id = await pendingImport(storeId, variantId, {
      paymentStatus: 'partially_paid',
      importMeta: { name: '#1317', financialStatus: 'partially_paid' },
    })
    await owner.insert(payment).values({
      storeId,
      orderId: id,
      provider: 'shopify',
      providerRef: '#1317',
      status: 'captured',
      amountPaise: 400000,
    })

    await mark(storeId, id)

    const manual = await owner.select().from(payment).where(eq(payment.provider, 'manual'))
    expect(manual.map((p) => p.amountPaise)).toEqual([1000000])
  })

  it('returns an already paid order as it is', async () => {
    const { storeId, variantId } = await seed()
    const id = await pendingImport(storeId, variantId)
    await mark(storeId, id)
    await mark(storeId, id)
    expect(await owner.select().from(payment).where(eq(payment.orderId, id))).toHaveLength(1)
    expect(await owner.select().from(orderNote).where(eq(orderNote.orderId, id))).toHaveLength(1)
  })

  it('refuses a cancelled import and an order placed here', async () => {
    const { storeId, variantId } = await seed()
    const cancelled = await pendingImport(storeId, variantId, { status: 'cancelled' })
    await expect(mark(storeId, cancelled)).rejects.toBeInstanceOf(ImportedOrderNotPayable)
    const native = await pendingImport(storeId, variantId, {
      number: 1318,
      importedFrom: null,
      importMeta: null,
    })
    await expect(mark(storeId, native)).rejects.toMatchObject({ reason: 'not_imported' })
  })
})

describe('canMarkImportedPaid', () => {
  it('offers it on unpaid imports, shipped or not, and never on refunded or cancelled ones', () => {
    const base = { importedFrom: 'shopify', status: 'open', paymentStatus: 'unpaid' }
    expect(canMarkImportedPaid(base)).toBe(true)
    expect(canMarkImportedPaid({ ...base, status: 'completed' })).toBe(true)
    expect(canMarkImportedPaid({ ...base, paymentStatus: 'paid' })).toBe(false)
    expect(canMarkImportedPaid({ ...base, paymentStatus: 'refunded' })).toBe(false)
    expect(canMarkImportedPaid({ ...base, status: 'cancelled' })).toBe(false)
    expect(canMarkImportedPaid({ ...base, importedFrom: null })).toBe(false)
  })
})
