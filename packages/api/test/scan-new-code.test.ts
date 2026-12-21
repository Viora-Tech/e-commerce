/** The phone app's "scan a new code": the same request never adds twice, a code never lands on two
 *  variants, stock follows the accepted serials, who may do it, and approval. */
import { createMerchantAuth } from '@commerce/auth'
import { createMemoryRateLimitStore, type Permission, permissions } from '@commerce/core'
import {
  aiAction,
  createDb,
  inventoryAdjustment,
  outboxEvent,
  role,
  roleApproval,
  rolePermission,
  serialUnit,
  stockRequest,
  store,
  storeActivity,
  storeMember,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { and, eq } from 'drizzle-orm'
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
let boss: { context: ApiContext }
let locationId: string

async function signIn(email: string) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: must(sent.at(-1)) },
    asResponse: true,
  })
  return new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
}

const contextOf = (headers: Headers): { context: ApiContext } => ({
  context: {
    db: app,
    auth,
    headers,
    rateLimit: createMemoryRateLimitStore(),
    notifications: { add: async () => undefined },
  },
})

/** A member who holds only these permissions; `asks` are ticked "Needs approval". */
async function member(email: string, held: Permission[], asks: Permission[] = []) {
  const headers = await signIn(email)
  const userId = must(await auth.api.getSession({ headers })).user.id
  await auth.api.addMember({ body: { userId, role: 'member', organizationId } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const slug = must(email.split('@')[0])
  const { storeId } = shop
  const [r] = await owner.insert(role).values({ storeId, slug, name: slug }).returning()
  const roleId = must(r).id
  await owner
    .insert(rolePermission)
    .values(held.map((permission) => ({ storeId, roleId, permission })))
  if (asks.length) {
    await owner
      .insert(roleApproval)
      .values(asks.map((permission) => ({ storeId, roleId, permission })))
  }
  await owner
    .insert(storeMember)
    .values({ storeId, userId, roleId })
    .onConflictDoUpdate({ target: [storeMember.storeId, storeMember.userId], set: { roleId } })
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
  locationId = await shop.locationId()
  // The first call sets up the member's role under a lock of its own. Done here, so the calls sent
  // at once below really run side by side.
  await call(appRouter.inventory.locations, undefined, boss)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const { inventory, serials } = appRouter
const CODE = '8901234567890'

type Add = { locationId: string; units: number }
const save = (
  over: Partial<{
    requestId: string
    variantId: string
    code: string
    expectedBarcode: string | null
    add: Add
  }> = {},
  as = boss,
) =>
  call(
    inventory.saveScannedCode,
    {
      requestId: crypto.randomUUID(),
      variantId: shop.black,
      code: CODE,
      expectedBarcode: null,
      ...over,
    },
    { ...as, path: ['inventory', 'saveScannedCode'] },
  )
const addUnits = (
  over: Partial<{
    requestId: string
    variantId: string
    locationId: string
    serials: string[]
    newStock: boolean
  }> = {},
  as = boss,
) =>
  call(
    serials.addWithStock,
    {
      requestId: crypto.randomUUID(),
      variantId: shop.black,
      locationId,
      serials: ['HL-1', 'HL-2'],
      newStock: true,
      ...over,
    },
    { ...as, path: ['serials', 'addWithStock'] },
  )

const refusal = (code: string, more: object = {}) => ({
  code: 'BAD_REQUEST',
  data: expect.objectContaining({ code, ...more }),
})
const barcodeOf = async (id: string) =>
  must((await owner.select().from(variant).where(eq(variant.id, id)))[0]).barcode
const moves = (variantId = shop.black) =>
  owner.select().from(inventoryAdjustment).where(eq(inventoryAdjustment.variantId, variantId))
const requests = () => owner.select().from(stockRequest)
const units = () => owner.select().from(serialUnit)

/** A variant of another shop, with that shop's location. */
async function otherShop() {
  const other = await seedSerialShop(owner, app)
  return { variantId: other.black, locationId: await other.locationId(), other }
}

describe('inventory.saveScannedCode', () => {
  it('saves the code, adds the units as received, and tells the search index', async () => {
    const saved = await save({ code: ` ${CODE} `, add: { locationId, units: 5 } })
    expect(saved).toEqual({ barcode: CODE, onHand: 15, replayed: false })
    expect(await barcodeOf(shop.black)).toBe(CODE)
    expect(await moves()).toMatchObject([{ delta: 5, reason: 'received', locationId }])
    const events = await owner
      .select()
      .from(outboxEvent)
      .where(eq(outboxEvent.storeId, shop.storeId))
    const productId = shop.mouseProduct
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'catalog.products_changed',
          payload: { productIds: [productId] },
        }),
        expect.objectContaining({ type: 'product.updated', payload: { productId } }),
      ]),
    )
    expect((await call(inventory.findByCode, { code: CODE }, boss))[0]).toMatchObject({
      variantId: shop.black,
      onHand: 15,
    })
  })

  it('saves only the code when no units are given', async () => {
    expect(await save()).toEqual({ barcode: CODE, onHand: null, replayed: false })
    expect(await shop.onHand(shop.black)).toBe(10)
  })

  it('gives the first answer again for the same request, logged once', async () => {
    const same = { requestId: crypto.randomUUID(), add: { locationId, units: 5 } }
    await save(same)
    // A sale in between: the answer is still the first one.
    await call(
      inventory.edit,
      { variantId: shop.black, locationId, mode: 'adjust', value: -2, reason: 'damaged' },
      boss,
    )
    expect(await save(same)).toEqual({ barcode: CODE, onHand: 15, replayed: true })
    expect(await shop.onHand(shop.black)).toBe(13)
    const log = await owner
      .select()
      .from(storeActivity)
      .where(eq(storeActivity.action, 'inventory.saveScannedCode'))
    expect(log).toMatchObject([{ resourceId: shop.black }])
  })

  it('adds once when the same request arrives several times at once', async () => {
    const same = { requestId: crypto.randomUUID(), add: { locationId, units: 5 } }
    const all = await Promise.all([save(same), save(same), save(same), save(same)])
    expect(all.filter((a) => !a.replayed)).toHaveLength(1)
    expect(all.map((a) => a.onHand)).toEqual([15, 15, 15, 15])
    expect(await shop.onHand(shop.black)).toBe(15)
    expect(await moves()).toHaveLength(1)
  })

  it('refuses the same request id with something else in it', async () => {
    const requestId = crypto.randomUUID()
    await save({ requestId, add: { locationId, units: 5 } })
    await expect(save({ requestId, add: { locationId, units: 6 } })).rejects.toMatchObject(
      refusal('REQUEST_ID_USED'),
    )
    await expect(addUnits({ requestId })).rejects.toMatchObject(refusal('REQUEST_ID_USED'))
    expect(await shop.onHand(shop.black)).toBe(15)
  })

  it('refuses when the barcode is not the one the caller saw, and adds nothing', async () => {
    await owner.update(variant).set({ barcode: 'OLD-1' }).where(eq(variant.id, shop.black))
    const requestId = crypto.randomUUID()
    const add = { locationId, units: 5 }
    await expect(save({ requestId, add })).rejects.toMatchObject(
      refusal('BARCODE_CHANGED', { barcode: 'OLD-1' }),
    )
    await expect(save({ add, expectedBarcode: 'OLDER' })).rejects.toMatchObject(
      refusal('BARCODE_CHANGED'),
    )
    expect([await barcodeOf(shop.black), await shop.onHand(shop.black)]).toEqual(['OLD-1', 10])
    // A refused request leaves nothing behind.
    expect(await requests()).toEqual([])
    expect((await save({ add, expectedBarcode: 'OLD-1' })).onHand).toBe(15)
    expect(await barcodeOf(shop.black)).toBe(CODE)
    // The variant already has this very barcode: fine, whatever the caller saw.
    expect(await save({ add })).toEqual({ barcode: CODE, onHand: 20, replayed: false })
  })

  it('refuses a code another variant has, but not one of an archived variant', async () => {
    await owner.update(variant).set({ barcode: 'abc-1' }).where(eq(variant.id, shop.white))
    await expect(save({ code: 'ABC-1', add: { locationId, units: 5 } })).rejects.toMatchObject(
      refusal('BARCODE_TAKEN', { variantName: 'Hyperlight N / White' }),
    )
    expect(await shop.onHand(shop.black)).toBe(10)
    // Its SKU answers to a scan too.
    await expect(save({ code: 'GLIDEPAD-DEFAULT' })).rejects.toMatchObject(
      refusal('BARCODE_TAKEN', { variantName: 'Glide Pad' }),
    )
    await owner.update(variant).set({ archivedAt: new Date() }).where(eq(variant.id, shop.white))
    expect((await save({ code: 'ABC-1' })).barcode).toBe('ABC-1')
  })

  it('puts one code on one variant when two are saved at once', async () => {
    const done = await Promise.allSettled([save(), save({ variantId: shop.white })])
    expect(done.map((d) => d.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(done.find((d) => d.status === 'rejected')).toMatchObject({
      reason: refusal('BARCODE_TAKEN'),
    })
    const codes = [await barcodeOf(shop.black), await barcodeOf(shop.white)]
    expect(codes.filter((c) => c === CODE)).toHaveLength(1)
  })

  it('adds no units to untracked stock or an item made from others, and saves no code then', async () => {
    const add = { locationId, units: 1 }
    await owner.update(variant).set({ trackInventory: false }).where(eq(variant.id, shop.pad))
    await expect(save({ variantId: shop.pad, add })).rejects.toMatchObject(
      refusal('STOCK_NOT_TRACKED'),
    )
    await expect(save({ variantId: shop.twin, add })).rejects.toMatchObject(
      refusal('MADE_FROM_OTHERS'),
    )
    expect(await barcodeOf(shop.pad)).toBeNull()
    expect((await save({ variantId: shop.twin })).barcode).toBe(CODE)
  })

  it("never reaches another shop's variant or location, nor takes its codes into account", async () => {
    const { variantId, locationId: theirs, other } = await otherShop()
    await expect(save({ variantId })).rejects.toMatchObject(refusal('VARIANT_NOT_FOUND'))
    await expect(save({ add: { locationId: theirs, units: 1 } })).rejects.toMatchObject(
      refusal('LOCATION_NOT_FOUND'),
    )
    expect([await barcodeOf(variantId), await barcodeOf(shop.black)]).toEqual([null, null])
    await owner.update(variant).set({ barcode: CODE }).where(eq(variant.id, variantId))
    expect((await save()).barcode).toBe(CODE)
    expect(await other.onHand(variantId)).toBe(10)
  })

  it('needs products.write, and inventory.write only to add units', async () => {
    const add = { locationId, units: 5 }
    const editor = await member('editor@example.com', [permissions.PRODUCTS_WRITE])
    await expect(save({ add }, editor)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      data: { required: 'inventory.write' },
    })
    expect(await barcodeOf(shop.black)).toBeNull()
    expect((await save({}, editor)).barcode).toBe(CODE)
    const counter = await member('counter@example.com', [permissions.INVENTORY_WRITE])
    await expect(save({ add }, counter)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('waits for approval when the role asks for it, then runs once', async () => {
    const helper = await member(
      'helper@example.com',
      [permissions.PRODUCTS_WRITE, permissions.INVENTORY_WRITE],
      [permissions.INVENTORY_WRITE],
    )
    const same = { requestId: crypto.randomUUID(), add: { locationId, units: 5 } }
    await expect(save(same, helper)).rejects.toMatchObject({ code: 'APPROVAL_QUEUED' })
    // Sent again while it waits: still one request.
    await expect(save(same, helper)).rejects.toMatchObject({
      code: 'APPROVAL_QUEUED',
      data: { alreadyRequested: true },
    })
    expect([await barcodeOf(shop.black), await shop.onHand(shop.black)]).toEqual([null, 10])
    const rows = await owner.select().from(aiAction).where(eq(aiAction.storeId, shop.storeId))
    expect(rows).toHaveLength(1)
    const done = await call(appRouter.ai.approveAction, { id: must(rows[0]).id }, boss)
    expect(done.status).toBe('executed')
    expect([await barcodeOf(shop.black), await shop.onHand(shop.black)]).toEqual([CODE, 15])
    // Only the code, no units: this role needs no approval for that.
    expect((await save({ expectedBarcode: CODE, code: 'NEW-2' }, helper)).barcode).toBe('NEW-2')
  })
})

describe('serials.addWithStock', () => {
  it('raises the count by the accepted serials only', async () => {
    await shop.add(shop.black, 'HL-1')
    const done = await addUnits({ serials: ['HL-1', 'HL-2', 'hl-2', 'HL-3'] })
    expect(done.added.map((a) => a.serial)).toEqual(['HL-2', 'HL-3'])
    expect(done.refused.map((r) => [r.serial, r.reason])).toEqual([
      ['hl-2', 'twice'],
      ['HL-1', 'in_stock'],
    ])
    expect(done).toMatchObject({ onHand: 12, replayed: false })
    expect(await moves()).toMatchObject([{ delta: 2, reason: 'received', locationId }])
    const none = await addUnits({ serials: ['HL-1'] })
    expect(none).toMatchObject({ added: [], onHand: 12 })
    expect(await moves()).toHaveLength(1)
  })

  it('leaves the stock alone for units already counted', async () => {
    const done = await addUnits({ newStock: false })
    expect(done).toMatchObject({ onHand: null, replayed: false })
    expect(done.added).toHaveLength(2)
    expect([await shop.onHand(shop.black), await moves()]).toEqual([10, []])
  })

  it('gives the first answer again, also when sent several times at once', async () => {
    const same = { requestId: crypto.randomUUID() }
    const all = await Promise.all([addUnits(same), addUnits(same), addUnits(same)])
    expect(all.filter((a) => !a.replayed)).toHaveLength(1)
    const [first] = all
    for (const a of [...all, await addUnits(same)]) {
      expect({ ...a, replayed: false }).toEqual({ ...must(first), replayed: false })
    }
    expect(must(first).added).toHaveLength(2)
    expect([await shop.onHand(shop.black), (await units()).length]).toEqual([12, 2])
    await expect(addUnits({ ...same, serials: ['HL-9'] })).rejects.toMatchObject(
      refusal('REQUEST_ID_USED'),
    )
    await expect(addUnits({ ...same, newStock: false })).rejects.toMatchObject(
      refusal('REQUEST_ID_USED'),
    )
  })

  it('counts a unit once when two people scan it at the same moment', async () => {
    const both = await Promise.all([
      addUnits({ serials: ['HL-1', 'HL-2'] }),
      addUnits({ serials: ['HL-2', 'HL-3'] }),
    ])
    expect(both.flatMap((b) => b.added)).toHaveLength(3)
    expect([await shop.onHand(shop.black), (await units()).length]).toEqual([13, 3])
  })

  it('refuses products that cannot take it, and changes nothing', async () => {
    await expect(addUnits({ variantId: shop.pad })).rejects.toMatchObject(refusal('SERIALS_OFF'))
    for (const newStock of [true, false]) {
      await expect(addUnits({ variantId: shop.twin, newStock })).rejects.toMatchObject(
        refusal('MADE_FROM_OTHERS'),
      )
    }
    await owner.update(variant).set({ trackInventory: false }).where(eq(variant.id, shop.black))
    await expect(addUnits()).rejects.toMatchObject(refusal('STOCK_NOT_TRACKED'))
    expect([await units(), await requests(), await moves()]).toEqual([[], [], []])
    await expect(addUnits({ serials: [] })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it("needs inventory.write, and stays in its own shop's variants and locations", async () => {
    const editor = await member('editor@example.com', [
      permissions.PRODUCTS_WRITE,
      permissions.INVENTORY_READ,
    ])
    await expect(addUnits({}, editor)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const { variantId, locationId: theirs } = await otherShop()
    await expect(addUnits({ variantId })).rejects.toMatchObject(refusal('VARIANT_NOT_FOUND'))
    for (const newStock of [true, false]) {
      await expect(addUnits({ locationId: theirs, newStock })).rejects.toMatchObject(
        refusal('LOCATION_NOT_FOUND'),
      )
    }
    expect(await units()).toEqual([])
  })
})

describe('what the scan screens read', () => {
  it('says the barcode, serial tracking, stock tracking and made from others', async () => {
    await save()
    await owner.update(variant).set({ trackInventory: false }).where(eq(variant.id, shop.pad))
    const rows = await call(inventory.searchVariants, {}, boss)
    const facts = (id: string) => {
      const { barcode, trackSerials, trackInventory, madeFromOthers } = must(
        rows.find((r) => r.variantId === id),
      )
      return { barcode, trackSerials, trackInventory, madeFromOthers }
    }
    const mouse = { trackSerials: true, trackInventory: true, madeFromOthers: false }
    expect(facts(shop.black)).toEqual({ ...mouse, barcode: CODE })
    expect(facts(shop.white)).toEqual({ ...mouse, barcode: null })
    expect(facts(shop.pad)).toEqual({
      barcode: null,
      trackSerials: false,
      trackInventory: false,
      madeFromOthers: false,
    })
    expect(facts(shop.twin)).toMatchObject({ madeFromOthers: true })
    expect((await call(inventory.findByCode, { code: CODE }, boss))[0]).toMatchObject({
      ...mouse,
      barcode: CODE,
    })
    expect((await call(inventory.findByCode, { code: 'TWINPACK-DEFAULT' }, boss))[0]).toMatchObject(
      { madeFromOthers: true, trackSerials: true },
    )
  })

  it('finds a serial with its product, status and order', async () => {
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    await shop.add(shop.black, 'HL-7')
    await owner
      .update(serialUnit)
      .set({ status: 'sold', orderId: o.id, soldAt: new Date() })
      .where(and(eq(serialUnit.storeId, shop.storeId), eq(serialUnit.serial, 'HL-7')))
    const reader = await member('reader@example.com', [permissions.INVENTORY_READ])
    for (const [who, customerName] of [
      [boss, 'Asha Verma'],
      [reader, null],
    ] as const) {
      const [found] = await call(serials.find, { serial: 'hl-7' }, who)
      expect(found).toMatchObject({
        status: 'sold',
        product: { title: 'Hyperlight N', variantTitle: 'Black' },
        order: { number: o.number, placedAt: expect.any(Date), customerName },
      })
    }
  })
})
