import { stateName } from '@/data/india'
import type { OrderDetail } from './order-detail-types'

type PostalAddress = {
  line1: string
  line2?: string | null
  city: string
  stateCode: string
  pincode: string
  /** ISO country; an address outside India names it (a courier abroad needs it). */
  country?: string | null
}

/** The country line of an address outside India; nothing for India. */
export function countryLine(code: string | null | undefined): string | null {
  if (!code || code === 'IN') return null
  return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code
}

/** An address as lines, as on a parcel. */
export function addressLines(x: PostalAddress): string[] {
  return [
    x.line1,
    x.line2,
    `${x.city}, ${stateName(x.stateCode)} ${x.pincode}`,
    countryLine(x.country),
  ].filter((l): l is string => Boolean(l?.trim()))
}

/** Who the parcel goes to: the address's name, else the customer's. */
export function recipientName(order: OrderDetail): string {
  return order.shippingAddress?.name || order.customer?.name || ''
}

/** The order's phone, else the address's. */
export function orderPhone(order: OrderDetail): string {
  return order.phone || order.shippingAddress?.phone || ''
}

/**
 * What "Copy for courier" puts on the clipboard, one per line in the order courier apps ask
 * for them: name, phone, address, city, state, PIN code (and the country outside India).
 */
export function courierText(order: OrderDetail): string {
  const a = order.shippingAddress
  return [
    recipientName(order),
    orderPhone(order),
    a?.line1,
    a?.line2,
    a?.city,
    a ? stateName(a.stateCode) : '',
    a?.pincode,
    countryLine(a?.country),
  ]
    .filter((v): v is string => Boolean(v))
    .join('\n')
}
