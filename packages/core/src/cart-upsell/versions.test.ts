/** SOURCE OF TRUTH: tests for Publish's offer discounts, the A/B test's Version B and the preview link — WHAT: bundles and quantity breaks become owned automatic discounts (kept across publishes, switched off when removed), Version B goes live over Version A's money offers and stops with A, and a preview token shows only its own store's draft / WHY: shoppers pay what the offers promise, and the split never prices differently */
import {
  cartDrawer,
  createDb,
  discount,
  product,
  type StoreTx,
  store,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { CART_UPSELL_MANAGER } from './rewards'
import { defaultCartDrawerConfig } from './schemas'
import { publishCartDrawer, saveCartDrawerDraft, unpublishCartDrawer } from './service'
import { cartPreviewDraft, cartPreviewToken, createVersionB } from './versions'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const SECRET = 'test-secret-for-cart-preview'

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

async function seed(slug = 'w') {
  const [s] = await owner.insert(store).values({ slug, name: 'Waimers' }).returning()
  if (!s) throw new Error('seed')
  const products = await owner
    .insert(product)
    .values(
      ['pad', 'cable', 'skates'].map((h) => ({
        storeId: s.id,
        handle: h,
        title: h,
        status: 'active' as const,
      })),
    )
    .returning()
  return { storeId: s.id, ids: products.map((p) => p.id) }
}

const as = <T>(storeId: string, fn: (ctx: { storeId: string; tx: StoreTx }) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

function withOffers(ids: string[]) {
  const c = defaultCartDrawerConfig()
  c.productOffers = {
    autoPlace: true,
    bundles: [
      {
        id: 'bund1',
        productId: ids[0] as string,
        itemIds: [ids[1] as string],
        title: 'Together',
        discount: { method: 'percent', value: 1000 },
        discountId: null,
      },
    ],
    breaks: [
      {
        id: 'brk01',
        productIds: [ids[2] as string],
        title: 'Buy more',
        tiers: [
          { quantity: 1, percent: 0, label: 'Buy 1', popular: false, discountId: null },
          { quantity: 2, percent: 1000, label: 'Buy 2', popular: true, discountId: null },
          { quantity: 3, percent: 1500, label: 'Buy 3', popular: false, discountId: null },
        ],
      },
    ],
  }
  return c
}

const owned = () => owner.select().from(discount).where(eq(discount.managedBy, CART_UPSELL_MANAGER))

describe('publish writes the offer discounts', () => {
  it('a combo deal per bundle and a bounded discount per break, kept across publishes', async () => {
    const { storeId, ids } = await seed()
    await as(storeId, (ctx) => saveCartDrawerDraft(ctx, withOffers(ids)))
    const live = await as(storeId, (ctx) => publishCartDrawer(ctx))
    const rows = await owned()
    const combo = rows.find((r) => r.type === 'combo')
    expect(combo?.combos?.[0]?.items.map((i) => i.id)).toEqual([ids[0], ids[1]])
    const breaks = rows
      .filter((r) => r.type === 'products')
      .sort((a, b) => (a.minQuantity ?? 0) - (b.minQuantity ?? 0))
    expect(breaks.map((r) => [r.minQuantity, r.goalBelow, r.value])).toEqual([
      [2, 3, 1000],
      [3, null, 1500],
    ])
    expect(live.productOffers.bundles[0]?.discountId).toBe(combo?.id)
    await as(storeId, (ctx) => publishCartDrawer(ctx))
    expect((await owned()).length).toBe(rows.length)
    // The bundle goes: its discount is switched off, not deleted.
    const next = { ...live, productOffers: { ...live.productOffers, bundles: [] } }
    await as(storeId, (ctx) => saveCartDrawerDraft(ctx, next))
    await as(storeId, (ctx) => publishCartDrawer(ctx))
    const [after] = await owner
      .select()
      .from(discount)
      .where(eq(discount.id, combo?.id as string))
    expect(after?.status).toBe('disabled')
  })
})

describe('Version B and the preview link', () => {
  it('B goes live over A’s offers and stops when A is unpublished', async () => {
    const { storeId, ids } = await seed()
    await as(storeId, (ctx) => saveCartDrawerDraft(ctx, withOffers(ids)))
    await as(storeId, (ctx) => createVersionB(ctx))
    await expect(as(storeId, (ctx) => publishCartDrawer(ctx, 'b'))).rejects.toThrow(
      'Publish Version A first',
    )
    await as(storeId, (ctx) => publishCartDrawer(ctx))
    const b = defaultCartDrawerConfig()
    b.settings = { ...b.settings, title: 'Your bag' }
    await as(storeId, (ctx) => saveCartDrawerDraft(ctx, b, 'b'))
    const bLive = await as(storeId, (ctx) => publishCartDrawer(ctx, 'b'))
    expect(bLive.settings.title).toBe('Your bag')
    expect(bLive.productOffers.bundles).toHaveLength(1)
    await as(storeId, (ctx) => unpublishCartDrawer(ctx))
    const rows = await owner.select().from(cartDrawer)
    expect(rows.every((r) => r.live === null)).toBe(true)
  })

  it('a preview token shows its own draft, never another store’s', async () => {
    const one = await seed('one')
    const two = await seed('two')
    await as(one.storeId, (ctx) => saveCartDrawerDraft(ctx, defaultCartDrawerConfig()))
    const { token } = await as(one.storeId, (ctx) => cartPreviewToken(ctx, 'a', SECRET))
    const mine = await withStore(app, one.storeId, (tx) => cartPreviewDraft(tx, token, SECRET))
    expect(mine?.config.settings.title).toBe('Your cart')
    expect(
      await withStore(app, two.storeId, (tx) => cartPreviewDraft(tx, token, SECRET)),
    ).toBeNull()
    expect(
      await withStore(app, one.storeId, (tx) => cartPreviewDraft(tx, `${token}x`, SECRET)),
    ).toBeNull()
    const later = new Date(Date.now() + 25 * 60 * 60_000)
    expect(
      await withStore(app, one.storeId, (tx) => cartPreviewDraft(tx, token, SECRET, later)),
    ).toBeNull()
  })
})
