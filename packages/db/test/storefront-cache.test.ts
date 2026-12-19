import { eq, sql } from 'drizzle-orm'
import postgres from 'postgres'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDb } from '../src/client'
import { navigationMenu } from '../src/content-schema'
import { pixelConnection } from '../src/pixel-schema'
import { discount, inventoryLevel, product, store, variant } from '../src/schema'
import {
  announceStorefrontStart,
  listenStorefrontCache,
  parseStorefrontCachePayload,
  STOREFRONT_CACHE_CHANNEL,
  STOREFRONT_CACHE_EXEMPT,
  STOREFRONT_CACHE_SOFT_TABLES,
  STOREFRONT_CACHE_TABLES,
  STOREFRONT_LISTENER_NAME,
} from '../src/storefront-cache'
import { theme, themeFile, themeTemplate } from '../src/theme-schema'
import { withStore } from '../src/with-store'
import { resetDb } from './reset'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const listener = postgres(process.env.DATABASE_URL_OWNER as string, { max: 1 })

afterAll(async () => {
  await Promise.all([owner.$client.end(), app.$client.end(), listener.end()])
})

/** Collects notifications until `act` has committed and the server had time to deliver them. */
async function notificationsDuring(act: () => Promise<unknown>): Promise<string[]> {
  const got: string[] = []
  const { unlisten } = await listener.listen(STOREFRONT_CACHE_CHANNEL, (p) => got.push(p))
  try {
    await act()
    await new Promise((r) => setTimeout(r, 300))
  } finally {
    await unlisten()
  }
  return got
}

describe('storefront cache triggers', () => {
  it('classifies every table with a store_id: rendered (trigger) or exempt (reason)', async () => {
    const rows = await owner.execute<{ table_name: string }>(sql`
      select table_name from information_schema.columns
      where table_schema = 'public' and column_name = 'store_id' order by 1
    `)
    const rendered = new Set<string>(STOREFRONT_CACHE_TABLES)
    const unclassified = rows
      .map((r) => r.table_name)
      .filter((t) => !rendered.has(t) && !(t in STOREFRONT_CACHE_EXEMPT))
    expect(
      unclassified,
      'add the table to STOREFRONT_CACHE_TABLES (and a trigger migration) or STOREFRONT_CACHE_EXEMPT',
    ).toEqual([])
    const both = [...rendered].filter((t) => t in STOREFRONT_CACHE_EXEMPT)
    expect(both).toEqual([])
  })

  it('every rendered table (and store) carries the trigger, no exempt table does', async () => {
    const rows = await owner.execute<{ table_name: string; args: string }>(sql`
      select c.relname as table_name, encode(t.tgargs, 'escape') as args
      from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where t.tgname = 'storefront_cache_notify' order by 1
    `)
    const withTrigger = rows.map((r) => r.table_name)
    expect(withTrigger).toEqual(['store', ...STOREFRONT_CACHE_TABLES].sort())
    const soft = rows.filter((r) => r.args.startsWith('soft')).map((r) => r.table_name)
    expect(soft).toEqual([...STOREFRONT_CACHE_SOFT_TABLES])
  })
})

