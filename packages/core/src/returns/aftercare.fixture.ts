/** SOURCE OF TRUTH: the shop the exchange and warranty tests share — one product in three sizes (L owned, XL with one left, M none), a delivered paid order of one L / WHY: aftercare.test.ts and warranty.test.ts test the same order from two sides */
import {
  address,
  customer,
  type Db,
  inventoryLevel,
  order,
  orderLine,
  payment,
  product,
  productOption,
  productOptionValue,
  store,
  variant,
  variantOptionValue,
  withStore,
} from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { saveReturnPolicy } from './service'

let orderNumber = 900
const must = <T>(v: T | undefined): T => {
  if (v === undefined) throw new Error('seed')
  return v
}

/** `policy` is saved as the store's return rules; left out, both features stay off. */
export async function seedSwapShop(owner: Db, app: Db, policy?: Record<string, unknown>) {
  const s = must(
    (
      await owner
        .insert(store)
        .values({ slug: `x-${Math.random().toString(36).slice(2)}`, name: 'Waimers' })
        .returning()
    )[0],
  )
  const storeId = s.id
  const cu = must(
    (
      await owner
        .insert(customer)
        .values({ storeId, email: 'asha@example.com', name: 'Asha' })
        .returning()
    )[0],
  )
  const a = must(
    (
      await owner
        .insert(address)
        .values({
          storeId,
          name: 'Asha',
          line1: '12 MG Road',
          city: 'Bengaluru',
          stateCode: 'KA',
          pincode: '560001',
          phone: '9999999999',
        })
        .returning()
    )[0],
  )
  const p = must(
    (
      await owner
        .insert(product)
        .values({ storeId, handle: 'pad', title: 'Pad', status: 'active', vendor: 'Artisan' })
        .returning()
    )[0],
  )
  const option = must(
    (
      await owner
        .insert(productOption)
        .values({ storeId, productId: p.id, name: 'Size', position: 0 })
        .returning()
    )[0],
  )
  const ids: Record<'L' | 'XL' | 'M', string> = { L: '', XL: '', M: '' }
  for (const [position, size] of (['L', 'XL', 'M'] as const).entries()) {
    const v = must(
      (
        await owner
          .insert(variant)
          .values({
            storeId,
            productId: p.id,
            title: size,
            pricePaise: 100000,
            costPaise: 60000,
            position,
          })
          .returning()
      )[0],
    )
    const value = must(
      (
        await owner
          .insert(productOptionValue)
          .values({ storeId, optionId: option.id, value: size, position })
          .returning()
      )[0],
    )
    await owner
      .insert(variantOptionValue)
      .values({ storeId, variantId: v.id, optionValueId: value.id })
    await owner
      .insert(inventoryLevel)
      .values({ storeId, variantId: v.id, onHand: { L: 5, XL: 1, M: 0 }[size] })
    ids[size] = v.id
  }
  const shop = {
    storeId,
    customerId: cu.id,
    productId: p.id,
    addressId: a.id,
    variants: ids,
  }
  if (policy) {
    await withStore(app, storeId, (tx) => saveReturnPolicy({ storeId, tx }, policy))
  }
  return { ...shop, ...(await placeOrder(owner, shop)) }
}

type Shop = { storeId: string; customerId: string; addressId: string; variants: { L: string } }

/** One more delivered, paid order of one L. */
export async function placeOrder(
  owner: Db,
  shop: Shop,
  extra: Partial<typeof order.$inferInsert> = {},
) {
  orderNumber += 1
  const o = must(
    (
      await owner
        .insert(order)
        .values({
          storeId: shop.storeId,
          number: orderNumber,
          status: 'completed',
          customerId: shop.customerId,
          subtotalPaise: 100000,
          totalPaise: 100000,
          paymentMethod: 'manual',
          paymentStatus: 'paid',
          fulfillmentStatus: 'delivered',
          email: 'asha@example.com',
          shippingAddressId: shop.addressId,
          deliveredAt: new Date(),
          checkoutPaidAt: new Date(),
          ...extra,
        })
        .returning()
    )[0],
  )
  const line = must(
    (
      await owner
        .insert(orderLine)
        .values({
          storeId: shop.storeId,
          orderId: o.id,
          variantId: shop.variants.L,
          title: 'Pad',
          variantTitle: 'L',
          quantity: 1,
          fulfilledQuantity: 1,
          unitPricePaise: 100000,
        })
        .returning()
    )[0],
  )
  await owner.insert(payment).values({
    storeId: shop.storeId,
    orderId: o.id,
    provider: 'manual',
    providerRef: `ref_${o.id}`,
    status: 'captured',
    amountPaise: 100000,
  })
  return { orderId: o.id, lineId: line.id }
}

export async function stockOf(owner: Db, variantId: string) {
  const [row] = await owner
    .select({ onHand: inventoryLevel.onHand, reserved: inventoryLevel.reserved })
    .from(inventoryLevel)
    .where(and(eq(inventoryLevel.variantId, variantId)))
  return must(row)
}

export const storeRunner =
  (app: Db) =>
  <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
    withStore(app, storeId, (tx) => fn({ storeId, tx }))
