/** SOURCE OF TRUTH: collection members tests — WHAT: the order of products in a collection and linking them, against the database / WHY: a drag must stay where the merchant left it */
import {
  collectionProduct,
  createDb,
  product,
  type StoreTx,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { bulkEdit } from '../catalog/bulk-edit'
import { createProduct } from '../catalog/products'
import { collectionOrder } from './members'
import { createCollection, setProductCollections } from './service'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

async function inNewStore<T>(run: (tx: StoreTx, storeId: string) => Promise<T>): Promise<T> {
  const [s] = await owner.insert(store).values({ slug: 'm', name: 'M' }).returning()
  if (!s) throw new Error('seed failed')
  return withStore(app, s.id, (tx) => run(tx, s.id))
}

function newProduct(tx: StoreTx, storeId: string, title: string): Promise<string> {
  return createProduct(tx, storeId, {
    title,
    status: 'active',
    options: [],
    variants: [{ optionValues: [], pricePaise: 10_000 }],
  })
}

async function titles(tx: StoreTx, collectionId: string): Promise<string[]> {
  const rows = await tx
    .select({ title: product.title })
    .from(collectionProduct)
    .innerJoin(product, eq(product.id, collectionProduct.productId))
    .where(eq(collectionProduct.collectionId, collectionId))
    .orderBy(...collectionOrder)
  return rows.map((r) => r.title)
}

/** Two manual collections: Mice holds Cobra, Alpha, Bravo in that order; Sale holds Zulu. */
async function shelf(tx: StoreTx, storeId: string) {
  const cobra = await newProduct(tx, storeId, 'Cobra')
  const alpha = await newProduct(tx, storeId, 'Alpha')
  const bravo = await newProduct(tx, storeId, 'Bravo')
  const zulu = await newProduct(tx, storeId, 'Zulu')
  const mice = await createCollection(tx, storeId, {
    title: 'Mice',
    kind: 'manual',
    productIds: [cobra, alpha, bravo],
  })
  const sale = await createCollection(tx, storeId, {
    title: 'Sale',
    kind: 'manual',
    productIds: [zulu],
  })
  return { bravo, mice, sale }
}

describe('setProductCollections', () => {
  it('keeps the place in a collection the product stays in, and joins a new one at the end', () =>
    inNewStore(async (tx, storeId) => {
      const { bravo, mice, sale } = await shelf(tx, storeId)
      await setProductCollections(tx, storeId, bravo, [mice, sale])
      expect(await titles(tx, mice)).toEqual(['Cobra', 'Alpha', 'Bravo'])
      expect(await titles(tx, sale)).toEqual(['Zulu', 'Bravo'])
    }))

  it('leaves only the collections that were taken off', () =>
    inNewStore(async (tx, storeId) => {
      const { bravo, mice, sale } = await shelf(tx, storeId)
      await setProductCollections(tx, storeId, bravo, [sale])
      expect(await titles(tx, mice)).toEqual(['Cobra', 'Alpha'])
      expect(await titles(tx, sale)).toEqual(['Zulu', 'Bravo'])
      await setProductCollections(tx, storeId, bravo, [])
      expect(await titles(tx, sale)).toEqual(['Zulu'])
    }))

  it('never touches an automatic collection', () =>
    inNewStore(async (tx, storeId) => {
      const { bravo, mice } = await shelf(tx, storeId)
      const auto = await createCollection(tx, storeId, {
        title: 'Cheap',
        kind: 'automatic',
        rules: { match: 'all', conditions: [{ field: 'price', op: 'lt', value: '1000' }] },
      })
      const before = await titles(tx, auto)
      expect(before).toContain('Bravo')
      await setProductCollections(tx, storeId, bravo, [mice])
      expect(await titles(tx, auto)).toEqual(before)
    }))
})

describe('bulk edit', () => {
  it('adds at the end and leaves the other collections in order', () =>
    inNewStore(async (tx, storeId) => {
      const { bravo, mice, sale } = await shelf(tx, storeId)
      const [v] = await tx
        .select({ id: variant.id })
        .from(variant)
        .where(eq(variant.productId, bravo))
      const result = await bulkEdit(tx, storeId, [
        { variantId: v?.id as string, product: { collectionIds: [mice, sale] } },
      ])
      expect(result.ok).toBe(true)
      expect(await titles(tx, mice)).toEqual(['Cobra', 'Alpha', 'Bravo'])
      expect(await titles(tx, sale)).toEqual(['Zulu', 'Bravo'])
    }))
})

describe('collectionOrder', () => {
  it('orders products that share a position by title', () =>
    inNewStore(async (tx, storeId) => {
      const { mice } = await shelf(tx, storeId)
      await tx
        .update(collectionProduct)
        .set({ position: 0 })
        .where(eq(collectionProduct.collectionId, mice))
      expect(await titles(tx, mice)).toEqual(['Alpha', 'Bravo', 'Cobra'])
    }))
})
