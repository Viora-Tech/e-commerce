/** SOURCE OF TRUTH: tests for the shown total at checkout — WHAT: a price, deposit, discount, gift card or store credit that changed while checkout was open stops `placeOrder` when it would charge more than the page showed, with nothing left behind; less, the same or no shown total goes through / WHY: pressing Pay charged the new total without showing it */
import {
  cart,
  cartLine,
  createDb,
  customer,
  discount,
  discountUsage,
  giftCard,
  inventoryLevel,
  market,
  order,
  outboxEvent,
  payment,
  product,
  store,
  storeCounter,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { getCart } from '../cart/cart'
import { changeStoreCredit, storeCreditOf } from '../customers/store-credit'
import { issueGiftCard } from '../gift-cards/service'
import { GatewayDouble } from '../payments/gateway-double.test-util'
import { FakePaymentProvider, type PaymentProvider } from '../providers/payment'
import { type PlaceOrderInput, placeOrderAndPay } from './place-order'
import { type ShownTotal, TotalWentUp } from './shown-total'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})
beforeEach(async () => {
  await resetDb(owner)
})

const asha = {
  name: 'Asha Verma',
  email: 'asha@example.com',
  phone: '9876543210',
  address: { line1: '12 MG Road', city: 'Bengaluru', stateCode: 'KA', pincode: '560001' },
}

type Shop = { storeId: string; productId: string; variantId: string; cartId: string }

/** A ₹9,000 keyboard (5 in stock) in an open cart. */
async function seed(
  values: { payments?: object; product?: Partial<typeof product.$inferInsert> } = {},
): Promise<Shop> {
  const [s] = await owner
    .insert(store)
    .values({ slug: 'shop', name: 'Shop', payments: values.payments as never })
    .returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({
      storeId: s.id,
      handle: 'keyboard',
      title: 'Keyboard',
      status: 'active',
      ...values.product,
    })
    .returning()
  if (!p) throw new Error('seed')
  const [v] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p.id, title: 'Black', pricePaise: 900_000 })
    .returning()
  const [c] = await owner.insert(cart).values({ storeId: s.id }).returning()
  if (!v || !c) throw new Error('seed')
  await owner.insert(inventoryLevel).values({ storeId: s.id, variantId: v.id, onHand: 5 })
  await owner
    .insert(cartLine)
    .values({ storeId: s.id, cartId: c.id, variantId: v.id, quantity: 1, unitPricePaise: 900_000 })
  return { storeId: s.id, productId: p.id, variantId: v.id, cartId: c.id }
}

const setPrice = (s: Shop, pricePaise: number) =>
  owner.update(variant).set({ pricePaise }).where(eq(variant.id, s.variantId))

/** Press Pay: the cart takes today's prices (as `checkoutAction` reads it), then the order. */
async function pay(
  s: Shop,
  shownTotal: ShownTotal | undefined,
  more: Partial<PlaceOrderInput> & { provider?: PaymentProvider } = {},
) {
  const { provider = new GatewayDouble(), ...input } = more
  await withStore(app, s.storeId, (tx) => getCart({ storeId: s.storeId, tx }, s.cartId))
  return placeOrderAndPay(app, s.storeId, {
    cartId: s.cartId,
    paymentProvider: provider,
    checkout: asha,
    shownTotal,
    ...input,
  })
}

const refusal = async (placing: Promise<unknown>): Promise<TotalWentUp> => {
  const err = await placing.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(TotalWentUp)
  return err as TotalWentUp
}

const charged = async (orderId: string) => {
  const [o] = await owner.select().from(order).where(eq(order.id, orderId))
  const rows = await owner.select().from(payment).where(eq(payment.orderId, orderId))
  return { total: o?.totalPaise, asked: rows.map((p) => p.amountPaise) }
}

/** Everything a stopped checkout must leave exactly as it was. */
async function leftBehind(s: Shop) {
  const [level] = await owner.select().from(inventoryLevel)
  const [c] = await owner.select().from(cart).where(eq(cart.id, s.cartId))
  return {
    orders: (await owner.select().from(order)).length,
    payments: (await owner.select().from(payment)).length,
    events: (await owner.select().from(outboxEvent)).length,
    uses: (await owner.select().from(discountUsage)).length,
    customers: (await owner.select().from(customer)).length,
    counters: (await owner.select().from(storeCounter)).map((r) => r.value),
    reserved: level?.reserved,
    cart: c?.status,
  }
}

const same = (paise: number): ShownTotal => ({ totalPaise: paise, payNowPaise: paise })

