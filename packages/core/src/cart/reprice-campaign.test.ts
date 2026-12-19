/** SOURCE OF TRUTH: shown price = charged price for pre-order campaign lines — WHAT: a campaign paused, changed, moved to another market or emptied while its item is in a cart; what the cart and checkout show against the order `placeOrder` writes and the amount its payment asks for / WHY: the cart kept the price the line went in at while the order charged today's */
import {
  cart,
  cartLine,
  createDb,
  discount,
  inventoryLevel,
  market,
  order,
  orderLine,
  payment,
  preorderCampaign,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { resolveCartDiscount, setCartDiscountCode } from '../discounts/resolve'
import { OutOfStock } from '../errors'
import { placeOrder } from '../order/place-order'
import { cartDepositLaterPaise } from '../preorder/cart-deposit'
import { FakePaymentProvider } from '../providers/payment'
import { addToCart, getCart, setLineQuantity } from './cart'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})
beforeEach(async () => {
  await resetDb(owner)
})

const LIST = 1_000_000
const tenOff = { discountType: 'percentage' as const, discountValue: 10 }

type Shop = { storeId: string; cartId: string; variantId: string; campaignId: string }

async function addProduct(
  storeId: string,
  handle: string,
  values: { onHand?: number; campaignId?: string; preorderEnabled?: boolean } = {},
): Promise<string> {
  const [p] = await owner
    .insert(product)
    .values({
      storeId,
      handle,
      title: handle,
      status: 'active',
      preorderCampaignId: values.campaignId ?? null,
      preorderEnabled: values.preorderEnabled ?? false,
    })
    .returning()
  if (!p) throw new Error('seed')
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p.id, title: 'Black', pricePaise: LIST })
    .returning()
  if (!v) throw new Error('seed')
  await owner
    .insert(inventoryLevel)
    .values({ storeId, variantId: v.id, onHand: values.onHand ?? 0 })
  return v.id
}

/** A ₹10,000 keyboard in a campaign, and an empty cart. */
async function seed(
  opts: {
    campaign?: Partial<typeof preorderCampaign.$inferInsert>
    onHand?: number
    preorderEnabled?: boolean
  } = {},
): Promise<Shop> {
  const [s] = await owner.insert(store).values({ slug: 'shop', name: 'Shop' }).returning()
  if (!s) throw new Error('seed')
  const [c] = await owner
    .insert(preorderCampaign)
    .values({ storeId: s.id, name: 'Launch', ...tenOff, ...opts.campaign })
    .returning()
  const [k] = await owner.insert(cart).values({ storeId: s.id }).returning()
  if (!c || !k) throw new Error('seed')
  const variantId = await addProduct(s.id, 'keyboard', {
    onHand: opts.onHand ?? 0,
    campaignId: c.id,
    preorderEnabled: opts.preorderEnabled ?? false,
  })
  return { storeId: s.id, cartId: k.id, variantId, campaignId: c.id }
}

const add = (s: Shop, variantId = s.variantId, quantity = 1) =>
  withStore(app, s.storeId, (tx) =>
    addToCart({ storeId: s.storeId, tx }, s.cartId, variantId, quantity),
  )

const view = (s: Shop) =>
  withStore(app, s.storeId, (tx) => getCart({ storeId: s.storeId, tx }, s.cartId))

const firstLine = async (s: Shop) => (await view(s))?.lines[0]

const setCampaign = (values: Partial<typeof preorderCampaign.$inferInsert>) =>
  owner.update(preorderCampaign).set(values)

const place = (s: Shop) =>
  withStore(app, s.storeId, (tx) =>
    placeOrder(
      { storeId: s.storeId, tx },
      { cartId: s.cartId, paymentProvider: new FakePaymentProvider() },
    ),
  )

/** Opens checkout as the page does (cart, discount, deposit), then pays. In paise. */
async function shownAndCharged(s: Shop) {
  const shown = await withStore(app, s.storeId, async (tx) => {
    const ctx = { storeId: s.storeId, tx }
    const c = await getCart(ctx, s.cartId)
    if (!c) throw new Error('no cart')
    const { outcome } = await resolveCartDiscount(ctx, s.cartId, c.discountCode)
    const total = c.subtotalPaise - (outcome?.amountPaise ?? 0)
    return { total, now: total - (await cartDepositLaterPaise(ctx, s.cartId)) }
  })
  const placed = await place(s)
  const [o] = await owner.select().from(order).where(eq(order.id, placed.orderId))
  const [p] = await owner.select().from(payment).where(eq(payment.orderId, placed.orderId))
  return { shown, charged: { total: o?.totalPaise, now: p?.amountPaise } }
}

