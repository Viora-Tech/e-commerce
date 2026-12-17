/** SOURCE OF TRUTH: tests for "Suggestions picked by AI" — WHAT: a run proposes and never publishes, the approval gate, hand-changed picks surviving a second run, the Never suggest list, past-order pairs with discontinued products, the order of sources in the live cart (unchanged without picks), the quota, and no product of another store / WHY: shoppers must only ever see what the merchant approved, from their own shop */
import {
  aiJob,
  aiJobItem,
  aiSettings,
  aiUsage,
  cart,
  cartLine,
  cartSuggestion,
  collection,
  collectionProduct,
  createDb,
  order,
  orderLine,
  product,
  productRecommendation,
  type StoreTx,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { cancelAiJob, getAiJob, listAiJobs } from '../ai/jobs'
import { cartSuggestionsEstimate, runAiJob, startNewProductRun } from '../ai/runtime'
import { saveCartUpsellSettings } from './app-settings'
import { type CartDrawerConfig, defaultCartDrawerConfig } from './schemas'
import { boughtTogether, suggestionShop } from './suggestion-facts'
import { saveNeverSuggest } from './suggestion-never'
import { createSuggestionRun, latestSuggestionRun, type SuggestionScope } from './suggestion-runs'
import {
  approveAllSuggestions,
  approveSuggestion,
  getSuggestion,
  keepApprovedSuggestion,
  listSuggestions,
  saveEditedSuggestion,
  saveProposal,
  suggestionCounts,
} from './suggestions'
import { cartUpsellView } from './view'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const savedProvider = process.env.AI_PROVIDER

afterAll(async () => {
  if (savedProvider === undefined) delete process.env.AI_PROVIDER
  else process.env.AI_PROVIDER = savedProvider
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  process.env.AI_PROVIDER = 'mock'
  await resetDb(owner)
})

type Ctx = { storeId: string; tx: StoreTx }
const as = <T>(storeId: string, fn: (ctx: Ctx) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

/** A store whose products are named by handle, each with one ₹100 variant. */
async function shop(slug: string, handles: string[], drafts: string[] = []) {
  const [s] = await owner.insert(store).values({ slug, name: slug }).returning()
  if (!s) throw new Error('seed')
  const ids: Record<string, string> = {}
  const variants: Record<string, string> = {}
  for (const [i, handle] of [...handles, ...drafts].entries()) {
    const [p] = await owner
      .insert(product)
      .values({
        storeId: s.id,
        handle,
        title: handle,
        status: drafts.includes(handle) ? 'draft' : 'active',
        createdAt: new Date(Date.now() - 86_400_000 + i * 1000),
      })
      .returning()
    const [v] = await owner
      .insert(variant)
      .values({
        storeId: s.id,
        productId: p?.id as string,
        title: 'Default',
        pricePaise: 10_000,
        trackInventory: false,
      })
      .returning()
    ids[handle] = p?.id as string
    variants[handle] = v?.id as string
  }
  const id = (h: string) => ids[h] as string
  return { storeId: s.id, id, variantId: (h: string) => variants[h] as string }
}
type Shop = Awaited<ReturnType<typeof shop>>

async function run(
  s: Shop,
  scope: SuggestionScope,
  more: { includeApproved?: boolean; productId?: string } = {},
) {
  const job = await as(s.storeId, (ctx) =>
    createSuggestionRun(ctx, { scope, userId: 'u1', ...more }),
  )
  await runAiJob({ db: app, storeId: s.storeId, jobId: job.id })
  return job
}

const pick = (productId: string) => ({ productId, reason: 'Goes with it' })
const propose = (s: Shop, handle: string, picks: string[], check: string | null = null) =>
  as(s.storeId, (ctx) =>
    saveProposal(
      ctx,
      s.id(handle),
      { picks: picks.map((h) => pick(s.id(h))), leftOut: [], check },
      true,
    ),
  )

const row = async (s: Shop, handle: string) =>
  (
    await owner
      .select()
      .from(cartSuggestion)
      .where(eq(cartSuggestion.productId, s.id(handle)))
  )[0]

/** Titles the live cart offers with these products in it. */
async function offered(s: Shop, inCart: string[], config: CartDrawerConfig = wide()) {
  const [c] = await owner.insert(cart).values({ storeId: s.storeId }).returning()
  for (const h of inCart) {
    await owner.insert(cartLine).values({
      storeId: s.storeId,
      cartId: c?.id as string,
      variantId: s.variantId(h),
      quantity: 1,
      unitPricePaise: 10_000,
    })
  }
  const view = await as(s.storeId, (ctx) => cartUpsellView(ctx, config, c?.id ?? null))
  return view.upsells.map((u) => u.title)
}

/** An automatic drawer that shows up to six suggestions. */
function wide(): CartDrawerConfig {
  const c = defaultCartDrawerConfig()
  c.upsells = { ...c.upsells, mode: 'auto', limit: 6 }
  return c
}

async function inCollection(s: Shop, title: string, handles: string[]) {
  const [c] = await owner
    .insert(collection)
    .values({ storeId: s.storeId, handle: title.toLowerCase(), title })
    .returning()
  await owner.insert(collectionProduct).values(
    handles.map((h, position) => ({
      storeId: s.storeId,
      collectionId: c?.id as string,
      productId: s.id(h),
      position,
    })),
  )
  return c?.id as string
}

describe('a run', () => {
  it('proposes for every product on sale and shows shoppers nothing', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates'], ['old-mouse'])
    const job = await run(s, 'all')
    expect(job.total).toBe(3)
    const rows = await owner.select().from(cartSuggestion)
    expect(rows).toHaveLength(3)
    expect(rows.every((r) => r.live === null && r.status === 'to_check')).toBe(true)
    expect(rows.flatMap((r) => r.picks).map((p) => p.productId)).not.toContain(s.id('old-mouse'))
    expect(rows.every((r) => r.picks.every((p) => p.productId !== r.productId))).toBe(true)
    expect(await offered(s, ['mouse'])).toEqual([])
    const last = await as(s.storeId, latestSuggestionRun)
    expect(last).toMatchObject({ status: 'done', total: 3, done: 3, failed: 0, left: 0 })
    // Metered like every other AI call, on the fast tier (1,200 in, 240 out per mock call).
    const [used] = await owner.select().from(aiUsage)
    expect(used).toMatchObject({ feature: 'bulkWriter', calls: 3, creditMillis: 3 * 205 })
  })

  it('never shows up as a "Write with AI" run', async () => {
    const s = await shop('w', ['mouse', 'pad'])
    const job = await run(s, 'all')
    expect(await as(s.storeId, listAiJobs)).toEqual([])
    expect(await as(s.storeId, (ctx) => getAiJob(ctx, job.id))).toBeNull()
  })

  it('refuses a second run while one is going', async () => {
    const s = await shop('w', ['mouse', 'pad'])
    await as(s.storeId, (ctx) => createSuggestionRun(ctx, { scope: 'all', userId: 'u1' }))
    await expect(
      as(s.storeId, (ctx) => createSuggestionRun(ctx, { scope: 'try', userId: 'u1' })),
    ).rejects.toMatchObject({ code: 'CART_SUGGESTIONS_RUNNING' })
  })

  it('takes an interrupted product again after a crash', async () => {
    const s = await shop('w', ['mouse', 'pad'])
    const job = await as(s.storeId, (ctx) =>
      createSuggestionRun(ctx, { scope: 'all', userId: 'u1' }),
    )
    await owner
      .update(aiJobItem)
      .set({ status: 'running' })
      .where(eq(aiJobItem.productId, s.id('mouse')))
    await owner.update(aiJob).set({ status: 'running' })
    await runAiJob({ db: app, storeId: s.storeId, jobId: job.id })
    expect(await as(s.storeId, latestSuggestionRun)).toMatchObject({ status: 'done', done: 2 })
  })

  it('stops when the credits run out, says why, and retries only what is left', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates'])
    const month = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 7)
    // One call short of the starter plan's 500 credits.
    await owner.insert(aiUsage).values({
      storeId: s.storeId,
      month,
      feature: 'assistant',
      creditMillis: 499_900,
    })
    await run(s, 'all')
    const last = await as(s.storeId, latestSuggestionRun)
    expect(last).toMatchObject({ status: 'failed', done: 1, failed: 2, left: 2 })
    expect(last?.error).toContain('AI credits')
    const estimate = await as(s.storeId, cartSuggestionsEstimate)
    expect(estimate).toMatchObject({ creditsLeft: 0, retry: { products: 2, fits: false } })
    await owner.delete(aiUsage)
    expect((await run(s, 'retry')).total).toBe(2)
    expect(await as(s.storeId, suggestionCounts)).toMatchObject({ to_check: 3 })
  })
})

