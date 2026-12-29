/**
 * The checkout summary's discount line: the storefront's own `cartDiscountView`
 * (lib/discount-view.ts, with the Quantity breaks parts: gift reminders, tier nudges, line chips
 * and the app's two switches) vs Rust (`POST /rs/actions/checkout/discount` `{contact?}`), on
 * twin carts of one fresh fixture in the TEST database. Only the request-scoped pieces of Next
 * are stood in for (the store id, the signed-in shopper, the transaction, the cached settings
 * read); everything they call is the real code. The TS side reads the cart with `getCart`
 * first, as the checkout page does.
 *
 * Run like cart.parity.test.ts (RS_BIN=..., bunx vitest ... discount-view).
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { cart, cartLine, createDb, customer, discount, inventoryLevel, store, variant, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { and, asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { customerForSession, startCustomerSession } from '../../../../packages/core/src/accounts/auth'
import { addToCart, createCart, getCart, setLineQuantity } from '../../../../packages/core/src/cart/cart'
import { createProduct } from '../../../../packages/core/src/catalog/products'
import type { StoreContext } from '../../../../packages/core/src/context'
import { addTierToCart, tierLines } from '../../../../packages/core/src/quantity-breaks/cart'
import { addDealExtras, priceDealExtras } from '../../../../packages/core/src/quantity-breaks/extras-cart'
import { DealInputSchema } from '../../../../packages/core/src/quantity-breaks/schemas'
import { saveDeal } from '../../../../packages/core/src/quantity-breaks/service'

const SECRET = 'rs-parity-secret-not-real'
process.env.SETTINGS_SECRET = SECRET

/** Next's request-scoped pieces, set per step. */
const h = vi.hoisted(() => ({ storeId: '', me: null as { email: string | null } | null, app: null as unknown }))
vi.mock('../../../storefront/src/lib/request-store', () => ({ requestStoreId: async () => h.storeId }))
vi.mock('../../../storefront/src/lib/customer-session', () => ({ currentCustomer: async () => h.me }))
vi.mock('../../../storefront/src/lib/store-context', async () => {
  const { withStore: ws } = await import('@commerce/db')
  return { inStore: (storeId: string, fn: (tx: never, id: string) => Promise<unknown>) => ws(h.app as never, storeId, (tx) => fn(tx as never, storeId)) }
})
vi.mock('../../../storefront/src/lib/quantity-breaks', async () => {
  const { withStore: ws } = await import('@commerce/db')
  const { quantityBreaksState } = await import('../../../../packages/core/src/quantity-breaks/settings')
  return { breaksSettings: async (id: string) => (await ws(h.app as never, id, (tx) => quantityBreaksState(tx, id))).settings }
})

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
h.app = app
const PORT = Number(process.env.RS_DVIEW_PORT ?? 4639)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`

let rust: ChildProcess | null = null
const tally = { steps: 0, answers: 0, withBreaks: 0, withNudge: 0, withGiftNeeded: 0, fallbacks: 0, mismatches: 0 }
const failed: string[] = []

beforeAll(async () => {
  const bin = process.env.RS_BIN
  if (!bin) throw new Error('RS_BIN: path to the built storefront-rs binary')
  rust = spawn(bin, [], {
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_URL_DIRECT: process.env.DATABASE_URL,
      RS_ALLOW_UNSIGNED: '1',
      SETTINGS_SECRET: SECRET,
      TRUSTED_PROXY: 'cloudflare',
      PORT: String(PORT),
      CACHE_SECS: '0',
      POOL: '4',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let i = 0; i < 300; i++) {
    const ok = await fetch(`http://127.0.0.1:${PORT}/healthz`).then(
      (r) => r.ok,
      () => false,
    )
    if (ok) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('storefront-rs did not start')
})

