import type { ApiClient } from '@commerce/api/client'
import { startOfDay } from '@commerce/dates'
import { serverDate } from './server-date'

/** Home's rules: which cards show, and with which figures. */

type HomeCard = Awaited<ReturnType<ApiClient['dashboard']['cards']>>[number]
type CardOf<K extends HomeCard['kind']> = Extract<HomeCard, { kind: K }>
export type RestockCard = CardOf<'restock_bestseller'>
export type WeakPageCard = CardOf<'weak_product_page'>

export type NextJob = { kind: 'pickup' | 'ship'; n: number } | { kind: 'calm' }

/**
 * The one thing to do next. A booked parcel is one tap from leaving, so it comes before packing
 * the next one. Null while a figure is not known: "All caught up" is said only when it is true.
 */
export function nextJob(toShip: number | null, toPickUp: number | null): NextJob | null {
  if (toPickUp) return { kind: 'pickup', n: toPickUp }
  if (toShip) return { kind: 'ship', n: toShip }
  return toShip === 0 && toPickUp === 0 ? { kind: 'calm' } : null
}

export type WaitingKey = 'failed' | 'chats' | 'returns'

/** What waits for an answer, the most urgent first; only what is there. */
export function waitingRows(
  counts: Record<WaitingKey, number | undefined>,
): { key: WaitingKey; n: number }[] {
  return (['failed', 'chats', 'returns'] as const).flatMap((key) => {
    const n = counts[key] ?? 0
    return n > 0 ? [{ key, n }] : []
  })
}

/** What is worth doing: baskets and a best seller running out; on a quiet day one weak page. */
export function worthDoing(cards: HomeCard[], may: { baskets: boolean; products: boolean }) {
  const first = <K extends HomeCard['kind']>(kind: K) =>
    cards.find((c): c is CardOf<K> => c.kind === kind) ?? null
  const baskets = may.baskets && first('abandoned_checkouts') !== null
  const restock = may.products ? first('restock_bestseller') : null
  const weak = !baskets && !restock && may.products ? first('weak_product_page') : null
  return { baskets, restock, weak }
}

type Stocked = { trackInventory: boolean; onHand?: number | null; reserved?: number | null }

/**
 * The card was worked out up to a day ago, so its count is replaced by the stock of now. Null when
 * the product was filled up since, or is not counted any more.
 */
export function restockNow(
  card: Pick<RestockCard, 'available' | 'unitsSold'>,
  variants: Stocked[],
): { left: number; days: number } | null {
  const counted = variants.filter((v) => v.trackInventory)
  if (counted.length === 0 || card.unitsSold <= 0) return null
  const sum = counted.reduce((n, v) => n + (v.onHand ?? 0) - (v.reserved ?? 0), 0)
  const left = Math.max(0, sum)
  if (left > card.available) return null
  return { left, days: Math.floor(left / (card.unitsSold / 30)) }
}

type Incoming = { expectedAt: Date | string | null }

/** The purchase order that comes first, today or later. A date that has passed promises nothing. */
export function nextDelivery<T extends Incoming>(orders: T[], now: Date): T | null {
  const from = startOfDay(now).getTime()
  let best: { order: T; at: number } | null = null
  for (const order of orders) {
    if (!order.expectedAt) continue
    const at = serverDate(order.expectedAt).getTime()
    if (at >= from && (!best || at < best.at)) best = { order, at }
  }
  return best?.order ?? null
}

/** The last 30 minutes as a few bars: each the busiest minute of its stretch, the newest last. */
export function visitBars(perMinute: number[], bars: number): number[] {
  const step = Math.max(1, Math.ceil(perMinute.length / bars))
  const out: number[] = []
  for (let end = perMinute.length; end > 0; end -= step) {
    out.unshift(Math.max(...perMinute.slice(Math.max(0, end - step), end)))
  }
  return out
}
