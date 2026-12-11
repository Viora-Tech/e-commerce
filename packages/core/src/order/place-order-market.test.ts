/** SOURCE OF TRUTH: tests for placeOrder's market check (database) — WHAT: the right market places, a country outside the checkout's market is refused, a single-market store and staff draft orders are untouched / WHY: order #2575 (a UK address on India's rupee checkout) */
import {
  cart,
  cartLine,
  createDb,
  inventoryLevel,
  order,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { OutsideMarket } from '../errors'
import { createMarket, listMarkets } from '../markets/service'
import { FakePaymentProvider } from '../providers/payment'
import { createDraft, DraftInputSchema } from './drafts'
import { placeOrder } from './place-order'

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

const indiaAddress = { line1: '12 MG Road', city: 'Bengaluru', stateCode: 'KA', pincode: '560001' }
const ukAddress = {
  line1: '10 Downing St',
  city: 'London',
  stateCode: '',
  pincode: 'SW1A 2AA',
  countryCode: 'GB',
}

async function seed() {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'waimers',
      name: 'Waimers',
      address: { line1: 'Plot 1', city: 'Gurugram', state: 'HR', pincode: '122001' },
    })
    .returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'pad', title: 'Glasspad', status: 'active' })
    .returning()
  if (!p) throw new Error('seed')
  const [v] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p.id, title: 'Black', pricePaise: 300000 })
    .returning()
  if (!v) throw new Error('seed')
  await owner.insert(inventoryLevel).values({ storeId: s.id, variantId: v.id, onHand: 20 })
  return { storeId: s.id, variantId: v.id }
}

async function cartFor(storeId: string, variantId: string, marketId: string | null = null) {
  const [c] = await owner.insert(cart).values({ storeId, marketId }).returning()
  if (!c) throw new Error('seed')
  await owner
    .insert(cartLine)
    .values({ storeId, cartId: c.id, variantId, quantity: 1, unitPricePaise: 300000 })
  return c.id
}

const place = (
  storeId: string,
  cartId: string,
  address: Record<string, string>,
  marketId?: string | null,
) =>
  inStore(storeId, (ctx) =>
    placeOrder(ctx, {
      cartId,
      ...(marketId !== undefined ? { marketId } : {}),
      paymentProvider: new FakePaymentProvider(),
      checkout: {
        name: 'Asha Menon',
        email: 'asha@example.com',
        phone: address.countryCode === 'GB' ? '+447911123456' : '9999999999',
        address: address as typeof indiaAddress,
      },
    }),
  )

/** India (primary) plus a UK market in pounds. */
async function withUkMarket(storeId: string) {
  const ukMarket = await inStore(storeId, (ctx) =>
    createMarket(ctx, {
      name: 'United Kingdom',
      countries: ['GB'],
      currency: 'gbp',
      manualRate: '0.0085',
    }),
  )
  const markets = await inStore(storeId, (ctx) => listMarkets(ctx))
  const india = markets.find((m) => m.isPrimary)
  if (!india) throw new Error('seed')
  return { indiaId: india.id, ukId: ukMarket.id }
}

describe('placeOrder market check', () => {
  it('places India to India and the UK market to the UK', async () => {
    const { storeId, variantId } = await seed()
    const { indiaId, ukId } = await withUkMarket(storeId)
    const home = await place(storeId, await cartFor(storeId, variantId), indiaAddress, indiaId)
    expect(home.orderId).toBeTruthy()
    const abroad = await place(storeId, await cartFor(storeId, variantId, ukId), ukAddress)
    const [row] = await owner.select().from(order).where(eq(order.id, abroad.orderId))
    expect(row?.presentmentCurrency).toBe('GBP')
  })

  it('refuses a UK address on India’s checkout, and India on the UK market', async () => {
    const { storeId, variantId } = await seed()
    const { indiaId, ukId } = await withUkMarket(storeId)
    await expect(
      place(storeId, await cartFor(storeId, variantId), ukAddress, indiaId),
    ).rejects.toMatchObject({ code: 'OUTSIDE_MARKET', homeMarket: true })
    // No market on the request (the branded checkout host sends none): the primary market.
    await expect(
      place(storeId, await cartFor(storeId, variantId), ukAddress, null),
    ).rejects.toBeInstanceOf(OutsideMarket)
    await expect(
      place(storeId, await cartFor(storeId, variantId, ukId), indiaAddress),
    ).rejects.toMatchObject({ code: 'OUTSIDE_MARKET', homeMarket: false })
    expect(await owner.select().from(order)).toHaveLength(0)
  })

  it('leaves a single-market store as before', async () => {
    const { storeId, variantId } = await seed()
    const placed = await place(storeId, await cartFor(storeId, variantId), ukAddress)
    expect(placed.orderId).toBeTruthy()
  })

  it('never touches a staff draft order to another market’s country', async () => {
    const { storeId, variantId } = await seed()
    await withUkMarket(storeId)
    const draft = await inStore(storeId, (ctx) =>
      createDraft(
        ctx,
        DraftInputSchema.parse({
          email: 'jordan@example.com',
          shipping: { ...ukAddress, name: 'Jordan Lee', phone: '+44 20 7946 0000' },
          billingSameAsShipping: true,
          lines: [{ variantId, quantity: 1 }],
          paymentMethod: 'manual',
        }),
      ),
    )
    expect(draft.id).toBeTruthy()
  })
})