describe('new products', () => {
  const start = (s: Shop) => as(s.storeId, startNewProductRun)
  const add = async (s: Shop, title: string, minutesAgo: number) => {
    const [p] = await owner
      .insert(product)
      .values({
        storeId: s.storeId,
        handle: title,
        title,
        status: 'active',
        createdAt: new Date(Date.now() - minutesAgo * 60_000),
      })
      .returning()
    return p?.id as string
  }

  it('picks for a settled new product once, and it waits for approval', async () => {
    const s = await shop('w', ['mouse', 'pad'])
    await run(s, 'all')
    expect(await start(s)).toBeNull()
    await add(s, 'just-added', 1)
    expect(await start(s)).toBeNull()
    const id = await add(s, 'grips', 60)
    const job = await start(s)
    expect(job?.total).toBe(1)
    await runAiJob({ db: app, storeId: s.storeId, jobId: job?.id as string })
    const [saved] = await owner
      .select()
      .from(cartSuggestion)
      .where(eq(cartSuggestion.productId, id))
    expect(saved).toMatchObject({ status: 'to_check', live: null })
    expect(await start(s)).toBeNull()
  })

  it('does nothing with the switch off, AI writing off, no AI or no credits left', async () => {
    const s = await shop('w', ['mouse', 'pad'])
    await run(s, 'all')
    await add(s, 'grips', 60)
    const off = (patch: object) =>
      as(s.storeId, (ctx) =>
        saveCartUpsellSettings(ctx.tx, ctx.storeId, {
          suggestions: { leaveOutInBox: true, usePastOrders: true, pickNew: true, ...patch },
        }),
      )
    await off({ pickNew: false })
    expect(await start(s)).toBeNull()
    await off({})
    const [settings] = await owner
      .insert(aiSettings)
      .values({ storeId: s.storeId, features: { bulkWriter: false } })
      .returning()
    expect(await start(s)).toBeNull()
    await owner
      .update(aiSettings)
      .set({ features: {} })
      .where(eq(aiSettings.id, settings?.id as string))
    await owner.update(aiUsage).set({ creditMillis: 500_000 })
    expect(await start(s)).toBeNull()
    await owner.delete(aiUsage)
    expect(await start(s)).not.toBeNull()
  })
})

