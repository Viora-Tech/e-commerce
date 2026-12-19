/** SOURCE OF TRUTH: storefront cache on a sale tests — WHAT: what a real sale tells the page cache, from cart to packed or cancelled / WHY: one plain store id among the messages would drop every page */
import {
  cart,
  cartLine,
  createDb,
  discount,
  inventoryLevel,
  listenStorefrontCache,
  product,
  STOREFRONT_CACHE_CHANNEL,
  store,
  variant,
  variantComponent,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { fulfilAllLines } from '../order/fulfil'
import { placeOrderAndPay } from '../order/place-order'
import { cancelOrderByStaff } from '../order/staff-cancel'
import { FakePaymentProvider } from '../providers/payment'

/*
 * What a real sale tells the storefront's page cache, from the cart to the packed or cancelled
 * order: only "stock changed" (0303), so the pages shoppers are reading stay fast. One plain store
 * id among them would drop every page, so the whole list is compared.
 */

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
let storefront: { close: () => Promise<void> }

beforeAll(async () => {
  // A storefront of this code is listening; with none, the trigger keeps to the plain id.
  await new Promise<void>((live) => {
    storefront = listenStorefrontCache(process.env.DATABASE_URL as string, {
      onChange: () => undefined,
      onLive: live,
      onLost: () => undefined,
    })
  })
})

afterAll(async () => {
  await storefront.close()
  await Promise.all([owner.$client.end(), app.$client.end()])
})

beforeEach(() => resetDb(owner))

async function heardDuring(act: () => Promise<unknown>): Promise<string[]> {
  const got: string[] = []
  const { unlisten } = await owner.$client.listen(STOREFRONT_CACHE_CHANNEL, (p) => got.push(p))
  try {
    await act()
    await new Promise((r) => setTimeout(r, 300))
  } finally {
    await unlisten()
  }
  return [...new Set(got)]
}

/** A cart of one pack, whose stock comes from the single item (0290), with a discount on it. */
async function seed(usageLimit: number | null) {
  const [s] = await owner.insert(store).values({ slug: 'a', name: 'A' }).returning()
  const storeId = s?.id as string
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'skates', title: 'Skates', status: 'active' })
    .returning()
  const productId = p?.id as string
  const [single] = await owner
    .insert(variant)
    .values({ storeId, productId, title: 'Single', pricePaise: 50000 })
    .returning()
  await owner.insert(inventoryLevel).values({ storeId, variantId: single?.id as string, onHand: 9 })
  const [pack] = await owner
    .insert(variant)
    .values({ storeId, productId, title: 'Pack of 2', pricePaise: 90000 })
    .returning()
  await owner.insert(variantComponent).values({
    storeId,
    variantId: pack?.id as string,
    componentVariantId: single?.id as string,
    quantity: 2,
  })
  await owner
    .insert(discount)
    .values({ storeId, title: '5%', kind: 'automatic', method: 'percent', value: 500, usageLimit })
  const [c] = await owner.insert(cart).values({ storeId }).returning()
  await owner.insert(cartLine).values({
    storeId,
    cartId: c?.id as string,
    variantId: pack?.id as string,
    quantity: 1,
    unitPricePaise: 90000,
  })
  return { storeId, cartId: c?.id as string, singleId: single?.id as string }
}

const buy = (storeId: string, cartId: string) =>
  placeOrderAndPay(app, storeId, {
    cartId,
    paymentProvider: new FakePaymentProvider({ mode: 'capture' }),
  })

it('a paid order with a discount and a shared-stock pack says only "stock changed"', async () => {
  const { storeId, cartId, singleId } = await seed(null)
  let orderId = ''
  const sale = await heardDuring(async () => {
    orderId = (await buy(storeId, cartId)).orderId
  })
  expect(sale).toEqual([`${storeId}:stock`])
  // The sale really took the single item's stock and counted the discount.
  const [level] = await owner
    .select()
    .from(inventoryLevel)
    .where(eq(inventoryLevel.variantId, singleId))
  expect(level?.reserved).toBe(2)
  const [d] = await owner.select().from(discount).where(eq(discount.storeId, storeId))
  expect(d?.usedCount).toBe(1)

  const packed = await heardDuring(() =>
    withStore(app, storeId, (tx) => fulfilAllLines({ storeId, tx }, { orderId })),
  )
  expect(packed).toEqual([`${storeId}:stock`])
})

it('a cancelled order says only "stock changed" too', async () => {
  const { storeId, cartId } = await seed(null)
  const { orderId } = await buy(storeId, cartId)
  const heard = await heardDuring(() =>
    withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        { orderId, restock: true, notifyCustomer: false, refund: 'none', author: 'Staff' },
        [],
      ),
    ),
  )
  expect(heard).toEqual([`${storeId}:stock`])
})

it('the sale that uses a discount up drops the pages at once: they may show it', async () => {
  const { storeId, cartId } = await seed(1)
  const heard = await heardDuring(() => buy(storeId, cartId))
  expect(heard).toContain(storeId)
})
