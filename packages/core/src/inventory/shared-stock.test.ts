/** SOURCE OF TRUTH: made from other items database tests
 * Made from other items against the database: the mirror triggers (0290) and every write routed
 * to the components by quantity × per-unit quantity (reserve, release, pack, restock, history
 * notes). Skates packs are seeded the way migration 0290 copies a 0289 link, so the old numbers
 * are proven unchanged; the HMLAB combo is a three-item bundle across products.
 */
import {
  createDb,
  inventoryAdjustment,
  inventoryLevel,
  location,
  outboxEvent,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { and, desc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { OutOfStock } from '../errors'
import { releaseCommittedStock, shipCommittedStock } from '../order/committed-stock'
import { releaseReserved, routeAndReserve } from '../order/routing-service'
import { unitCostSql } from './bundle-cost'
import { adjustStock, setStock } from './levels'
import { BundleError, setBundleComponents } from './shared-stock'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

async function seedStore(slug = 'waimers') {
  const [s] = await owner.insert(store).values({ slug, name: slug }).returning()
  if (!s) throw new Error('seed')
  const [shop] = await owner
    .insert(location)
    .values({
      storeId: s.id,
      name: 'Shop',
      isDefault: true,
      fulfilsOnlineOrders: true,
      stateCode: 'HR',
      pincode: '122001',
    })
    .returning()
  if (!shop) throw new Error('seed')
  return { storeId: s.id, shopId: shop.id }
}

async function seedVariants(
  storeId: string,
  productTitle: string,
  titles: string[],
  costs: (number | null)[] = [],
) {
  const [p] = await owner
    .insert(product)
    .values({
      storeId,
      handle: productTitle.toLowerCase().replace(/\W+/g, '-'),
      title: productTitle,
    })
    .returning()
  if (!p) throw new Error('seed')
  const rows = await owner
    .insert(variant)
    .values(
      titles.map((title, position) => ({
        storeId,
        productId: p.id,
        title,
        position,
        pricePaise: 50000,
        costPaise: costs[position] ?? null,
      })),
    )
    .returning()
  return rows.map((r) => r.id)
}

/**
 * Speed / 20 holds 10 packs; Speed / 40 and Speed / 80 were linked under 0289 and copied by
 * migration 0290's INSERT (run here as written), not saved through the new card.
 */
async function seedSkates() {
  const t = await seedStore()
  const [src, pack40, pack80] = await seedVariants(t.storeId, 'Skates', [
    'Speed / 20',
    'Speed / 40',
    'Speed / 80',
  ])
  if (!src || !pack40 || !pack80) throw new Error('seed')
  await owner.insert(inventoryLevel).values([
    { storeId: t.storeId, variantId: src, locationId: t.shopId, onHand: 10 },
    { storeId: t.storeId, variantId: pack40, locationId: t.shopId, onHand: 5 },
    { storeId: t.storeId, variantId: pack80, locationId: t.shopId, onHand: 2 },
  ])
  await owner
    .update(variant)
    .set({ stockSourceVariantId: src, stockMultiplier: 2 })
    .where(eq(variant.id, pack40))
  await owner
    .update(variant)
    .set({ stockSourceVariantId: src, stockMultiplier: 4 })
    .where(eq(variant.id, pack80))
  await owner.execute(sql`
    INSERT INTO "variant_component" ("id", "store_id", "variant_id", "component_variant_id", "quantity")
    SELECT gen_random_uuid(), v."store_id", v."id", v."stock_source_variant_id", v."stock_multiplier"
    FROM "variant" v
    WHERE v."stock_source_variant_id" IS NOT NULL AND v."stock_multiplier" IS NOT NULL
    ON CONFLICT ("variant_id", "component_variant_id") DO NOTHING`)
  return { ...t, src, pack40, pack80 }
}

/** HMLAB combo = Hub ×1 + Short cable ×1 + Long cable ×1, three products; Long pair = Long ×2. */
async function seedCombo() {
  const t = await seedStore()
  const [hub] = await seedVariants(t.storeId, 'Hub', ['Default Title'], [100_000])
  const [short, long] = await seedVariants(t.storeId, 'Cable', ['Short', 'Long'], [20_000, 30_000])
  const [combo] = await seedVariants(t.storeId, 'HMLAB combo', ['Default Title'])
  const [pair] = await seedVariants(t.storeId, 'Long pair', ['Default Title'])
  if (!hub || !short || !long || !combo || !pair) throw new Error('seed')
  await owner.insert(inventoryLevel).values([
    { storeId: t.storeId, variantId: hub, locationId: t.shopId, onHand: 5 },
    { storeId: t.storeId, variantId: short, locationId: t.shopId, onHand: 9 },
    { storeId: t.storeId, variantId: long, locationId: t.shopId, onHand: 3 },
    // The combo's own count before it becomes a bundle: written off.
    { storeId: t.storeId, variantId: combo, locationId: t.shopId, onHand: 4 },
  ])
  await inStore(t, async ({ tx }) => {
    await setBundleComponents(tx, {
      storeId: t.storeId,
      variantId: combo,
      components: [
        { variantId: hub, quantity: 1 },
        { variantId: short, quantity: 1 },
        { variantId: long, quantity: 1 },
      ],
    })
    await setBundleComponents(tx, {
      storeId: t.storeId,
      variantId: pair,
      components: [{ variantId: long, quantity: 2 }],
    })
  })
  return { ...t, hub, short, long, combo, pair }
}

function inStore<T>(t: { storeId: string }, fn: (ctx: StoreContext) => Promise<T>) {
  return withStore(app, t.storeId, (tx) => fn({ tx, storeId: t.storeId }))
}

async function level(variantId: string) {
  const [row] = await owner
    .select({ onHand: inventoryLevel.onHand, reserved: inventoryLevel.reserved })
    .from(inventoryLevel)
    .where(eq(inventoryLevel.variantId, variantId))
  return row
}

const line = (variantId: string, quantity: number, key = variantId) => ({
  key,
  variantId,
  quantity,
  giftCard: false,
  preorder: null,
})

describe('made from other items: one-item packs copied from 0289', () => {
  it('mirror floor(source available / pieces), exactly as before', async () => {
    const t = await seedSkates()
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 0 })
    expect(await level(t.pack40)).toEqual({ onHand: 5, reserved: 0 })
    expect(await level(t.pack80)).toEqual({ onHand: 2, reserved: 0 })
    await owner.update(inventoryLevel).set({ onHand: 7 }).where(eq(inventoryLevel.variantId, t.src))
    expect(await level(t.pack40)).toEqual({ onHand: 3, reserved: 0 })
    expect(await level(t.pack80)).toEqual({ onHand: 1, reserved: 0 })
  })

  it('reserving a pack holds quantity × pieces on the source, and releasing gives it back', async () => {
    const t = await seedSkates()
    const held = await inStore(t, (ctx) =>
      routeAndReserve(ctx, { lines: [line(t.pack40, 2)], buyerState: 'HR' }),
    )
    expect(held.reserved).toEqual([{ variantId: t.pack40, locationId: t.shopId, quantity: 2 }])
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 4 })
    expect(await level(t.pack40)).toEqual({ onHand: 3, reserved: 0 })
    expect(await level(t.pack80)).toEqual({ onHand: 1, reserved: 0 })

    await inStore(t, (ctx) => releaseReserved(ctx, held.reserved))
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 0 })
    expect(await level(t.pack80)).toEqual({ onHand: 2, reserved: 0 })
  })

  it('refuses a pack the source cannot cover, also across two packs in one order', async () => {
    const t = await seedSkates()
    await expect(
      inStore(t, (ctx) => routeAndReserve(ctx, { lines: [line(t.pack80, 3)], buyerState: 'HR' })),
    ).rejects.toBeInstanceOf(OutOfStock)
    // 3 × 2 + 1 × 4 = 10 fits exactly; 3 × 2 + 2 × 4 = 14 does not.
    await inStore(t, (ctx) =>
      routeAndReserve(ctx, { lines: [line(t.pack40, 3), line(t.pack80, 1)], buyerState: 'HR' }),
    )
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 10 })
    await inStore(t, (ctx) =>
      releaseReserved(ctx, [
        { variantId: t.pack40, locationId: t.shopId, quantity: 3 },
        { variantId: t.pack80, locationId: t.shopId, quantity: 1 },
      ]),
    )
    await expect(
      inStore(t, (ctx) =>
        routeAndReserve(ctx, { lines: [line(t.pack40, 3), line(t.pack80, 2)], buyerState: 'HR' }),
      ),
    ).rejects.toBeInstanceOf(OutOfStock)
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 0 })
  })

  it('packing, cancelling and restocking a pack move the source, logged against it', async () => {
    const t = await seedSkates()
    await inStore(t, (ctx) =>
      routeAndReserve(ctx, { lines: [line(t.pack40, 2)], buyerState: 'HR' }),
    )
    await inStore(t, (ctx) => shipCommittedStock(ctx, { variantId: t.pack40, quantity: 1 }))
    expect(await level(t.src)).toEqual({ onHand: 8, reserved: 2 })
    await inStore(t, (ctx) => releaseCommittedStock(ctx, { variantId: t.pack40, quantity: 1 }))
    expect(await level(t.src)).toEqual({ onHand: 8, reserved: 0 })
    // A returned pack goes back as its pieces.
    await inStore(t, ({ tx }) =>
      adjustStock(tx, { storeId: t.storeId, variantId: t.pack40, delta: 1, reason: 'returned' }),
    )
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 0 })
    expect(await level(t.pack40)).toEqual({ onHand: 5, reserved: 0 })

    const history = await owner
      .select({ delta: inventoryAdjustment.delta, note: inventoryAdjustment.note })
      .from(inventoryAdjustment)
      .where(eq(inventoryAdjustment.variantId, t.src))
      .orderBy(desc(inventoryAdjustment.createdAt))
    expect(history).toEqual(
      expect.arrayContaining([
        { delta: -2, note: 'Via Speed / 40, 2 per unit' },
        { delta: 2, note: 'Via Speed / 40, 2 per unit' },
      ]),
    )
  })

  it('a write that reaches a pack row is ignored; "Set to" on a pack changes nothing', async () => {
    const t = await seedSkates()
    await inStore(t, ({ tx }) =>
      tx
        .update(inventoryLevel)
        .set({ onHand: 99, reserved: 7 })
        .where(eq(inventoryLevel.variantId, t.pack40)),
    )
    expect(await level(t.pack40)).toEqual({ onHand: 5, reserved: 0 })
    await inStore(t, ({ tx }) =>
      setStock(tx, { storeId: t.storeId, variantId: t.pack40, onHand: 50, reason: 'correction' }),
    )
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 0 })
  })

  it('one level only, and an empty list clears the mirror', async () => {
    const t = await seedSkates()
    // A pack cannot be an item, and the source (an item) cannot become a bundle.
    await expect(
      inStore(t, ({ tx }) =>
        setBundleComponents(tx, {
          storeId: t.storeId,
          variantId: t.pack80,
          components: [{ variantId: t.pack40, quantity: 2 }],
        }),
      ),
    ).rejects.toBeInstanceOf(BundleError)
    await expect(
      inStore(t, ({ tx }) =>
        setBundleComponents(tx, {
          storeId: t.storeId,
          variantId: t.src,
          components: [{ variantId: t.pack40, quantity: 2 }],
        }),
      ),
    ).rejects.toBeInstanceOf(BundleError)
    const result = await inStore(t, ({ tx }) =>
      setBundleComponents(tx, { storeId: t.storeId, variantId: t.pack80, components: [] }),
    )
    expect(result.available).toBe(0)
    const [row] = await owner
      .select({ onHand: inventoryLevel.onHand })
      .from(inventoryLevel)
      .where(and(eq(inventoryLevel.variantId, t.pack80), eq(inventoryLevel.locationId, t.shopId)))
    expect(row?.onHand).toBe(0)
    // Cleared, it keeps its own count again.
    await inStore(t, ({ tx }) =>
      adjustStock(tx, { storeId: t.storeId, variantId: t.pack80, delta: 3, reason: 'correction' }),
    )
    expect(await level(t.pack80)).toEqual({ onHand: 3, reserved: 0 })
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 0 })
  })
})

