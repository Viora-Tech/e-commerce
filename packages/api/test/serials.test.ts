/** Serial numbers over the API: who may read and change them, customer names, the app's sign-in,
 *  and the optional serials on receiving, packing, booking and returns. */
import { createMerchantAuth } from '@commerce/auth'
import { createMemoryRateLimitStore, type Permission, permissions } from '@commerce/core'
import {
  createDb,
  orderLine,
  product,
  purchaseOrder,
  purchaseOrderLine,
  role,
  rolePermission,
  shipment,
  store,
  storeMember,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { must, type SerialShop, seedSerialShop } from '../../core/src/serials/serials.fixture'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const sent: string[] = []
const auth = createMerchantAuth({
  db: app,
  baseURL: 'http://localhost:3200',
  secret: 'test-secret-test-secret-test-secret-1234',
  sendOtp: async (m) => {
    sent.push(m.otp)
  },
  sendInvite: async () => undefined,
})

let shop: SerialShop
let organizationId: string
let boss: ApiContext

const contextOf = (headers = new Headers()): ApiContext => ({
  db: app,
  auth,
  headers,
  rateLimit: createMemoryRateLimitStore(),
  notifications: { add: async () => undefined },
})

async function signIn(email: string) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: must(sent.at(-1)) },
    asResponse: true,
  })
  return new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
}

