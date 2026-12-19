/** SOURCE OF TRUTH: shown deposit = charged deposit — WHAT: what checkout says is left for later (`cartDepositLaterPaise`) against the balance `placeOrder` writes for the same cart / WHY: checkout once left the pre-order campaign out and asked for the full price while only the deposit was charged */
import {
  cart,
  cartLine,
  createDb,
  inventoryLevel,
  location,
  market,
  order,
  preorderCampaign,
  product,
  store,
  type VariantPreorderOverride,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { addToCart, getCart } from '../cart/cart'
import { placeOrder } from '../order/place-order'
import { FakePaymentProvider } from '../providers/payment'
import { cartDepositLaterPaise } from './cart-deposit'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

type ProductValues = Partial<typeof product.$inferInsert>
type CampaignValues = Partial<typeof preorderCampaign.$inferInsert>
type Shop = { storeId: string; cartId: string; productId: string; variantId: string }

const PRICE = 1_000_000

/** One ₹10,000 product with nothing in stock, in a campaign when `campaign` is given. */
async function seed(
  opts: {
    product?: ProductValues
    override?: VariantPreorderOverride
    campaign?: CampaignValues
    onHand?: number
  } = {},
): Promise<Shop> {
  const [s] = await owner.insert(store).values({ slug: 'shop', name: 'Shop' }).returning()
  if (!s) throw new Error('seed')
  const storeId = s.id
  const [c] = opts.campaign
    ? await owner
        .insert(preorderCampaign)
        .values({ storeId, name: 'Launch', ...opts.campaign })
        .returning()
    : []
  const [p] = await owner
    .insert(product)
    .values({
      storeId,
      handle: 'keyboard',
      title: 'Keyboard',
      status: 'active',
      preorderCampaignId: c?.id ?? null,
      ...opts.product,
    })
    .returning()
  if (!p) throw new Error('seed')
  const [v] = await owner
    .insert(variant)
    .values({
      storeId,
      productId: p.id,
      title: 'Black',
      pricePaise: PRICE,
      preorderOverride: opts.override ?? null,
    })
    .returning()
  if (!v) throw new Error('seed')
  await owner.insert(inventoryLevel).values({ storeId, variantId: v.id, onHand: opts.onHand ?? 0 })
  const [k] = await owner.insert(cart).values({ storeId }).returning()
  if (!k) throw new Error('seed')
  return { storeId, cartId: k.id, productId: p.id, variantId: v.id }
}

const add = (s: Shop, quantity = 1) =>
  withStore(app, s.storeId, (tx) =>
    addToCart({ storeId: s.storeId, tx }, s.cartId, s.variantId, quantity),
  )

/** Opens checkout (as the page does: `getCart` first), then pays: both balances, in paise. */
async function shownAndCharged(s: Shop) {
  const shown = await withStore(app, s.storeId, async (tx) => {
    await getCart({ storeId: s.storeId, tx }, s.cartId)
    return cartDepositLaterPaise({ storeId: s.storeId, tx }, s.cartId)
  })
  const placed = await withStore(app, s.storeId, (tx) =>
    placeOrder(
      { storeId: s.storeId, tx },
      { cartId: s.cartId, paymentProvider: new FakePaymentProvider() },
    ),
  )
  const [o] = await owner.select().from(order).where(eq(order.id, placed.orderId))
  return { shown, charged: o?.balanceDuePaise ?? 0 }
}

const fixed = { paymentMode: 'fixed' as const, depositPaise: 200_000 }
const ownDeposit = {
  preorderEnabled: true,
  preorderPaymentMode: 'fixed' as const,
  preorderDepositPaise: 500_000,
}

describe('the balance checkout shows is the one the order leaves for later', () => {
  it("takes the campaign's deposit when the product has no pre-order of its own", async () => {
    const s = await seed({ campaign: fixed })
    await add(s)
    expect(await shownAndCharged(s)).toEqual({ shown: 800_000, charged: 800_000 })
  })

  it("takes the campaign's deposit over the product's, per unit", async () => {
    const s = await seed({ campaign: fixed, product: ownDeposit })
    await add(s, 2)
    expect(await shownAndCharged(s)).toEqual({ shown: 1_600_000, charged: 1_600_000 })
  })

  it('takes a percentage of the price after the campaign discount', async () => {
    const s = await seed({
      campaign: {
        paymentMode: 'percentage',
        depositPercent: 20,
        discountType: 'percentage',
        discountValue: 10,
      },
    })
    await add(s)
    expect(await shownAndCharged(s)).toEqual({ shown: 720_000, charged: 720_000 })
  })

  it("keeps the product's own deposit where it marks payment its own", async () => {
    const s = await seed({ campaign: fixed, product: { ...ownDeposit, preorderOwn: ['payment'] } })
    await add(s)
    expect(await shownAndCharged(s)).toEqual({ shown: 500_000, charged: 500_000 })
  })

  it("takes the variant's deposit over the campaign's", async () => {
    const s = await seed({ campaign: fixed, override: { depositPaise: 300_000 } })
    await add(s)
    expect(await shownAndCharged(s)).toEqual({ shown: 700_000, charged: 700_000 })
  })

  it("goes back to the product's deposit when the campaign is paused", async () => {
    const s = await seed({ campaign: fixed, product: ownDeposit })
    await add(s)
    await owner.update(preorderCampaign).set({ status: 'paused' })
    expect(await shownAndCharged(s)).toEqual({ shown: 500_000, charged: 500_000 })
  })

  it("leaves out a campaign of another market than the cart's", async () => {
    const s = await seed({ campaign: fixed, product: ownDeposit })
    const [abroad] = await owner
      .insert(market)
      .values({ storeId: s.storeId, name: 'Abroad', handle: 'abroad', currency: 'USD' })
      .returning()
    if (!abroad) throw new Error('seed')
    await owner.update(preorderCampaign).set({ marketIds: [abroad.id] })
    await add(s)
    expect(await shownAndCharged(s)).toEqual({ shown: 500_000, charged: 500_000 })
  })

  it('defers nothing on a line the campaign sells from stock', async () => {
    const s = await seed({ campaign: fixed, product: ownDeposit, onHand: 5 })
    await add(s)
    expect(await shownAndCharged(s)).toEqual({ shown: 0, charged: 0 })
  })

  it('defers the balance on a line that sold out while it was in the cart', async () => {
    const s = await seed({ campaign: fixed, onHand: 5 })
    await add(s)
    await owner.update(inventoryLevel).set({ onHand: 0 })
    expect(await shownAndCharged(s)).toEqual({ shown: 800_000, charged: 800_000 })
  })

  it("counts only the stock of the campaign's locations", async () => {
    const s = await seed({ campaign: fixed, onHand: 5 })
    await add(s)
    const [empty] = await owner
      .insert(location)
      .values({ storeId: s.storeId, name: 'Launch stock' })
      .returning()
    if (!empty) throw new Error('seed')
    await owner.update(preorderCampaign).set({ locationIds: [empty.id] })
    expect(await shownAndCharged(s)).toEqual({ shown: 800_000, charged: 800_000 })
  })

  it('takes the deposit of a pre-order switched on after the line went in', async () => {
    const s = await seed({ onHand: 5 })
    await add(s)
    await owner.update(product).set(ownDeposit)
    expect(await shownAndCharged(s)).toEqual({ shown: 500_000, charged: 500_000 })
  })

  it('keeps a product outside campaigns on its own deposit', async () => {
    const s = await seed({ product: ownDeposit })
    await add(s)
    expect(await shownAndCharged(s)).toEqual({ shown: 500_000, charged: 500_000 })
  })

  it('never defers part of a gift card', async () => {
    const s = await seed({ product: { ...ownDeposit, isGiftCard: true } })
    await owner.insert(cartLine).values({
      storeId: s.storeId,
      cartId: s.cartId,
      variantId: s.variantId,
      quantity: 1,
      unitPricePaise: PRICE,
      preorder: true,
    })
    expect(await shownAndCharged(s)).toEqual({ shown: 0, charged: 0 })
  })
})
