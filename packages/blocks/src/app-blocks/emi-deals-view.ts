import { roundToWholeUnit } from '@commerce/money'
import { upiPricePaise } from '../components/product-payment-signals'
import { emiOffersContent } from '../data/emi-offers'
import type { EmiDealDiscount, EmiDealItem, EmiDeals } from './emi-offers-types'
import { formatRupees } from './emi-offers-view'

/*
 * The offers line and Offers tab of the EMI & offers app (9 Dec 2026): the rows for one price,
 * what each saves, and the line's "5 offers · save up to ₹1,500". Pure, so it is tested on its own
 * (`test/emi-deals-view.test.ts`). Which discounts reach the product (and the rule that a code
 * shows only when the merchant picked it) is decided on the server (`dealDiscountsFor`).
 */

const copy = emiOffersContent.deals

/** "3", "2.5": a percent in basis points as shoppers read it. */
function percentText(bp: number): string {
  const pct = bp / 100
  return Number.isInteger(pct) ? String(pct) : pct.toFixed(2).replace(/0+$/, '')
}

/** What the store's UPI discount takes off this price, exactly as checkout charges it. */
function upiItem(upi: NonNullable<EmiDeals['upi']>, pricePaise: number): EmiDealItem | null {
  if (upi.value >= 0) return null
  const saving = pricePaise - upiPricePaise(pricePaise, upi)
  const title =
    upi.type === 'percent'
      ? copy.upiPercent(percentText(-upi.value))
      : copy.upiFixed(formatRupees(-upi.value))
  return {
    key: 'upi',
    kind: 'upi',
    title,
    detail: saving > 0 ? copy.upiDetail(formatRupees(pricePaise - saving)) : null,
    savingPaise: saving > 0 ? saving : null,
    code: null,
  }
}

/**
 * What a discount takes off one of this item, when buying just it reaches the discount (no
 * higher minimum order or item count); null otherwise, and for free shipping.
 */
export function discountSavingPaise(d: EmiDealDiscount, pricePaise: number): number | null {
  if (d.method === 'free_shipping' || pricePaise <= 0) return null
  if (d.minSubtotalPaise !== null && pricePaise < d.minSubtotalPaise) return null
  if (d.minQuantity !== null && d.minQuantity > 1) return null
  const off = d.method === 'percent' ? roundToWholeUnit((pricePaise * d.value) / 10_000) : d.value
  const saving = Math.max(0, Math.min(off, pricePaise))
  return saving > 0 ? saving : null
}

function discountItem(d: EmiDealDiscount, i: number, pricePaise: number): EmiDealItem {
  const saving = discountSavingPaise(d, pricePaise)
  const what =
    d.method === 'free_shipping'
      ? copy.freeShippingCode
      : d.method === 'percent'
        ? copy.percentOff(percentText(d.value))
        : copy.amountOff(formatRupees(d.value))
  const condition =
    d.minQuantity !== null && d.minQuantity > 1
      ? copy.minItems(d.minQuantity)
      : d.minSubtotalPaise !== null && d.minSubtotalPaise > 0
        ? copy.minOrder(formatRupees(d.minSubtotalPaise))
        : null
  // What it saves shows as the row's chip ("Save ₹750"), not in this line.
  const detail = [d.code ? copy.withCode(d.code) : copy.automatic, condition]
    .filter(Boolean)
    .join(' · ')
  return {
    key: d.code ? `code:${d.code}` : `auto:${i}`,
    kind: d.code ? 'code' : 'automatic',
    title: what,
    detail,
    savingPaise: saving,
    code: d.code,
  }
}

function shippingItem(
  s: NonNullable<EmiDeals['shipping']>,
  pricePaise: number,
): EmiDealItem | null {
  const item = (title: string): EmiDealItem => ({
    key: 'shipping',
    kind: 'shipping',
    title,
    detail: null,
    savingPaise: null,
    code: null,
  })
  if (!s.charged) return item(copy.storeShipsFree)
  if (s.freeAbovePaise === null) return null
  if (pricePaise >= s.freeAbovePaise) return item(copy.shipsFree)
  return {
    ...item(copy.addMore(formatRupees(s.freeAbovePaise - pricePaise))),
    detail: copy.freeAbove(formatRupees(s.freeAbovePaise)),
  }
}

/**
 * The Offers tab's rows for a price, in its order: payment (UPI, then the merchant's bank and
 * card offers), discounts (picked codes, then automatic), shipping. Loyalty points are not an
 * offer here: the Loyalty app's own box under the buy button says them (owner, 9 Dec 2026).
 */
export function dealItems(deals: EmiDeals | null | undefined, pricePaise: number): EmiDealItem[] {
  if (!deals) return []
  const items: (EmiDealItem | null)[] = [
    deals.upi ? upiItem(deals.upi, pricePaise) : null,
    ...deals.bankOffers.map(
      (o, i): EmiDealItem => ({
        key: `bank:${i}`,
        kind: 'bank',
        title: o.title,
        detail: o.detail || null,
        savingPaise: null,
        code: null,
      }),
    ),
    ...deals.discounts.map((d, i) => discountItem(d, i, pricePaise)),
    deals.shipping ? shippingItem(deals.shipping, pricePaise) : null,
  ]
  return items.filter((x): x is EmiDealItem => x !== null)
}

/** The offers line: how many offers, and the largest rupee saving among them (null when none). */
export function dealsSummary(items: readonly EmiDealItem[]): {
  count: number
  bestSavingPaise: number | null
} {
  const savings = items.map((i) => i.savingPaise).filter((s): s is number => s !== null && s > 0)
  return {
    count: items.length,
    bestSavingPaise: savings.length > 0 ? Math.max(...savings) : null,
  }
}

/** The tab groups the rows fall under, in order, each with its rows; empty groups left out. */
export function dealGroups(
  items: readonly EmiDealItem[],
): { id: keyof typeof copy.groups; items: EmiDealItem[] }[] {
  const groupOf = (k: EmiDealItem['kind']): keyof typeof copy.groups =>
    k === 'upi' || k === 'bank'
      ? 'payment'
      : k === 'code' || k === 'automatic'
        ? 'discounts'
        : 'shipping'
  return (['payment', 'discounts', 'shipping'] as const)
    .map((id) => ({ id, items: items.filter((i) => groupOf(i.kind) === id) }))
    .filter((g) => g.items.length > 0)
}
