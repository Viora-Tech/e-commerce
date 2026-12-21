/** SOURCE OF TRUTH: shipping.packages tests — WHAT: Settings › Shipping & delivery › Packages: list with counts, add, edit, duplicate, make main, delete / WHY: one package changes at a time, products never keep a removed one, and nothing else in the shipping settings moves */
import { createMerchantAuth } from '@commerce/auth'
import { createDb, product, store, variant } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const sent: { otp: string }[] = []
const auth = createMerchantAuth({
  db: app,
  baseURL: 'http://localhost:3200',
  secret: 'test-secret-test-secret-test-secret-1234',
  sendOtp: async (m) => {
    sent.push(m)
  },
})

const box = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  lengthCm: 21,
  widthCm: 13,
  heightCm: 9,
  weightGrams: 100,
  ...over,
})

const MICE = box('mice', { isDefault: true })
const PADS = box('pads', { lengthCm: 64, widthCm: 64, heightCm: 8, weightGrams: 500 })
const MAIL = box('mail', { kind: 'envelope', lengthCm: 24, widthCm: 18, heightCm: 1 })

async function merchant(email: string, slug: string, boxPresets: unknown[] = [MICE, PADS, MAIL]) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: sent.at(-1)?.otp as string },
    asResponse: true,
  })
  const headers = new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
  const org = await auth.api.createOrganization({ headers, body: { name: slug, slug } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId: org?.id as string } })
  const [s] = await owner
    .insert(store)
    .values({
      slug,
      name: slug,
      organizationId: org?.id as string,
      shipping: {
        enabled: ['fake'],
        inactive: ['fake'],
        providers: { fake: { token: 'enc:v1:as-stored' } },
        policy: { cutoff: '16:30', holidays: ['01-26'] },
        kept: 'a key this version does not know',
        boxPresets,
      },
    })
    .returning()
  const ctx = {
    db: app,
    auth,
    headers,
    notifications: { add: async () => undefined },
  } as ApiContext
  return { ctx, storeId: s?.id as string }
}

/** One product with a variant per entry: its box, and whether the variant is archived. */
async function seedProduct(
  storeId: string,
  title: string,
  boxes: (string | null | { box: string; archived: true })[],
) {
  const [p] = await owner
    .insert(product)
    .values({ storeId, title, handle: title.toLowerCase(), status: 'active' })
    .returning()
  const productId = p?.id as string
  await owner.insert(variant).values(
    boxes.map((b, i) => {
      const archived = b !== null && typeof b === 'object'
      return {
        storeId,
        productId,
        title: `V${i}`,
        position: i,
        boxPresetId: archived ? b.box : b,
        ...(archived ? { archivedAt: new Date() } : {}),
      }
    }),
  )
  return productId
}

type Stored = Record<string, unknown> & {
  boxPresets: { id: string; name: string; isDefault?: boolean }[]
}

const stored = async (storeId: string) =>
  (await owner.select({ shipping: store.shipping }).from(store).where(eq(store.id, storeId)))[0]
    ?.shipping as Stored

const mainIds = async (storeId: string) =>
  (await stored(storeId)).boxPresets.filter((b) => b.isDefault).map((b) => b.id)

const boxesOf = async (productId: string) =>
  (
    await owner
      .select({ box: variant.boxPresetId, position: variant.position })
      .from(variant)
      .where(eq(variant.productId, productId))
  )
    .sort((a, b) => a.position - b.position)
    .map((v) => v.box)

const NEW = {
  name: 'Monitor',
  kind: 'box' as const,
  lengthCm: 70,
  widthCm: 20,
  heightCm: 45,
  weightGrams: 900,
  costPaise: 12_000,
}

const packages = appRouter.shipping.packages

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('shipping.packages list', () => {
  it('counts products, not variants, and gives the main one those in a package that is gone', async () => {
    const a = await merchant('l@example.com', 'pk-l')
    await seedProduct(a.storeId, 'Glass', ['pads', 'pads'])
    await seedProduct(a.storeId, 'Mixed', ['pads', 'mice'])
    await seedProduct(a.storeId, 'Gone', ['removed-long-ago', 'mice'])
    await seedProduct(a.storeId, 'Old', [{ box: 'mail', archived: true }])
    const b = await merchant('l2@example.com', 'pk-l2')
    await seedProduct(b.storeId, 'Theirs', ['pads'])

    const res = await call(packages.list, undefined, { context: a.ctx })
    expect(res.limit).toBe(100)
    expect(res.packages.map((p) => [p.id, p.isMain, p.products])).toEqual([
      ['mice', true, 2],
      ['pads', false, 2],
      ['mail', false, 0],
    ])
  })

  it('treats the first package as main when none is marked', async () => {
    const a = await merchant('l3@example.com', 'pk-l3', [PADS, MAIL])
    const res = await call(packages.list, undefined, { context: a.ctx })
    expect(res.packages.map((p) => p.isMain)).toEqual([true, false])
  })
})