describe('what is left over', () => {
  it('a stopped run stays unfinished after a try of five', async () => {
    const s = await shop('w', ['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    const job = await as(s.storeId, (ctx) =>
      createSuggestionRun(ctx, { scope: 'all', userId: 'u1' }),
    )
    await as(s.storeId, (ctx) => cancelAiJob(ctx, job.id, 'cartSuggestions'))
    expect(await as(s.storeId, latestSuggestionRun)).toMatchObject({ status: 'cancelled', left: 7 })
    await run(s, 'try')
    expect(await as(s.storeId, latestSuggestionRun)).toMatchObject({ status: 'done', left: 2 })
  })
})

describe('the estimate', () => {
  it('counts the real prompt, then the tokens this store really used', async () => {
    const s = await shop('w', ['a', 'b', 'c', 'd', 'e', 'f'])
    const before = await as(s.storeId, cartSuggestionsEstimate)
    expect(before).toMatchObject({
      measured: false,
      kept: 0,
      creditsLeft: 500,
      all: { products: 6, fits: true },
      try: { products: 5, fits: true },
    })
    expect(before.all.credits).toBeGreaterThan(0)
    await run(s, 'try')
    const after = await as(s.storeId, cartSuggestionsEstimate)
    // The mock answers with 1,200 tokens in and 240 out: 0.205 credits a product.
    expect(after).toMatchObject({ measured: true, all: { products: 6, credits: 2 } })
  })

  it('has no limit for the platform’s own stores', async () => {
    process.env.AI_UNLIMITED_STORES = 'w'
    try {
      const s = await shop('w', ['a', 'b'])
      expect((await as(s.storeId, cartSuggestionsEstimate)).creditsLeft).toBeNull()
    } finally {
      delete process.env.AI_UNLIMITED_STORES
    }
  })
})

describe('approving', () => {
  it('shows shoppers the picks of an approved product, in order, and nothing else', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates', 'grips'])
    await propose(s, 'mouse', ['skates', 'grips'])
    await propose(s, 'pad', ['grips'])
    expect(await offered(s, ['mouse'])).toEqual([])
    await as(s.storeId, (ctx) => approveSuggestion(ctx, s.id('mouse'), 'u1'))
    expect(await offered(s, ['mouse'])).toEqual(['skates', 'grips'])
    expect(await offered(s, ['pad'])).toEqual([])
  })

  it('"Approve all" leaves out what needs a look and what came after the page loaded', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates', 'grips'])
    await propose(s, 'mouse', ['skates'])
    await propose(s, 'pad', ['skates'], 'The page does not say it fits')
    const asOf = new Date(Date.now() + 5)
    await new Promise((r) => setTimeout(r, 20))
    await propose(s, 'grips', ['skates'])
    const n = await as(s.storeId, (ctx) => approveAllSuggestions(ctx, { asOf, userId: 'u1' }))
    expect(n).toBe(1)
    expect(await as(s.storeId, suggestionCounts)).toEqual({
      to_check: 1,
      needs_look: 1,
      nothing_fits: 0,
      live: 1,
    })
  })

  it('drops a pick taken off sale, and refuses when none is left', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates'])
    await propose(s, 'mouse', ['skates', 'pad'])
    await owner
      .update(product)
      .set({ status: 'archived' })
      .where(eq(product.id, s.id('skates')))
    await as(s.storeId, (ctx) => approveSuggestion(ctx, s.id('mouse'), 'u1'))
    expect((await row(s, 'mouse'))?.live?.map((p) => p.productId)).toEqual([s.id('pad')])
    await propose(s, 'pad', ['mouse'])
    await owner
      .update(product)
      .set({ status: 'archived' })
      .where(eq(product.id, s.id('mouse')))
    await expect(
      as(s.storeId, (ctx) => approveSuggestion(ctx, s.id('pad'), 'u1')),
    ).rejects.toMatchObject({ code: 'CART_SUGGESTIONS_PICKS' })
  })
})

