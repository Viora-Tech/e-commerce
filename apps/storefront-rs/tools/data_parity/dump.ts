/**
 * Data parity, TypeScript side: builds the Liquid page context (`createPageContext` over
 * `storeLiquidData`, as apps/storefront/src/lib/liquid-context.ts does) for every page case of a
 * store, without Next, and writes each context as plain JSON by reading the drops' fields
 * (the serialisation rules are in src/pages/data/mod.rs, "Parity JSON"). The Rust runner
 * (`cargo run --release` in tools/data_parity) builds the same cases and diffs.
 *
 * Every case runs in its own transaction that is ROLLED BACK (getCart reprices open carts), so
 * this writes nothing. Local database only: DATABASE_URL must be set (the local `app` login).
 *
 *   DATABASE_URL=postgres://app:app@localhost:5432/commerce \
 *     bun dump.ts --store <id> --theme <id> --out <dir> [--market <id> --label jp] [--only product]
 *       [--customer-token <wc_customer value>]   (default: the fixtures' made-up test shopper)
 */
import { sql } from '../../../../packages/core/node_modules/drizzle-orm'
import { createDb, storeMarkets, withStore } from '../../../../packages/db/src/index'
import {
  marketHeaders,
  pickMarket,
} from '../../../../apps/storefront/src/lib/markets'
import { liquidMarketFor } from '../../../../apps/storefront/src/lib/liquid-market'
import { getCart } from '../../../../packages/core/src/cart/cart'
import { customerForSession } from '../../../../packages/core/src/accounts/auth'
import { storeMarketPricing } from '../../../../packages/core/src/markets/rates'
import { requestCatalogIdFor } from './catalog'
import { presentmentCents } from '../../../../packages/money/src/index'
import {
  createPageContext,
  type LiquidCartData,
  type LiquidPageContext,
  loadThemeBundle,
  ProductDrop,
  storeLiquidData,
} from '../../../../packages/core/src/theme-import/index'
import { reviewsLiquidSource } from '../../../../packages/plugin-reviews/src/liquid'
import { serializeContext } from './serialize'
import { mkdirSync, writeFileSync } from 'node:fs'

const arg = (name: string, fallback = '') => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? (process.argv[i + 1] ?? fallback) : fallback
}
const url = process.env.DATABASE_URL
if (!url || !/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
  console.error('DATABASE_URL must point at the local database')
  process.exit(1)
}
const storeId = arg('store', '01a291d0-7db4-7741-8351-91fff6736828')
const themeId = arg('theme', '01a291d7-b94e-7090-826b-1c0dda70adfd')
const outDir = arg('out', 'out')
const marketId = arg('market') || null
const label = arg('label', marketId ? 'market' : 'default')
const only = arg('only')
const host = arg('host', 'localhost:3100')
const origin = `http://${host}`
const PAYMENT_TYPES = ['upi', 'visa', 'master', 'rupay', 'american_express']
/** The session of fixtures/cart-up.sql's made-up shopper (no real person). */
const customerToken = arg('customer-token', 'parityShopperToken0000000000000001')

const db = createDb(url, { max: 2 })

class Rollback extends Error {
  constructor(readonly value: unknown) {
    super('rollback')
  }
}
/** Runs `fn` in a store transaction that is always rolled back. */
async function readOnly<T>(catalogId: string | null, fn: (tx: any) => Promise<T>): Promise<T> {
  try {
    await withStore(db, storeId, async (tx) => {
      throw new Rollback(await fn(tx))
    }, { catalogId })
  } catch (e) {
    if (e instanceof Rollback) return e.value as T
    throw e
  }
  throw new Error('unreachable')
}

type Case = {
  name: string
  path: string
  template: string
  listing: string
  cart: string | null
  /** The `wc_customer` session token. */
  customer?: string | null
  /** A `/recommendations/products` request: the product page with `recommendations` filled. */
  recommend?: { productId: string; limit: number; intent: 'related' | 'complementary' }
}

