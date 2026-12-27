/**
 * Cart write parity: the same shopper actions through the TypeScript core (what Next's server
 * actions and `theme-actions` route call) and through the Rust server (`/rs/actions/...`), on two
 * carts of the same fresh fixture in the TEST database, step by step. After every step the two
 * carts' rows (cart head + every line) and the two answers must be equal.
 *
 * Run (needs the Rust binary built; RS_BIN points at it):
 *   RS_BIN=<target>/debug/storefront-rs.exe TEST_WORKERS=1 bunx vitest run --maxWorkers=1 \
 *     --config apps/storefront-rs/tools/actions_parity/vitest.config.mts
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import {
  cart,
  cartLine,
  createDb,
  inventoryLevel,
  preorderCampaign,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cartContent } from '../../../storefront/src/data/cart'
import { addToCart, createCart, getCart, setLineQuantity } from '../../../../packages/core/src/cart/cart'
import { createProduct } from '../../../../packages/core/src/catalog/products'
import type { StoreContext } from '../../../../packages/core/src/context'
import { setCartDiscountCode } from '../../../../packages/core/src/discounts/resolve'
import {
  CartLimitExceeded,
  NotLaunchedYet,
  NotSoldInMarket,
  OutOfStock,
  PreorderLimitReached,
  PreorderMixedCart,
  PriceNotSet,
  VariantHidden,
} from '../../../../packages/core/src/errors'
import { addTierToCart, DealChanged, TierOutOfStock, tierLines } from '../../../../packages/core/src/quantity-breaks/cart'
import { addDealExtras } from '../../../../packages/core/src/quantity-breaks/extras-cart'
import { DealInputSchema } from '../../../../packages/core/src/quantity-breaks/schemas'
import { saveDeal } from '../../../../packages/core/src/quantity-breaks/service'
import { resolveThemeVariantId } from '../../../../packages/core/src/theme-import/data'
import { numericId } from '../../../../packages/core/src/theme-import/numeric-id'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_PORT ?? 4630)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
const words = cartContent.refused

let rust: ChildProcess | null = null
/** Every compared step and row, printed at the end. */
const tally = { steps: 0, rows: 0, answers: 0, fallbacks: 0, mismatches: 0 }