/** A member of the shop who holds only these permissions. */
async function member(email: string, held: Permission[]) {
  const headers = await signIn(email)
  const userId = must(await auth.api.getSession({ headers })).user.id
  await auth.api.addMember({ body: { userId, role: 'member', organizationId } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const slug = must(email.split('@')[0])
  const [r] = await owner
    .insert(role)
    .values({ storeId: shop.storeId, slug, name: slug })
    .returning()
  await owner
    .insert(rolePermission)
    .values(held.map((permission) => ({ storeId: shop.storeId, roleId: must(r).id, permission })))
  await owner
    .insert(storeMember)
    .values({ storeId: shop.storeId, userId, roleId: must(r).id })
    .onConflictDoUpdate({
      target: [storeMember.storeId, storeMember.userId],
      set: { roleId: must(r).id },
    })
  return contextOf(headers)
}

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
  shop = await seedSerialShop(owner, app)
  const headers = await signIn('boss@example.com')
  const org = await auth.api.createOrganization({
    headers,
    body: { name: 'Waimers', slug: 'waimers' },
  })
  organizationId = must(org).id
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  await owner.update(store).set({ organizationId }).where(eq(store.id, shop.storeId))
  boss = contextOf(headers)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const mouseOrder = async () => {
  const o = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
  return { orderId: o.id, number: o.number, lineId: must(o.lines[0]) }
}
const forbidden = { code: 'FORBIDDEN' }

describe('serials router', () => {
  it('adds a pasted list, finds, corrects, lists and writes off', async () => {
    const context = { context: boss }
    const added = await call(
      appRouter.serials.add,
      { variantId: shop.black, serials: ['HL-1'], list: 'HL-2\nHL-3, hl-1' },
      context,
    )
    expect(added.added.map((a) => a.serial)).toEqual(['HL-1', 'HL-2', 'HL-3'])
    expect(added.refused).toMatchObject([{ serial: 'hl-1', reason: 'twice' }])

    const [unit] = await call(appRouter.serials.find, { serial: ' hl-2 ' }, context)
    const { id } = must(unit)
    await expect(
      call(appRouter.serials.correct, { id, serial: 'HL-3' }, context),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      data: { code: 'SERIAL_TAKEN', serial: 'HL-3' },
    })
    await call(appRouter.serials.correct, { id, serial: 'HL-9' }, context)
    const one = await call(appRouter.serials.get, { id }, context)
    expect(one).toMatchObject({ serial: 'HL-9', status: 'in_stock' })
    expect(one.life.some((e) => e.author === 'boss@example.com')).toBe(true)

    await call(appRouter.serials.writeOff, { ids: [id], reason: 'Damaged' }, context)
    const list = await call(appRouter.serials.list, { tab: 'in_stock' }, context)
    expect(list.total).toBe(2)
    for (const [sort, first] of [
      ['serial', 'HL-1'],
      ['serial_desc', 'HL-9'],
    ] as const) {
      const sorted = await call(appRouter.serials.list, { sort }, context)
      expect(must(sorted.rows[0]).serial).toBe(first)
    }
    expect(await call(appRouter.serials.totals, undefined, context)).toMatchObject({
      inStock: 2,
      writtenOff: 1,
    })
    await expect(call(appRouter.serials.get, { id: shop.black }, context)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      data: { code: 'SERIAL_NOT_FOUND' },
    })
  })

  it('reading needs inventory.read, changing inventory.write, packing and claims orders.read', async () => {
    const { orderId } = await mouseOrder()
    const stock = { context: await member('stock@example.com', [permissions.INVENTORY_READ]) }
    const desk = { context: await member('desk@example.com', [permissions.ORDERS_READ]) }
    await call(appRouter.serials.list, {}, stock)
    await expect(
      call(appRouter.serials.add, { variantId: shop.black, serials: ['X'] }, stock),
    ).rejects.toMatchObject(forbidden)
    await expect(call(appRouter.serials.getForOrder, { orderId }, stock)).rejects.toMatchObject(
      forbidden,
    )
    await expect(call(appRouter.serials.list, {}, desk)).rejects.toMatchObject(forbidden)
    const items = await call(appRouter.serials.getForOrder, { orderId }, desk)
    expect(items.items).toMatchObject([{ name: 'Hyperlight N / Black', toScan: 1 }])
    expect(
      await call(appRouter.serials.checkPackScan, { orderId, serial: 'X' }, desk),
    ).toMatchObject({ result: 'unknown' })
  })

  it('a customer’s name needs orders.read too, in the row, the life, the export and the search', async () => {
    await shop.add(shop.black, 'HL-1')
    const { orderId, lineId } = await mouseOrder()
    await call(
      appRouter.orders.fulfil,
      { orderId, lines: [{ lineId, quantity: 1 }], serials: [{ lineId, serials: ['HL-1'] }] },
      { context: boss },
    )
    const stock = { context: await member('stock@example.com', [permissions.INVENTORY_READ]) }
    const rows = await call(appRouter.serials.list, { search: 'asha' }, { context: boss })
    expect(rows.rows[0]?.order?.customerName).toBe('Asha Verma')
    const id = must(rows.rows[0]).id
    expect((await call(appRouter.serials.list, { search: 'asha' }, stock)).total).toBe(0)
    const seen = [
      await call(appRouter.serials.list, {}, stock),
      await call(appRouter.serials.find, { serial: 'HL-1' }, stock),
      await call(appRouter.serials.get, { id }, stock),
      await call(appRouter.serials.exportRows, {}, stock),
    ]
    expect(JSON.stringify(seen)).not.toMatch(/asha|9999999999|MG Road/i)
  })

  it('works with the merchant app’s sign-in', async () => {
    await shop.add(shop.black, 'HL-1')
    const email = 'boss@example.com'
    await call(appRouter.mobileAuth.requestCode, { email }, { context: contextOf() })
    const tokens = await call(
      appRouter.mobileAuth.verifyCode,
      { email, otp: must(sent.at(-1)), deviceName: 'Phone' },
      { context: contextOf() },
    )
    const phone = contextOf(new Headers({ authorization: `Bearer ${tokens.accessToken}` }))
    const found = await call(appRouter.serials.find, { serial: 'HL-1' }, { context: phone })
    expect(found).toMatchObject([{ serial: 'HL-1', product: { title: 'Hyperlight N' } }])
  })
})