describe('shipping.packages changes', () => {
  it('adds one and leaves every other shipping setting as stored', async () => {
    const a = await merchant('c@example.com', 'pk-c')
    const { boxPresets: _old, ...before } = await stored(a.storeId)
    const { id } = await call(packages.create, NEW, { context: a.ctx })
    const { boxPresets, ...after } = await stored(a.storeId)
    expect(after).toEqual(before)
    expect(boxPresets).toHaveLength(4)
    expect(boxPresets.at(-1)).toMatchObject({ ...NEW, id, isDefault: false })
  })

  it('makes the first package the main one', async () => {
    const a = await merchant('c2@example.com', 'pk-c2', [])
    const { id } = await call(packages.create, NEW, { context: a.ctx })
    expect(await mainIds(a.storeId)).toEqual([id])
  })

  it('adds or edits one as the new main, and only one stays main', async () => {
    const a = await merchant('c3@example.com', 'pk-c3')
    const { id } = await call(packages.create, { ...NEW, main: true }, { context: a.ctx })
    expect(await mainIds(a.storeId)).toEqual([id])
    await call(packages.update, { id: 'pads', data: { ...NEW, main: true } }, { context: a.ctx })
    expect(await mainIds(a.storeId)).toEqual(['pads'])
    await call(packages.makeMain, { id: 'mail' }, { context: a.ctx })
    expect(await mainIds(a.storeId)).toEqual(['mail'])
    // Editing the main one without the switch keeps it main.
    await call(packages.update, { id: 'mail', data: { ...NEW, main: false } }, { context: a.ctx })
    expect(await mainIds(a.storeId)).toEqual(['mail'])
  })

  it('keeps an envelope flat, whatever height is sent', async () => {
    const a = await merchant('c4@example.com', 'pk-c4')
    await call(
      packages.update,
      { id: 'mail', data: { ...NEW, kind: 'envelope', heightCm: 12 } },
      { context: a.ctx },
    )
    const mail = (await stored(a.storeId)).boxPresets.find((b) => b.id === 'mail')
    expect(mail).toMatchObject({ kind: 'envelope', heightCm: 1 })
  })

  it('duplicates one beside itself, never as main', async () => {
    const a = await merchant('c5@example.com', 'pk-c5')
    await call(packages.duplicate, { id: 'mice' }, { context: a.ctx })
    const again = await call(packages.duplicate, { id: 'mice' }, { context: a.ctx })
    expect(again.name).toBe('mice copy 2')
    const names = (await stored(a.storeId)).boxPresets.map((b) => b.name)
    expect(names).toEqual(['mice', 'mice copy 2', 'mice copy', 'pads', 'mail'])
    expect(await mainIds(a.storeId)).toEqual(['mice'])
  })

  it('refuses sizes and names a package cannot have', async () => {
    const a = await merchant('c6@example.com', 'pk-c6')
    for (const bad of [{ name: '  ' }, { lengthCm: 0 }, { weightGrams: 0 }, { costPaise: -1 }]) {
      await expect(
        call(packages.create, { ...NEW, ...bad }, { context: a.ctx }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }
    expect((await stored(a.storeId)).boxPresets).toHaveLength(3)
  })

  it('stops at 100 packages', async () => {
    const full = Array.from({ length: 99 }, (_, i) => box(`b${i}`))
    const a = await merchant('c7@example.com', 'pk-c7', full)
    await call(packages.create, NEW, { context: a.ctx })
    await expect(call(packages.create, NEW, { context: a.ctx })).rejects.toThrow(/100 packages/)
    await expect(call(packages.duplicate, { id: 'b1' }, { context: a.ctx })).rejects.toThrow(
      /100 packages/,
    )
    expect((await stored(a.storeId)).boxPresets).toHaveLength(100)
  })

  it('keeps every change when several people save at once', async () => {
    const a = await merchant('c8@example.com', 'pk-c8')
    await Promise.all([
      call(packages.create, { ...NEW, name: 'One' }, { context: a.ctx }),
      call(packages.create, { ...NEW, name: 'Two' }, { context: a.ctx }),
      call(packages.update, { id: 'pads', data: { ...NEW, name: 'Three' } }, { context: a.ctx }),
      call(packages.makeMain, { id: 'mail' }, { context: a.ctx }),
    ])
    const names = (await stored(a.storeId)).boxPresets.map((b) => b.name)
    expect([...names].sort()).toEqual(['One', 'Three', 'Two', 'mail', 'mice'])
    expect(await mainIds(a.storeId)).toEqual(['mail'])
  })

  it('refuses to write over packages it cannot read', async () => {
    const a = await merchant('c9@example.com', 'pk-c9', [MICE, { ...PADS, kind: 'crate' }])
    await expect(call(packages.create, NEW, { context: a.ctx })).rejects.toThrow(
      /could not be read/,
    )
    expect((await stored(a.storeId)).boxPresets).toHaveLength(2)
  })
})

describe('shipping.packages delete', () => {
  it('moves every variant, archived ones too, to the chosen package', async () => {
    const a = await merchant('d@example.com', 'pk-d')
    const glass = await seedProduct(a.storeId, 'Glass', [
      'pads',
      { box: 'pads', archived: true },
      'mice',
      'removed-long-ago',
      null,
    ])
    const res = await call(packages.delete, { id: 'pads', moveTo: 'mail' }, { context: a.ctx })
    expect(res).toEqual({ products: 1 })
    expect(await boxesOf(glass)).toEqual(['mail', 'mail', 'mice', 'removed-long-ago', null])
    expect((await stored(a.storeId)).boxPresets.map((b) => b.id)).toEqual(['mice', 'mail'])
  })

  it('moves them to the main package when none is chosen', async () => {
    const a = await merchant('d2@example.com', 'pk-d2')
    const glass = await seedProduct(a.storeId, 'Glass', ['pads'])
    await call(packages.delete, { id: 'pads' }, { context: a.ctx })
    expect(await boxesOf(glass)).toEqual(['mice'])
  })

  it('refuses the main package, and a target that is not there, and changes nothing', async () => {
    const a = await merchant('d3@example.com', 'pk-d3')
    const glass = await seedProduct(a.storeId, 'Glass', ['pads', 'mice'])
    await expect(call(packages.delete, { id: 'mice' }, { context: a.ctx })).rejects.toThrow(/main/)
    for (const input of [
      { id: 'pads', moveTo: 'pads' },
      { id: 'pads', moveTo: 'nope' },
      { id: 'nope' },
    ]) {
      await expect(call(packages.delete, input, { context: a.ctx })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }
    expect(await boxesOf(glass)).toEqual(['pads', 'mice'])
    expect((await stored(a.storeId)).boxPresets).toHaveLength(3)
  })

  it("never touches another store's packages or products", async () => {
    const a = await merchant('d4@example.com', 'pk-d4')
    const b = await merchant('d5@example.com', 'pk-d5')
    const theirs = await seedProduct(b.storeId, 'Theirs', ['pads'])
    await call(packages.delete, { id: 'pads' }, { context: a.ctx })
    await call(packages.update, { id: 'mail', data: NEW }, { context: a.ctx })
    expect(await boxesOf(theirs)).toEqual(['pads'])
    expect((await stored(b.storeId)).boxPresets).toEqual([MICE, PADS, MAIL])
  })
})

describe('store.updateShipping', () => {
  const stalePage = async (ctx: ApiContext) => {
    const { settings } = await call(appRouter.store.getShipping, undefined, { context: ctx })
    return { ...settings, policy: { ...settings.policy, cutoff: '11:00' } }
  }

  it('never writes packages, so a page opened earlier cannot bring old ones back', async () => {
    const a = await merchant('u@example.com', 'pk-u')
    const stale = await stalePage(a.ctx)
    await call(packages.create, NEW, { context: a.ctx })
    await call(appRouter.store.updateShipping, stale, { context: a.ctx })
    const after = await stored(a.storeId)
    expect(after.boxPresets).toHaveLength(4)
    expect(after.policy).toMatchObject({ cutoff: '11:00' })
  })

  it('and a package saved at the same moment stays', async () => {
    const a = await merchant('u2@example.com', 'pk-u2')
    const stale = await stalePage(a.ctx)
    await Promise.all([
      call(appRouter.store.updateShipping, stale, { context: a.ctx }),
      call(packages.create, NEW, { context: a.ctx }),
      call(appRouter.store.updateShipping, stale, { context: a.ctx }),
    ])
    const after = await stored(a.storeId)
    expect(after.boxPresets).toHaveLength(4)
    expect(after.policy).toMatchObject({ cutoff: '11:00' })
  })
})
