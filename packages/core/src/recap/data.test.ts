import {
  createDb,
  customer,
  discount,
  order,
  orderLine,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { recapAudience } from './audience'
import { issueRecapCode } from './codes'
import { clearRecapCache, recapFacts } from './data'
import { YearRecapSettingsSchema } from './schemas'
import { buildRecapStory } from './story'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const settings = YearRecapSettingsSchema.parse({})
const SECRET = 'test-settings-secret'

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
  clearRecapCache()
})

const uid = () => Math.random().toString(36).slice(2)

async function seedStore() {
  const [s] = await owner
    .insert(store)
    .values({ slug: `s-${uid()}`, name: 'Gear shop' })
    .returning()
  if (!s) throw new Error('seed')
  return s.id
}

async function seedVariant(storeId: string, title: string, vendor: string | null) {
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: `p-${uid()}`, title, status: 'active', vendor })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p?.id as string, title: 'Default', pricePaise: 100_000 })
    .returning()
  return v?.id as string
}

async function seedCustomer(storeId: string, over: Partial<typeof customer.$inferInsert> = {}) {
  const [c] = await owner
    .insert(customer)
    .values({
      storeId,
      email: `${uid()}@example.com`,
      name: 'Arjun Shah',
      acceptsMarketing: true,
      ...over,
    })
    .returning()
  return c?.id as string
}

let number = 1000
async function seedOrder(
  storeId: string,
  customerId: string,
  lines: { variantId: string; quantity: number }[],
  over: Partial<typeof order.$inferInsert> = {},
) {
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: number++,
      customerId,
      status: 'open',
      subtotalPaise: 100_000,
      totalPaise: 100_000,
      placedAt: new Date('2026-06-10T10:00:00Z'),
      ...over,
    })
    .returning()
  for (const l of lines) {
    await owner.insert(orderLine).values({
      storeId,
      orderId: o?.id as string,
      variantId: l.variantId,
      title: 'Line',
      quantity: l.quantity,
      unitPricePaise: 100_000,
    })
  }
  return o?.id as string
}

describe('recapFacts', () => {
  it('counts the year’s orders, leaves out cancelled, test and other-year orders', async () => {
    const storeId = await seedStore()
    const mouse = await seedVariant(storeId, 'X2 Mouse', 'Pulsar')
    const board = await seedVariant(storeId, '60HE', 'Wooting')
    const c = await seedCustomer(storeId)
    await seedOrder(storeId, c, [{ variantId: mouse, quantity: 1 }], {
      placedAt: new Date('2025-05-01T10:00:00Z'),
    })
    await seedOrder(storeId, c, [{ variantId: mouse, quantity: 2 }], { discountPaise: 30_000 })
    // Shown to the shopper in dollars; the shop's own paise columns still count.
    await seedOrder(storeId, c, [{ variantId: board, quantity: 1 }], {
      placedAt: new Date('2026-09-01T16:00:00Z'),
      presentmentCurrency: 'USD',
    })
    await seedOrder(storeId, c, [{ variantId: board, quantity: 5 }], { status: 'cancelled' })
    await seedOrder(storeId, c, [{ variantId: board, quantity: 5 }], { isTest: true })

    const facts = await withStore(app, storeId, (tx) =>
      recapFacts({ tx, storeId }, { customerId: c, year: 2026 }),
    )

    expect(facts.orders).toHaveLength(2)
    expect(facts.orders.map((o) => o.items)).toEqual([2, 1])
    expect(facts.firstName).toBe('Arjun')
    expect(facts.vendorsBefore).toEqual(['Pulsar'])
    expect(facts.firstOrderAt?.toISOString()).toBe('2025-05-01T10:00:00.000Z')
    expect(facts.images).toEqual({})

    const story = buildRecapStory(facts, settings)
    expect(story.kind).toBe('full')
    expect(story.items).toBe(3)
    // No photos on file: the product slide stays, with no picture. The title is the order
    // line's own (what the customer bought then), not today's product title.
    expect(story.slides.find((s) => s.id === 'product')).toMatchObject({
      title: 'Line',
      units: 2,
      image: null,
    })
    expect(story.slides.find((s) => s.id === 'brand')).toMatchObject({
      name: 'Pulsar',
      newToYou: 1,
    })
    expect(story.slides.find((s) => s.id === 'saved')).toMatchObject({ savedPaise: 30_000 })
  })

  it('gives a one-order customer the short story', async () => {
    const storeId = await seedStore()
    const board = await seedVariant(storeId, '60HE', 'Wooting')
    const c = await seedCustomer(storeId, { name: 'Meera' })
    await seedOrder(storeId, c, [{ variantId: board, quantity: 1 }])

    const facts = await withStore(app, storeId, (tx) =>
      recapFacts({ tx, storeId }, { customerId: c, year: 2026 }),
    )
    const story = buildRecapStory(facts, settings)

    expect(story.kind).toBe('one')
    expect(story.slides.map((s) => s.id)).toEqual(['pick', 'club', 'thanks'])
    expect(facts.store.newCustomers).toBe(1)
    expect(facts.points).toBeNull()
  })

  it('has no story for a customer with only a cancelled order', async () => {
    const storeId = await seedStore()
    const board = await seedVariant(storeId, '60HE', null)
    const c = await seedCustomer(storeId)
    await seedOrder(storeId, c, [{ variantId: board, quantity: 1 }], { status: 'cancelled' })
    const facts = await withStore(app, storeId, (tx) =>
      recapFacts({ tx, storeId }, { customerId: c, year: 2026 }),
    )
    expect(buildRecapStory(facts, settings).kind).toBe('none')
  })
})

