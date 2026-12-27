/**
 * Writes the checkout summary parity cases for `src/actions/checkout/summary.rs`: seeded random
 * carts (goods, gift cards, digital only), ways to pay with fees and discounts (fixed, percent,
 * negative), a rate with its own COD fee and a Delivery options COD price, gift cards, store
 * credit, deposits, COD limits and blocked PIN codes, payment rules, abroad, each through the
 * storefront's own `checkoutTotals` (lib/checkout-preview.ts). Pure; run from apps/storefront so
 * its `@/` paths resolve:
 *   cd apps/storefront && bun ../storefront-rs/tools/actions_parity/gen_summary.ts [count] [out]
 */
import { writeFileSync } from 'node:fs'
import { checkoutTotals } from '../../../storefront/src/lib/checkout-preview'

let seed = Number(process.env.SEED ?? 20261224)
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
const some = <T>(a: readonly T[], p = 0.4) => a.filter(() => maybe(p))

const PRODUCTS = ['0190a000-0000-7000-8000-000000000001', '0190a000-0000-7000-8000-000000000002']
const METHOD_IDS = ['cod', 'razorpay', 'cashfree', 'decentro', 'manual', 'snapmint', 'velocity']

function adjustment() {
  if (!maybe(0.45)) return undefined
  const type = pick(['fixed', 'percent'] as const)
  const value = type === 'fixed' ? pick([4900, 2500, -5000, 0, 9999]) : pick([200, -200, 150, -1000, 333, -1])
  return { type, value, ...(maybe(0.5) ? { label: pick(['COD fee', 'UPI discount']) } : {}) }
}

function caseOf() {
  const lines = Array.from({ length: int(0, 4) }, () => ({
    giftCard: maybe(0.15),
    quantity: int(1, 3),
    unitPricePaise: pick([49_900, 129_900, 999, 250_050, 1_000_000]),
    ...(maybe(0.8) ? { productId: pick(PRODUCTS) } : {}),
  }))
  const subtotalPaise = lines.reduce((s, l) => s + l.quantity * l.unitPricePaise, 0)
  const methods = some(METHOD_IDS, 0.6).map((id) => ({
    id,
    label: id,
    ...(adjustment() ? { adjustment: adjustment() } : {}),
    ...(id === 'razorpay' || id === 'cashfree' ? (maybe(0.5) ? { methods: pick([['upi', 'card'], ['card'], []]) } : {}) : {}),
    ...(maybe(0.1) ? { blocked: pick(['shopper', 'amount']) } : {}),
  }))
  const rate = maybe(0.85)
    ? {
        id: 'r1',
        name: 'Standard',
        pricePaise: pick([0, 4900, 9900, 15000]),
        codSurchargePaise: pick([null, null, 3000, 0]),
        dateRange: null,
        arrives: null,
        fastest: false,
        ...(maybe(0.4)
          ? {
              delivery: {
                codAllowed: pick([true, true, false]),
                ...(maybe(0.6) ? { codPricePaise: pick([9900, 15900, 4900]) } : {}),
                optionName: 'Express',
                ...(maybe(0.5) ? { codCarrier: 'Delhivery' } : {}),
              },
            }
          : {}),
      }
    : undefined
  const shipping = maybe(0.8)
    ? { delivery: pick([{ ok: true, serviceable: true, codAvailable: maybe(0.8) }, { ok: false }, { ok: true, serviceable: false }]) }
    : null
  const giftCards = Array.from({ length: pick([0, 0, 0, 1, 2]) }, (_, i) => ({
    code: `CARD${i}`,
    lastCharacters: `000${i}`,
    balancePaise: pick([10_000, 500_000, 129_900, 1]),
  }))
  const input = {
    cart: { subtotalPaise, lines },
    methods,
    settings: {
      cod: { blockedPincodes: some(['110001', '560001'], 0.3), maxOrderPaise: pick([0, 0, 200_000, 1_000_000]) },
      minimumOrderPaise: pick([0, 0, 100_000, 300_000]),
    },
    discountPaise: pick([0, 0, 5000, 20_000, 10_000_000]),
    shipping,
    rate,
    giftCards,
    picked: pick([...METHOD_IDS, 'paypal']),
    pincode: pick(['110001', '110 001', '560001', '', '400-001', '0123456']),
    laterPaise: pick([0, 0, 0, 50_000]),
    ...(maybe(0.3)
      ? {
          methodRules: [
            {
              id: 'm1',
              name: '',
              enabled: maybe(0.85),
              methods: some(METHOD_IDS, 0.3).concat(['cod']),
              match: pick(['any', 'all']),
              totalAbovePaise: pick([null, 100_000]),
              totalBelowPaise: pick([null, 50_000]),
              pincodes: some(['110001', '400001'], 0.5),
              productIds: some(PRODUCTS, 0.4),
            },
          ],
        }
      : {}),
    ...(maybe(0.1) ? { abroad: true } : {}),
    ...(maybe(0.4) ? { storeCreditPaise: pick([0, 20_000, 10_000_000, -5]) } : {}),
  }
  // biome-ignore lint/suspicious/noExplicitAny: generated inputs
  const output = checkoutTotals(input as any)
  return { input, output: JSON.parse(JSON.stringify(output)) }
}

const count = Number(process.argv[2] ?? 20000)
const out = process.argv[3] ?? 'summary-cases.json'
writeFileSync(out, JSON.stringify(Array.from({ length: count }, caseOf)))
console.log(`wrote ${count} summary cases to ${out}`)
