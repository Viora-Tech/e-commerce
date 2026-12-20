import type { OrderDetail } from './order-detail-types'

export type TogetherItem = { orderLineId: string; name: string; quantity: number }

/** "Kurta / M" without the placeholder variant name. */
export function lineName(l: OrderDetail['parcels'][number]['lines'][number]): string {
  const variant = l.variantTitle?.trim()
  const title = l.title?.trim() || '—'
  return variant && variant !== 'Default' && variant !== 'Default Title'
    ? `${title} / ${variant}`
    : title
}

/** What the joined parcel holds: the units of one order line count together. */
export function togetherItems(
  parcels: OrderDetail['parcels'],
  ids: readonly string[],
): TogetherItem[] {
  const items = new Map<string, TogetherItem>()
  for (const l of parcels.filter((p) => ids.includes(p.id)).flatMap((p) => p.lines)) {
    const quantity = (items.get(l.orderLineId)?.quantity ?? 0) + l.quantity
    items.set(l.orderLineId, {
      orderLineId: l.orderLineId,
      name: lineName(l),
      quantity,
    })
  }
  return [...items.values()]
}