/** `liquidTemplateFor` (apps/storefront liquid-scope.ts). */
function templateFor(path: string): string {
  if (path === '/' || path === '') return 'index'
  if (path.startsWith('/products/')) return 'product'
  if (path === '/collections' || path === '/collections/') return 'list-collections'
  if (path.startsWith('/collections/')) return 'collection'
  if (path.startsWith('/pages/')) return 'page'
  if (/^\/blogs\/[^/]+\/[^/]+/.test(path)) return 'article'
  if (path.startsWith('/blogs/')) return 'blog'
  if (path.startsWith('/cart')) return 'cart'
  if (path.startsWith('/search')) return 'search'
  if (path.startsWith('/account')) return 'customers/account'
  return '404'
}

/** `listingQuery`. */
function listingQuery(search: string): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [k, v] of new URLSearchParams(search)) (out[k] ??= []).push(v)
  return out
}

/** `toLiquidCart` (apps/storefront liquid-cart.ts; it imports 'server-only'). */
function toLiquidCart(cart: any, pricing: any): LiquidCartData {
  if (!cart) return { itemCount: 0, totalPrice: 0, items: [] }
  const fixed = (l: any) => pricing?.fixedMinor?.[l.variantId] !== undefined
  const linePrice = (l: any) =>
    fixed(l)
      ? presentmentCents(l.unitPricePaise, pricing, l.variantId) * l.quantity
      : presentmentCents(l.linePaise, pricing)
  const anyFixed = cart.lines.some(fixed)
  return {
    itemCount: cart.itemCount,
    totalPrice: anyFixed
      ? cart.lines.reduce((n: number, l: any) => n + linePrice(l), 0)
      : presentmentCents(cart.subtotalPaise, pricing),
    items: cart.lines.map((l: any) => ({
      id: l.variantId,
      quantity: l.quantity,
      title: l.productTitle,
      price: presentmentCents(l.unitPricePaise, pricing, l.variantId),
      linePrice: linePrice(l),
      product: null,
      variantTitle: l.variantTitle,
      image: l.imageUrl ? { url: l.imageUrl, alt: l.productTitle, variants: l.imageVariants } : null,
      url: `/products/${l.productHandle}`,
    })),
  }
}