describe('serials on the calls that move stock', () => {
  it('receives a purchase order with serials, and without them as before', async () => {
    const [po] = await owner
      .insert(purchaseOrder)
      .values({
        storeId: shop.storeId,
        number: 1,
        status: 'ordered',
        supplierName: 'Viora',
        locationId: await shop.locationId(),
      })
      .returning()
    const { id } = must(po)
    const [line] = await owner
      .insert(purchaseOrderLine)
      .values({
        storeId: shop.storeId,
        purchaseOrderId: id,
        variantId: shop.black,
        quantity: 3,
        unitCostPaise: 100,
      })
      .returning()
    // The receive screen asks for serials only on lines that track them.
    const opened = await call(appRouter.purchaseOrders.get, { id }, { context: boss })
    expect(must(opened.lines[0]).trackSerials).toBe(true)
    const receive = (accepted: number, serials?: string[]) =>
      call(
        appRouter.purchaseOrders.receive,
        { id, receipts: [{ lineId: must(line).id, accepted, rejected: 0, serials }] },
        { context: boss },
      )
    expect(await receive(1)).toMatchObject({ serials: { added: 0, refused: [] } })
    await expect(receive(1, ['A', 'B'])).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      data: { code: 'SERIAL_TOO_MANY' },
    })
    expect(await receive(2, ['HL-1', 'HL-2'])).toMatchObject({ serials: { added: 2 } })
    expect(await shop.onHand(shop.black)).toBe(13)
  })

  it('packs the whole order, and says why a scan is refused', async () => {
    await shop.add(shop.black, 'HL-1')
    const a = await mouseOrder()
    const b = await mouseOrder()
    const pack = ({ orderId, lineId }: typeof a, serial: string) =>
      call(
        appRouter.orders.fulfilAll,
        { orderId, courier: 'DTDC', serials: [{ lineId, serials: [serial] }] },
        { context: boss },
      )
    await pack(a, 'HL-1')
    await expect(pack(b, 'HL-1')).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: `Serial HL-1 was already sold with order #${a.number}.`,
      data: { code: 'SERIAL_ALREADY_SOLD', serial: 'HL-1' },
    })
    const [left] = await owner.select().from(orderLine).where(eq(orderLine.id, b.lineId))
    expect(must(left).fulfilledQuantity).toBe(0)
  })

  it('books a label with serials; a wrong one is a 400 and books nothing', async () => {
    await shop.add(shop.black, 'HL-1')
    const { orderId, lineId } = await mouseOrder()
    const book = (serial: string) =>
      call(
        appRouter.orders.createShipment,
        { orderId, providerId: 'fake', serials: [{ lineId, serials: [serial] }] },
        { context: boss },
      )
    await expect(book('NOPE')).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      data: { code: 'SERIAL_UNKNOWN', serial: 'NOPE' },
    })
    expect(await owner.select().from(shipment)).toEqual([])
    await book('HL-1')
    expect((await shop.unit('HL-1')).status).toBe('sold')
  })

  it('books many orders, each with its own serials', async () => {
    await shop.add(shop.black, 'HL-1')
    const a = await mouseOrder()
    const b = await mouseOrder()
    const scans = (o: typeof a, serial: string) => ({
      serials: [{ lineId: o.lineId, serials: [serial] }],
    })
    const results = await call(
      appRouter.shipments.bulkBook,
      {
        orderIds: [a.orderId, b.orderId],
        perOrder: { [a.orderId]: scans(a, 'HL-1'), [b.orderId]: scans(b, 'NOPE') },
      },
      { context: boss },
    )
    const byOrder = new Map(results.map((r) => [r.orderId, r]))
    expect(byOrder.get(a.orderId)).toMatchObject({ ok: true })
    expect(byOrder.get(b.orderId)).toMatchObject({ ok: false })
    expect(JSON.stringify(byOrder.get(b.orderId))).toContain('NOPE')
    expect((await shop.unit('HL-1')).orderId).toBe(a.orderId)
  })

  it('turns the switch on from the product, and leaves it alone otherwise', async () => {
    const { pad } = shop
    const products = await owner.select().from(product).where(eq(product.title, 'Glide Pad'))
    const { id } = must(products[0])
    await call(appRouter.products.update, { id, trackSerials: true }, { context: boss })
    expect(await call(appRouter.products.get, { id }, { context: boss })).toMatchObject({
      trackSerials: true,
    })
    await call(appRouter.products.update, { id, vendor: 'Wai' }, { context: boss })
    await shop.add(pad, 'P-1')
    expect((await shop.unit('P-1')).status).toBe('in_stock')
  })
})
