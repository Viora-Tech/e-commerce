import { kept } from './kept'

/** Why closed-app alerts do or do not reach this phone. */
export type PushState = 'registered' | 'denied' | 'expoGo' | 'failed'

/** The one key both stores below use: they belong to the phone, not to a page. */
export const THIS_PHONE = 'phone'

/** The last try to register this phone; null until the first answer. */
export const pushState = kept<PushState | null>(null)

/** The in-app new-order banner (Figma V2 "In-app new order banner"). */
export type OrderBannerData = { orderId: string; title: string; body: string }

export const orderBanner = kept<OrderBannerData | null>(null)

const announced = new Set<string>()

/**
 * True the first time an order is named. A push and the app's own check can both find the same
 * order; only the first one rings.
 */
export function firstAnnounce(orderId: string): boolean {
  if (announced.has(orderId)) return false
  announced.add(orderId)
  return true
}