async function cases(): Promise<Case[]> {
  return readOnly(null, async (tx) => {
    const col = (rows: any[]) => rows.map((r) => Object.values(r)[0] as string)
    const products = col(
      await tx.execute(sql`select handle from product where status = 'active' order by handle`),
    )
    const collections = col(
      await tx.execute(sql`select handle from collection where status = 'active' order by handle`),
    )
    const pages = col(
      await tx.execute(sql`select handle from page where published_at is not null order by handle`),
    )
    const blogs = col(await tx.execute(sql`select handle from blog order by handle`))
    const articles = (await tx.execute(
      sql`select b.handle as b, a.handle as a from article a join blog b on b.id = a.blog_id order by 1, 2 limit 5`,
    )) as { b: string; a: string }[]
    const carts = col(
      await tx.execute(sql`select c.id from cart c join cart_line l on l.cart_id = c.id
        where c.status = 'open' group by c.id having count(*) = 2 order by c.id limit 1`),
    )
    // Carts Next re-prices in more than one way: pre-order campaign lines, deal gifts and add-ons.
    const dealCarts = col(
      await tx.execute(sql`select c.id from cart c where c.status = 'open' and (c.deal_gifts is not null
        or exists (select 1 from cart_line l join variant v on v.id = l.variant_id join product p on p.id = v.product_id
          where l.cart_id = c.id and (l.deal_extra is not null or l.preorder_campaign_id is not null or p.preorder_campaign_id is not null)))
        order by c.id limit 12`),
    )
    // Products with picked recommendations first, then the first few by handle.
    const recommended = (await tx.execute(sql`select id, handle from (
        select distinct p.id, p.handle, 0 as k from product p join product_recommendation r on r.product_id = p.id
        where p.status = 'active'
        union all (select id, handle, 1 from product where status = 'active' order by handle limit 3)) x
      order by k, handle limit 6`)) as { id: string; handle: string }[]
    const vendor = col(
      await tx.execute(sql`select vendor from product where status = 'active' and coalesce(vendor, '') <> ''
        group by vendor order by count(*) desc, vendor limit 1`),
    )[0]
    const out: Case[] = []
    const add = (name: string, path: string, listing = '', cart: string | null = null) =>
      out.push({ name, path, template: templateFor(path), listing, cart })
    add('home', '/')
    add('404', '/nope-not-here')
    add('list-collections', '/collections')
    for (const h of products) add(`product/${h}`, `/products/${h}`)
    add('product/missing', '/products/no-such-product')
    for (const h of [...collections, 'all']) add(`collection/${h}`, `/collections/${h}`)
    add('collection/missing', '/collections/no-such-collection')
    for (const sort of ['price-ascending', 'price-descending', 'title-descending', 'best-selling', 'created-descending', 'title-ascending']) {
      add(`collection/all?sort_by=${sort}`, '/collections/all', `sort_by=${sort}`)
      if (collections[0]) add(`collection/${collections[0]}?sort_by=${sort}`, `/collections/${collections[0]}`, `sort_by=${sort}`)
    }
    add('collection/all?page=2', '/collections/all', 'page=2')
    add('collection/all?page=9', '/collections/all', 'page=9')
    add('collection/all?avail', '/collections/all', 'filter.v.availability=1')
    add('collection/all?out', '/collections/all', 'filter.v.availability=0&sort_by=price-ascending')
    add('collection/all?price', '/collections/all', 'filter.v.price.gte=1000&filter.v.price.lte=5000')
    if (vendor) add('collection/all?vendor', '/collections/all', `filter.p.vendor=${encodeURIComponent(vendor)}`)
    add('collection/all?option', '/collections/all', 'filter.v.option.color=Black&filter.v.option.color=White')
    for (const h of pages) add(`page/${h}`, `/pages/${h}`)
    add('page/missing', '/pages/no-such-page')
    for (const h of blogs) add(`blog/${h}`, `/blogs/${h}`)
    for (const a of articles) add(`article/${a.b}/${a.a}`, `/blogs/${a.b}/${a.a}`)
    add('blog/missing', '/blogs/news')
    add('article/missing', '/blogs/news/first-post')
    for (const q of ['mouse', 'pad', 'keyboard', 'wireless mouse', 'zzzqqq'])
      add(`search/${q}`, '/search', `q=${encodeURIComponent(q)}`)
    add('search/mouse?sort', '/search', 'q=mouse&sort_by=price-ascending')
    add('search/empty', '/search', '')
    add('cart/empty', '/cart')
    if (carts[0]) add('cart/2-lines', '/cart', '', carts[0])
    for (const id of dealCarts) add(`cart/deal-${id.slice(-4)}`, '/cart', '', id)
    const signedIn = (name: string, path: string, token: string | null) => {
      add(name, path)
      out[out.length - 1]!.customer = token
    }
    signedIn('customer/account', '/account', customerToken)
    signedIn('customer/home', '/', customerToken)
    signedIn('customer/bad-token', '/account', 'notARealSessionToken000000000000')
    const seen = new Set<string>()
    for (const r of recommended) {
      if (seen.has(r.id)) continue
      seen.add(r.id)
      for (const [intent, limit] of [['related', 4], ['complementary', 3]] as const) {
        add(`recommend/${r.handle}?${intent}`, `/products/${r.handle}`)
        out[out.length - 1]!.recommend = { productId: r.id, limit, intent }
      }
    }
    return only ? out.filter((c) => c.name.startsWith(only)) : out
  })
}