describe('made from other items: a combo of three products', () => {
  it('sells the fewest whole units any item covers; own count written off', async () => {
    const t = await seedCombo()
    // Hub 5, Short 9, Long 3: three combos; Long pair = floor(3 / 2) = 1.
    expect(await level(t.combo)).toEqual({ onHand: 3, reserved: 0 })
    expect(await level(t.pair)).toEqual({ onHand: 1, reserved: 0 })
    const [off] = await owner
      .select({ delta: inventoryAdjustment.delta, note: inventoryAdjustment.note })
      .from(inventoryAdjustment)
      .where(eq(inventoryAdjustment.variantId, t.combo))
    expect(off).toEqual({
      delta: -4,
      note: 'Now made from Hub ×1, Cable / Short ×1, Cable / Long ×1',
    })
  })

  it('reserving holds every item; one short item refuses the whole combo', async () => {
    const t = await seedCombo()
    await expect(
      inStore(t, (ctx) => routeAndReserve(ctx, { lines: [line(t.combo, 4)], buyerState: 'HR' })),
    ).rejects.toBeInstanceOf(OutOfStock)
    for (const id of [t.hub, t.short, t.long]) expect((await level(id))?.reserved).toBe(0)

    const held = await inStore(t, (ctx) =>
      routeAndReserve(ctx, { lines: [line(t.combo, 2)], buyerState: 'HR' }),
    )
    expect(await level(t.hub)).toEqual({ onHand: 5, reserved: 2 })
    expect(await level(t.short)).toEqual({ onHand: 9, reserved: 2 })
    expect(await level(t.long)).toEqual({ onHand: 3, reserved: 2 })
    expect(await level(t.combo)).toEqual({ onHand: 1, reserved: 0 })
    expect(await level(t.pair)).toEqual({ onHand: 0, reserved: 0 })

    await inStore(t, (ctx) => releaseReserved(ctx, held.reserved))
    expect(await level(t.long)).toEqual({ onHand: 3, reserved: 0 })
    expect(await level(t.combo)).toEqual({ onHand: 3, reserved: 0 })
  })

  it('two bundles sharing an item in one order see what the first held', async () => {
    const t = await seedCombo()
    // Combo ×1 + Long pair ×1 needs 3 Long: fits. Combo ×2 + pair ×1 needs 4: refused.
    await expect(
      inStore(t, (ctx) =>
        routeAndReserve(ctx, { lines: [line(t.combo, 2), line(t.pair, 1)], buyerState: 'HR' }),
      ),
    ).rejects.toBeInstanceOf(OutOfStock)
    expect((await level(t.long))?.reserved).toBe(0)
    await inStore(t, (ctx) =>
      routeAndReserve(ctx, { lines: [line(t.combo, 1), line(t.pair, 1)], buyerState: 'HR' }),
    )
    expect(await level(t.long)).toEqual({ onHand: 3, reserved: 3 })
    expect(await level(t.hub)).toEqual({ onHand: 5, reserved: 1 })
  })

  it('an item sold on its own lowers the combo', async () => {
    const t = await seedCombo()
    await inStore(t, (ctx) =>
      routeAndReserve(ctx, { lines: [line(t.long, 2), line(t.combo, 1)], buyerState: 'HR' }),
    )
    expect(await level(t.long)).toEqual({ onHand: 3, reserved: 3 })
    expect(await level(t.combo)).toEqual({ onHand: 0, reserved: 0 })
  })

  it('pack and restock move each item with a note; restocking an item raises the combo back in stock', async () => {
    const t = await seedCombo()
    await inStore(t, (ctx) => routeAndReserve(ctx, { lines: [line(t.combo, 3)], buyerState: 'HR' }))
    await inStore(t, (ctx) => shipCommittedStock(ctx, { variantId: t.combo, quantity: 3 }))
    expect(await level(t.hub)).toEqual({ onHand: 2, reserved: 0 })
    expect(await level(t.long)).toEqual({ onHand: 0, reserved: 0 })
    expect(await level(t.combo)).toEqual({ onHand: 0, reserved: 0 })

    // A returned combo goes back as one of each.
    await inStore(t, ({ tx }) =>
      adjustStock(tx, { storeId: t.storeId, variantId: t.combo, delta: 1, reason: 'returned' }),
    )
    expect(await level(t.hub)).toEqual({ onHand: 3, reserved: 0 })
    expect(await level(t.short)).toEqual({ onHand: 7, reserved: 0 })
    expect(await level(t.long)).toEqual({ onHand: 1, reserved: 0 })
    expect(await level(t.combo)).toEqual({ onHand: 1, reserved: 0 })
    const notes = await owner
      .select({ variantId: inventoryAdjustment.variantId, note: inventoryAdjustment.note })
      .from(inventoryAdjustment)
      .where(eq(inventoryAdjustment.reason, 'returned'))
    expect(notes).toHaveLength(3)
    expect(new Set(notes.map((n) => n.note))).toEqual(new Set(['Via HMLAB combo, 1 per unit']))

    const restocked = await owner
      .select({ payload: outboxEvent.payload })
      .from(outboxEvent)
      .where(eq(outboxEvent.type, 'inventory.restocked'))
    expect(restocked.map((r) => (r.payload as { variantId: string }).variantId)).toEqual(
      expect.arrayContaining([t.combo, t.long]),
    )
  })

  it('a restock that would leave one item below zero changes nothing', async () => {
    const t = await seedCombo()
    await expect(
      inStore(t, ({ tx }) =>
        adjustStock(tx, { storeId: t.storeId, variantId: t.combo, delta: -4, reason: 'damaged' }),
      ),
    ).rejects.toThrow()
    expect(await level(t.hub)).toEqual({ onHand: 5, reserved: 0 })
    expect(await level(t.long)).toEqual({ onHand: 3, reserved: 0 })
  })

  it("refuses another store's variant and a bundle as an item", async () => {
    const t = await seedCombo()
    const other = await seedStore('other')
    const [foreign] = await seedVariants(other.storeId, 'Foreign', ['Default Title'])
    if (!foreign) throw new Error('seed')
    const tryRecipe = (variantId: string, components: { variantId: string; quantity: number }[]) =>
      inStore(t, ({ tx }) => setBundleComponents(tx, { storeId: t.storeId, variantId, components }))
    await expect(tryRecipe(t.hub, [{ variantId: foreign, quantity: 1 }])).rejects.toMatchObject({
      problem: 'component_missing',
    })
    const [kit] = await seedVariants(t.storeId, 'Kit', ['Default Title'])
    if (!kit) throw new Error('seed')
    await expect(tryRecipe(kit, [{ variantId: t.combo, quantity: 1 }])).rejects.toMatchObject({
      problem: 'component_is_bundle',
    })
    await expect(tryRecipe(t.long, [{ variantId: t.hub, quantity: 1 }])).rejects.toMatchObject({
      problem: 'variant_is_component',
    })
  })

  it('a bundle with no cost of its own costs its items × quantity; null while one has none', async () => {
    const t = await seedCombo()
    const cost = (id: string) =>
      inStore(t, async ({ tx }) => {
        const rows = await tx.execute<{ c: number | null }>(sql`select ${unitCostSql(id)} as c`)
        const c = rows[0]?.c
        return c == null ? null : Number(c)
      })
    expect(await cost(t.combo)).toBe(150_000)
    expect(await cost(t.pair)).toBe(60_000)
    expect(await cost(t.hub)).toBe(100_000)
    await owner.update(variant).set({ costPaise: 140_000 }).where(eq(variant.id, t.combo))
    expect(await cost(t.combo)).toBe(140_000)
    await owner.update(variant).set({ costPaise: null }).where(eq(variant.id, t.combo))
    await owner.update(variant).set({ costPaise: null }).where(eq(variant.id, t.short))
    expect(await cost(t.combo)).toBeNull()
  })
})