describe('recapAudience', () => {
  it('sends email only to customers who said yes and never unsubscribed', async () => {
    const storeId = await seedStore()
    const v = await seedVariant(storeId, 'Pad', null)
    const yes = await seedCustomer(storeId, { email: 'yes@example.com' })
    const no = await seedCustomer(storeId, { email: 'no@example.com', acceptsMarketing: false })
    const gone = await seedCustomer(storeId, {
      email: 'gone@example.com',
      unsubscribedAt: new Date(),
    })
    const noOrders = await seedCustomer(storeId, { email: 'idle@example.com' })
    for (const c of [yes, no, gone]) await seedOrder(storeId, c, [{ variantId: v, quantity: 1 }])
    await seedOrder(storeId, yes, [{ variantId: v, quantity: 1 }])

    const run = (audience: 'all' | 'repeat' | 'first', kind: 'email' | 'whatsapp') =>
      withStore(app, storeId, (tx) =>
        recapAudience({ tx, storeId }, { year: 2026, audience, kind }, SECRET),
      )

    expect((await run('all', 'email')).map((m) => m.to)).toEqual(['yes@example.com'])
    expect(await run('first', 'email')).toEqual([])
    expect((await run('repeat', 'email')).map((m) => m.to)).toEqual(['yes@example.com'])
    expect(await run('all', 'whatsapp')).toEqual([])
    expect(noOrders).toBeTruthy()
  })
})

describe('issueRecapCode', () => {
  it('makes one one-use code for that customer, and finds it again on a retry', async () => {
    const storeId = await seedStore()
    const c = await seedCustomer(storeId)
    const input = {
      customerId: c,
      year: 2026,
      prefix: 'THANKS',
      gift: settings.oneOrderGift,
      endsAt: new Date('2027-01-31T18:30:00Z'),
      title: 'Year recap 2026',
    }
    const code = await withStore(app, storeId, (tx) => issueRecapCode(tx, storeId, input))
    const again = await withStore(app, storeId, (tx) => issueRecapCode(tx, storeId, input))
    expect(again).toBe(code)
    // Readable: the prefix, then 8 letters and digits that cannot be misread.
    expect(code).toMatch(/^THANKS-[A-HJ-NP-Z2-9]{8}$/)

    const rows = await owner.select().from(discount).where(eq(discount.storeId, storeId))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      code,
      method: 'fixed',
      value: 30_000,
      minSubtotalPaise: 200_000,
      usageLimit: 1,
      usagePerCustomer: 1,
      customerEligibility: 'customers',
      eligibleIds: [c],
      status: 'active',
    })
  })

  it('stores a percent gift in hundredths and makes nothing for none', async () => {
    const storeId = await seedStore()
    const c = await seedCustomer(storeId)
    const base = {
      customerId: c,
      year: 2026,
      prefix: 'THANKS',
      endsAt: new Date('2027-02-01'),
      title: 'Recap',
    }
    await withStore(app, storeId, (tx) =>
      issueRecapCode(tx, storeId, { ...base, gift: settings.gift }),
    )
    const none = await withStore(app, storeId, (tx) =>
      issueRecapCode(tx, storeId, {
        ...base,
        customerId: c,
        gift: { ...settings.gift, kind: 'none' },
      }),
    )
    expect(none).toBeNull()
    const [row] = await owner.select().from(discount).where(eq(discount.storeId, storeId))
    expect(row).toMatchObject({ method: 'percent', value: 1000 })
  })
})
