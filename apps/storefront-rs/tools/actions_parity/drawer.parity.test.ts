/**
 * Cart drawer data parity: the storefront's own `cartUpsellDrawerAction`
 * (lib/cart-upsell-actions.ts: `requestCartDrawer`, `cartUpsellView`, the delivery date, the
 * Reviews stars, the automatic gift) vs Rust (`GET /rs/actions/theme/cart-drawer`), on the same
 * carts of one fresh fixture in the TEST database. Only the request-scoped pieces of Next are
 * stood in for (store id, cart cookie, signed-in shopper, market header, cookies/headers, the
 * transaction, the cached settings reads); everything they call is the real code. The drawer
 * read only re-prices the cart (an idempotent write), so both sides read the same cart.
 *
 * Both answers go through JSON (`JSON.parse(JSON.stringify(...))`) and must be deep-equal; a
 * Rust `501` (`x-rs-fallback`) is counted, and expected only where the case says so.
 *
 * Run (repo root; see drawer.vitest.config.mts): RS_BIN=<built storefront-rs> TEST_WORKERS=1
 *   node <main>/node_modules/vitest/vitest.mjs run --silent=false
 *   --config apps/storefront-rs/tools/actions_parity/drawer.vitest.config.mts
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { cart, collection, collectionProduct, createDb, customer, discount, inventoryLevel, product, productRecommendation, store, variant, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { startCustomerSession } from '../../../../packages/core/src/accounts/auth'
import { addToCart, createCart, setLineQuantity } from '../../../../packages/core/src/cart/cart'
import { publishCartDrawer, saveCartDrawerDraft } from '../../../../packages/core/src/cart-upsell/service'
import { createProduct } from '../../../../packages/core/src/catalog/products'
import type { StoreContext } from '../../../../packages/core/src/context'

const SECRET = 'rs-parity-secret-not-real'
process.env.SETTINGS_SECRET = SECRET

/** Next's request-scoped pieces, set per step. */
const h = vi.hoisted(() => ({
  storeId: '',
  cartId: null as string | null,
  me: null as { id: string; email: string | null } | null,
  market: null as string | null,
  cookies: new Map<string, string>(),
  headers: new Map<string, string>(),
  set: [] as [string, string][],
  app: null as unknown,
}))
vi.mock('next/headers', () => ({
  headers: async () => new Headers([...h.headers]),
  cookies: async () => ({
    get: (n: string) => (h.cookies.has(n) ? { name: n, value: h.cookies.get(n) as string } : undefined),
    set: (n: string, v: string) => {
      h.set.push([n, v])
    },
  }),
}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('../../../storefront/src/lib/request-store', () => ({ requestStoreId: async () => h.storeId }))
vi.mock('../../../storefront/src/lib/cart-cookie', () => ({ readCartId: async () => h.cartId }))
vi.mock('../../../storefront/src/lib/customer-session', () => ({ currentCustomer: async () => h.me }))
vi.mock('../../../storefront/src/lib/editor-sample-cart', () => ({ editorSampleCart: async () => null }))
vi.mock('../../../storefront/src/lib/market-catalog', () => ({ requestMarketId: async () => h.market, requestCatalogId: async () => null }))
vi.mock('../../../storefront/src/lib/storefront-gate', () => ({ storefrontLock: async () => ({ bannerRegions: 'consent_required', bannerVersion: 1 }) }))
vi.mock('../../../storefront/src/lib/store-context', async () => {
  const { withStore: ws } = await import('@commerce/db')
  return { inStore: (storeId: string, fn: (tx: never, id: string) => Promise<unknown>) => ws(h.app as never, storeId, (tx) => fn(tx as never, storeId)) }
})
vi.mock('../../../storefront/src/lib/store-cache', async () => {
  const { withStore: ws } = await import('@commerce/db')
  return { storeRead: (storeId: string, _key: string, read: (tx: never) => Promise<unknown>) => ws(h.app as never, storeId, (tx) => read(tx as never)) }
})
// The automatic gift's add and quantity change: the core writes, on the cookie's cart.
vi.mock('../../../storefront/src/lib/cart-actions', async () => {
  const { withStore: ws } = await import('@commerce/db')
  const core = await import('../../../../packages/core/src/cart/cart')
  return {
    addLineAction: async (variantId: string, quantity: number) => {
      await ws(h.app as never, h.storeId, (tx) => core.addToCart({ storeId: h.storeId, tx } as never, h.cartId as string, variantId, quantity, { marketId: null }))
      return undefined
    },
    setQuantityAction: async (lineId: string, quantity: number) => {
      await ws(h.app as never, h.storeId, (tx) => core.setLineQuantity({ storeId: h.storeId, tx } as never, h.cartId as string, lineId, quantity))
      return undefined
    },
  }
})

const { cartUpsellDrawerAction } = await import('../../../storefront/src/lib/cart-upsell-actions')

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
h.app = app
const PORT = Number(process.env.RS_DRAWER_PORT ?? 4641)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

let rust: ChildProcess | null = null
const tally = { steps: 0, answers: 0, fallbacks: 0, expectedFallbacks: 0, mismatches: 0, withUpsells: 0, withRewards: 0, withGap: 0, withDelivery: 0, withRating: 0, withDiscount: 0, versionB: 0 }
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
  const line = `DRAWER PARITY ${JSON.stringify(tally)}${failed.length ? ` FAILED ${failed.join(' | ')}` : ''}`
  console.log(line)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `${line}\n`)
  await owner.$client.end()
  await app.$client.end()
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) => withStore(app, storeId, (tx) => fn({ storeId, tx }))

