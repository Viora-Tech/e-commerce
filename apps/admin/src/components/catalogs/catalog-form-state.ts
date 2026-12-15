import type { CatalogView, MarketView } from '@commerce/core'
import { minorDigits } from '@commerce/money'
import type { PickItem } from '@/components/pickers/resource-pick-types'

type CatalogScope = CatalogView['scope']
type CatalogStatus = CatalogView['status']

/**
 * One variant's fixed price in one currency as the form edits it: price and compare-at price as
 * typed, major units. A price in a currency no picked market uses stays here untouched.
 */
export type FixedPriceDraft = {
  variantId: string
  currency: string
  amount: string
  compareAt: string
  item: PickItem
}

export type CatalogFormState = {
  name: string
  status: CatalogStatus
  scope: CatalogScope
  /** Whole-number percent typed, and which way. */
  percent: string
  direction: 'up' | 'down'
  /** Shopify's "Include compare-at price": compare-at prices move with the adjustment. */
  includeCompareAt: boolean
  productIds: string[]
  collectionIds: string[]
  marketIds: string[]
  prices: FixedPriceDraft[]
}

/** How a catalog's adjustment reads: +10%, −5%. */
export function percentLabel(bp: number): string {
  const value = Math.abs(bp) / 100
  return `${bp < 0 ? '−' : '+'}${Number.isInteger(value) ? value : value.toFixed(1)}%`
}

/** Minor units as the form types them: 49.00 for 4900 cents. */
export function majorText(minor: number, currency: string): string {
  return (minor / 10 ** minorDigits(currency)).toFixed(minorDigits(currency))
}

export function emptyCatalog(): CatalogFormState {
  return {
    name: '',
    status: 'active',
    scope: 'all',
    percent: '0',
    direction: 'up',
    includeCompareAt: true,
    productIds: [],
    collectionIds: [],
    marketIds: [],
    prices: [],
  }
}

export function fromCatalog(c: CatalogView): CatalogFormState {
  return {
    name: c.name,
    status: c.status,
    scope: c.scope,
    percent: String(Math.abs(c.priceAdjustmentBp) / 100),
    direction: c.priceAdjustmentBp < 0 ? 'down' : 'up',
    includeCompareAt: c.includeCompareAt,
    productIds: c.productIds,
    collectionIds: c.collectionIds,
    marketIds: c.markets.map((m) => m.id),
    prices: c.prices.map((p) => ({
      variantId: p.variantId,
      currency: p.currency,
      amount: majorText(p.amountMinor, p.currency),
      compareAt: p.compareAtMinor === null ? '' : majorText(p.compareAtMinor, p.currency),
      item: {
        id: p.variantId,
        title:
          p.variantTitle && p.variantTitle !== 'Default'
            ? `${p.title} · ${p.variantTitle}`
            : p.title,
      },
    })),
  }
}

/** Basis points from the typed percent; null when it is not a number. */
export function adjustmentBp(form: CatalogFormState): number | null {
  const n = Number(form.percent.trim() || '0')
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100) * (form.direction === 'down' ? -1 : 1)
}

/** A typed price in minor units; null when it is not a number above zero. */
function amountMinor(amount: string, currency: string): number | null {
  const n = Number(amount.trim())
  if (!amount.trim() || !Number.isFinite(n) || n <= 0) return null
  return Math.round(n * 10 ** minorDigits(currency))
}

/** A typed compare-at price in minor units: null when blank, NaN when it is not a number above zero. */
function compareAtMinor(compareAt: string, currency: string): number | null {
  if (!compareAt.trim()) return null
  return amountMinor(compareAt, currency) ?? Number.NaN
}

/**
 * What the picked markets mean for prices: the currencies fixed prices are typed in (each one a
 * market abroad uses, once), and whether a rupee market locks the percent (its checkout charges
 * the products' own prices).
 */
export function pricingOf(
  markets: readonly Pick<MarketView, 'id' | 'currency'>[],
  marketIds: readonly string[],
) {
  const picked = markets.filter((m) => marketIds.includes(m.id)).map((m) => m.currency)
  return {
    rupeeLocked: picked.includes('INR'),
    currencies: [...new Set(picked)].filter((c) => c !== 'INR'),
  }
}

/** Which price a box edits. */
export type PriceField = 'amount' | 'compareAt'

/** A variant's draft in one currency; undefined while it has none. */
export const draftOf = (prices: FixedPriceDraft[], variantId: string, currency: string) =>
  prices.find((p) => p.variantId === variantId && p.currency === currency)

/** The prices with one box typed: in place, or added at the end for a new one. */
export function withTyped(
  prices: FixedPriceDraft[],
  item: PickItem,
  currency: string,
  field: PriceField,
  value: string,
): FixedPriceDraft[] {
  const current = draftOf(prices, item.id, currency)
  if (current) return prices.map((p) => (p === current ? { ...p, [field]: value } : p))
  const blank = { variantId: item.id, currency, amount: '', compareAt: '', item }
  return [...prices, { ...blank, [field]: value }]
}

const isBlank = (p: FixedPriceDraft) => p.amount.trim() === '' && p.compareAt.trim() === ''

/** The prices without this variant's draft in this currency, when both its boxes are empty. */
export const withoutBlank = (prices: FixedPriceDraft[], variantId: string, currency: string) =>
  prices.filter((p) => !(p.variantId === variantId && p.currency === currency && isBlank(p)))

/**
 * The variants picked under Price overrides. Taking one off clears the boxes shown for it; its
 * price in a currency not in use stays. A new one starts with every box empty.
 */
export function withPicked(
  prices: FixedPriceDraft[],
  ids: string[],
  currencies: string[],
): FixedPriceDraft[] {
  const left = prices.filter((p) => !currencies.includes(p.currency) || ids.includes(p.variantId))
  const added = ids.filter((id) => !currencies.some((c) => draftOf(prices, id, c)))
  return [
    ...left,
    ...added.flatMap((id) =>
      currencies.map((currency) => ({
        variantId: id,
        currency,
        amount: '',
        compareAt: '',
        item: { id, title: '' },
      })),
    ),
  ]
}

type SavedPrice = {
  variantId: string
  currency: string
  amountMinor: number
  compareAtMinor: number | null
}

/**
 * The prices to save, every currency's: empty boxes are left out (that market keeps the converted
 * price). `error` names the message to show when a box is not a price.
 */
export function pricesToSave(prices: FixedPriceDraft[]): {
  prices: SavedPrice[]
  error: 'badAmount' | 'compareAtLow' | null
} {
  const out: SavedPrice[] = []
  for (const p of prices) {
    if (isBlank(p)) continue
    const amount = amountMinor(p.amount, p.currency)
    const compareAt = compareAtMinor(p.compareAt, p.currency)
    if (amount === null || Number.isNaN(compareAt)) return { prices: [], error: 'badAmount' }
    if (compareAt !== null && compareAt <= amount) return { prices: [], error: 'compareAtLow' }
    out.push({
      variantId: p.variantId,
      currency: p.currency,
      amountMinor: amount,
      compareAtMinor: compareAt,
    })
  }
  return { prices: out, error: null }
}