const both = (total: number, now = total) => ({
  shown: { total, now },
  charged: { total, now },
})

describe('a campaign that changed while its item was in the cart', () => {
  it('shows and charges the campaign price when nothing changed', async () => {
    const s = await seed()
    await add(s)
    expect((await firstLine(s))?.saleEndedFromPaise).toBeNull()
    expect(await shownAndCharged(s)).toEqual(both(900_000))
  })

  it('goes back to the list price when it is paused, and says the price changed', async () => {
    const s = await seed({ preorderEnabled: true })
    await add(s)
    await setCampaign({ status: 'paused' })
    expect(await firstLine(s)).toMatchObject({
      unitPricePaise: LIST,
      saleEndedFromPaise: 900_000,
    })
    expect(await shownAndCharged(s)).toEqual(both(LIST))
  })

  it('takes the campaign price again, without the note, when it is resumed', async () => {
    const s = await seed({ preorderEnabled: true })
    await add(s)
    await setCampaign({ status: 'paused' })
    await view(s)
    await setCampaign({ status: 'active' })
    expect(await firstLine(s)).toMatchObject({ unitPricePaise: 900_000, saleEndedFromPaise: null })
    expect(await shownAndCharged(s)).toEqual(both(900_000))
  })

  it('follows a smaller discount', async () => {
    const s = await seed()
    await add(s)
    await setCampaign({ discountValue: 5 })
    expect((await firstLine(s))?.saleEndedFromPaise).toBe(900_000)
    expect(await shownAndCharged(s)).toEqual(both(950_000))
  })

  it('follows a bigger discount with no note', async () => {
    const s = await seed()
    await add(s)
    await setCampaign({ discountValue: 20 })
    expect((await firstLine(s))?.saleEndedFromPaise).toBeNull()
    expect(await shownAndCharged(s)).toEqual(both(800_000))
  })

  it("goes back to the list price when it leaves the cart's market", async () => {
    const s = await seed({ preorderEnabled: true })
    await add(s)
    const [abroad] = await owner
      .insert(market)
      .values({ storeId: s.storeId, name: 'Abroad', handle: 'abroad', currency: 'USD' })
      .returning()
    await setCampaign({ marketIds: [abroad?.id as string] })
    expect(await shownAndCharged(s)).toEqual(both(LIST))
  })

  it('goes back to the list price when the product is taken out of it', async () => {
    const s = await seed({ preorderEnabled: true })
    await add(s)
    await owner.update(product).set({ preorderCampaignId: null })
    expect(await shownAndCharged(s)).toEqual(both(LIST))
  })

  it('goes back to the list price when the campaign is deleted', async () => {
    const s = await seed({ preorderEnabled: true })
    await add(s)
    await owner.delete(preorderCampaign)
    expect(await shownAndCharged(s)).toEqual(both(LIST))
  })

  it('takes the discount off the live list price', async () => {
    const s = await seed()
    await add(s)
    await owner.update(variant).set({ pricePaise: 1_200_000 })
    expect(await shownAndCharged(s)).toEqual(both(1_080_000))
  })

  it('prices the deposit and a percentage code on the new price', async () => {
    const s = await seed({ campaign: { paymentMode: 'fixed', depositPaise: 200_000 } })
    await owner.insert(discount).values({
      storeId: s.storeId,
      code: 'TEN',
      title: 'Ten',
      kind: 'code',
      method: 'percent',
      value: 1000,
    })
    await add(s)
    await withStore(app, s.storeId, (tx) =>
      setCartDiscountCode({ storeId: s.storeId, tx }, s.cartId, 'TEN'),
    )
    await setCampaign({ discountValue: 20 })
    // ₹8,000 less 10% is ₹7,200; ₹6,000 of the line waits, so ₹1,200 is due today.
    expect(await shownAndCharged(s)).toEqual(both(720_000, 120_000))
  })
})

