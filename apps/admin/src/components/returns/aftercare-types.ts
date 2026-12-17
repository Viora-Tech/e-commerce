import { EXCHANGE_SEND_WHEN, feeDue } from '@commerce/core/returns'
import type { api } from '@/lib/api-client'
import type { ReturnDetail } from './return-types'

/** What `aftercare.get` adds to an exchange or a warranty claim. */
export type AftercareDetail = NonNullable<Awaited<ReturnType<typeof api.aftercare.get>>>
export type ExchangeSide = NonNullable<AftercareDetail['exchange']>
export type WarrantySide = NonNullable<AftercareDetail['warranty']>

/** The props every card of the two pages takes. */
export type AftercareCardProps = {
  detail: ReturnDetail
  more: AftercareDetail
  onChanged: () => void
}

/** "Navy / L", or the product's name when it has one variant. */
export const variantName = (title: string | null | undefined, product: string): string =>
  title && title !== 'Default' ? title : product

/** "shopify" as the shop knows it: "Shopify". */
export const platformName = (from: string): string => from.charAt(0).toUpperCase() + from.slice(1)

/** May the new item of an exchange go out now? The server checks it again (`sendNewItem`). */
export function maySendNewItem(r: ReturnDetail, more: AftercareDetail): boolean {
  if (more.newOrder || feeDue(r) || r.preferredResolution !== 'exchange') return false
  // Its order was cancelled since: another one can follow.
  if (r.status === 'resolved') return r.resolution === 'exchange'
  // How far along the request is, against how far the shop wants it before sending.
  const reached = { received: 0, in_transit: 1, approved: 2 }[r.status as string]
  return reached !== undefined && reached <= EXCHANGE_SEND_WHEN.indexOf(more.rules.sendWhen)
}