type Req = {
  cartId: string | null
  me?: { id: string; email: string | null; token: string } | null
  market?: string | null
  cookies?: Record<string, string>
  headers?: Record<string, string>
  /** The Rust side is expected to hand this one to Next (its reason). */
  fallback?: string
}

/** The paths where two JSON values differ (Rust value vs Next value). */
function diffOf(a: unknown, b: unknown, at = ''): string {
  if (JSON.stringify(a) === JSON.stringify(b)) return ''
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)])
    return [...keys]
      .map((k) => diffOf((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`))
      .filter(Boolean)
      .join('; ')
  }
  return `${at}: rs ${JSON.stringify(a)?.slice(0, 300)} ts ${JSON.stringify(b)?.slice(0, 300)}`
}

const plain = (v: unknown) => JSON.parse(JSON.stringify(v ?? null))

async function step(name: string, r: Req) {
  tally.steps++
  const cookies: Record<string, string> = { ...(r.cookies ?? {}) }
  if (r.cartId) cookies.wc_cart = r.cartId
  if (r.me) cookies.wc_customer = r.me.token
  const headers: Record<string, string> = { 'user-agent': UA, ...(r.headers ?? {}) }
  if (r.market) headers['x-market-id'] = r.market
  // Rust first: Next's read may sync the automatic gift (a write).
  const res = await fetch(`${BASE}/theme/cart-drawer`, {
    headers: {
      ...headers,
      'x-store-id': h.storeId,
      cookie: Object.entries(cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join('; '),
    },
  })
  const rsBody = await res.text()
  h.cartId = r.cartId
  h.me = r.me ? { id: r.me.id, email: r.me.email } : null
  h.market = r.market ?? null
  h.cookies = new Map(Object.entries(cookies).map(([k, v]) => [k, decodeURIComponent(v)]))
  h.headers = new Map(Object.entries(headers))
  h.set = []
  const ts = plain(await cartUpsellDrawerAction())
  if (res.status === 501) {
    const why = res.headers.get('x-rs-fallback') ?? ''
    tally.fallbacks++
    if (r.fallback && why === r.fallback) {
      tally.expectedFallbacks++
      return
    }
    tally.mismatches++
    failed.push(`${name}: unexpected fallback ${why}`)
    return
  }
  if (res.status !== 200) {
    tally.mismatches++
    failed.push(`${name}: status ${res.status} ${rsBody.slice(0, 200)}`)
    return
  }
  const rs = JSON.parse(rsBody)
  tally.answers++
  if (ts?.upsells?.length) tally.withUpsells++
  if (ts?.rewards) tally.withRewards++
  if (ts?.upsellGap) tally.withGap++
  if (ts?.deliveryBy) tally.withDelivery++
  if (ts?.upsells?.some((u: { rating?: unknown }) => u.rating)) tally.withRating++
  if (ts?.discounts?.length) tally.withDiscount++
  // Version B shows one upsell card (its own limit), Version A three.
  if (name.startsWith('A/B') && ts?.upsells?.length === 1) tally.versionB++
  if (r.fallback) {
    tally.mismatches++
    failed.push(`${name}: expected fallback ${r.fallback}, got an answer; rs ${JSON.stringify({ l: rs?.lines?.map((x: { productId: string; quantity: number }) => [x.productId, x.quantity]), r: rs?.rewards })}; ts ${JSON.stringify({ l: ts?.lines?.map((x: { productId: string; quantity: number }) => [x.productId, x.quantity]), r: ts?.rewards, set: h.set })}`)
    return
  }
  try {
    expect(rs, name).toEqual(ts)
  } catch (e) {
    tally.mismatches++
    failed.push(`${name}: ${diffOf(rs, ts).slice(0, 2500)}`)
  }
}

describe('cart drawer data', () => {
  it('cartUpsellDrawerAction vs /rs/actions/theme/cart-drawer', async () => {
    await resetDb(owner)
    const [s] = await owner
      .insert(store)
      .values({ slug: 'dr', name: 'DR', apps: { installed: ['cart-upsell', 'reviews'] } })
      .returning()
    const storeId = s?.id as string
    h.storeId = storeId
    const make = async (title: string, price: number, opts: { stock?: number; mrp?: number; colours?: string[]; preorder?: boolean } = {}) => {
      const colours = opts.colours ?? []
      const id = await inStore(storeId, ({ tx }) =>
        createProduct(tx, storeId, {
          title,
          status: 'active',
          options: colours.length ? [{ name: 'Colour', values: colours.map((value) => ({ value })) }] : [],
          variants: colours.length ? colours.map((c) => ({ optionValues: [c], pricePaise: price })) : [{ optionValues: [], pricePaise: price }],
        }),
      )
      const vs = await owner.select().from(variant).where(eq(variant.productId, id)).orderBy(asc(variant.position))
      for (const v of vs) {
        await owner.insert(inventoryLevel).values({ storeId, variantId: v.id, onHand: opts.stock ?? 20 }).onConflictDoNothing()
        await owner.update(inventoryLevel).set({ onHand: opts.stock ?? 20 }).where(eq(inventoryLevel.variantId, v.id))
        if (opts.mrp) await owner.update(variant).set({ mrpPaise: opts.mrp }).where(eq(variant.id, v.id))
      }
      if (opts.preorder) {
        await owner
          .update(product)
          .set({ preorderEnabled: true, preorderShipDate: new Date('2027-02-15T00:00:00.000Z'), preorderNote: 'Ships mid February' })
          .where(eq(product.id, id))
      }
      return { productId: id, variantId: vs[0]?.id as string, variants: vs.map((v) => v.id) }
    }
    const glass = await make('Glasspad', 99_900, { mrp: 129_900, colours: ['Black', 'White'] })
    const mouse = await make('Sold out mouse', 49_900, { stock: 0 })
    const keyboard = await make('Pre-order keyboard', 1_349_900, { stock: 0, preorder: true })
    const skates = await make('Skates', 49_900)
    const grips = await make('Grips', 29_900, { mrp: 39_900 })
    const gift = await make('Gift sleeve', 19_900)
    const protect = await make('Protection', 4_900)
    const pad = await make('Pad', 249_900)
    const [col] = await owner.insert(collection).values({ storeId, handle: 'gear', title: 'Gear' }).returning()
    let pos = 0
    for (const p of [glass, keyboard, skates, grips, mouse, pad]) {
      await owner.insert(collectionProduct).values({ storeId, collectionId: col?.id as string, productId: p.productId, position: pos++ })
    }
    await owner.insert(productRecommendation).values([
      { storeId, productId: glass.productId, recommendedId: skates.productId, intent: 'complementary', position: 0 },
      { storeId, productId: glass.productId, recommendedId: mouse.productId, intent: 'complementary', position: 1 },
      { storeId, productId: glass.productId, recommendedId: keyboard.productId, intent: 'related', position: 0 },
    ])
    await owner.execute(sql`insert into review (id, store_id, product_id, rating, status) values (gen_random_uuid(), ${storeId}, ${skates.productId}, 5, 'published'), (gen_random_uuid(), ${storeId}, ${skates.productId}, 4, 'published'), (gen_random_uuid(), ${storeId}, ${skates.productId}, 1, 'pending')`)
    await owner.insert(discount).values({ storeId, kind: 'code', title: 'Ten off', code: 'SAVE10', type: 'order', method: 'percent', value: 1000 } as typeof discount.$inferInsert)

    const tiers = [
      { id: 'ship1', goal: 100_000, reward: { kind: 'free_shipping' }, label: 'Free shipping' },
      { id: 'pct10', goal: 200_000, reward: { kind: 'percent', value: 1000 }, label: '10% off' },
      { id: 'gift1', goal: 300_000, reward: { kind: 'gift', productId: gift.productId, variantId: gift.variantId, title: 'Sleeve' }, label: 'Free sleeve' },
    ]
    const sections = (extra: Record<string, boolean>) => Object.entries({ addons: true, ...extra }).map(([key, enabled]) => ({ key, enabled }))
    const publish = async (config: Record<string, unknown>) => {
      await inStore(storeId, (ctx) => saveCartDrawerDraft(ctx, config))
      await inStore(storeId, (ctx) => publishCartDrawer(ctx))
    }
    const autoConfig = {
      sections: sections({}),
      rewards: { tiers },
      upsells: { mode: 'auto', closeGap: true, autoDiscount: { method: 'percent', value: 1000 }, limit: 3 },
      addons: [{ id: 'prot1', kind: 'protection', productId: protect.productId, variantId: protect.variantId, title: 'Shipping protection', description: ' Covers loss ' }],
      delivery: { enabled: true },
    }
    await publish(autoConfig)

    const cartOf = async (lines: [string, number][], code: string | null = null) => {
      const id = await inStore(storeId, async (ctx) => {
        const c = await createCart(ctx)
        for (const [v, q] of lines) await addToCart(ctx, c, v, q, { marketId: null })
        return c
      })
      if (code) await owner.update(cart).set({ discountCode: code }).where(eq(cart.id, id))
      return id
    }

    // Not installed / not live.
    await owner.update(store).set({ apps: { installed: ['reviews'] } }).where(eq(store.id, storeId))
    await step('app not installed: null', { cartId: null })
    await owner.update(store).set({ apps: { installed: ['cart-upsell', 'reviews'] } }).where(eq(store.id, storeId))

    await step('no cart: empty drawer, automatic pool of picks', { cartId: null })
    await step('unknown cart id', { cartId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b' })
    const one = await cartOf([[glass.variantId, 1]])
    await step('1 glasspad: gap to free shipping, picks, compare-at, variants, stars', { cartId: one })
    await step('1 glasspad with an unknown market header', { cartId: one, market: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c' })
    await step('1 glasspad, market abroad: no delivery date', { cartId: one, headers: { 'x-market-own-countries': 'US' } })
    const two = await cartOf([[glass.variantId, 2], [skates.variantId, 1]])
    await step('2 glasspads + skates: free shipping + 10% reached', { cartId: two })
    await step('with a code', { cartId: await cartOf([[glass.variantId, 1], [grips.variantId, 1]], 'SAVE10') })
    await step('with an unknown code', { cartId: await cartOf([[glass.variantId, 1]], 'NOPE') })
    await step('pre-order in the cart: no delivery date, no switch', { cartId: await cartOf([[keyboard.variantId, 1]]) })
    await step('gift tier reached, gift in cart (no auto gift)', { cartId: await cartOf([[pad.variantId, 1], [gift.variantId, 1], [glass.variantId, 1]]) })
    const withAddon = await cartOf([[glass.variantId, 1], [protect.variantId, 1]])
    await step('add-on ticked', { cartId: withAddon })
    const ordered = await cartOf([[glass.variantId, 1]])
    await owner.update(cart).set({ status: 'converted' } as never).where(eq(cart.id, ordered))
    await step('cart no longer open', { cartId: ordered })

    const [vip] = await owner.insert(customer).values({ storeId, email: 'vip@example.com' }).returning()
    const { token } = await inStore(storeId, (ctx) => startCustomerSession(ctx, vip?.id as string))
    await step('signed in, no saved address', { cartId: one, me: { id: vip?.id as string, email: 'vip@example.com', token } })

    // A dearer line goes cheaper: the cart re-prices on both sides alike.
    await owner.update(variant).set({ pricePaise: 89_900 }).where(eq(variant.id, glass.variantId))
    await step('price changed since added (re-price)', { cartId: one })

    // Manual picks, a quantity goal, highest tier only, compare-at off, automatic gift on.
    await publish({
      sections: sections({ savings: true, rewards: true }),
      rewards: {
        goal: 'quantity',
        stacking: 'highest',
        autoGift: true,
        tiers: [
          { id: 'q2ship', goal: 2, reward: { kind: 'free_shipping' }, label: 'Free shipping' },
          { id: 'q3gift', goal: 3, reward: { kind: 'gift', productId: gift.productId, variantId: gift.variantId, title: 'Sleeve' }, label: 'Free sleeve' },
        ],
      },
      upsells: { mode: 'manual', productIds: [mouse.productId, grips.productId, keyboard.productId, skates.productId], hideInCart: false, limit: 2, showRating: false },
      lineItems: { compareAt: false },
      addons: [],
    })
    await step('manual picks, quantity goal', { cartId: await cartOf([[glass.variantId, 1], [grips.variantId, 1]]) })
    await step('manual, empty cart', { cartId: null })
    const earned = await cartOf([[glass.variantId, 2], [gift.variantId, 1]])
    await step('auto gift: earned and in the cart, nothing to sync', { cartId: earned })
    const missing = await cartOf([[glass.variantId, 3]])
    await step('auto gift: earned, not in the cart: Next adds it', { cartId: missing, fallback: 'drawer:gift-sync' })
    await step('auto gift: after Next added it', { cartId: missing, cookies: { cu_gift: encodeURIComponent(JSON.stringify({ added: [gift.productId], declined: [] })) } })
    const declined = await cartOf([[glass.variantId, 3]])
    await step('auto gift: declined earlier', { cartId: declined, cookies: { cu_gift: encodeURIComponent(JSON.stringify({ added: [], declined: [gift.productId] })) } })
    await step('preview cookie: Next', { cartId: one, cookies: { wc_cart_preview: 'x' }, fallback: 'drawer:preview' })
    await step('theme editor: Next', { cartId: one, headers: { 'x-theme-design-mode': '1' }, fallback: 'drawer:editor' })

    // A/B: Version B live at 50%: visitors split by their `wc_vid`.
    await publish(autoConfig)
    const [a] = await owner.execute<{ live: unknown }>(sql`select live from cart_drawer where role = 'a'`)
    const bLive = { ...(a?.live as Record<string, unknown>), upsells: { ...((a?.live as { upsells: object }).upsells), limit: 1, closeGap: false } }
    await owner.execute(sql`insert into cart_drawer (id, store_id, name, draft, live, role, traffic_percent) values (gen_random_uuid(), ${storeId}, 'B', ${JSON.stringify(bLive)}::jsonb, ${JSON.stringify(bLive)}::jsonb, 'b', 50)`)
    for (let i = 0; i < 6; i++) {
      const vid = `0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a${String(i).padStart(2, '0')}`
      await step(`A/B visitor ${i}`, { cartId: one, cookies: { wc_vid: vid } })
    }
    await step('A/B visitor who said no to analytics', { cartId: one, cookies: { wc_vid: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a01', wc_consent: 'a0m0' } })
    await step('A/B crawler', { cartId: one, cookies: { wc_vid: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a01' }, headers: { 'user-agent': 'Googlebot/2.1' } })

    expect(failed, failed.join('\n')).toEqual([])
  })
})