describe('a campaign line whose stock or campaign came later', () => {
  it('sells from stock at the live list price', async () => {
    const s = await seed({ onHand: 5 })
    await add(s)
    await owner.update(variant).set({ pricePaise: 1_100_000 })
    expect((await firstLine(s))?.saleEndedFromPaise).toBe(LIST)
    expect(await shownAndCharged(s)).toEqual(both(1_100_000))
  })

  it('takes the campaign price once it sold out in the cart', async () => {
    const s = await seed({ onHand: 5 })
    await add(s)
    await owner.update(inventoryLevel).set({ onHand: 0 })
    expect(await shownAndCharged(s)).toEqual(both(900_000))
  })

  it('takes the campaign price when the quantity goes past the stock', async () => {
    const s = await seed({ onHand: 1 })
    await add(s)
    const line = await firstLine(s)
    await withStore(app, s.storeId, (tx) =>
      setLineQuantity({ storeId: s.storeId, tx }, s.cartId, line?.id as string, 2),
    )
    expect(await shownAndCharged(s)).toEqual(both(1_800_000))
  })

  it('takes the price of a campaign the product joined since, and leaves no note', async () => {
    const s = await seed({ preorderEnabled: true })
    await owner.update(product).set({ preorderCampaignId: null })
    await add(s)
    await owner.update(product).set({ preorderCampaignId: s.campaignId })
    // Read twice: the line must not go back to the list price and up again.
    await view(s)
    expect(await firstLine(s)).toMatchObject({ unitPricePaise: 900_000, saleEndedFromPaise: null })
    expect(await shownAndCharged(s)).toEqual(both(900_000))
  })
})

describe('what stays as it was', () => {
  it('keeps charging the added price when a campaign ends and the list price fell below it', async () => {
    const s = await seed({ preorderEnabled: true })
    await add(s)
    await setCampaign({ status: 'paused' })
    // Opened while paused (back to ₹10,000), then the list price drops under the ₹9,000.
    await view(s)
    await owner.update(variant).set({ pricePaise: 800_000 })
    expect(await shownAndCharged(s)).toEqual(both(900_000))
  })

  it('charges the same without the cart being opened again', async () => {
    const s = await seed({ preorderEnabled: true })
    await add(s)
    await setCampaign({ status: 'paused' })
    const placed = await place(s)
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, placed.orderId))
    expect(line?.unitPricePaise).toBe(LIST)
  })

  it('refuses a paused pre-order with no stock, at the list price, and keeps it in the cart', async () => {
    const s = await seed()
    await add(s)
    await setCampaign({ status: 'paused' })
    expect(await firstLine(s)).toMatchObject({ unitPricePaise: LIST, available: 0, quantity: 1 })
    await expect(place(s)).rejects.toThrow(OutOfStock)
    expect((await view(s))?.lines).toHaveLength(1)
  })

  it('leaves an ordinary line beside a campaign line alone', async () => {
    const s = await seed()
    const pad = await addProduct(s.storeId, 'pad', { onHand: 5 })
    await add(s)
    await add(s, pad, 2)
    await setCampaign({ discountValue: 20 })
    await view(s)
    const [line] = await owner.select().from(cartLine).where(eq(cartLine.variantId, pad))
    expect(line).toMatchObject({ unitPricePaise: LIST, saleEndedFromPaise: null })
    expect(await shownAndCharged(s)).toEqual(both(2_800_000))
  })

  it('keeps a quantity break on ordinary lines beside a campaign line that changed', async () => {
    const s = await seed({ preorderEnabled: true })
    const pad = await addProduct(s.storeId, 'pad', { onHand: 5 })
    const [p] = await owner.select().from(variant).where(eq(variant.id, pad))
    await owner.insert(discount).values({
      storeId: s.storeId,
      title: 'Buy 2',
      type: 'products',
      kind: 'automatic',
      method: 'percent',
      appliesTo: 'products',
      appliesToIds: [p?.productId as string],
      tiers: [{ quantity: 2, method: 'percent', value: 1000 }],
    })
    await add(s)
    await add(s, pad, 2)
    // ₹9,000 + ₹20,000 less 10%, then the keyboard goes back to ₹10,000.
    await setCampaign({ status: 'paused' })
    expect(await shownAndCharged(s)).toEqual(both(2_800_000))
  })

  it("keeps the campaign price in the campaign's own market", async () => {
    const s = await seed()
    const [abroad] = await owner
      .insert(market)
      .values({ storeId: s.storeId, name: 'Abroad', handle: 'abroad', currency: 'USD' })
      .returning()
    await setCampaign({ marketIds: [abroad?.id as string] })
    await owner.update(cart).set({ marketId: abroad?.id as string })
    await add(s)
    expect(await shownAndCharged(s)).toEqual(both(900_000))
  })
})
