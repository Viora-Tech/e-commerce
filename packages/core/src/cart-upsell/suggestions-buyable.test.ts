/** SOURCE OF TRUTH: tests for "only what can be bought now" in the cart's suggestions (needs the test database) — WHAT: sold out picks hide and come back, campaign pre-orders show the price their cart line gets, a pre-order the cart would refuse is left out, the drawer fills past sold out products, and the AI's candidates / WHY: a suggestion whose Add fails is worse than none (owner, 19 Dec 2026) */
import {
  cart,
  cartLine,
  cartSuggestion,
  collection,
  collectionProduct,
  createDb,
  inventoryLevel,
  preorderCampaign,
  product,
  type StoreTx,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { addToCart, getCart } from '../cart/cart'
import { type CartDrawerConfig, defaultCartDrawerConfig } from './schemas'
import { suggestionShop } from './suggestion-facts'
import { saveEditedSuggestion } from './suggestions'
import { cartUpsellView } from './view'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

type Ctx = { storeId: string; tx: StoreTx }
const as = <T>(storeId: string, fn: (ctx: Ctx) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

/** A store whose products are named by handle, each with one ₹100 variant. */
async function shop(slug: string, handles: string[]) {
  const [s] = await owner.insert(store).values({ slug, name: slug }).returning()
  if (!s) throw new Error('seed')
  const ids: Record<string, string> = {}
  const variants: Record<string, string> = {}
  for (const [i, handle] of handles.entries()) {
    const [p] = await owner
      .insert(product)
      .values({
        storeId: s.id,
        handle,
        title: handle,
        status: 'active',
        createdAt: new Date(Date.now() - 86_400_000 + i * 1000),
      })
      .returning()
    const [v] = await owner
      .insert(variant)
      .values({
        storeId: s.id,
        productId: p?.id as string,
        title: 'Default',
        pricePaise: 10_000,
        trackInventory: false,
      })
      .returning()
    ids[handle] = p?.id as string
    variants[handle] = v?.id as string
  }
  const id = (h: string) => ids[h] as string
  return { storeId: s.id, id, variantId: (h: string) => variants[h] as string }
}
type Shop = Awaited<ReturnType<typeof shop>>

const row = async (s: Shop, handle: string) =>
  (
    await owner
      .select()
      .from(cartSuggestion)
      .where(eq(cartSuggestion.productId, s.id(handle)))
  )[0]

/** Titles the live cart offers with these products in it. */
async function offered(s: Shop, inCart: string[], config: CartDrawerConfig = wide()) {
  const [c] = await owner.insert(cart).values({ storeId: s.storeId }).returning()
  for (const h of inCart) {
    await owner.insert(cartLine).values({
      storeId: s.storeId,
      cartId: c?.id as string,
      variantId: s.variantId(h),
      quantity: 1,
      unitPricePaise: 10_000,
    })
  }
  const view = await as(s.storeId, (ctx) => cartUpsellView(ctx, config, c?.id ?? null))
  return view.upsells.map((u) => u.title)
}

/** An automatic drawer that shows up to six suggestions. */
function wide(): CartDrawerConfig {
  const c = defaultCartDrawerConfig()
  c.upsells = { ...c.upsells, mode: 'auto', limit: 6 }
  return c
}

async function inCollection(s: Shop, title: string, handles: string[]) {
  const [c] = await owner
    .insert(collection)
    .values({ storeId: s.storeId, handle: title.toLowerCase(), title })
    .returning()
  await owner.insert(collectionProduct).values(
    handles.map((h, position) => ({
      storeId: s.storeId,
      collectionId: c?.id as string,
      productId: s.id(h),
      position,
    })),
  )
  return c?.id as string
}

describe('only what can be bought now', () => {
  /** Tracked stock for a product's variant; 0 is sold out. */
  async function stock(s: Shop, handle: string, onHand: number) {
    await owner
      .update(variant)
      .set({ trackInventory: true })
      .where(eq(variant.id, s.variantId(handle)))
    await owner
      .insert(inventoryLevel)
      .values({ storeId: s.storeId, variantId: s.variantId(handle), onHand })
  }
  const set = (s: Shop, handle: string, values: Partial<typeof product.$inferInsert>) =>
    owner
      .update(product)
      .set(values)
      .where(eq(product.id, s.id(handle)))
  const view = async (s: Shop, inCart: string) => {
    const [c] = await owner.insert(cart).values({ storeId: s.storeId }).returning()
    const cartId = c?.id as string
    return as(s.storeId, async (ctx) => {
      await addToCart(ctx, cartId, s.variantId(inCart))
      return { cartId, data: await cartUpsellView(ctx, wide(), cartId) }
    })
  }

  it('hides a sold out approved pick, keeps it saved, and shows it again with stock', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates'])
    await stock(s, 'pad', 0)
    await as(s.storeId, (ctx) =>
      saveEditedSuggestion(ctx, {
        productId: s.id('mouse'),
        productIds: ['pad', 'skates'].map(s.id),
        userId: 'u1',
      }),
    )
    expect(await offered(s, ['mouse'])).toEqual(['skates'])
    expect((await row(s, 'mouse'))?.live).toHaveLength(2)
    await owner.update(inventoryLevel).set({ onHand: 1 })
    expect(await offered(s, ['mouse'])).toEqual(['pad', 'skates'])
  })

  it('offers a campaign pre-order at the price the cart line gets, until its limit is used', async () => {
    const s = await shop('w', ['mouse', 'pad'])
    await stock(s, 'pad', 0)
    const [c] = await owner
      .insert(preorderCampaign)
      .values({
        storeId: s.storeId,
        name: 'Winter',
        shipDate: new Date('2027-01-30T06:30:00Z'),
        discountType: 'percentage',
        discountValue: 10,
        limit: 2,
      })
      .returning()
    await set(s, 'pad', { preorderCampaignId: c?.id as string })
    await inCollection(s, 'All', ['mouse', 'pad'])
    const { cartId, data } = await view(s, 'mouse')
    const shown = data.upsells[0]?.variants[0]
    expect(shown).toMatchObject({
      available: true,
      pricePaise: 9_000,
      preorder: { shipDate: '2027-01-30T06:30:00.000Z' },
    })
    const added = await as(s.storeId, async (ctx) => {
      await addToCart(ctx, cartId, s.variantId('pad'))
      return getCart(ctx, cartId)
    })
    expect(added?.lines.find((l) => l.variantId === s.variantId('pad'))).toMatchObject({
      preorder: true,
      unitPricePaise: 9_000,
    })
    await owner.update(inventoryLevel).set({ reserved: 2 })
    expect((await view(s, 'mouse')).data.upsells).toEqual([])
  })

  it('leaves out a pre-order the cart would refuse to mix', async () => {
    const s = await shop('w', ['mouse', 'pad'])
    await stock(s, 'pad', 0)
    const [c] = await owner
      .insert(preorderCampaign)
      .values({ storeId: s.storeId, name: 'Apart', mixedCart: 'block' })
      .returning()
    await set(s, 'pad', { preorderCampaignId: c?.id as string })
    await inCollection(s, 'All', ['mouse', 'pad'])
    expect((await view(s, 'mouse')).data.upsells).toEqual([])
  })

  it('reads on past sold out products', async () => {
    const gone = Array.from({ length: 30 }, (_, i) => `gone${i}`)
    const s = await shop('w', ['mouse', ...gone, 'last'])
    for (const h of gone) await stock(s, h, 0)
    await inCollection(s, 'All', ['mouse', ...gone, 'last'])
    expect(await offered(s, ['mouse'])).toEqual(['last'])
  })

  it('gives the AI buyable candidates only, and still picks for a sold out product', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates'])
    await stock(s, 'mouse', 0)
    await stock(s, 'skates', 0)
    await set(s, 'skates', { preorderEnabled: true })
    const { candidates, products } = await as(s.storeId, (ctx) => suggestionShop(ctx.tx))
    expect(candidates.map((c) => [c.title, c.preorder]).sort()).toEqual([
      ['pad', false],
      ['skates', true],
    ])
    expect(products.has(s.id('mouse'))).toBe(true)
  })
})