beforeAll(async () => {
  const bin = process.env.RS_BIN
  if (!bin) throw new Error('RS_BIN: path to the built storefront-rs binary')
  rust = spawn(bin, [], {
    env: {
      ...process.env,
      // The worker's test database, as the TS helpers resolved it (never a dev or live URL).
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_URL_DIRECT: process.env.DATABASE_URL,
      RS_ALLOW_UNSIGNED: '1',
      PORT: String(PORT),
      CACHE_SECS: '0',
      POOL: '4',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let i = 0; i < 100; i++) {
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
  console.log(`ACTIONS PARITY ${JSON.stringify(tally)}`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `TALLY ${JSON.stringify(tally)}\n`)
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

// ---------- fixture ----------

async function seed() {
  const [s] = await owner
    .insert(store)
    .values({ slug: 'rs', name: 'RS', apps: { installed: ['quantity-breaks'] } })
    .returning()
  const storeId = s?.id as string
  const make = (title: string, price: number | null, colours: string[] = []) =>
    inStore(storeId, ({ tx }) =>
      createProduct(tx, storeId, {
        title,
        status: 'active',
        options: colours.length ? [{ name: 'Colour', values: colours.map((value) => ({ value })) }] : [],
        variants: colours.length
          ? colours.map((c) => ({ optionValues: [c], pricePaise: price ?? 100 }))
          : [{ optionValues: [], pricePaise: price ?? 100 }],
      }),
    )
  const variantsOf = (productId: string) =>
    owner.select().from(variant).where(eq(variant.productId, productId)).orderBy(asc(variant.position))
  const stock = async (variantId: string, onHand: number) => {
    await owner.insert(inventoryLevel).values({ storeId, variantId, onHand }).onConflictDoNothing()
    await owner.update(inventoryLevel).set({ onHand }).where(eq(inventoryLevel.variantId, variantId))
  }
  const p1 = await make('Glasspad', 99_900, ['Black', 'White'])
  const [v1a, v1b] = await variantsOf(p1)
  const p2 = await make('Sold out mouse', 49_900)
  const p3 = await make('Pre-order keyboard', 1_349_900)
  const p4 = await make('Campaign switch', 299_900)
  const p5 = await make('Hidden', 10_000)
  const p6 = await make('No price', 10_000)
  const p7 = await make('Future', 10_000)
  const p8 = await make('Gift card', 50_000)
  const pad = await make('Pad', 249_900)
  const skates = await make('Skates', 49_900, ['Black', 'White'])
  const rest = await make('Rest', 54_900)
  const one = async (p: string) => (await variantsOf(p))[0]?.id as string
  const ids = {
    storeId,
    p1,
    v1a: v1a?.id as string,
    v1b: v1b?.id as string,
    p2,
    v2: await one(p2),
    p3,
    v3: await one(p3),
    p4,
    v4: await one(p4),
    v5: await one(p5),
    v6: await one(p6),
    v7: await one(p7),
    v8: await one(p8),
    padId: pad,
    pad: await one(pad),
    skatesId: skates,
    black: (await variantsOf(skates))[0]?.id as string,
    white: (await variantsOf(skates))[1]?.id as string,
    restId: rest,
    rest: await one(rest),
  }
  await stock(ids.v1a, 10)
  await stock(ids.v1b, 10)
  await stock(ids.v2, 0)
  await stock(ids.v3, 0)
  await stock(ids.v4, 1)
  await stock(ids.pad, 20)
  await stock(ids.black, 5)
  await stock(ids.white, 0)
  await stock(ids.rest, 5)
  await owner.update(variant).set({ hiddenOnStore: true }).where(eq(variant.id, ids.v5))
  await owner.update(variant).set({ pricePaise: null }).where(eq(variant.id, ids.v6))
  await owner
    .update(product)
    .set({ launchAt: new Date(Date.now() + 86_400_000) })
    .where(eq(product.id, p7))
  await owner.update(product).set({ isGiftCard: true }).where(eq(product.id, p8))
  await owner
    .update(product)
    .set({ preorderEnabled: true, preorderLimit: 2 })
    .where(eq(product.id, p3))
  const [camp] = await owner
    .insert(preorderCampaign)
    .values({
      storeId,
      name: 'Switch drop',
      status: 'active',
      limit: 3,
      discountType: 'percentage',
      discountValue: 10,
      mixedCart: 'block',
      content: { blockMessage: '  Pre-orders ship on their own here. ' },
    } as typeof preorderCampaign.$inferInsert)
    .returning()
  await owner.update(product).set({ preorderCampaignId: camp?.id }).where(eq(product.id, p4))
  // Cart limit: 4 Glasspads per cart (both colours together).
  await owner
    .update(store)
    .set({ preferences: { checkout: { cartLimit: { maxPerProduct: 0, overrides: [{ productId: p1, max: 4 }] } } } })
    .where(eq(store.id, storeId))
  return { ...ids, campaignId: camp?.id as string }
}

type Seed = Awaited<ReturnType<typeof seed>>

// ---------- the two sides ----------

type Side = { name: 'ts' | 'rs'; cartId: string | null }

/** `cartRefusal` (apps/storefront/src/lib/cart-refusal.ts), English. */
function cartRefusal(err: unknown): string | null {
  if (err instanceof PreorderMixedCart) return err.shopperMessage ?? cartContent.preorderMixedCart
  if (err instanceof PreorderLimitReached) return words.preorderFull
  if (err instanceof OutOfStock) return words.soldOut
  if (err instanceof CartLimitExceeded) return words.cartLimit(err.title, err.max)
  if (err instanceof NotLaunchedYet || err instanceof PriceNotSet) return words.notOnSale
  if (err instanceof VariantHidden) return words.hidden
  if (err instanceof NotSoldInMarket) return words.notSoldInMarket
  return null
}

/** `addLineAction` through `addToOwnCart` (no cookies besides the cart; market none). */
async function tsAddLine(s: Seed, side: Side, variantId: string, quantity: number) {
  const count = Math.max(1, quantity)
  let added = 0
  try {
    side.cartId = await inStore(s.storeId, async (ctx) => {
      let id = side.cartId
      const current = id ? await getCart(ctx, id) : null
      if (!id || current?.status !== 'open') id = await createCart(ctx)
      added = await addToCart(ctx, id, variantId, count, { marketId: null })
      return id
    })
  } catch (err) {
    const error = cartRefusal(err)
    if (error) return { status: 200, body: { error } }
    return { status: 500, body: null }
  }
  if (added < 1) return { status: 200, body: { error: words.atMost } }
  return { status: 200, body: {} }
}

async function rs(side: Side, s: Seed, method: string, path: string, init: { body?: string; headers?: Record<string, string> } = {}) {
  const res = await fetch(`${BASE}/${path}`, {
    method,
    redirect: 'manual',
    headers: {
      'x-store-id': s.storeId,
      ...(side.cartId ? { cookie: `wc_cart=${side.cartId}` } : {}),
      ...init.headers,
    },
    ...(init.body !== undefined ? { body: init.body } : {}),
  })
  const cookies = res.headers.getSetCookie()
  const cart = cookies.find((c) => c.startsWith('wc_cart='))
  if (cart) side.cartId = cart.slice('wc_cart='.length).split(';')[0] as string
  if (res.status === 501) tally.fallbacks++
  const text = await res.text()
  let body: unknown = text
  try {
    body = JSON.parse(text)
  } catch {}
  return {
    status: res.status,
    body: res.status === 500 ? null : body,
    location: res.headers.get('location'),
    refused: cookies.find((c) => c.startsWith('wc_cart_refused='))?.split(';')[0] ?? null,
  }
}

const rsAddLine = (s: Seed, side: Side, variantId: string, quantity: number) =>
  rs(side, s, 'POST', 'cart/add-line', {
    body: JSON.stringify({ variantId, quantity }),
    headers: { 'content-type': 'application/json' },
  }).then((r) => ({ status: r.status, body: r.body }))

async function lineId(cartId: string | null, variantId: string, kind: 'gift' | 'addon' | null = null) {
  if (!cartId) return null
  const rows = await owner
    .select({ id: cartLine.id, extra: cartLine.dealExtra })
    .from(cartLine)
    .where(and(eq(cartLine.cartId, cartId), eq(cartLine.variantId, variantId)))
  return rows.find((r) => (r.extra?.kind ?? null) === kind)?.id ?? null
}

async function tsSetQty(s: Seed, side: Side, variantId: string, quantity: number, kind: 'gift' | 'addon' | null = null) {
  const id = await lineId(side.cartId, variantId, kind)
  if (side.cartId && id) {
    const cartId = side.cartId
    await inStore(s.storeId, (ctx) => setLineQuantity(ctx, cartId, id, quantity))
  }
  return { status: 200, body: {} }
}

async function rsSetQty(s: Seed, side: Side, variantId: string, quantity: number, kind: 'gift' | 'addon' | null = null) {
  const id = await lineId(side.cartId, variantId, kind)
  const r = await rs(side, s, 'POST', 'cart/set-quantity', {
    body: JSON.stringify({ lineId: id ?? 'none', quantity }),
    headers: { 'content-type': 'application/json' },
  })
  return { status: r.status, body: r.body }
}

/** `cartCountAction` + `requestPriceCents` (no markets: rupees, paise = hundredths). */
async function tsCartJs(s: Seed, side: Side) {
  const id = side.cartId
  const c = id ? await inStore(s.storeId, (ctx) => getCart(ctx, id)) : null
  const open = c?.status === 'open' ? c : null
  return { status: 200, body: { item_count: open?.itemCount ?? 0, total_price: open?.subtotalPaise ?? 0, items: [] } }
}

const rsCartJs = (s: Seed, side: Side) =>
  rs(side, s, 'GET', 'theme/cart').then((r) => ({ status: r.status, body: r.body }))

async function tsRemoveDiscount(s: Seed, side: Side) {
  const id = side.cartId
  if (id) await inStore(s.storeId, (ctx) => setCartDiscountCode(ctx, id, null))
  return { status: 200, body: {} }
}

const rsRemoveDiscount = (s: Seed, side: Side) =>
  rs(side, s, 'POST', 'discount/remove').then((r) => ({ status: r.status, body: r.body }))

/** The `theme-actions/cart-add` route (apps/storefront/src/app/-s/[storeId]/theme-actions), its logic copied. */
async function tsThemeAdd(s: Seed, side: Side, lines: { id: string; quantity: number }[], json: boolean) {
  let reason: string | null = null
  let at = ''
  try {
    for (const line of lines.slice(0, 20)) {
      at = line.id
      const variantId = await inStore(s.storeId, ({ tx }) => resolveThemeVariantId(tx, line.id))
      if (!variantId) throw new Error('unknown variant')
      const r = await tsAddLine(s, side, variantId, Math.min(line.quantity, 99))
      if (r.status === 500) throw new Error('failed')
      if ('error' in (r.body as object)) {
        reason = (r.body as { error: string }).error
        break
      }
    }
  } catch {
    reason = words.failed
  }
  if (reason) {
    if (json) return { status: 422, body: { status: 422, message: reason, description: reason }, location: null, refused: null }
    return { status: 303, body: '', location: '/', refused: `wc_cart_refused=${encodeURIComponent(`${at}|${reason}`)}` }
  }
  return json
    ? { status: 200, body: { ok: true }, location: null, refused: null }
    : { status: 303, body: '', location: '/cart', refused: null }
}

function rsThemeAdd(s: Seed, side: Side, lines: { id: string; quantity: number }[], json: boolean) {
  if (json) {
    return rs(side, s, 'POST', 'theme/cart-add', {
      body: JSON.stringify(lines.length === 1 ? lines[0] : { items: lines }),
      headers: { 'content-type': 'application/json', accept: 'application/json' },
    })
  }
  const form = new URLSearchParams()
  if (lines.length === 1) {
    form.set('id', lines[0]?.id as string)
    form.set('quantity', String(lines[0]?.quantity))
  } else {
    lines.forEach((l, i) => {
      form.set(`items[${i}][id]`, l.id)
      form.set(`items[${i}][quantity]`, String(l.quantity))
    })
  }
  return rs(side, s, 'POST', 'theme/cart-add', {
    body: form.toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  })
}

// ---------- compare ----------

/** The cart head and its lines, without ids or times (they differ between the two carts). */
async function rowsOf(cartId: string | null) {
  if (!cartId) return null
  const [c] = await owner
    .select({
      status: cart.status,
      discountCode: cart.discountCode,
      marketId: cart.marketId,
      visitorId: cart.visitorId,
      dealGifts: cart.dealGifts,
      email: cart.email,
    })
    .from(cart)
    .where(eq(cart.id, cartId))
  const lines = await owner
    .select({
      variantId: cartLine.variantId,
      quantity: cartLine.quantity,
      unitPricePaise: cartLine.unitPricePaise,
      preorder: cartLine.preorder,
      preorderCampaignId: cartLine.preorderCampaignId,
      saleEndedFromPaise: cartLine.saleEndedFromPaise,
      dealExtra: cartLine.dealExtra,
    })
    .from(cartLine)
    .where(eq(cartLine.cartId, cartId))
  lines.sort((a, b) =>
    `${a.variantId}|${a.dealExtra?.kind ?? ''}`.localeCompare(`${b.variantId}|${b.dealExtra?.kind ?? ''}`),
  )
  tally.rows += 1 + lines.length
  return { cart: c, lines }
}

type Pair = { ts: Side; rs: Side }

/** Run one step on both sides, then require equal answers and equal rows. */
async function step(label: string, p: Pair, tsRun: () => Promise<unknown>, rsRun: () => Promise<unknown>) {
  const a = await tsRun()
  const b = await rsRun()
  tally.steps++
  tally.answers++
  const ra = await rowsOf(p.ts.cartId)
  const rb = await rowsOf(p.rs.cartId)
  if (process.env.RS_PARITY_OUT) {
    appendFileSync(process.env.RS_PARITY_OUT, `${JSON.stringify({ label, ts: a, rs: b, lines: rb?.lines.length ?? 0 })}\n`)
  }
  try {
    expect({ answer: b, rows: rb }, label).toEqual({ answer: a, rows: ra })
  } catch (e) {
    tally.mismatches++
    throw e
  }
}

const pair = (): Pair => ({ ts: { name: 'ts', cartId: null }, rs: { name: 'rs', cartId: null } })

const add = (s: Seed, p: Pair, v: string, q: number, label = `add ${q}`) =>
  step(label, p, () => tsAddLine(s, p.ts, v, q), () => rsAddLine(s, p.rs, v, q))
const qty = (s: Seed, p: Pair, v: string, q: number, kind: 'gift' | 'addon' | null = null) =>
  step(`quantity ${q} ${kind ?? ''}`, p, () => tsSetQty(s, p.ts, v, q, kind), () => rsSetQty(s, p.rs, v, q, kind))
const cartJs = (s: Seed, p: Pair) => step('cart.js', p, () => tsCartJs(s, p.ts), () => rsCartJs(s, p.rs))

// ---------- scenarios ----------

describe('cart writes: TS core vs Rust /rs/actions', () => {
  it('adds, merges, the cart limit across variants, quantity clamps and removal', async () => {
    const s = await seed()
    const p = pair()
    await add(s, p, s.v1a, 2)
    await add(s, p, s.v1a, 3, 'add past the limit')
    await add(s, p, s.v1b, 1, 'other colour at the limit')
    await qty(s, p, s.v1a, 10)
    await qty(s, p, s.v1a, 1)
    await add(s, p, s.v1b, 2)
    await qty(s, p, s.v1b, 0)
    await add(s, p, s.v1b, 0, 'quantity 0 counts as 1')
    await cartJs(s, p)
  })

  it('refuses sold out, hidden, unpriced, not launched and unknown variants', async () => {
    const s = await seed()
    const p = pair()
    await add(s, p, s.v2, 1, 'sold out')
    await add(s, p, s.v5, 1, 'hidden')
    await add(s, p, s.v6, 1, 'no price')
    await add(s, p, s.v7, 1, 'not launched')
    await add(s, p, '0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a0b', 1, 'unknown variant')
    await add(s, p, s.v1a, 1)
    await add(s, p, s.v8, 3, 'gift card')
    await cartJs(s, p)
  })

  it('pre-order limit caps the line, then says the cart holds the most', async () => {
    const s = await seed()
    const p = pair()
    await add(s, p, s.v3, 5)
    await add(s, p, s.v3, 1, 'at the pre-order limit')
    await qty(s, p, s.v3, 9)
    await cartJs(s, p)
  })

  it('campaign: from stock, then a discounted pre-order, the mixed-cart block, a paused campaign', async () => {
    const s = await seed()
    const p = pair()
    await add(s, p, s.v4, 1, 'from stock')
    await add(s, p, s.v4, 1, 'past stock: pre-order')
    await add(s, p, s.v1a, 1, 'in-stock beside a blocking pre-order')
    await add(s, p, s.v8, 1, 'gift card beside it')
    await owner.update(preorderCampaign).set({ status: 'paused' }).where(eq(preorderCampaign.id, s.campaignId))
    await cartJs(s, p)
    await add(s, p, s.v1a, 1, 'after the pause')
    await qty(s, p, s.v4, 3)
  })

  it('re-prices on the next read: a price rise keeps the old price, a drop clears it', async () => {
    const s = await seed()
    const p = pair()
    await add(s, p, s.v1a, 1)
    await add(s, p, s.v8, 1)
    await owner.update(variant).set({ pricePaise: 129_900 }).where(eq(variant.id, s.v1a))
    await add(s, p, s.v1b, 1, 'add after a rise')
    await owner.update(variant).set({ pricePaise: 89_900 }).where(eq(variant.id, s.v1a))
    await cartJs(s, p)
    await owner.update(variant).set({ pricePaise: 89_900 }).where(eq(variant.id, s.v1b))
    await add(s, p, s.v1a, 1, 'add again at the new price')
  })

  it('deal gift and add-on: fixed quantity, removing the add-on, removing the gift for good', async () => {
    const s = await seed()
    const deal = DealInputSchema.parse({
      name: 'QB',
      title: 'Bundle',
      appliesTo: 'products',
      appliesToIds: [s.padId],
      tiers: [
        { quantity: 1, method: 'percent', value: 0 },
        { quantity: 2, method: 'percent', value: 1_000 },
        { quantity: 3, method: 'percent', value: 1_500 },
      ],
      defaultQuantity: 2,
      gift: { enabled: true, tiers: [{ quantity: 3, productId: s.skatesId, count: 1 }], showLocked: true, line: '', tag: 'FREE GIFT' },
      addon: { enabled: true, items: [{ productId: s.restId, method: 'price', value: 29_900 }], fromQuantity: null, title: 'Rest', line: '', tag: '' },
    })
    const { id: dealId } = await inStore(s.storeId, (ctx) => saveDeal(ctx, deal))
    const p = pair()
    // Set-up (not compared): the tier, its gift and add-on go in through TS on both carts;
    // a quantity break add is not ported to Rust yet.
    for (const side of [p.ts, p.rs]) {
      side.cartId = await inStore(s.storeId, async (ctx) => {
        const id = await createCart(ctx)
        const lines = await tierLines(ctx, { dealId, productId: s.padId, lines: [{ variantId: s.pad, quantity: 3 }] })
        await addTierToCart(ctx, id, lines)
        await addDealExtras(ctx, id, { dealId, giftVariantId: s.black, addonVariantIds: [s.rest] })
        return id
      })
    }
    await owner.update(cartLine).set({ unitPricePaise: 1 }).where(eq(cartLine.variantId, s.rest))
    await cartJs(s, p)
    await qty(s, p, s.black, 5, 'gift')
    await qty(s, p, s.rest, 0, 'addon')
    await qty(s, p, s.black, 0, 'gift')
    await cartJs(s, p)
    await add(s, p, s.pad, 1, 'one more pad: the removed gift stays away')
    await qty(s, p, s.pad, 2)
    await cartJs(s, p)
  })

  it('deal gift dropped below its tier comes back when the tier is met again', async () => {
    const s = await seed()
    const deal = DealInputSchema.parse({
      name: 'QB',
      title: 'Bundle',
      appliesTo: 'products',
      appliesToIds: [s.padId],
      tiers: [
        { quantity: 1, method: 'percent', value: 0 },
        { quantity: 3, method: 'percent', value: 1_500 },
      ],
      defaultQuantity: 1,
      gift: { enabled: true, tiers: [{ quantity: 3, productId: s.skatesId, count: 2 }], showLocked: true, line: '', tag: '' },
    })
    const { id: dealId } = await inStore(s.storeId, (ctx) => saveDeal(ctx, deal))
    const p = pair()
    for (const side of [p.ts, p.rs]) {
      side.cartId = await inStore(s.storeId, async (ctx) => {
        const id = await createCart(ctx)
        const lines = await tierLines(ctx, { dealId, productId: s.padId, lines: [{ variantId: s.pad, quantity: 3 }] })
        await addTierToCart(ctx, id, lines)
        await addDealExtras(ctx, id, { dealId, giftVariantId: s.black })
        return id
      })
    }
    await qty(s, p, s.pad, 1)
    await cartJs(s, p)
    await qty(s, p, s.pad, 3)
    await cartJs(s, p)
    // A code beside a live deal with a gift: the discount engine decides (`markDisplaced`); an
    // unknown code leaves the deal (discount.parity.test.ts covers codes that displace it).
    for (const side of [p.ts, p.rs]) {
      await owner.update(cart).set({ discountCode: 'SAVE10' }).where(eq(cart.id, side.cartId as string))
    }
    await cartJs(s, p)
  })

  it('removes a discount code', async () => {
    const s = await seed()
    const p = pair()
    await add(s, p, s.v1a, 1)
    for (const side of [p.ts, p.rs]) {
      await owner.update(cart).set({ discountCode: 'SAVE10' }).where(eq(cart.id, side.cartId as string))
    }
    await step('remove discount', p, () => tsRemoveDiscount(s, p.ts), () => rsRemoveDiscount(s, p.rs))
  })

  it('theme /cart/add: numeric ids, several items, refusals in Shopify shape and the form redirect', async () => {
    const s = await seed()
    const p = pair()
    const num = (v: string) => String(numericId(v))
    const theme = (lines: { id: string; quantity: number }[], json: boolean, label: string) =>
      step(label, p, () => tsThemeAdd(s, p.ts, lines, json), () => rsThemeAdd(s, p.rs, lines, json))
    await theme([{ id: num(s.v1a), quantity: 2 }], true, 'json numeric id')
    await theme([{ id: s.v1b, quantity: 1 }, { id: num(s.v2), quantity: 1 }], false, 'form items, second sold out')
    await theme([{ id: s.v5, quantity: 1 }], true, 'json hidden: 422')
    await theme([{ id: num(s.v3), quantity: 150 }], false, 'form pre-order, quantity over 99')
    await theme([{ id: '12345', quantity: 1 }], true, 'unknown numeric id')
    await theme([{ id: num(s.v1a), quantity: 5 }], true, 'past the cart limit')
    await cartJs(s, p)
  })
})

// ---------- Quantity breaks tier add ----------

const QB = {
  failed: 'Could not add these to your cart. Please try again.',
  soldOutNow: 'One of these has just sold out. Pick another one.',
  changed: 'This offer has just changed. Reload the page to see the new price.',
  onlyLeftOf: (n: number, variant: string) => `Only ${n} left in ${variant}. Pick another one.`,
}

type Extras = { giftVariantId: string | null; addonVariantIds: string[] } | null

/** `addBreakAction` (apps/storefront/src/lib/quantity-break-actions.ts) with its refusal words. */
async function tsAddBreak(s: Seed, side: Side, dealId: string, productId: string, lines: { variantId: string; quantity: number }[], extras: Extras) {
  try {
    side.cartId = await inStore(s.storeId, async (ctx) => {
      let id = side.cartId
      const current = id ? await getCart(ctx, id) : null
      if (!id || current?.status !== 'open') id = await createCart(ctx)
      await addTierToCart(ctx, id, await tierLines(ctx, { dealId, productId, lines, visitorId: null }), { marketId: null })
      if (extras) await addDealExtras(ctx, id, { dealId, ...extras })
      return id
    })
  } catch (err) {
    if (err instanceof DealChanged) return { status: 200, body: { error: QB.changed } }
    if (err instanceof TierOutOfStock) return { status: 200, body: { error: QB.onlyLeftOf(err.left, err.variantTitle) } }
    if (err instanceof OutOfStock) return { status: 200, body: { error: QB.soldOutNow } }
    return { status: 200, body: { error: cartRefusal(err) ?? QB.failed } }
  }
  return { status: 200, body: {} }
}

const rsAddBreak = (s: Seed, side: Side, dealId: string, productId: string, lines: { variantId: string; quantity: number }[], extras: Extras) =>
  rs(side, s, 'POST', 'quantity-breaks/add', {
    body: JSON.stringify({ dealId, productId, lines, extras }),
    headers: { 'content-type': 'application/json' },
  }).then((r) => ({ status: r.status, body: r.body }))

describe('quantity breaks: TS addBreakAction vs Rust', () => {
  it('tier with gift and add-on, a repeat, wrong counts, the cart limit and sold out sizes', async () => {
    const s = await seed()
    const padDeal = DealInputSchema.parse({
      name: 'QB',
      title: 'Bundle',
      appliesTo: 'products',
      appliesToIds: [s.padId],
      tiers: [
        { quantity: 1, method: 'percent', value: 0 },
        { quantity: 3, method: 'percent', value: 1_500 },
      ],
      defaultQuantity: 1,
      gift: { enabled: true, tiers: [{ quantity: 3, productId: s.skatesId, count: 1 }], showLocked: true, line: '', tag: '' },
      addon: { enabled: true, items: [{ productId: s.restId, method: 'percent', value: 2_000 }], fromQuantity: 3, title: 'Rest', line: '', tag: '' },
    })
    const glassDeal = DealInputSchema.parse({
      name: 'QB2',
      title: 'Pads',
      appliesTo: 'products',
      appliesToIds: [s.p1, s.p2],
      tiers: [
        { quantity: 2, method: 'percent', value: 500 },
        { quantity: 3, method: 'percent', value: 1_000 },
      ],
      defaultQuantity: 2,
    })
    const { id: dealId } = await inStore(s.storeId, (ctx) => saveDeal(ctx, padDeal))
    const { id: glassId } = await inStore(s.storeId, (ctx) => saveDeal(ctx, glassDeal))
    const p = pair()
    const brk = (label: string, deal: string, productId: string, lines: { variantId: string; quantity: number }[], extras: Extras) =>
      step(label, p, () => tsAddBreak(s, p.ts, deal, productId, lines, extras), () => rsAddBreak(s, p.rs, deal, productId, lines, extras))
    await brk('tier 3 with gift and add-on', dealId, s.padId, [{ variantId: s.pad, quantity: 3 }], { giftVariantId: s.black, addonVariantIds: [s.rest, s.rest] })
    await brk('same tier again', dealId, s.padId, [{ variantId: s.pad, quantity: 3 }], { giftVariantId: s.black, addonVariantIds: [s.rest] })
    await brk('gift out of stock (white)', dealId, s.padId, [{ variantId: s.pad, quantity: 1 }], { giftVariantId: s.white, addonVariantIds: [] })
    await brk('count not a tier', dealId, s.padId, [{ variantId: s.pad, quantity: 2 }], null)
    await brk('deal of another product', dealId, s.p1, [{ variantId: s.v1a, quantity: 3 }], null)
    await brk('glasspads split across colours', glassId, s.p1, [{ variantId: s.v1a, quantity: 2 }, { variantId: s.v1b, quantity: 1 }], null)
    await brk('again: cart limit 4 leaves 1', glassId, s.p1, [{ variantId: s.v1a, quantity: 1 }, { variantId: s.v1a, quantity: 1 }], null)
    await brk('variant of another product', glassId, s.p1, [{ variantId: s.v2, quantity: 2 }], null)
    await brk('bad extras', dealId, s.padId, [{ variantId: s.pad, quantity: 1 }], { giftVariantId: 'nope', addonVariantIds: [] })
    await cartJs(s, p)
    await qty(s, p, s.pad, 1)
    await cartJs(s, p)
  })

  it('a sold out size in a tier is refused whole', async () => {
    const s = await seed()
    const deal = DealInputSchema.parse({
      name: 'QB',
      title: 'Mice',
      appliesTo: 'all',
      appliesToIds: [],
      tiers: [
        { quantity: 2, method: 'percent', value: 500 },
      ],
      defaultQuantity: 2,
    })
    const { id } = await inStore(s.storeId, (ctx) => saveDeal(ctx, deal))
    const p = pair()
    await add(s, p, s.v1a, 1)
    await step(
      'sold out mouse tier',
      p,
      () => tsAddBreak(s, p.ts, id, s.p2, [{ variantId: s.v2, quantity: 2 }], null),
      () => rsAddBreak(s, p.rs, id, s.p2, [{ variantId: s.v2, quantity: 2 }], null),
    )
    await step(
      'pre-order keyboard tier past its limit',
      p,
      () => tsAddBreak(s, p.ts, id, s.p3, [{ variantId: s.v3, quantity: 2 }], null),
      () => rsAddBreak(s, p.rs, id, s.p3, [{ variantId: s.v3, quantity: 2 }], null),
    )
    await step(
      'pre-order keyboard tier again (full)',
      p,
      () => tsAddBreak(s, p.ts, id, s.p3, [{ variantId: s.v3, quantity: 2 }], null),
      () => rsAddBreak(s, p.rs, id, s.p3, [{ variantId: s.v3, quantity: 2 }], null),
    )
  })
})

// The Rust side must never be asked for a cart of another store.
it('refuses a cart id that is not a UUID', async () => {
  const s = await seed()
  const side: Side = { name: 'rs', cartId: 'not-a-uuid' }
  const r = await rsCartJs(s, side)
  expect(r.body).toEqual({ item_count: 0, total_price: 0, items: [] })
  const lines = await owner.select({ n: sql<number>`count(*)::int` }).from(cartLine).where(isNull(cartLine.dealExtra))
  expect(lines[0]?.n).toBe(0)
})
