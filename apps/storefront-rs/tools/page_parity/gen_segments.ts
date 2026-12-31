/**
 * `evaluateSegment` (packages/core/src/customers/segments.ts) over many facts × rules, for the
 * Rust port's test (`src/actions/segments.rs`, `testdata/segment_cases.json`): `{ now, facts,
 * cases }`, each case `[facts index, rules, result]`. A case whose rules make TypeScript throw
 * has `result: null` (Rust answers Err there and hands back).
 *
 *   bun --no-env-file apps/storefront-rs/tools/page_parity/gen_segments.ts \
 *     apps/storefront-rs/src/actions/testdata/segment_cases.json
 */
import { writeFileSync } from 'node:fs'
import { evaluateSegment, type SegmentCustomer } from '../../../../packages/core/src/customers/segments'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_segments.ts <segment_cases.json>')

const NOW = Date.UTC(2026, 11, 31, 6, 30, 0, 123)
const DAY = 86_400_000

type Facts = Omit<SegmentCustomer, 'lastOrderAt'> & { lastOrderAt: number | null }
type Extras = {
  city: string | null
  createdAt: number | null
  firstOrderAt: number | null
  productIds: string[]
  codOrders: number
  rtoOrders: number
  abandonedCart: boolean
}

const EXTRAS: (Extras | null)[] = [
  null,
  { city: ' Mumbai ', createdAt: NOW - 400 * DAY, firstOrderAt: NOW - 30 * DAY - 1, productIds: ['p-1', 'p-2'], codOrders: 2, rtoOrders: 1, abandonedCart: true },
  { city: null, createdAt: NOW - 10 * DAY, firstOrderAt: null, productIds: [], codOrders: 0, rtoOrders: 0, abandonedCart: false },
]
const FACTS: Omit<Facts, never>[] = [
  { spentPaise: 0, orderCount: 0, stateCode: null, tags: [], lastOrderAt: null, acceptsMarketing: false, hasGstin: false },
  { spentPaise: 1250050, orderCount: 3, stateCode: 'MH', tags: ['VIP', ' wholesale '], lastOrderAt: NOW - 45 * DAY, acceptsMarketing: true, hasGstin: true },
  { spentPaise: 99999, orderCount: 1, stateCode: 'dl', tags: ['gamer'], lastOrderAt: NOW - 7 * DAY + 5, acceptsMarketing: false, hasGstin: false },
]

const FIELDS = ['spend', 'orders', 'state', 'tag', 'last_order_days', 'marketing', 'business', 'aov', 'city', 'customer_days', 'first_order_days', 'product', 'cod_orders', 'rto_orders', 'abandoned_cart', 'unknown']
const OPS = ['gte', 'lte', 'eq', 'neq', 'contains', 'between', 'odd']
const VALUES = ['', '0', '3', '7', '45.5', '416683', '12abc', ' 5 ', '1e3', '.5', '30,', ',7', '10,50', 'x,y', 'true', 'false', ' mh ', 'mum', 'vip', ' p-2 ', 'Infinity', '-1']

const conditions: { field: string; op: string; value: string }[] = []
for (const field of FIELDS) for (const op of OPS) for (const value of VALUES) conditions.push({ field, op, value })

const EXTRA_FIELDS = new Set(['city', 'customer_days', 'first_order_days', 'product', 'cod_orders', 'rto_orders', 'abandoned_cart'])
const combos: { facts: Facts; extras: Extras | null }[] = []
const cases: unknown[] = []
const run = (facts: Facts, extras: Extras | null, rules: unknown) => {
  let at = combos.findIndex((c) => c.facts === facts && c.extras === extras)
  if (at < 0) at = combos.push({ facts, extras }) - 1
  const customer = {
    ...facts,
    lastOrderAt: facts.lastOrderAt === null ? null : new Date(facts.lastOrderAt),
    ...(extras
      ? {
          ...extras,
          createdAt: extras.createdAt === null ? null : new Date(extras.createdAt),
          firstOrderAt: extras.firstOrderAt === null ? null : new Date(extras.firstOrderAt),
        }
      : {}),
  } as SegmentCustomer
  let result: boolean | null
  try {
    result = evaluateSegment(customer, rules as never, new Date(NOW))
  } catch {
    result = null
  }
  cases.push([at, rules, result])
}
// Every single condition on each facts row; the extra facts' fields also with each extras.
for (const f of FACTS) {
  for (const e of EXTRAS) {
    for (const c of conditions) {
      if (EXTRA_FIELDS.has(c.field) || e === EXTRAS[1]) run(f, e, { match: 'all', conditions: [c] })
    }
  }
}
// Matches of several conditions, and odd rule shapes.
const pick = (i: number) => conditions[(i * 7919) % conditions.length]
for (const f of FACTS) {
  for (const e of EXTRAS) {
    for (let i = 0; i < 60; i++) {
      run(f, e, { match: i % 2 ? 'any' : 'all', conditions: [pick(i), pick(i + 1), pick(i + 2)] })
    }
    run(f, e, { match: 'all', conditions: [] })
    run(f, e, { match: 'any' })
    run(f, e, { match: 'any', conditions: [] })
  }
}
const facts = combos.map((c) => ({ ...c.facts, extras: c.extras }))
writeFileSync(out, `${JSON.stringify({ now: NOW, facts, cases })}\n`)
console.log(`${cases.length} cases`)