describe('storefront cache notifications', () => {
  let storeId: string

  beforeEach(async () => {
    await resetDb(owner)
    const [s] = await owner.insert(store).values({ slug: 'a', name: 'Store A' }).returning()
    if (!s) throw new Error('seed failed')
    storeId = s.id
  })

  it('a write to a rendered table notifies its store once, at commit', async () => {
    const got = await notificationsDuring(() =>
      withStore(app, storeId, async (tx) => {
        await tx
          .insert(navigationMenu)
          .values({ storeId, handle: 'main', title: 'Main', items: [] })
        await tx
          .insert(navigationMenu)
          .values({ storeId, handle: 'foot', title: 'Foot', items: [] })
      }),
    )
    expect(got).toEqual([storeId])
    expect(parseStorefrontCachePayload(got[0] as string)).toEqual({ storeId, kind: 'hard' })
  })

  it('sending a pixel event notifies nobody, changing the pixel does', async () => {
    const [pixel] = await owner
      .insert(pixelConnection)
      .values({ storeId, pixelId: '1234567890' })
      .returning()
    if (!pixel) throw new Error('seed failed')
    const sent = await notificationsDuring(() =>
      owner
        .update(pixelConnection)
        .set({ lastSentAt: new Date(), lastError: null, lastErrorAt: null })
        .where(eq(pixelConnection.id, pixel.id)),
    )
    expect(sent).toEqual([])
    const changed = await notificationsDuring(() =>
      owner
        .update(pixelConnection)
        .set({ status: 'paused' })
        .where(eq(pixelConnection.id, pixel.id)),
    )
    expect(changed).toEqual([storeId])
  })

  it('a rolled-back write notifies nobody', async () => {
    const got = await notificationsDuring(() =>
      withStore(app, storeId, async (tx) => {
        await tx
          .insert(navigationMenu)
          .values({ storeId, handle: 'main', title: 'Main', items: [] })
        throw new Error('roll back')
      }).catch(() => {}),
    )
    expect(got).toEqual([])
  })

  it('a theme draft save notifies nobody, publishing it does', async () => {
    const [t] = await owner
      .insert(theme)
      .values({ storeId, name: 'Live', role: 'main', settings: {} })
      .returning()
    if (!t) throw new Error('seed failed')
    const [tpl] = await owner
      .insert(themeTemplate)
      .values({ storeId, themeId: t.id, template: 'home', sections: { content: [] } })
      .returning()
    const [file] = await owner
      .insert(themeFile)
      .values({
        storeId,
        themeId: t.id,
        path: 'sections/hero.liquid',
        body: 'a',
        contentType: 'text/plain',
        size: 1,
        checksum: 'x',
      })
      .returning()
    if (!tpl || !file) throw new Error('seed failed')
    const drafted = await notificationsDuring(async () => {
      await owner
        .update(themeTemplate)
        .set({ draft: { content: [1] }, updatedAt: new Date() })
        .where(eq(themeTemplate.id, tpl.id))
      await owner.update(themeFile).set({ draftBody: 'b' }).where(eq(themeFile.id, file.id))
    })
    expect(drafted).toEqual([])
    const published = await notificationsDuring(() =>
      owner
        .update(themeTemplate)
        .set({ sections: sql`${themeTemplate.draft}`, draft: null, updatedAt: new Date() })
        .where(eq(themeTemplate.id, tpl.id)),
    )
    expect(published).toEqual([storeId])
    const fileSaved = await notificationsDuring(() =>
      owner
        .update(themeFile)
        .set({ body: 'b', draftBody: null, size: 1, checksum: 'y' })
        .where(eq(themeFile.id, file.id)),
    )
    expect(fileSaved).toEqual([storeId])
  })

  it('the store row notifies for settings, not for the order counter', async () => {
    const counter = await notificationsDuring(() =>
      owner
        .update(store)
        .set({ nextOrderNumber: sql`${store.nextOrderNumber} + 1` })
        .where(sql`${store.id} = ${storeId}`),
    )
    expect(counter).toEqual([])
    const renamed = await notificationsDuring(() =>
      owner.update(store).set({ name: 'Renamed' }).where(sql`${store.id} = ${storeId}`),
    )
    expect(renamed).toEqual([storeId])
  })
})

