import { rupeesText, typedPaise } from './rupees'
import type { ProductDetail } from './types'

/**
 * The product page's unsaved edits. Only what the member touched is kept and sent, so a change
 * made on the web meanwhile is never written over. Stock is kept as the change ("5 more"), not as
 * the new count: a sale at the same moment then still counts.
 */

type VariantPart = Pick<
  ProductDetail['variants'][number],
  'id' | 'title' | 'pricePaise' | 'mrpPaise' | 'onHand' | 'trackInventory' | 'components'
>
/** The part of a product the edits are worked out from. */
export type EditableProduct = Pick<ProductDetail, 'status' | 'title'> & { variants: VariantPart[] }

export type PriceField = 'price' | 'mrp'

export type ProductDraft = {
  /** A new name; left out when it was not changed. Never empty: the name sheet will not take it. */
  title?: string
  /** On the store or not; left out when the switch was not moved. */
  live?: boolean
  /** Typed text by variant id. */
  price: Record<string, string>
  mrp: Record<string, string>
  /** Units to add (or take away, below zero) by variant id. */
  stock: Record<string, number>
}

export const EMPTY_DRAFT: ProductDraft = { price: {}, mrp: {}, stock: {} }

export type PriceChange = {
  variantId: string
  field: PriceField
  from: number | null
  to: number | null
}
export type StockChange = { variantId: string; delta: number; from: number }
export type PriceProblem = { variantId: string; field: PriceField; key: PriceProblemKey }
export type PriceProblemKey = 'notAmount' | 'needPrice' | 'mrpBelow'

export type ProductChanges = {
  /** The new name, or null when it stays. */
  title: { from: string; to: string } | null
  live: boolean | null
  prices: PriceChange[]
  stock: StockChange[]
  problems: PriceProblem[]
  count: number
}

/** The field's text: what was typed, else the saved price. */
export function priceText(v: VariantPart, field: PriceField, draft: ProductDraft): string {
  return draft[field][v.id] ?? rupeesText(field === 'price' ? v.pricePaise : v.mrpPaise)
}

/** Every variant costs the same, so one pair of fields edits them all. */
export function samePrice(variants: VariantPart[]): boolean {
  const first = variants[0]
  return variants.every((v) => v.pricePaise === first?.pricePaise && v.mrpPaise === first?.mrpPaise)
}

/** Why a variant's stock cannot be changed by itself; null when it can. */
export function stockLock(v: {
  trackInventory: boolean
  components: readonly unknown[]
}): 'madeFrom' | 'notCounted' | null {
  if (v.components.length > 0) return 'madeFrom'
  return v.trackInventory ? null : 'notCounted'
}

/** What Save would change, with what stands in its way. */
export function productChanges(product: EditableProduct, draft: ProductDraft): ProductChanges {
  const prices: PriceChange[] = []
  const problems: PriceProblem[] = []
  for (const v of product.variants) {
    const price = typedPaise(priceText(v, 'price', draft))
    const mrp = typedPaise(priceText(v, 'mrp', draft))
    const priceMoved = price !== v.pricePaise
    const mrpMoved = mrp !== v.mrpPaise
    const problem = (field: PriceField, key: PriceProblemKey) =>
      problems.push({ variantId: v.id, field, key })
    if (price === undefined) problem('price', 'notAmount')
    else if (priceMoved && price === null) problem('price', 'needPrice')
    if (mrp === undefined) problem('mrp', 'notAmount')
    if ((priceMoved || mrpMoved) && price != null && mrp != null && mrp < price) {
      problem('mrp', 'mrpBelow')
    }
    if (priceMoved) {
      prices.push({ variantId: v.id, field: 'price', from: v.pricePaise, to: price ?? null })
    }
    if (mrpMoved) prices.push({ variantId: v.id, field: 'mrp', from: v.mrpPaise, to: mrp ?? null })
  }
  const stock = product.variants.flatMap((v) => {
    const delta = draft.stock[v.id] ?? 0
    return delta === 0 || stockLock(v) ? [] : [{ variantId: v.id, delta, from: v.onHand ?? 0 }]
  })
  const isLive = product.status === 'active'
  const live = draft.live === undefined || draft.live === isLive ? null : draft.live
  const typedName = draft.title?.trim()
  const title =
    typedName && typedName !== product.title ? { from: product.title, to: typedName } : null
  const count = prices.length + stock.length + (live === null ? 0 : 1) + (title ? 1 : 0)
  return { title, live, prices, stock, problems, count }
}

/** `products.bulkEdit` rows with only the prices that moved, one row per variant. */
export function priceRows(prices: PriceChange[]) {
  const rows = new Map<string, { pricePaise?: number | null; mrpPaise?: number | null }>()
  for (const p of prices) {
    const row = rows.get(p.variantId) ?? {}
    if (p.field === 'price') row.pricePaise = p.to
    else row.mrpPaise = p.to
    rows.set(p.variantId, row)
  }
  return [...rows].map(([variantId, variant]) => ({ variantId, variant }))
}

/**
 * The name and the switch as one `products.update` patch, or null when neither moved. Only what
 * moved is sent, so a status changed on the web meanwhile stays.
 */
export function productPatch(id: string, changes: Pick<ProductChanges, 'title' | 'live'>) {
  const { title, live } = changes
  if (title === null && live === null) return null
  return {
    id,
    ...(title ? { title: title.to } : {}),
    ...(live === null ? {} : { status: live ? ('active' as const) : ('draft' as const) }),
  }
}

export type StockReason = 'received' | 'returned' | 'damaged' | 'theft' | 'correction'

/** The reasons that can be true for these changes: nothing is "received" when stock goes down. */
export function stockReasons(deltas: number[]): StockReason[] {
  const up = deltas.some((d) => d > 0)
  const down = deltas.some((d) => d < 0)
  if (up && down) return ['correction']
  return up ? ['received', 'returned', 'correction'] : ['correction', 'damaged', 'theft']
}

type Location = {
  id: string
  name: string
  isDefault: boolean
  fulfilsOnlineOrders: boolean
  priority: number
}

/**
 * Where a stock change lands: the default location when it sells online, else the first that does
 * (as `primarySellingLevel` on the server). The app shows what sells online, so a count at a
 * location that does not would look as if nothing changed.
 */
export function homeLocation<T extends Location>(locations: T[]): T | null {
  const selling = locations.filter((l) => l.fulfilsOnlineOrders)
  const byRank = (a: T, b: T) =>
    Number(b.isDefault) - Number(a.isDefault) || a.priority - b.priority || (a.id < b.id ? -1 : 1)
  return [...selling].sort(byRank)[0] ?? null
}