describe('running again', () => {
  it('leaves approved and hand-changed picks alone unless told to include them', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates', 'grips'])
    await propose(s, 'mouse', ['grips'])
    await as(s.storeId, (ctx) => approveSuggestion(ctx, s.id('mouse'), 'u1'))
    // Changed by hand to "offer nothing": no live picks, still the merchant's own choice.
    await as(s.storeId, (ctx) =>
      saveEditedSuggestion(ctx, { productId: s.id('pad'), productIds: [], userId: 'u1' }),
    )
    const estimate = await as(s.storeId, cartSuggestionsEstimate)
    expect(estimate).toMatchObject({ kept: 2, all: { products: 2 }, allAgain: { products: 4 } })
    expect((await run(s, 'all')).total).toBe(2)
    expect((await row(s, 'mouse'))?.picks.map((p) => p.productId)).toEqual([s.id('grips')])
    expect((await row(s, 'pad'))?.picks).toEqual([])
  })

  it('keeps the approved picks in the cart until the new ones are approved', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates', 'grips'])
    await propose(s, 'mouse', ['grips'])
    await as(s.storeId, (ctx) => approveSuggestion(ctx, s.id('mouse'), 'u1'))
    await run(s, 'all', { includeApproved: true })
    expect((await row(s, 'mouse'))?.status).toBe('to_check')
    expect(await offered(s, ['mouse'])).toEqual(['grips'])
    const detail = await as(s.storeId, (ctx) => getSuggestion(ctx, s.id('mouse')))
    expect(detail).toMatchObject({ isLive: true, hasNewer: true })
    await as(s.storeId, (ctx) => keepApprovedSuggestion(ctx, s.id('mouse')))
    expect(await row(s, 'mouse')).toMatchObject({ status: 'live', picks: [pick(s.id('grips'))] })
  })

  it('a product approved while the run was going is left alone', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates'])
    await propose(s, 'mouse', ['skates'])
    await as(s.storeId, (ctx) => approveSuggestion(ctx, s.id('mouse'), 'u1'))
    await as(s.storeId, (ctx) =>
      saveProposal(
        ctx,
        s.id('mouse'),
        { picks: [pick(s.id('pad'))], leftOut: [], check: null },
        false,
      ),
    )
    expect(await row(s, 'mouse')).toMatchObject({ status: 'live', picks: [pick(s.id('skates'))] })
  })
})

