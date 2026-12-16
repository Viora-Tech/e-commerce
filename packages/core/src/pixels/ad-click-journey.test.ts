/** SOURCE OF TRUTH: the Meta ad click from the cart to the order and to Meta (database) — WHAT: an order keeps its click 7 days, finds one on another browser's cart by email or phone, and its server Purchase carries the cart's `fbc` through Buy it now, the checkout tick and a draft that is paid later / WHY: none of 43 live purchases carried `fbc` (Dec 2026); this shows the hand-offs keep it when the browser had it */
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
import { createBuyNowCart } from '../cart/buy-now'
import type { AdClickTouch } from '../marketing/ad-click'
import type { Attribution } from '../marketing/attribution'
import { dropCartAdClick, setCartAttribution } from '../marketing/sessions'
import { placeOrderAndPay } from '../order/place-order'
import type { PlaceOrderInput } from '../order/place-order-types'
import { ManualPaymentProvider } from '../providers/manual'
import { FakePaymentProvider } from '../providers/payment'
import { syncCartMarketingConsent } from './collect'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const HOUR = 3_600_000
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString()
const click = (hours: number, over: Partial<AdClickTouch> = {}): AdClickTouch => ({
  channel: 'paid_social',
  source: 'ig',
  campaign: 'Waimers Retargeting Dec',
  ad: 'New Sales ad',
  at: ago(hours),
  ...over,
})
const direct = (over: Partial<Attribution> = {}): Attribution => ({
  channel: 'direct',
  at: ago(0),
  ...over,
})

type Shop = { storeId: string; variantId: string }

async function shop(slug = 'w'): Promise<Shop> {
  const [s] = await owner.insert(store).values({ slug, name: slug }).returning()
  const storeId = s?.id as string
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'p', title: 'P', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p?.id as string, title: 'V', pricePaise: 49_900 })
    .returning()
  const variantId = v?.id as string
  await owner.insert(inventoryLevel).values({ storeId, variantId, onHand: 50 })
  return { storeId, variantId }
}

async function newCart(s: Shop, values: Partial<typeof cart.$inferInsert> = {}) {
  const [c] = await owner
    .insert(cart)
    .values({ storeId: s.storeId, ...values })
    .returning()
  const cartId = c?.id as string
  await owner.insert(cartLine).values({
    storeId: s.storeId,
    cartId,
    variantId: s.variantId,
    quantity: 1,
    unitPricePaise: 49_900,
  })
  return cartId
}

const checkout = {
  email: 'Asha@Example.com',
  phone: '9876543210',
  name: 'Asha Rao',
  address: { line1: '1 MG Road', city: 'Pune', stateCode: 'MH', pincode: '411001' },
}

async function place(s: Shop, cartId: string, over: Partial<PlaceOrderInput> = {}) {
  const r = await placeOrderAndPay(app, s.storeId, {
    cartId,
    paymentProvider: new FakePaymentProvider({ mode: 'capture', id: 'cod' }),
    checkout,
    ...over,
  })
  const [o] = await owner.select().from(order).where(eq(order.id, r.orderId))
  if (!o) throw new Error('no order')
  return o
}