describe('stock notifications (0303)', () => {
  let storeId: string
  let levelId: string
  let discountId: string
  const open: postgres.Sql[] = []

  /** A process listening under `name`, as the code before (or after) 0303 does. */
  const listenAs = async (name: string) => {
    const sql = postgres(process.env.DATABASE_URL as string, {
      max: 1,
      connection: { application_name: name },
    })
    open.push(sql)
    await sql`select 1`
  }

  beforeEach(async () => {
    await resetDb(owner)
    const [s] = await owner.insert(store).values({ slug: 'a', name: 'Store A' }).returning()
    storeId = s?.id as string
    const [p] = await owner
      .insert(product)
      .values({ storeId, handle: 'mouse', title: 'Mouse', status: 'active' })
      .returning()
    const [v] = await owner
      .insert(variant)
      .values({ storeId, productId: p?.id as string, title: 'Black', pricePaise: 1000 })
      .returning()
    const [l] = await owner
      .insert(inventoryLevel)
      .values({ storeId, variantId: v?.id as string, onHand: 5 })
      .returning()
    levelId = l?.id as string
    const [d] = await owner
      .insert(discount)
      .values({
        storeId,
        title: '5%',
        kind: 'automatic',
        method: 'percent',
        value: 5,
        usageLimit: 3,
      })
      .returning()
    discountId = d?.id as string
  })

  afterEach(async () => {
    await Promise.all(open.splice(0).map((sql) => sql.end()))
  })

  // Through the app's own role, as the shop writes.
  const sell = () =>
    withStore(app, storeId, (tx) =>
      tx
        .update(inventoryLevel)
        .set({ reserved: sql`${inventoryLevel.reserved} + 1` })
        .where(eq(inventoryLevel.id, levelId)),
    )
  const setDiscount = (values: Partial<typeof discount.$inferInsert>) =>
    withStore(app, storeId, (tx) =>
      tx.update(discount).set(values).where(eq(discount.id, discountId)),
    )

  it('a stock write says so once every listener understands it', async () => {
    await listenAs(STOREFRONT_LISTENER_NAME)
    expect(await notificationsDuring(sell)).toEqual([`${storeId}:stock`])
  })

  it('sends the plain id while a process of the older code listens, in any deploy order', async () => {
    // Nobody yet, then only old code, then old and new side by side.
    expect(await notificationsDuring(sell)).toEqual([storeId])
    await listenAs('storefront-cache')
    expect(await notificationsDuring(sell)).toEqual([storeId])
    await listenAs(STOREFRONT_LISTENER_NAME)
    expect(await notificationsDuring(sell)).toEqual([storeId])
    // The old one is stopped: from the next write on, the new message.
    await open.shift()?.end()
    expect(await notificationsDuring(sell)).toEqual([`${storeId}:stock`])
  })

  it('a price edit in the same transaction as a stock write is still heard as an edit', async () => {
    await listenAs(STOREFRONT_LISTENER_NAME)
    const got = await notificationsDuring(() =>
      withStore(app, storeId, async (tx) => {
        await tx.update(inventoryLevel).set({ onHand: 9 }).where(eq(inventoryLevel.id, levelId))
        await tx.update(variant).set({ pricePaise: 900 })
      }),
    )
    expect(got.sort()).toEqual([storeId, `${storeId}:stock`])
  })

  it('a counted discount use is a stock change until it uses the discount up', async () => {
    await listenAs(STOREFRONT_LISTENER_NAME)
    const use = () => setDiscount({ usedCount: sql`${discount.usedCount} + 1` as never })
    expect(await notificationsDuring(use)).toEqual([`${storeId}:stock`])
    expect(await notificationsDuring(use)).toEqual([`${storeId}:stock`])
    // The third of three: the discount stops, so do the prices that show it.
    expect(await notificationsDuring(use)).toEqual([storeId])
    // A cancelled order gives one back.
    expect(await notificationsDuring(() => setDiscount({ usedCount: 2 }))).toEqual([storeId])
    expect(await notificationsDuring(() => setDiscount({ value: 10 }))).toEqual([storeId])
    expect(await notificationsDuring(() => setDiscount({ value: 11, usedCount: 1 }))).toEqual([
      storeId,
    ])
  })
})

describe('listenStorefrontCache', () => {
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 50))
    expect(check()).toBe(true)
  }

  it('reports changes, and a lost connection followed by a new live one', async () => {
    await resetDb(owner)
    const [s] = await owner.insert(store).values({ slug: 'a', name: 'Store A' }).returning()
    const storeId = s?.id as string
    const events: string[] = []
    const listener = listenStorefrontCache(process.env.DATABASE_URL as string, {
      onChange: (id, kind) => events.push(`change:${id === storeId}:${kind}`),
      onLive: () => events.push('live'),
      onLost: () => events.push('lost'),
    })
    try {
      await until(() => events.includes('live'))
      await withStore(app, storeId, (tx) =>
        tx.insert(navigationMenu).values({ storeId, handle: 'main', title: 'Main', items: [] }),
      )
      await until(() => events.includes('change:true:hard'))
      await owner.execute(sql`
        select pg_terminate_backend(pid) from pg_stat_activity
        where application_name = ${STOREFRONT_LISTENER_NAME} and datname = current_database()
      `)
      await until(() => events.filter((e) => e === 'live').length === 2)
      expect(events.indexOf('lost')).toBeGreaterThan(events.indexOf('change:true:hard'))
    } finally {
      await listener.close()
    }
  })

  it("hears a storefront's start, which no store cache takes for a change", async () => {
    const events: string[] = []
    const listener = listenStorefrontCache(process.env.DATABASE_URL as string, {
      onChange: () => events.push('change'),
      onLive: () => events.push('live'),
      onLost: () => events.push('lost'),
      onStorefrontStart: () => events.push('start'),
    })
    try {
      await until(() => events.includes('live'))
      await announceStorefrontStart(process.env.DATABASE_URL as string)
      await until(() => events.includes('start'))
      expect(events).not.toContain('change')
    } finally {
      await listener.close()
    }
  })
})

describe('parseStorefrontCachePayload', () => {
  it('reads hard, soft and stock payloads and refuses anything else', () => {
    const id = '01a0de8f-0350-7522-8375-547613dcae7f'
    expect(parseStorefrontCachePayload(id)).toEqual({ storeId: id, kind: 'hard' })
    expect(parseStorefrontCachePayload(`${id}:soft`)).toEqual({ storeId: id, kind: 'soft' })
    expect(parseStorefrontCachePayload(`${id}:stock`)).toEqual({ storeId: id, kind: 'stock' })
    expect(parseStorefrontCachePayload('not-a-store')).toBeNull()
    expect(parseStorefrontCachePayload(`${id}:hard`)).toBeNull()
  })
})
