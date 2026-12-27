/**
 * Writes the discount engine parity cases for `src/actions/discounts.rs`: seeded random carts and
 * rules of every type (order, products, shipping, buy X get Y, combo, gift, quantity tiers, per
 * product amounts, goals, customer eligibility, combinations), each through the TS evaluator
 * (`evaluateDiscount`) one by one and together (`combineDiscounts`, the first rule as the code).
 * Pure: no database, nothing sent anywhere.
 *   bun apps/storefront-rs/tools/actions_parity/gen_discounts.ts [count]
 */
import { writeFileSync } from 'node:fs'
import { combineDiscounts } from '../../../../packages/core/src/discounts/combine'
import {
  type DiscountCart,
  type DiscountContext,
  type DiscountOutcome,
  type DiscountRule,
  evaluateDiscount,
} from '../../../../packages/core/src/discounts/evaluate'

let seed = 20261224
/** mulberry32: the same cases on every run. */
function rand(): number {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const pick = <T>(a: readonly T[]): T => a[Math.floor(rand() * a.length)] as T
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1))
const maybe = (p = 0.5) => rand() < p

const PRODUCTS = ['p1', 'p2', 'p3', 'p4', 'p5']
const COLLECTIONS = ['c1', 'c2', 'c3']
const PRICES = [99_900, 249_900, 49_900, 54_900, 12_345, 99_950, 1_349_900, 100, 33_333, 0]
const NOW = new Date('2026-12-24T10:00:00Z')

function cart(): DiscountCart {
  const n = int(0, 5)
  const lines = Array.from({ length: n }, () => {
    const productId = pick(PRODUCTS)
    return {
      productId,
      variantId: `${productId}-v${int(1, 2)}`,
      collectionIds: COLLECTIONS.filter(() => maybe(0.4)),
      quantity: int(1, 6),
      unitPricePaise: pick(PRICES),
    }
  })
  return { lines, shippingPaise: pick([0, 4_900, 9_900, 15_000]) }
}

const ids = (pool: string[]) => pool.filter(() => maybe(0.45))

function rule(i: number): DiscountRule {
  const type = pick(['order', 'products', 'shipping', 'bxgy', 'combo', 'gift', 'tiered', 'products'] as const)
  const method = type === 'shipping' ? 'free_shipping' : pick(['percent', 'fixed', 'percent'] as const)
  const value = method === 'percent' ? pick([1000, 1500, 2500, 333, 10_000, 5000, 1]) : pick([5_000, 20_000, 99_950, 1])
  const appliesTo =
    type === 'order' || type === 'shipping' ? 'all' : pick(['all', 'products', 'collections'] as const)
  const r: DiscountRule = {
    id: `r${i}`,
    title: `Rule ${i}`,
    kind: maybe() ? 'code' : 'automatic',
    code: `CODE${i}`,
    type: type === 'tiered' ? 'products' : type,
    method,
    value,
    minSubtotalPaise: maybe(0.25) ? pick([50_000, 200_000, 1_000_000]) : null,
    minQuantity: maybe(0.2) ? int(1, 6) : null,
    appliesTo,
    appliesToIds: appliesTo === 'products' ? ids(PRODUCTS) : appliesTo === 'collections' ? ids(COLLECTIONS) : [],
    combinesWith: { products: maybe(), order: maybe(), shipping: maybe() },
    usageLimit: maybe(0.1) ? 5 : null,
    usagePerCustomer: maybe(0.1) ? 1 : null,
    usedCount: maybe(0.1) ? 5 : 0,
    startsAt: maybe(0.05) ? new Date('2027-01-01T00:00:00Z') : null,
    endsAt: maybe(0.05) ? new Date('2026-12-01T00:00:00Z') : null,
    status: maybe(0.05) ? 'disabled' : 'active',
    customerEligibility: pick(['all', 'all', 'all', 'customers', 'segments', 'first_time'] as const),
    eligibleIds: ['cus1', 'seg1'].filter(() => maybe()),
    shippingStates: type === 'shipping' && maybe() ? ['MH', 'DL'] : [],
    maxShippingPaise: type === 'shipping' && maybe() ? 9_900 : null,
    goalBelow: maybe(0.1) ? pick([3, 300_000]) : null,
    tierCountMode: maybe() ? 'together' : 'per_product',
  }
  if (type === 'products' && appliesTo === 'products' && maybe(0.4)) {
    r.productValues = Object.fromEntries(r.appliesToIds.filter(() => maybe(0.7)).map((p) => [p, pick([value, 0, 2_000, 15_000])]))
  }
  if (type === 'bxgy') {
    r.bxgy = {
      buys: {
        kind: maybe(0.7) ? 'quantity' : 'amount',
        quantity: int(1, 3),
        amountPaise: pick([100_000, 250_000, 0]),
        appliesTo: pick(['products', 'collections', 'all'] as const),
        ids: ids([...PRODUCTS, ...COLLECTIONS]),
      },
      gets: { quantity: int(1, 2), appliesTo: pick(['products', 'collections'] as const), ids: ids([...PRODUCTS, ...COLLECTIONS]) },
      maxUsesPerOrder: maybe() ? null : int(0, 3),
    }
  }
  if (type === 'combo') {
    r.combos = Array.from({ length: int(1, 3) }, () => {
      const scope = maybe(0.7) ? ('products' as const) : ('variants' as const)
      return {
        scope,
        items: Array.from({ length: int(1, 3) }, () => {
          const p = pick(PRODUCTS)
          return { id: scope === 'variants' ? `${p}-v${int(1, 2)}` : p, quantity: int(0, 2) }
        }),
        method: pick(['price', 'percent', 'fixed'] as const),
        value: pick([100_000, 1_500, 20_000, 333]),
      }
    })
  }
  if (type === 'gift') r.appliesToIds = ids(PRODUCTS)
  if (type === 'tiered') {
    r.tiers = [1, 2, 3, 5]
      .filter(() => maybe(0.6))
      .map((quantity) => ({
        quantity,
        method: pick(['percent', 'fixed', 'price'] as const),
        value: pick([0, 1_000, 1_500, 5_000, 300_000, 50_000]),
      }))
  }
  return r
}