afterAll(async () => {
  rust?.kill()
  console.log(`DISCOUNT VIEW PARITY ${JSON.stringify(tally)}`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `TALLY discount-view ${JSON.stringify(tally)}\n`)
  await owner.$client.end()
  await app.$client.end()
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) => withStore(app, storeId, (tx) => fn({ storeId, tx }))

type Contact = { email: string | null; phone: string | null } | null
type Pair = { ts: string; rs: string }

async function tsView(storeId: string, cartId: string, contact: Contact, token: string | null) {
  const { cartDiscountView } = await import('../../../storefront/src/lib/discount-view')
  h.storeId = storeId
  h.me = token ? await inStore(storeId, (ctx) => customerForSession(ctx, token, SECRET)) : null
  const c = await inStore(storeId, (ctx) => getCart(ctx, cartId))
  if (!c) return null
  return JSON.parse(JSON.stringify((await cartDiscountView(c, contact)) ?? null))
}

async function rsView(storeId: string, cartId: string, contact: Contact, token: string | null) {
  const res = await fetch(`${BASE}/checkout/discount`, {
    method: 'POST',
    headers: { 'x-store-id': storeId, 'content-type': 'application/json', cookie: [`wc_cart=${cartId}`, ...(token ? [`wc_customer=${token}`] : [])].join('; ') },
    body: JSON.stringify(contact ? { contact } : {}),
  })
  const text = await res.text()
  return { status: res.status, why: res.headers.get('x-rs-fallback'), body: res.status === 200 ? JSON.parse(text) : text }
}

/** `breaks` is keyed by line id, and twin carts have their own ids: key by the line's place. */
async function linesByPlace(view: { breaks?: Record<string, unknown> } | null, cartId: string) {
  if (!view?.breaks) return view
  const ids = (await owner.select({ id: cartLine.id }).from(cartLine).where(eq(cartLine.cartId, cartId)).orderBy(asc(cartLine.id))).map((l) => l.id)
  return { ...view, breaks: Object.fromEntries(Object.entries(view.breaks).map(([k, v]) => [`line ${ids.indexOf(k)}`, v])) }
}

async function step(storeId: string, label: string, p: Pair, contact: Contact = null, token: string | null = null) {
  tally.steps++
  const t = await linesByPlace(await tsView(storeId, p.ts, contact, token), p.ts)
  const r = await rsView(storeId, p.rs, contact, token)
  if (r.status === 200) r.body = await linesByPlace(r.body, p.rs)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `${JSON.stringify({ label, ts: { body: t }, rs: r })}\n`)
  try {
    expect(r.status, `${label}: ${r.why ?? ''} ${typeof r.body === 'string' ? r.body : ''}`).toBe(200)
    expect(r.body, label).toEqual(t)
    tally.answers++
    if (t?.breaks && Object.keys(t.breaks).length) tally.withBreaks++
    if (t?.nudge) tally.withNudge++
    if (t?.nudge?.giftNeeded !== undefined) tally.withGiftNeeded++
  } catch (e) {
    tally.mismatches++
    failed.push(`${label}: ${(e as Error).message.split('\n')[0]}`)
  }
}

/** The same write on both carts. */
async function both(storeId: string, p: Pair, fn: (ctx: StoreContext, cartId: string) => Promise<unknown>) {
  for (const id of [p.ts, p.rs]) await inStore(storeId, (ctx) => fn(ctx, id))
}

async function setCode(p: Pair, code: string | null) {
  await owner.update(cart).set({ discountCode: code }).where(sql`${cart.id} in (${p.ts}, ${p.rs})`)
}

