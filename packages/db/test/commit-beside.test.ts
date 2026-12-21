import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { courierSavedOrder, createDb, order, store, storesWithSavedOrdersToCancel } from '../src'
import { commitBeside, type StoreTx, withStore } from '../src/with-store'
import { resetDb } from './reset'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(() => resetDb(owner))
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

async function seed() {
  const [s] = await owner.insert(store).values({ slug: 's', name: 'S' }).returning()
  const storeId = s?.id as string
  const [o] = await owner
    .insert(order)
    .values({ storeId, number: 1, subtotalPaise: 100, totalPaise: 100 })
    .returning()
  return { storeId, orderId: o?.id as string }
}
const save = (at: { storeId: string; orderId: string }, number: string) => async (tx: StoreTx) => {
  await tx
    .insert(courierSavedOrder)
    .values({ ...at, provider: 'shipglobal', number, details: 'd', payment: 'unpaid' })
}
const numbers = async () =>
  (await owner.select().from(courierSavedOrder)).map((r) => r.number).sort()

describe('commitBeside', () => {
  it('keeps what was written beside a transaction that rolls back', async () => {
    const at = await seed()
    await expect(
      withStore(app, at.storeId, async (tx) => {
        await save(at, 'INSIDE')(tx)
        await commitBeside(tx, save(at, 'BESIDE'))
        // Committed already: another connection sees it while this one is still open.
        expect(await numbers()).toEqual(['BESIDE'])
        throw new Error('refused')
      }),
    ).rejects.toThrow('refused')
    expect(await numbers()).toEqual(['BESIDE'])
  })

  it('runs under the same store, so row security still holds', async () => {
    const at = await seed()
    const [other] = await owner.insert(store).values({ slug: 'o', name: 'O' }).returning()
    await expect(
      withStore(app, other?.id as string, (tx) => commitBeside(tx, save(at, 'WRONG STORE'))),
    ).rejects.toThrow()
    expect(await numbers()).toEqual([])
  })

  it('finds the stores whose cancelled orders a courier still holds', async () => {
    const at = await seed()
    await withStore(app, at.storeId, save(at, 'SG1'))
    expect(await storesWithSavedOrdersToCancel(app)).toEqual([])
    await owner.update(order).set({ status: 'cancelled' })
    expect(await storesWithSavedOrdersToCancel(app)).toEqual([at.storeId])
  })
})
