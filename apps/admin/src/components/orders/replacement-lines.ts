import type { CombinedProfit } from '@commerce/core'
import type { TotalsLine } from '@/components/layout/totals-list'
import type { orderReplacementContent } from '@/data/order-replacement'
import type { ReplacementView } from './use-order-replacement'

type CardCopy = (typeof orderReplacementContent)['card']
type Money = (paise: number) => string

/** A cost as "−₹90"; a cost below zero (money back) reads "+₹90". */
const cost = (paise: number, money: Money) =>
  paise < 0 ? `+${money(-paise)}` : paise > 0 ? `−${money(paise)}` : money(0)

/**
 * The Replacement card's sum, top to bottom: the old sale, any new money on the replacement, each
 * order's item and other costs, the company's credit, and the one profit they add up to.
 */
export function replacementProfitLines(
  profit: CombinedProfit,
  /** Null: nothing recorded yet, which is said instead of shown as ₹0. */
  creditPaise: number | null,
  copy: CardCopy,
  money: Money,
): TotalsLine[] {
  const { orders, profitPaise, supplierCreditPaise } = profit
  const signed = (paise: number) => (paise < 0 ? `−${money(-paise)}` : money(paise))
  const sales = orders.flatMap((o, i) =>
    i > 0 && o.salesPaise === 0
      ? []
      : [{ label: (i ? copy.newMoney : copy.oldSale)(o.number), value: signed(o.salesPaise) }],
  )
  const costs = orders.flatMap((o) => [
    { label: copy.goods(o.number), value: cost(o.goodsPaise, money) },
    ...(o.shippingPaise === 0
      ? []
      : [{ label: copy.shipping(o.number), value: cost(o.shippingPaise, money) }]),
    ...(o.feesPaise === 0 ? [] : [{ label: copy.fees(o.number), value: cost(o.feesPaise, money) }]),
  ])
  const credited = supplierCreditPaise > 0 || creditPaise !== null
  return [
    ...sales,
    ...costs,
    {
      label: copy.credit,
      value: credited ? `+${money(supplierCreditPaise)}` : copy.creditMissing,
      quiet: !credited,
    },
    {
      label: orders.length > 2 ? copy.profitMany(orders.length) : copy.profit,
      value: signed(profitPaise),
      strong: true,
      negative: profitPaise < 0,
    },
  ]
}

/** A linked order's number, by id (0 while nothing is linked). */
export const replacementNumber = (view: ReplacementView | null, id: string | undefined) =>
  view?.orders.find((o) => o.id === id)?.number ?? 0

/** What the sum leaves out or estimates, and any money that still counts as a new sale. */
export function replacementNotes(view: ReplacementView, copy: CardCopy, money: Money): string[] {
  const { link, orders, profit } = view
  const made = orders.find((o) => o.id === link.orderId)
  const fresh = made ? made.totalPaise - (made.carriedOverPaise ?? 0) : 0
  const named = new Set<string>()
  return [
    ...(link.source === 'return' ? [copy.fromReturn] : []),
    ...(made && link.source === 'saved' && fresh > 0
      ? [copy.stillNew(money(fresh), made.number)]
      : []),
    ...(profit?.orders ?? []).flatMap((o) => [
      ...o.missing.flatMap((m) => {
        if (m !== 'item_cost') return [copy.missing[m](o.number)]
        // The same product is on both orders of a replacement: name it once.
        const items = o.noCostItems ?? []
        const unnamed = items.filter((name) => !named.has(name))
        for (const name of unnamed) named.add(name)
        if (items.length > 0 && unnamed.length === 0) return []
        return [copy.missing.item_cost(o.number, unnamed.join(', '))]
      }),
      ...(o.gstEstimated ? [copy.gstEstimated(o.number)] : []),
      ...(o.estimated ? [copy.estimated(o.number)] : []),
    ]),
  ]
}
