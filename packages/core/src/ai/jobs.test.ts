/** SOURCE OF TRUTH: AI run list tests (database) — WHAT: each "Write with AI" run shows how many of its own suggestions wait for review / WHY: the count once compared each item's own id and always read 0 (24 Dec 2026) */
import { aiJob, aiJobItem, createDb, product, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { listAiJobs } from './jobs'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(() => resetDb(owner))
afterAll(() => Promise.all([owner.$client.end(), app.$client.end()]))

it("counts each run's own suggestions still to review", async () => {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'W' }).returning()
  const storeId = s?.id as string
  const products = await owner
    .insert(product)
    .values(['mouse', 'pad', 'skates'].map((h) => ({ storeId, title: h, handle: h })))
    .returning({ id: product.id })
  const options = { fields: ['description'] }
  const [first, second] = await owner
    .insert(aiJob)
    .values([
      {
        storeId,
        userId: 'u1',
        status: 'done',
        options,
        total: 3,
        createdAt: new Date('2026-12-01'),
      },
      {
        storeId,
        userId: 'u1',
        status: 'done',
        options,
        total: 1,
        createdAt: new Date('2026-12-02'),
      },
    ])
    .returning({ id: aiJob.id })
  const ids = products.map((p) => p.id)
  await owner.insert(aiJobItem).values([
    { storeId, jobId: first?.id as string, productId: ids[0] as string, status: 'ready' },
    { storeId, jobId: first?.id as string, productId: ids[1] as string, status: 'ready' },
    { storeId, jobId: first?.id as string, productId: ids[2] as string, status: 'applied' },
    { storeId, jobId: second?.id as string, productId: ids[0] as string, status: 'ready' },
  ])
  const runs = await withStore(app, storeId, (tx) => listAiJobs({ storeId, tx }))
  expect(runs.map((r) => [r.id, r.ready])).toEqual([
    [second?.id, 1],
    [first?.id, 2],
  ])
})