describe('the ad click on the order', () => {
  it('keeps the cart click beside the source, and drops one older than 7 days', async () => {
    const s = await shop()
    const mine = click(20)
    const kept = await place(s, await newCart(s, { attribution: direct({ adClick: mine }) }))
    expect(kept.attribution).toMatchObject({ channel: 'direct', adClick: mine })
    expect(kept.attribution?.adClick?.matchedBy).toBeUndefined()
    const s2 = await shop('two')
    const old = await place(
      s2,
      await newCart(s2, { attribution: direct({ adClick: click(8 * 24) }) }),
    )
    expect(old.attribution).toMatchObject({ channel: 'direct' })
    expect(old.attribution).not.toHaveProperty('adClick')
  })

  it('a later touch on the cart never loses the click; a no does', async () => {
    const s = await shop()
    const cartId = await newCart(s, { attribution: direct({ adClick: click(5) }) })
    const read = async () => (await owner.select().from(cart).where(eq(cart.id, cartId)))[0]
    await withStore(app, s.storeId, (tx) =>
      setCartAttribution(tx, cartId, { channel: 'email', source: 'newsletter', at: ago(0) }),
    )
    expect((await read())?.attribution).toMatchObject({
      channel: 'email',
      adClick: { ad: 'New Sales ad' },
    })
    await withStore(app, s.storeId, (tx) =>
      setCartAttribution(tx, cartId, direct({ adClick: click(1, { ad: 'Claw ad' }) })),
    )
    expect((await read())?.attribution?.adClick?.ad).toBe('Claw ad')
    await withStore(app, s.storeId, (tx) => dropCartAdClick(tx, cartId))
    expect((await read())?.attribution).not.toHaveProperty('adClick')
  })

  it.each([
    ['email, whatever its case', { email: 'asha@example.com' }],
    ['phone, however it is written', { phone: '+91 98765-43210' }],
  ])('finds a click on another cart with the same %s', async (_what, contact) => {
    const s = await shop()
    await newCart(s, { ...contact, attribution: direct({ adClick: click(30) }) })
    await newCart(s, { ...contact, attribution: direct({ adClick: click(3, { ad: 'Claw ad' }) }) })
    const o = await place(s, await newCart(s, { attribution: direct() }))
    expect(o.attribution).toMatchObject({
      channel: 'direct',
      adClick: { ad: 'Claw ad', matchedBy: 'contact' },
    })
  })

  it('an order whose visit was not recorded keeps the click and no channel', async () => {
    const s = await shop()
    await newCart(s, { phone: '9876543210', attribution: direct({ adClick: click(3) }) })
    const o = await place(s, await newCart(s))
    expect(Object.keys(o.attribution ?? {})).toEqual(['adClick'])
  })

  it('never matches another store, another person, an old click or a shopper who said no', async () => {
    const s = await shop()
    const other = await shop('other')
    const mine = { email: 'asha@example.com' }
    await newCart(other, { ...mine, attribution: direct({ adClick: click(3) }) })
    await newCart(s, { email: 'ravi@example.com', attribution: direct({ adClick: click(3) }) })
    await newCart(s, { ...mine, attribution: direct({ adClick: click(8 * 24) }) })
    const none = await place(s, await newCart(s))
    expect(none.attribution).toBeNull()
    const s3 = await shop('three')
    await newCart(s3, { ...mine, attribution: direct({ adClick: click(3) }) })
    const no = await place(s3, await newCart(s3, { attribution: direct({ adClick: click(2) }) }), {
      adClickDeclined: true,
    })
    expect(no.attribution).toEqual({ channel: 'direct', at: expect.any(String) })
  })
})

describe('fbc from the cart to the order', () => {
  const fbc = 'fb.1.1792800000000.IwAR2abc'
  const yes = { marketing: true, analytics: true, version: 1 }
  const tracking = { fbc, consent: { ...yes, at: ago(1) } }

  it('keeps it when the checkout request has no cookie', async () => {
    const s = await shop()
    const cartId = await newCart(s, { tracking })
    await withStore(app, s.storeId, (tx) =>
      syncCartMarketingConsent(tx, cartId, { consent: yes }, new Date()),
    )
    expect((await place(s, cartId)).tracking?.fbc).toBe(fbc)
  })

  it("Buy it now takes it from the shopper's cart, or from the cookie at checkout", async () => {
    const s = await shop()
    const own = await newCart(s, { tracking })
    const fromCart = await withStore(app, s.storeId, (tx) =>
      createBuyNowCart(
        { storeId: s.storeId, tx },
        { variantId: s.variantId, quantity: 1, fromCartId: own },
      ),
    )
    expect((await place(s, fromCart)).tracking?.fbc).toBe(fbc)
    const s2 = await shop('two')
    const alone = await withStore(app, s2.storeId, async (tx) => {
      const ctx = { storeId: s2.storeId, tx }
      const id = await createBuyNowCart(ctx, { variantId: s2.variantId, quantity: 1 })
      await syncCartMarketingConsent(tx, id, { consent: yes, fbc }, new Date())
      return id
    })
    expect((await place(s2, alone)).tracking?.fbc).toBe(fbc)
  })

  it('the checkout tick sends it only when the browser already had the cookie', async () => {
    const s = await shop()
    const tick = async (cookie: string | null) => {
      const cartId = await newCart(s)
      await withStore(app, s.storeId, (tx) =>
        syncCartMarketingConsent(
          tx,
          cartId,
          { consent: null, fbc: cookie, shareOrder: true },
          new Date(),
        ),
      )
      const [c] = await owner.select().from(cart).where(eq(cart.id, cartId))
      return c?.tracking
    }
    expect(await tick(fbc)).toMatchObject({ fbc, orderSharing: { source: 'checkout' } })
    // The click waits in localStorage until a yes on the banner: the tick alone does not read it.
    expect((await tick(null))?.fbc).toBeUndefined()
  })

  it('a checkout draft keeps it; the same items from a browser without it write over it', async () => {
    const s = await shop()
    await owner.update(store).set({ payments: { unpaidAsDrafts: 'on' } })
    const transfer = new ManualPaymentProvider({ upiId: 'shop@hdfcbank', payeeName: 'Shop' })
    const draft = await place(s, await newCart(s, { tracking }), { paymentProvider: transfer })
    expect(draft.status).toBe('draft')
    expect(draft.tracking?.fbc).toBe(fbc)
    const again = await place(
      s,
      await newCart(s, { tracking: { consent: { ...yes, at: ago(0) } } }),
      { paymentProvider: transfer },
    )
    expect(again.id).toBe(draft.id)
    expect(again.tracking?.fbc).toBeUndefined()
  })
})