describe('checkout discount line with Quantity breaks', () => {
  it('cartDiscountView vs /rs/actions/checkout/discount', async () => {
    await resetDb(owner)
    const [s] = await owner.insert(store).values({ slug: 'dv', name: 'DV', apps: { installed: ['quantity-breaks'] } }).returning()
    const storeId = s?.id as string
    const make = async (title: string, price: number, stock = 50) => {
      const id = await inStore(storeId, ({ tx }) => createProduct(tx, storeId, { title, status: 'active', options: [], variants: [{ optionValues: [], pricePaise: price }] }))
      const [v] = await owner.select().from(variant).where(eq(variant.productId, id)).orderBy(asc(variant.position))
      await owner.insert(inventoryLevel).values({ storeId, variantId: v?.id as string, onHand: stock }).onConflictDoNothing()
      await owner.update(inventoryLevel).set({ onHand: stock }).where(eq(inventoryLevel.variantId, v?.id as string))
      return { productId: id, variantId: v?.id as string }
    }
    const pad = await make('Pad', 249_900)
    const glass = await make('Glasspad', 99_950, 3)
    const skates = await make('Skates', 49_900)
    const mouse = await make('Mouse', 12_345)
    const disc = (fields: Partial<typeof discount.$inferInsert> & { title: string; method: 'percent' | 'fixed' | 'free_shipping' }) =>
      owner.insert(discount).values({ storeId, kind: 'code', ...fields } as typeof discount.$inferInsert)
    const [vip] = await owner.insert(customer).values({ storeId, email: 'vip@example.com' }).returning()
    await disc({ title: 'Ten off', code: 'SAVE10', type: 'order', method: 'percent', value: 1000 })
    await disc({ title: 'Vip', code: 'VIP', type: 'order', method: 'percent', value: 500, customerEligibility: 'customers', eligibleIds: [vip?.id as string] })
    await disc({ title: 'Mice', code: 'MICE', type: 'products', method: 'percent', value: 1000, appliesTo: 'products', appliesToIds: [mouse.productId] })

    // A per-product deal on pads (gift at 3) and a "together" deal on glasspads (3 in stock).
    const deal = DealInputSchema.parse({
      name: 'QB',
      title: 'Bundle',
      appliesTo: 'products',
      appliesToIds: [pad.productId],
      tiers: [
        { quantity: 1, method: 'percent', value: 0 },
        { quantity: 2, method: 'percent', value: 1_000 },
        { quantity: 3, method: 'percent', value: 1_500 },
      ],
      defaultQuantity: 2,
      gift: { enabled: true, tiers: [{ quantity: 3, productId: skates.productId, count: 1 }], showLocked: true, line: '', tag: '' },
    })
    const { id: dealId } = await inStore(storeId, (ctx) => saveDeal(ctx, deal))
    const glassDeal = DealInputSchema.parse({
      name: 'QB2',
      title: 'Glass more',
      appliesTo: 'products',
      appliesToIds: [glass.productId],
      tiers: [
        { quantity: 2, method: 'fixed', value: 10_000 },
        { quantity: 4, method: 'fixed', value: 20_000 },
      ],
      defaultQuantity: 2,
    })
    await inStore(storeId, (ctx) => saveDeal(ctx, glassDeal))

    const twins = async (lines: [string, number][]): Promise<Pair> => {
      const one = () =>
        inStore(storeId, async (ctx) => {
          const id = await createCart(ctx)
          for (const [v, q] of lines) await addToCart(ctx, id, v, q, { marketId: null })
          return id
        })
      return { ts: await one(), rs: await one() }
    }

    await step(storeId, 'empty cart', await twins([]))
    await step(storeId, 'mouse only, nothing applies', await twins([[mouse.variantId, 1]]))
    const one = await twins([[pad.variantId, 1]])
    await step(storeId, '1 pad: no tier yet, nudge to 2', one)
    await step(storeId, '1 pad with a contact', one, { email: 'a@example.com', phone: '9876543210' })
    const two = await twins([[pad.variantId, 2]])
    await step(storeId, '2 pads: 10% chip, nudge to 3', two)
    await step(storeId, '2 pads + 1 glasspad: two deals, nearest nudge', await twins([[pad.variantId, 2], [glass.variantId, 1]]))
    await step(storeId, 'glasspads 3 (stock 3): no room for the 4 tier', await twins([[glass.variantId, 3]]))
    await step(storeId, 'pads 2 split over 2 lines', await twins([[pad.variantId, 1], [mouse.variantId, 1], [pad.variantId, 1]]))

    // Tier 3 with its gift, then down to 2: the gift leaves, "add 1 more to get your free gift".
    const gift: Pair = { ts: '', rs: '' }
    for (const side of ['ts', 'rs'] as const) {
      gift[side] = await inStore(storeId, async (ctx) => {
        const id = await createCart(ctx)
        await addTierToCart(ctx, id, await tierLines(ctx, { dealId, productId: pad.productId, lines: [{ variantId: pad.variantId, quantity: 3 }] }))
        await addDealExtras(ctx, id, { dealId, giftVariantId: skates.variantId, addonVariantIds: [] })
        return id
      })
    }
    await step(storeId, '3 pads + free gift', gift)
    await both(storeId, gift, async (ctx, id) => {
      const [l] = await ctx.tx.select().from(cartLine).where(and(eq(cartLine.cartId, id), eq(cartLine.variantId, pad.variantId), sql`${cartLine.dealExtra} is null`))
      await setLineQuantity(ctx, id, l?.id as string, 2)
      await priceDealExtras(ctx, id)
    })
    await step(storeId, 'down to 2 pads: gift reminder', gift)
    await both(storeId, gift, async (ctx, id) => {
      const [l] = await ctx.tx.select().from(cartLine).where(and(eq(cartLine.cartId, id), eq(cartLine.variantId, pad.variantId)))
      await setLineQuantity(ctx, id, l?.id as string, 1)
      await priceDealExtras(ctx, id)
    })
    await step(storeId, 'down to 1 pad: gift reminder, no tier', gift)

    // Codes beside the deals.
    await setCode(two, 'SAVE10')
    await step(storeId, 'order code that does not combine', two)
    await owner.execute(sql`update discount set combines_with = '{"products":true,"order":true,"shipping":true}'::jsonb where id in (select discount_id from quantity_break_deal)`)
    await owner.execute(sql`update discount set combines_with = '{"products":true,"order":true,"shipping":true}'::jsonb where code = 'SAVE10'`)
    await step(storeId, 'order code adding up with the deal: "SAVE10 + Bundle"', two)
    await setCode(two, 'NOPE')
    await step(storeId, 'unknown code: refused, chip stays', two)
    await setCode(two, 'VIP')
    await step(storeId, 'VIP code, guest', two)
    await step(storeId, 'VIP code, contact is the customer', two, { email: 'vip@example.com', phone: null })
    await step(storeId, 'VIP code, contact is someone else', two, { email: 'other@example.com', phone: null })
    const { token } = await inStore(storeId, (ctx) => startCustomerSession(ctx, vip?.id as string))
    await step(storeId, 'VIP code, signed in as the customer', two, null, token)
    await step(storeId, 'VIP code, signed in + another contact', two, { email: 'other@example.com', phone: '9876543210' }, token)
    const mice = await twins([[pad.variantId, 2], [mouse.variantId, 1]])
    await setCode(mice, 'MICE')
    await step(storeId, 'product code beside the deal: no nudge', mice)

    // The app's switches.
    await owner.update(store).set({ apps: { installed: ['quantity-breaks'], settings: { 'quantity-breaks': { cartChip: false } } } }).where(eq(store.id, storeId))
    await step(storeId, 'chips off', two)
    await step(storeId, 'chips off, 1 pad', one)
    await owner.update(store).set({ apps: { installed: ['quantity-breaks'], settings: { 'quantity-breaks': { cartChip: true, cartNudge: false } } } }).where(eq(store.id, storeId))
    await step(storeId, 'nudge off', two)
    await step(storeId, 'nudge off, 1 pad (nothing to show)', one)
    await step(storeId, 'nudge off, gift reminder still shows', gift)
    await owner.update(store).set({ apps: { installed: ['quantity-breaks'], settings: { 'quantity-breaks': { cartChip: 'yes' } } } }).where(eq(store.id, storeId))
    await step(storeId, 'broken switch: defaults', two)
    await owner.update(store).set({ apps: { installed: [] } }).where(eq(store.id, storeId))
    await step(storeId, 'app uninstalled', two)
    await step(storeId, 'app uninstalled, gift cart', gift)

    expect(failed, failed.join('\n')).toEqual([])
  })
})