describe('changing by hand', () => {
  it('saves the order given, keeps the reasons AI wrote, and puts it live', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates', 'grips'])
    await propose(s, 'mouse', ['skates', 'grips'])
    await as(s.storeId, (ctx) =>
      saveEditedSuggestion(ctx, {
        productId: s.id('mouse'),
        productIds: ['pad', 'skates', 'mouse', 'pad'].map(s.id),
        userId: 'u1',
      }),
    )
    expect(await row(s, 'mouse')).toMatchObject({
      status: 'live',
      edited: true,
      live: [{ productId: s.id('pad'), reason: '' }, pick(s.id('skates'))],
    })
    expect(await offered(s, ['mouse'])).toEqual(['pad', 'skates'])
  })

  it('refuses a product on the Never suggest list and one not on sale', async () => {
    const s = await shop('w', ['mouse', 'pad'], ['draft-pad'])
    await as(s.storeId, (ctx) => saveNeverSuggest(ctx, [s.id('pad')]))
    for (const h of ['pad', 'draft-pad']) {
      await expect(
        as(s.storeId, (ctx) =>
          saveEditedSuggestion(ctx, {
            productId: s.id('mouse'),
            productIds: [s.id(h)],
            userId: 'u1',
          }),
        ),
      ).rejects.toMatchObject({ code: 'CART_SUGGESTIONS_PICKS' })
    }
  })
})

describe('never suggest', () => {
  it('is not a candidate, leaves waiting and approved picks, and is named as left out', async () => {
    const s = await shop('w', ['mouse', 'hyperlight', 'pad'])
    await propose(s, 'pad', ['hyperlight', 'mouse'])
    await as(s.storeId, (ctx) => approveSuggestion(ctx, s.id('pad'), 'u1'))
    await as(s.storeId, (ctx) => saveNeverSuggest(ctx, [s.id('hyperlight')]))
    expect(await offered(s, ['pad'])).toEqual(['mouse'])
    const { candidates, products } = await as(s.storeId, (ctx) => suggestionShop(ctx.tx))
    expect(candidates.map((c) => c.title).sort()).toEqual(['mouse', 'pad'])
    // Its own page still sells: the cart still needs picks for it.
    expect(products.has(s.id('hyperlight'))).toBe(true)
    const detail = await as(s.storeId, (ctx) => getSuggestion(ctx, s.id('pad')))
    expect(detail?.picks.map((p) => p.title)).toEqual(['mouse'])
    expect(detail?.leftOut).toMatchObject([{ title: 'hyperlight', why: 'never' }])
    const list = await as(s.storeId, (ctx) =>
      listSuggestions(ctx, { tab: 'live', page: 1, perPage: 10 }),
    )
    expect(list.items[0]?.picks.map((p) => p.title)).toEqual(['mouse'])
  })
})