function ctx(): DiscountContext {
  return {
    now: NOW,
    customerUses: maybe(0.2) ? 1 : 0,
    customer: maybe(0.5) ? { id: maybe() ? 'cus1' : null, segmentIds: maybe() ? ['seg1'] : [] } : undefined,
    firstOrder: pick([undefined, true, false]),
    stateCode: pick([undefined, null, 'MH', 'KA']),
  }
}

type Applied = Extract<DiscountOutcome, { ok: true }>
const summary = (o: DiscountOutcome | Applied | null): unknown => {
  if (!o) return null
  if (!o.ok) return { ok: false, reason: o.reason }
  return {
    ok: true,
    id: o.discount.id,
    amount: o.amountPaise,
    freeShipping: o.freeShipping,
    freeShippingMax: o.freeShippingMaxPaise ?? null,
    label: o.label,
    tierGroups: o.tierGroups ?? null,
    parts: o.parts ? o.parts.map((p) => ({ id: p.discount.id, amount: p.amountPaise, freeShipping: p.freeShipping })) : null,
  }
}

const json = (r: DiscountRule) => ({
  ...r,
  startsAt: r.startsAt?.getTime() ?? null,
  endsAt: r.endsAt?.getTime() ?? null,
})

const count = Number(process.argv[2] ?? 3000)
const cases = Array.from({ length: count }, () => {
  const c = cart()
  const rules = Array.from({ length: int(1, 4) }, (_, i) => rule(i))
  const contexts = new Map(rules.map((r) => [r.id, ctx()]))
  const evals = rules.map((r) => evaluateDiscount(c, r, contexts.get(r.id)))
  const [first, ...rest] = evals
  const code = first?.ok ? first : null
  const autos = rest.filter((o): o is Applied => o.ok)
  return {
    cart: c,
    rules: rules.map(json),
    contexts: rules.map((r) => {
      const x = contexts.get(r.id) as DiscountContext
      return { ...x, now: x.now?.getTime() ?? null }
    }),
    evals: evals.map(summary),
    combined: summary(combineDiscounts(c, code, autos, contexts)),
  }
})
const out = new URL('./discount-cases.json', import.meta.url)
writeFileSync(out, JSON.stringify(cases))
console.log(`wrote ${cases.length} cases`)