async function main() {
  const bundle = await readOnly(null, (tx) => loadThemeBundle(tx, themeId))
  if (!bundle) throw new Error('not an imported theme')
  // The market, as Next's proxy picks it and sends it in headers (`marketHeaders`).
  const routes = await storeMarkets(db, storeId)
  let headers: [string, string][] = []
  if (marketId) {
    const m = routes.find((r) => r.id === marketId)
    if (!m) throw new Error('no such market')
    const pick = pickMarket({
      markets: routes,
      hostname: 'localhost',
      primaryHostname: 'localhost',
      pathname: m.subfolder ? `/${m.subfolder}/` : '/',
      cookie: null,
    })
    headers = marketHeaders(pick, routes, 'localhost', 'localhost')
  }
  const market = liquidMarketFor(new Headers(headers)).market
  const pricingAll = await readOnly(null, (tx) => storeMarketPricing(tx))
  const p = marketId ? (pricingAll.get(marketId) ?? null) : null
  const pricing = p && !(p.currency === 'INR' && p.adjustmentBp === 0) ? p : null
  const catalogId = marketId ? await readOnly(null, (tx) => requestCatalogIdFor(tx, marketId)) : null
  const moneyFormat = await readOnly(null, async (tx) => {
    const [s] = await tx.execute(sql`select money_format from store where id = ${storeId}`)
    return (s?.money_format as string | null) ?? null
  })
  // Every menu, blog and page handle, so the lazy `linklists`, `blogs` and `pages` print them all.
  const handles = await readOnly(catalogId, async (tx) => ({
    menus: (await tx.execute(sql`select handle from navigation_menu order by handle`)).map((r: any) => r.handle),
    blogs: (await tx.execute(sql`select handle from blog order by handle`)).map((r: any) => r.handle),
    pages: (await tx.execute(sql`select handle from page order by handle`)).map((r: any) => r.handle),
    metaobjectTypes: (await tx.execute(sql`select type from metaobject_definition order by type`)).map((r: any) => r.type),
  }))
  const dir = `${outDir}/${label}`
  mkdirSync(dir, { recursive: true })
  const list = await cases()
  const index: unknown[] = []
  for (const c of list) {
    const result = await readOnly(catalogId, async (tx) => {
      const cartView = c.cart ? await getCart({ storeId, tx }, c.cart) : null
      const cart = toLiquidCart(cartView, pricing)
      const t0 = performance.now()
      const customer = c.customer ? await customerForSession({ storeId, tx }, c.customer, 'parity-no-secret') : null
      const options = {
        storeId,
        host,
        origin,
        cart: async () => cart,
        customer,
        reviews: await reviewsLiquidSource(tx, storeId),
      }
      const data = await storeLiquidData(tx, { ...options, pricing })
      const ctx: LiquidPageContext = await createPageContext({
        bundle,
        data,
        request: {
          template: c.template,
          path: c.path,
          host,
          origin,
          marketPrefix: market?.prefix ?? '',
          designMode: false,
          postedForm: null,
          listing: listingQuery(c.template === 'collection' || c.template === 'search' ? c.listing : ''),
          formsAvailable: true,
          nonce: '',
          experiments: {},
          market,
        },
        assetBase: `/theme-assets/${themeId}`,
        shopifyHost: null,
        moneyFormat,
        paymentTypes: PAYMENT_TYPES,
      })
      if (c.recommend) {
        const r = c.recommend
        const related = await data.relatedProducts!(r.productId, r.limit, r.intent)
        ctx.globals.recommendations = {
          performed: true,
          intent: r.intent,
          products: related.map((p: any) => new ProductDrop(p, ctx.cache)),
          products_count: related.length,
        }
      }
      const json = await serializeContext(ctx, handles)
      return { json, ms: performance.now() - t0 }
    })
    const file = `${c.name.replace(/[^a-z0-9._-]+/gi, '_')}.json`
    writeFileSync(`${dir}/${file}`, JSON.stringify(result.json, null, 1))
    index.push({ ...c, file, ms: result.ms })
  }
  writeFileSync(
    `${dir}/cases.json`,
    JSON.stringify(
      { storeId, themeId, host, marketId, headers, moneyFormat, paymentTypes: PAYMENT_TYPES, handles, cases: index },
      null,
      1,
    ),
  )
  const total = index.reduce((n: number, c: any) => n + c.ms, 0)
  console.log(`${index.length} cases → ${dir} (TS context build ${total.toFixed(0)} ms in all)`)
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