describe('past orders', () => {
  async function bought(s: Shop, times: number, handles: string[], over = {}) {
    for (let i = 0; i < times; i++) {
      const [o] = await owner
        .insert(order)
        .values({
          storeId: s.storeId,
          number: Math.floor(Math.random() * 1e9),
          status: 'open',
          email: 'a@example.com',
          subtotalPaise: 10_000,
          totalPaise: 10_000,
          ...over,
        } as never)
        .returning()
      await owner.insert(orderLine).values(
        handles.map((h) => ({
          storeId: s.storeId,
          orderId: o?.id as string,
          variantId: s.variantId(h),
          quantity: 1,
          unitPricePaise: 10_000,
        })),
      )
    }
  }
  const pairs = async (s: Shop, handle: string) =>
    as(s.storeId, (ctx) => boughtTogether(ctx.tx, s.id(handle)))

  it('counts real orders, most often first, and one shared order is not a pair', async () => {
    const s = await shop('w', ['mouse', 'pad', 'skates', 'bag'])
    await bought(s, 3, ['mouse', 'skates'])
    await bought(s, 2, ['mouse', 'pad'])
    await bought(s, 1, ['mouse', 'bag'])
    await bought(s, 4, ['mouse', 'bag'], { status: 'cancelled' })
    await bought(s, 4, ['mouse', 'bag'], { isTest: true })
    expect(await pairs(s, 'mouse')).toEqual([
      { id: s.id('skates'), orders: 3 },
      { id: s.id('pad'), orders: 2 },
    ])
  })

  it('ignores pairs with a discontinued product or one on the Never suggest list', async () => {
    const s = await shop('w', ['mouse', 'dongle', 'skates'])
    await bought(s, 3, ['mouse', 'dongle', 'skates'])
    await owner
      .update(product)
      .set({ status: 'archived' })
      .where(eq(product.id, s.id('dongle')))
    expect(await pairs(s, 'mouse')).toEqual([{ id: s.id('skates'), orders: 3 }])
    expect(await pairs(s, 'dongle')).toEqual([])
    await as(s.storeId, (ctx) => saveNeverSuggest(ctx, [s.id('mouse')]))
    expect(await pairs(s, 'mouse')).toEqual([])
    expect(await pairs(s, 'skates')).toEqual([])
  })
})

