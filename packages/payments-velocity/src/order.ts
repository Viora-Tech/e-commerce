/**
 * SOURCE OF TRUTH KEYWORDS: buildVelocityOrder, velocityMerchantOrderId, readVelocityMerchantOrderId, velocityReturnUrl
 * WHAT:  Our payment request turned into the body of Velocity's Create Order call
 *        (`POST /merchant/api/orders`, Checkout Partner API V4): rupees (not paise), the shopper
 *        and their address, the order lines, and the plan (`emi_type`). Also our merchant order
 *        id: it names the attempt (order uuid + try) and its amount, so a webhook that names only
 *        our id still finds the attempt and the amount it was opened for.
 * WHY:   Pure, so every mapping rule is tested without a network.
 * WHERE: VelocityProvider.createPayment and parseWebhook (velocity.ts); eligibility.ts reuses
 *        the customer helpers.
 */
import type { CreatePaymentInput, PaymentShipping } from '@commerce/payments'

export const VELOCITY_EMI_TYPES = ['pay_in_3', 'pay_in_4', 'pay_in_6'] as const
export type VelocityEmiType = (typeof VELOCITY_EMI_TYPES)[number]

export const isVelocityEmiType = (v: unknown): v is VelocityEmiType =>
  typeof v === 'string' && (VELOCITY_EMI_TYPES as readonly string[]).includes(v)

/** Integer paise to rupees with two decimals, as a number (`12345` → `123.45`). */
export const paiseToRupees = (paise: number): number => Number((paise / 100).toFixed(2))

/** A 10-digit Indian mobile (starts 6-9), with any +91 or leading 0 taken off; else null. */
export function velocityMobile(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/\D/g, '')
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits
  const trimmed = local.length === 11 && local.startsWith('0') ? local.slice(1) : local
  return /^[6-9]\d{9}$/.test(trimmed) ? trimmed : null
}

type VelocityAddress = {
  address_line_1: string
  address_line_2: string
  city: string
  state: string
  country: string
  zip: string
}

/** The document's address: the state's name where we know it, India spelled out. */
function velocityAddress(a: PaymentShipping): VelocityAddress {
  return {
    address_line_1: a.line1,
    address_line_2: a.line2 ?? '',
    city: a.city,
    state: a.stateName ?? a.state,
    country: a.country === 'IN' || !a.country ? 'India' : a.country,
    zip: a.postalCode.replace(/\D/g, ''),
  }
}

/**
 * `o<orderNumber>_<order uuid, 32 hex>_<try>_<amount in paise>` (`d<draftNumber>_…` for a
 * checkout draft). A new try gets a new id. Letters, digits and `_` only.
 */
export function velocityMerchantOrderId(input: CreatePaymentInput): string {
  const numberPart =
    input.orderNumber != null
      ? `o${input.orderNumber}`
      : input.draftNumber != null
        ? `d${input.draftNumber}`
        : 'o'
  const hex = input.orderId.replace(/-/g, '').toLowerCase()
  const attempt = input.idempotencyKey?.split(':').at(-1) || '1'
  return `${numberPart}_${hex}_${attempt}_${input.amountPaise}`.replace(/[^A-Za-z0-9_]/g, '')
}

const OUR_ID = /^[od]\d*_([0-9a-f]{32})_(\d+)_(\d+)$/

/**
 * Our merchant order id read back: the attempt's idempotency key (`<order uuid>:<try>`, as
 * `attemptKey` in core writes it) and the amount the Velocity order was opened for. Null for
 * anything else (Velocity's own order id).
 */
export function readVelocityMerchantOrderId(
  id: string,
): { idempotencyKey: string; amountPaise: number } | null {
  const m = OUR_ID.exec(id.trim())
  if (!m) return null
  const [, hex = '', attempt = '', amount = ''] = m
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  const amountPaise = Number(amount)
  if (!Number.isSafeInteger(amountPaise)) return null
  return { idempotencyKey: `${uuid}:${Number(attempt)}`, amountPaise }
}

/** Where Velocity sends the shopper back (`<redirect_uri>?state=<state>`). */
export const velocityReturnUrl = (origin: string): string =>
  `${origin.replace(/\/$/, '')}/checkout/return/velocity`

export class VelocityInputError extends Error {}

/** The shopper as Velocity takes them on both Create Order and Check Eligibility. */
export function velocityCustomer(input: {
  name?: string | undefined
  email?: string | undefined
  phone: string
  address?: PaymentShipping | undefined
}): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: (input.name ?? input.address?.name ?? '').trim(),
    phone: input.phone,
  }
  if (input.email) out.email = input.email
  if (input.address) out.address = velocityAddress(input.address)
  return out
}

/**
 * The order's lines in rupees. Our lines carry the selling price only (tax included, as Indian
 * prices are), so `tax` and `discount` per line are 0. When the lines do not add up to what is
 * charged, the gap goes on a "Shipping and other charges" line (more) or into
 * `total_discount` (less), so `total_price` is always what the shopper pays.
 */
function orderDetails(input: CreatePaymentInput): Record<string, unknown> {
  const lines = (input.lines ?? []).map((l) => ({
    name: l.title,
    unit_price: paiseToRupees(l.unitPricePaise),
    quantity: l.quantity,
    total_price: paiseToRupees(l.unitPricePaise * l.quantity),
    discount: 0,
    tax: 0,
  }))
  const linesPaise = (input.lines ?? []).reduce((s, l) => s + l.unitPricePaise * l.quantity, 0)
  const gap = input.amountPaise - linesPaise
  if (gap > 0) {
    lines.push({
      name: 'Shipping and other charges',
      unit_price: paiseToRupees(gap),
      quantity: 1,
      total_price: paiseToRupees(gap),
      discount: 0,
      tax: 0,
    })
  }
  return {
    total_price: paiseToRupees(input.amountPaise),
    total_discount: gap < 0 ? paiseToRupees(-gap) : 0,
    total_tax: 0,
    line_items: lines,
  }
}

/**
 * The Create Order body. Throws `VelocityInputError` for what Velocity would refuse anyway: a
 * currency other than INR, no 10-digit Indian mobile, no delivery address, or no store address
 * to come back to.
 */
export function buildVelocityOrder(
  input: CreatePaymentInput,
  emiType: VelocityEmiType,
): Record<string, unknown> {
  if (input.currency !== 'INR') throw new VelocityInputError('Velocity only takes rupee payments')
  const phone = velocityMobile(input.customer.phone)
  if (!phone) throw new VelocityInputError('Velocity needs a 10-digit Indian mobile number')
  if (!input.shipping) throw new VelocityInputError('Velocity needs a delivery address')
  if (!input.storefrontOrigin) throw new VelocityInputError('Velocity needs the store address')
  return {
    order_id: velocityMerchantOrderId(input),
    customer: velocityCustomer({
      name: input.customer.name ?? input.shipping.name,
      email: input.customer.email,
      phone,
      address: input.shipping,
    }),
    order_details: orderDetails(input),
    emi_type: emiType,
  }
}