describe('a price that changed while checkout was open', () => {
  it('higher: nothing is placed or asked for, and paying the new total works', async () => {
    const s = await seed()
    const before = await leftBehind(s)
    const gateway = new GatewayDouble()
    await setPrice(s, 1_000_000)

    const err = await refusal(pay(s, same(900_000), { provider: gateway }))
    expect(err.now).toEqual(same(1_000_000))
    expect(err.rose).toBe('total')
    expect(gateway.created).toHaveLength(0)
    expect(await leftBehind(s)).toEqual(before)

    const placed = await pay(s, same(1_000_000), { provider: gateway })
    expect(await charged(placed.orderId)).toEqual({ total: 1_000_000, asked: [1_000_000] })
    expect(gateway.created).toHaveLength(1)
  })

  it('lower: charges the lower price with no stop', async () => {
    const s = await seed()
    await setPrice(s, 800_000)
    const placed = await pay(s, same(900_000))
    expect(await charged(placed.orderId)).toEqual({ total: 800_000, asked: [800_000] })
  })

  it('no shown total (an older page): charges as before', async () => {
    const s = await seed()
    await setPrice(s, 1_000_000)
    const placed = await pay(s, undefined)
    expect(await charged(placed.orderId)).toEqual({ total: 1_000_000, asked: [1_000_000] })
  })

  it('a shown total never sets the charge, and nonsense counts as none', async () => {
    for (const shown of [same(99_000_000), same(Number.NaN), same(-1), 'x', null] as ShownTotal[]) {
      await resetDb(owner)
      const s = await seed()
      const placed = await pay(s, shown)
      expect(await charged(placed.orderId)).toEqual({ total: 900_000, asked: [900_000] })
    }
  })

  it('a second press of the same Pay still gets the first order back', async () => {
    const s = await seed()
    const first = await pay(s, same(900_000))
    await setPrice(s, 1_000_000)
    const again = await pay(s, same(900_000))
    expect(again).toMatchObject({ orderId: first.orderId, replayed: true })
  })

  it('choosing another way to pay after refused keys: a stop leaves the first order as it was', async () => {
    const s = await seed({ payments: { enabled: ['gw', 'cod'], unpaidAsDrafts: 'off' } })
    const broken = new GatewayDouble()
    broken.createPayment = () =>
      Promise.reject({ statusCode: 401, error: { description: 'Authentication failed' } })
    const first = await pay(s, same(900_000), { provider: broken })
    expect(first.keysRefused).toBe(true)
    const before = await leftBehind(s)
    await setPrice(s, 1_000_000)
    const provider = new FakePaymentProvider({ mode: 'capture', id: 'cod' })
    await refusal(pay(s, same(900_000), { provider }))
    expect(await leftBehind(s)).toEqual(before)
    expect((await charged(first.orderId)).total).toBe(900_000)
    const again = await pay(s, same(1_000_000), { provider })
    expect(again.orderId).toBe(first.orderId)
    expect((await charged(first.orderId)).total).toBe(1_000_000)
  })
})

describe('what the total is made of', () => {
  it('a cash on delivery fee the page already showed is no stop; a raised one is', async () => {
    const cod = (value: number) => ({
      enabled: ['cod'],
      adjustments: { cod: { type: 'fixed', value, label: 'COD fee' } },
    })
    const s = await seed({ payments: cod(5_000) })
    const provider = new FakePaymentProvider({ mode: 'capture', id: 'cod' })
    await owner.update(store).set({ payments: cod(9_000) as never })
    expect((await refusal(pay(s, same(905_000), { provider }))).now).toEqual(same(909_000))
    const placed = await pay(s, same(909_000), { provider })
    expect((await charged(placed.orderId)).total).toBe(909_000)
  })

  it('an automatic discount that ended stops it and records no use', async () => {
    const s = await seed()
    const [d] = await owner
      .insert(discount)
      .values({
        storeId: s.storeId,
        title: 'Sale',
        kind: 'automatic',
        method: 'percent',
        value: 1000,
      })
      .returning()
    const err = await refusal(pay(s, same(800_000)))
    expect(err.now).toEqual(same(810_000))
    expect(await owner.select().from(discountUsage)).toHaveLength(0)
    const [row] = await owner.select().from(discount)
    expect(row?.usedCount).toBe(0)
    await owner.update(discount).set({ status: 'draft' } as never).where(eq(discount.id, d?.id as string))
    expect((await refusal(pay(s, same(810_000)))).now).toEqual(same(900_000))
  })

  it('a deposit that grew stops it though the total is the same', async () => {
    const s = await seed({
      product: {
        preorderEnabled: true,
        preorderPaymentMode: 'fixed',
        preorderDepositPaise: 200_000,
      },
    })
    await owner.update(inventoryLevel).set({ onHand: 0 })
    const shown = { totalPaise: 900_000, payNowPaise: 200_000 }
    await owner.update(product).set({ preorderDepositPaise: 300_000 })
    const err = await refusal(pay(s, shown))
    expect(err.rose).toBe('payNow')
    expect(err.now).toEqual({ totalPaise: 900_000, payNowPaise: 300_000 })
    const placed = await pay(s, err.now)
    expect((await charged(placed.orderId)).asked).toEqual([300_000])
  })

  it('a gift card keeps its balance when the price went up', async () => {
    const s = await seed()
    const card = await withStore(app, s.storeId, (tx) =>
      issueGiftCard({ storeId: s.storeId, tx }, { valuePaise: 950_000 }, 'x'.repeat(32)),
    )
    const giftCardIds = [card?.card.id as string]
    await setPrice(s, 1_000_000)
    const err = await refusal(pay(s, { totalPaise: 900_000, payNowPaise: 0 }, { giftCardIds }))
    expect(err.now).toEqual({ totalPaise: 1_000_000, payNowPaise: 50_000 })
    const [row] = await owner.select().from(giftCard)
    expect(row?.balancePaise).toBe(950_000)
    const placed = await pay(s, err.now, { giftCardIds })
    expect((await charged(placed.orderId)).asked).toContain(50_000)
  })

  it('store credit that covers it all is not spent on a higher total', async () => {
    const s = await seed()
    const [c] = await owner
      .insert(customer)
      .values({ storeId: s.storeId, email: asha.email, name: asha.name })
      .returning()
    const customerId = c?.id as string
    const balance = () =>
      withStore(app, s.storeId, async (tx) => {
        const r = await storeCreditOf({ storeId: s.storeId, tx }, customerId, 1)
        return r.balancePaise
      })
    await withStore(app, s.storeId, (tx) =>
      changeStoreCredit(
        { storeId: s.storeId, tx },
        { customerId, amountPaise: 2_000_000, kind: 'adjustment', reason: 'Gift' },
      ),
    )
    await setPrice(s, 1_000_000)
    const storeCredit = { customerId }
    const err = await refusal(pay(s, { totalPaise: 900_000, payNowPaise: 0 }, { storeCredit }))
    expect(err.now).toEqual({ totalPaise: 1_000_000, payNowPaise: 0 })
    expect(await balance()).toBe(2_000_000)
    await pay(s, err.now, { storeCredit })
    expect(await balance()).toBe(1_000_000)
  })
})