describe('the live cart', () => {
  /** mouse's own pick is `own`; a rule sends Mice to Parts; Mice also holds `same`. */
  async function arranged() {
    const s = await shop('w', ['mouse', 'own', 'ai', 'rule', 'same'])
    const mice = await inCollection(s, 'Mice', ['mouse', 'same'])
    const parts = await inCollection(s, 'Parts', ['rule'])
    await owner.insert(productRecommendation).values({
      storeId: s.storeId,
      productId: s.id('mouse'),
      recommendedId: s.id('own'),
      intent: 'related',
      position: 0,
    })
    const config = wide()
    config.upsells.rules = [
      { id: 'rule1', triggerCollectionId: mice, targetCollectionIds: [parts] },
    ]
    return { s, config }
  }

  it('without approved picks and with an empty list, offers exactly what it did before', async () => {
    const { s, config } = await arranged()
    expect(await offered(s, ['mouse'], config)).toEqual(['own', 'rule', 'same'])
    await propose(s, 'mouse', ['ai'])
    expect(await offered(s, ['mouse'], config)).toEqual(['own', 'rule', 'same'])
  })

  it('goes own picks, approved AI picks, rules, same collection', async () => {
    const { s, config } = await arranged()
    await propose(s, 'mouse', ['ai'])
    await as(s.storeId, (ctx) => approveSuggestion(ctx, s.id('mouse'), 'u1'))
    expect(await offered(s, ['mouse'], config)).toEqual(['own', 'ai', 'rule', 'same'])
    // Already in the cart: not offered again.
    expect(await offered(s, ['mouse', 'ai'], config)).toEqual(['own', 'rule', 'same'])
    // The merchant's own list (Picked mode) is used as it is.
    config.upsells = { ...config.upsells, mode: 'manual', productIds: [s.id('same')] }
    expect(await offered(s, ['mouse'], config)).toEqual(['same'])
  })

  it('skips the Never suggest list everywhere but in the merchant’s own picks', async () => {
    const { s, config } = await arranged()
    await propose(s, 'mouse', ['ai'])
    await as(s.storeId, (ctx) => approveSuggestion(ctx, s.id('mouse'), 'u1'))
    await as(s.storeId, (ctx) => saveNeverSuggest(ctx, ['own', 'ai', 'rule', 'same'].map(s.id)))
    expect(await offered(s, ['mouse'], config)).toEqual(['own'])
  })
})

describe('two stores', () => {
  it('never mixes their products, picks, lists or runs', async () => {
    const a = await shop('a', ['a-mouse', 'a-pad', 'a-skates'])
    const b = await shop('b', ['b-mouse', 'b-pad'])
    await run(a, 'all')
    await run(b, 'all')
    const ofA = (await owner.select().from(cartSuggestion)).filter((r) => r.storeId === a.storeId)
    const picked = ofA.flatMap((r) => r.picks.map((p) => p.productId))
    expect(picked).not.toContain(b.id('b-mouse'))
    expect(picked).not.toContain(b.id('b-pad'))
    // Another store's ids: nothing to pick for, read, approve or put on the list.
    await as(a.storeId, async (ctx) => {
      await expect(
        createSuggestionRun(ctx, { scope: 'one', productId: b.id('b-pad'), userId: 'u1' }),
      ).rejects.toMatchObject({ code: 'CART_SUGGESTIONS_NOTHING' })
      expect(await getSuggestion(ctx, b.id('b-pad'))).toBeNull()
      expect(await saveNeverSuggest(ctx, [b.id('b-pad')])).toEqual([])
      await expect(approveSuggestion(ctx, b.id('b-pad'), 'u1')).rejects.toThrow()
      await expect(
        saveEditedSuggestion(ctx, {
          productId: a.id('a-mouse'),
          productIds: [b.id('b-pad')],
          userId: 'u1',
        }),
      ).rejects.toMatchObject({ code: 'CART_SUGGESTIONS_PICKS' })
      await approveAllSuggestions(ctx, { asOf: new Date(Date.now() + 1000), userId: 'u1' })
    })
    const ofB = (await owner.select().from(cartSuggestion)).filter((r) => r.storeId === b.storeId)
    expect(ofB.every((r) => r.live === null)).toBe(true)
  })
})

describe('the switches', () => {
  it('start on, and saving one part keeps the others', async () => {
    const s = await shop('w', ['mouse'])
    const saved = await as(s.storeId, async (ctx) => {
      await saveCartUpsellSettings(ctx.tx, ctx.storeId, {
        suggestions: { leaveOutInBox: true, usePastOrders: false, pickNew: true },
      })
      return saveCartUpsellSettings(ctx.tx, ctx.storeId, { sticky: { enabled: true } })
    })
    expect(saved.suggestions).toEqual({ leaveOutInBox: true, usePastOrders: false, pickNew: true })
  })
})
