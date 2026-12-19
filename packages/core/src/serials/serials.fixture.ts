/** SOURCE OF TRUTH: the shop the serial number tests share — WHAT: two products that track serials (a mouse in two colours, a keyboard), a pad that does not and a twin pack made of two mice, plus orders of them / WHY: packing, returns and receiving are tested on the same units */
import {
  address,
  customer,
  type Db,
  inventoryLevel,
  location,
  newId,
  order,
  orderLine,
  product,
  serialEvent,
  serialUnit,
  store,
  variant,
  variantComponent,
  withStore,
} from '@commerce/db'
import { asc, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { addSerials } from './add'

export const must = <T>(v: T | null | undefined): T => {
  if (v === undefined || v === null) throw new Error('seed')
  return v
}

let next = 2600

export async function seedSerialShop(owner: Db, app: Db) {
  const [s] = await owner
    .insert(store)
    .values({
      slug: `s-${newId().slice(-12)}`,
      name: 'Waimers',
      shipping: {
        enabled: ['fake'],
        policy: {
          originPincode: '131028',
          warehouse: { name: 'HQ', line1: 'Plot 4', city: 'Sonipat', state: 'HR', phone: '9' },
        },
      },
    })
    .returning()
  const storeId = must(s).id
  const run = <T>(fn: (ctx: StoreContext) => Promise<T>) =>
    withStore(app, storeId, (tx) => fn({ storeId, tx }))

  const addProduct = async (title: string, tracks: boolean, variants: string[], onHand = 10) => {
    const [p] = await owner
      .insert(product)
      .values({
        storeId,
        title,
        handle: `p-${newId()}`,
        status: 'active',
        vendor: title.split(' ')[0] as string,
        trackSerials: tracks,
      })
      .returning()
    const rows = await owner
      .insert(variant)
      .values(
        variants.map((v, position) => ({
          storeId,
          productId: must(p).id,
          title: v,
          sku: `${title}-${v}`.replace(/\s/g, '').toUpperCase(),
          pricePaise: 800000,
          position,
        })),
      )
      .returning()
    await owner
      .insert(inventoryLevel)
      .values(rows.map((r) => ({ storeId, variantId: r.id, onHand })))
    return { productId: must(p).id, ids: rows.map((r) => r.id) }
  }
  const mouse = await addProduct('Hyperlight N', true, ['Black', 'White'])
  const keyboard = await addProduct('Wooting 80HE', true, ['Default'])
  const pad = await addProduct('Glide Pad', false, ['Default'])
  const twin = await addProduct('Twin Pack', true, ['Default'], 0)
  await owner.insert(variantComponent).values({
    storeId,
    variantId: must(twin.ids[0]),
    componentVariantId: must(mouse.ids[0]),
    quantity: 2,
  })

  const [cu] = await owner
    .insert(customer)
    .values({ storeId, email: 'asha@example.com', name: 'Asha Verma' })
    .returning()
  const [to] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Asha Verma',
      line1: '12 MG Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560001',
      phone: '9999999999',
    })
    .returning()

  /** An open order holding its stock, as checkout leaves it. */
  const addOrder = async (items: { variantId: string; quantity: number }[]) => {
    next += 1
    const [o] = await owner
      .insert(order)
      .values({
        storeId,
        number: next,
        status: 'open',
        customerId: must(cu).id,
        subtotalPaise: 800000,
        totalPaise: 800000,
        paymentMethod: 'manual',
        paymentStatus: 'paid',
        checkoutPaidAt: new Date(),
        email: 'asha@example.com',
        shippingAddressId: must(to).id,
      })
      .returning()
    const lines = await owner
      .insert(orderLine)
      .values(
        items.map((i) => ({
          storeId,
          orderId: must(o).id,
          variantId: i.variantId,
          title: 'Item',
          variantTitle: 'Default',
          quantity: i.quantity,
          unitPricePaise: 800000,
        })),
      )
      .returning()
    return { id: must(o).id, number: must(o).number, lines: lines.map((l) => l.id) }
  }

  return {
    storeId,
    run,
    addOrder,
    black: must(mouse.ids[0]),
    white: must(mouse.ids[1]),
    keyboard: must(keyboard.ids[0]),
    pad: must(pad.ids[0]),
    twin: must(twin.ids[0]),
    mouseProduct: mouse.productId,
    keyboardProduct: keyboard.productId,
    add: (variantId: string, ...serials: string[]) =>
      run((ctx) => addSerials(ctx, { variantId, serials }, 'staff@example.com')),
    unit: async (serial: string) => {
      const [u] = await owner.select().from(serialUnit).where(eq(serialUnit.serial, serial))
      return must(u)
    },
    life: async (serial: string) =>
      (
        await owner
          .select({ kind: serialEvent.kind })
          .from(serialEvent)
          .innerJoin(serialUnit, eq(serialUnit.id, serialEvent.serialUnitId))
          .where(eq(serialUnit.serial, serial))
          .orderBy(asc(serialEvent.createdAt), asc(serialEvent.id))
      ).map((e) => e.kind),
    onHand: async (variantId: string) => {
      const [l] = await owner
        .select({ onHand: inventoryLevel.onHand })
        .from(inventoryLevel)
        .where(eq(inventoryLevel.variantId, variantId))
      return must(l).onHand
    },
    locationId: async () => {
      const [l] = await owner.select().from(location).where(eq(location.storeId, storeId))
      return must(l).id
    },
  }
}

export type SerialShop = Awaited<ReturnType<typeof seedSerialShop>>