describe('a market in another currency', () => {
  class AbroadGateway extends GatewayDouble {
    readonly chargesPresentment = true
  }
  const usd = (totalPaise: number, totalMinor: number): ShownTotal => ({
    ...same(totalPaise),
    market: { currency: 'USD', totalMinor, payNowMinor: totalMinor },
  })
  const payUs = async (s: Shop, shownTotal: ShownTotal, provider: PaymentProvider) => {
    await withStore(app, s.storeId, (tx) => getCart({ storeId: s.storeId, tx }, s.cartId))
    return placeOrderAndPay(app, s.storeId, {
      cartId: s.cartId,
      paymentProvider: provider,
      shownTotal,
    })
  }
  /** ₹9,000 in a US market at 0.012: $108.00. */
  async function seedUs(values: Partial<typeof market.$inferInsert> = {}) {
    const s = await seed()
    const [m] = await owner
      .insert(market)
      .values({
        storeId: s.storeId,
        name: 'United States',
        handle: 'us',
        currency: 'USD',
        manualRate: '0.012',
        ...values,
      })
      .returning()
    await owner.update(cart).set({ marketId: m?.id as string })
    return s
  }
  const setRate = (manualRate: string) => owner.update(market).set({ manualRate })

  it('stops on a higher dollar total and names it in dollars', async () => {
    const s = await seedUs()
    await setPrice(s, 1_000_000)
    const err = await refusal(payUs(s, usd(900_000, 10_800), new AbroadGateway()))
    expect(err.now).toEqual(usd(1_000_000, 12_000))
  })

  it('a rate tick of one cent is no stop; a real rate rise is', async () => {
    const s = await seedUs()
    const gateway = new AbroadGateway()
    await setRate('0.0121')
    expect((await refusal(payUs(s, usd(900_000, 10_800), gateway))).now).toEqual(
      usd(900_000, 10_890),
    )
    await setRate('0.012001')
    await payUs(s, usd(900_000, 10_800), gateway)
    expect(gateway.created[0]?.presentment).toEqual({ currency: 'USD', amountMinor: 10_801 })
  })

  it('a rupee rise the rounding swallows is no stop', async () => {
    const s = await seedUs({ rounding: 'whole' })
    await setPrice(s, 901_000)
    const gateway = new AbroadGateway()
    await payUs(s, usd(900_000, 10_800), gateway)
    expect(gateway.created[0]?.presentment?.amountMinor).toBe(10_800)
  })

  it('a way to pay that charges rupees is compared in rupees, whatever the rate did', async () => {
    const s = await seedUs()
    await setRate('0.02')
    const placed = await payUs(s, usd(900_000, 10_800), new GatewayDouble())
    expect((await charged(placed.orderId)).total).toBe(900_000)
  })
})
