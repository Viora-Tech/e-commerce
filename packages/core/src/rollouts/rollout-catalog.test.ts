/** SOURCE OF TRUTH: rollout catalog change tests — WHAT: a Catalogs change applies the catalog's status, percent and compare-at switch at the start and rolls back at the end (not over a hand edit), clashes with another rollout's change to the same catalog, refuses a rupee catalog's price change and an A/B test / WHY: a market sale must start and end on time and leave the catalog where it was */
import { catalog, createDb, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { createCatalog } from '../markets/catalogs'
import { createMarket, ensurePrimaryMarket, listMarkets } from '../markets/service'
import { rolloutCatalogOptions } from './catalog-change'
import type { RolloutSaveInput } from './schema'
import { createRollout, endRollout, getRollout, startRollout } from './service'
import { rolloutHolds } from './targets'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

const HOUR = 3_600_000
const at = (h: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, 0) + h * HOUR)

async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'waimers', name: 'waimers' }).returning()
  const storeId = s?.id as string
  await withStore(app, storeId, (tx) => ensurePrimaryMarket(tx, storeId))
  const gulf = await inStore(storeId, (ctx) =>
    createMarket(ctx, { name: 'Gulf', countries: ['AE'], currency: 'AED', subfolder: 'ae' }),
  )
  const c = await inStore(storeId, (ctx) =>
    createCatalog(ctx, { name: 'Gulf range', status: 'draft', marketIds: [gulf.id] }),
  )
  return { storeId, catalogId: c.id }
}

const sale = (catalogId: string, h = 0): RolloutSaveInput => ({
  name: 'Gulf sale',
  kind: 'event',
  startsAt: at(h),
  endsAt: at(h + 48),
  changes: [
    {
      kind: 'catalog',
      catalogId,
      status: 'active',
      priceAdjustmentBp: -1000,
      includeCompareAt: false,
    },
  ],
})

const settings = async (storeId: string, id: string) => {
  const [row] = await owner
    .select({
      status: catalog.status,
      priceAdjustmentBp: catalog.priceAdjustmentBp,
      includeCompareAt: catalog.includeCompareAt,
    })
    .from(catalog)
    .where(eq(catalog.id, id))
  return row
}

describe('rollout catalog change', () => {
  it('applies at the start and rolls back at the end', async () => {
    const s = await seed()
    const r = await inStore(s.storeId, (ctx) => createRollout(ctx, sale(s.catalogId)))
    expect(r.status).toBe('scheduled')
    expect(r.changes[0]).toMatchObject({ kind: 'catalog', label: 'Gulf range', applied: false })
    const holds = await inStore(s.storeId, rolloutHolds)
    expect(holds.catalogs[s.catalogId]?.id).toBe(r.id)
    expect(holds.discounts[s.catalogId]).toBeUndefined()

    await inStore(s.storeId, (ctx) => startRollout(ctx, r.id, at(0)))
    expect(await settings(s.storeId, s.catalogId)).toEqual({
      status: 'active',
      priceAdjustmentBp: -1000,
      includeCompareAt: false,
    })
    await inStore(s.storeId, (ctx) => endRollout(ctx, r.id, 'rollback', at(48)))
    expect(await settings(s.storeId, s.catalogId)).toEqual({
      status: 'draft',
      priceAdjustmentBp: 0,
      includeCompareAt: true,
    })
  })

  it('leaves a catalog edited by hand during the event alone', async () => {
    const s = await seed()
    const r = await inStore(s.storeId, (ctx) => createRollout(ctx, sale(s.catalogId)))
    await inStore(s.storeId, (ctx) => startRollout(ctx, r.id, at(0)))
    await owner.update(catalog).set({ priceAdjustmentBp: -2000 }).where(eq(catalog.id, s.catalogId))
    await inStore(s.storeId, (ctx) => endRollout(ctx, r.id, 'rollback', at(48)))
    expect((await settings(s.storeId, s.catalogId))?.priceAdjustmentBp).toBe(-2000)
  })

  it('blocks a second rollout changing the same catalog at the same time', async () => {
    const s = await seed()
    await inStore(s.storeId, (ctx) => createRollout(ctx, sale(s.catalogId)))
    await expect(
      inStore(s.storeId, (ctx) => createRollout(ctx, sale(s.catalogId, 24))),
    ).rejects.toThrow('changes a catalog here at the same time')
    // After the first one ends, no clash.
    await expect(
      inStore(s.storeId, (ctx) => createRollout(ctx, sale(s.catalogId, 72))),
    ).resolves.toMatchObject({ status: 'scheduled' })
  })

  it('refuses a price change on a rupee catalog and catalog changes in an A/B test', async () => {
    const s = await seed()
    const india = (await inStore(s.storeId, listMarkets)).find((m) => m.isPrimary)
    const inr = await inStore(s.storeId, (ctx) =>
      createCatalog(ctx, { name: 'India', marketIds: [india?.id as string] }),
    )
    await expect(inStore(s.storeId, (ctx) => createRollout(ctx, sale(inr.id)))).rejects.toThrow(
      'rupees',
    )
    await expect(
      inStore(s.storeId, (ctx) =>
        createRollout(ctx, { ...sale(s.catalogId), audience: { split: 50 } }),
      ),
    ).rejects.toThrow('A/B test')
    const options = await inStore(s.storeId, rolloutCatalogOptions)
    expect(options.map((o) => [o.name, o.rupee])).toEqual([
      ['Gulf range', false],
      ['India', true],
    ])
    const stored = await inStore(s.storeId, (ctx) =>
      createRollout(ctx, { ...sale(s.catalogId), startsAt: null, endsAt: null }),
    )
    expect((await inStore(s.storeId, (ctx) => getRollout(ctx, stored.id))).status).toBe('draft')
  })
})
