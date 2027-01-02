/** SOURCE OF TRUTH: the gateway-start view of the Pay-press shadow (Rust checkout step 11) — WHAT:
 * what TS asked the gateway when it started the Pay press's payment (the core request
 * `paymentRequestFor` builds, and each covered adapter's own create call, built with the adapter's
 * own pure builders, never sent) turned into the masked view Rust answers
 * (apps/storefront-rs/src/actions/checkout/gateway_start.rs), flattened leaf by leaf, and the
 * differences / WHY: starting payments moves to Rust only after the two agree on what each gateway
 * is asked; the view never holds a name, phone, email, IP, address or key (owner rule), and ids,
 * numbers and attempt keys are compared by shape. No Next imports, so it is unit tested.
 */
import type { CreatePaymentInput, PaymentShipping } from '@commerce/payments'
import { buildCashfreeOrder } from '@commerce/payments-cashfree'
import { decentroReferenceId } from '@commerce/payments-decentro'
import { buildOrderNotes, buildReceipt } from '@commerce/payments-razorpay'
import { buildSnapmintCart } from '@commerce/payments-snapmint'
import { buildVelocityOrder } from '@commerce/payments-velocity'

export type View = Record<string, unknown>

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

const given = (v: unknown): '*' | null => (v === undefined || v === null ? null : '*')
const truthy = (v: unknown): '*' | null => (v ? '*' : null)
/** `Number((paise / 100).toFixed(2))`, as Rust prints it. */
const rupees = (paise: number): number => Number((paise / 100).toFixed(2))

/** `<uuid>:<n>` → `uuid:<n>`. */
const keyShape = (key: string | undefined): string | null =>
  key === undefined ? null : key.replace(UUID, 'uuid')

const addressView = (a: PaymentShipping | undefined): View | null =>
  a
    ? {
        name: '*',
        line1: '*',
        line2: given(a.line2),
        city: '*',
        state: '*',
        stateName: given(a.stateName),
        postalCode: '*',
        country: '*',
      }
    : null

const sorted = (xs: string[]): string[] => [...xs].sort()

/** The core request (`CreatePaymentInput`), masked and shaped. */
export function startViewOf(provider: string, r: CreatePaymentInput): View {
  return {
    provider,
    amountPaise: r.amountPaise,
    currency: r.currency,
    presentment: r.presentment ? `${r.presentment.currency}:${r.presentment.amountMinor}` : null,
    ref: r.orderNumber != null ? 'order' : r.draftNumber != null ? 'draft' : 'none',
    key: keyShape(r.idempotencyKey),
    customer: {
      email: given(r.customer.email),
      phone: given(r.customer.phone),
      name: given(r.customer.name),
      ip: given(r.customer.ip),
    },
    shipping: addressView(r.shipping),
    billing: addressView(r.billing),
    storefrontOrigin: r.storefrontOrigin ?? null,
    lines: sorted(
      (r.lines ?? []).map((l) => `${l.quantity}x ${l.title} @${l.unitPricePaise} ${l.sku ?? '-'}`),
    ),
    merchantName: r.merchantName ?? null,
    methods: r.methods ? r.methods.join(',') : null,
    capture: r.capture ?? null,
  }
}

/** `o1042_…` / `d57_…` → `o#_…` / `d#_…`. */
const numberShape = (id: string): string => id.replace(/^([od])\d+/, '$1#')

const NOTE_SHAPES: Record<string, (v: string) => string> = {
  orderId: (v) => v.replace(UUID, 'uuid'),
  draft_id: (v) => v.replace(UUID, 'uuid'),
  orderNumber: (v) => v.replace(/^\d+$/, '#'),
  draftNumber: (v) => v.replace(/^D\d+$/, 'D#'),
  idempotencyKey: (v) => v.replace(UUID, 'uuid'),
  basket: (v) => v,
}

function razorpayView(r: CreatePaymentInput): View {
  const notes: Record<string, string> = {}
  for (const [k, v] of Object.entries(buildOrderNotes(r))) {
    notes[k] = NOTE_SHAPES[k]?.(v) ?? '*'
  }
  return {
    // Markets: the market's minor units; Rust never plans those (it hands back).
    amount: r.presentment?.amountMinor ?? r.amountPaise,
    currency: r.presentment?.currency ?? r.currency,
    receipt: buildReceipt(r)
      .replace(/^order-\d+/, 'order-#')
      .replace(/^draft-D\d+/, 'draft-D#')
      .replace(UUID, 'uuid'),
    paymentCapture: r.capture !== 'manual',
    notes,
  }
}

function cashfreeView(r: CreatePaymentInput): View {
  // The notify URL is the saved settings' (left out on both sides).
  const { body, extraHeaders } = buildCashfreeOrder(r, undefined)
  const meta = (body.order_meta ?? {}) as Record<string, string>
  return {
    orderId: numberShape(String(body.order_id)).replace(/_[0-9a-f]{8}_/i, '_hex8_'),
    orderAmount: body.order_amount,
    orderCurrency: body.order_currency,
    customer: Object.keys(body.customer_details as Record<string, string>).join(','),
    returnUrl: given(meta.return_url),
    paymentMethods: meta.payment_methods ?? null,
    tags: Object.keys((body.order_tags ?? {}) as Record<string, string>).join(','),
    orderNote: typeof body.order_note === 'string' ? body.order_note.replace(/\d+/, '#') : null,
    idempotencyHeader: 'x-idempotency-key' in extraHeaders,
  }
}

/** A stand-in for the saved merchant id (not read; left out of the view). */
const NO_MERCHANT = '0'

function snapmintView(r: CreatePaymentInput): View {
  const b = buildSnapmintCart(r, NO_MERCHANT)
  const products = (
    b.products as { sku: string; name: string; unitPrice: number; quantity: number }[]
  ).map((p) => `${p.sku}|${p.name}|${p.unitPrice}|${p.quantity}`)
  return {
    merchantOrderId: numberShape(String(b.merchantOrderId)).replace(/_[0-9a-f]{8}_/i, '_hex8_'),
    orderValue: b.orderValue,
    ip: given(b.ip),
    products: sorted(products),
    merchantConfirmationUrl: b.merchantConfirmationUrl,
    merchantFailureUrl: b.merchantFailureUrl,
    mobile: given(b.mobile),
    firstName: truthy(b.firstName),
    middleName: truthy(b.middleName),
    lastName: truthy(b.lastName),
    email: given(b.email),
    billingAddress: r.billing ? 'own' : 'shipping',
    shippingAddress: given(b.shippingAddress),
  }
}

function velocityView(r: CreatePaymentInput): View {
  // The EMI type is the saved settings' (left out).
  const b = buildVelocityOrder(r, 'pay_in_3')
  const c = b.customer as Record<string, unknown>
  const d = b.order_details as {
    total_price: number
    total_discount: number
    line_items: { name: string; unit_price: number; quantity: number; total_price: number }[]
  }
  return {
    orderId: numberShape(String(b.order_id)).replace(/_[0-9a-f]{32}_/i, '_hex32_'),
    customer: {
      name: truthy(c.name),
      phone: given(c.phone),
      email: given(c.email),
      address: given(c.address),
    },
    totalPrice: d.total_price,
    totalDiscount: d.total_discount,
    lineItems: sorted(
      d.line_items.map((l) => `${l.name}|${l.unit_price}|${l.quantity}|${l.total_price}`),
    ),
  }
}

/** Decentro's create call, less the saved consumer URN; the ₹5 floor is the adapter's own. */
function decentroView(r: CreatePaymentInput): View {
  if (r.amountPaise < 500) throw new Error('Decentro takes UPI payments of ₹5 or more.')
  return {
    referenceId: decentroReferenceId(r).replace(UUID, 'uuid'),
    amount: rupees(r.amountPaise),
    purposeMessage: r.orderNumber != null ? 'Order #' : 'Order payment',
    expiryMinutes: 30,
  }
}

const VIEWS: Record<string, (r: CreatePaymentInput) => View> = {
  razorpay: razorpayView,
  cashfree: cashfreeView,
  snapmint: snapmintView,
  velocity: velocityView,
  decentro: decentroView,
}

/** The builders' refusals, fixed texts (Rust answers the same). Any other error is named only. */
const REFUSALS = new Set([
  'Cashfree needs a 10-digit phone number',
  'Snapmint only takes rupee payments',
  'Snapmint needs a 10-digit Indian mobile number',
  "Snapmint needs the shopper's IP address",
  'Snapmint needs a delivery address',
  'Snapmint needs the store address',
  'Velocity only takes rupee payments',
  'Velocity needs a 10-digit Indian mobile number',
  'Velocity needs a delivery address',
  'Velocity needs the store address',
  'Decentro takes UPI payments of ₹5 or more.',
])

/**
 * The gateway's own create call for a covered gateway (null for the rest). A builder that
 * refuses the request answers `{error}` with its fixed message; anything else with the error's
 * name only, as a message could quote the request.
 */
export function paramsViewOf(provider: string, r: CreatePaymentInput): View | null {
  const view = VIEWS[provider]
  if (!view) return null
  try {
    return view(r)
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    return {
      error: REFUSALS.has(message)
        ? message
        : `threw ${err instanceof Error ? err.name : 'unknown'}`,
    }
  }
}

/** Leaves whose values are personal: shown only as given (`*`) or not (`null`) in any row. */
const PRIVATE_LEAF =
  /^(email|phone|name|ip|line1|line2|city|state|stateName|postalCode|country|mobile|address|firstName|middleName|lastName|shippingAddress|shipping_[a-z0-9_]+)$/

/** Every leaf as `path → text` (`customer.email`, `lines.0`), private leaves masked again. */
export function flattenView(v: unknown, path = '', out: Record<string, string> = {}) {
  if (v !== null && typeof v === 'object') {
    const entries: [string, unknown][] = Array.isArray(v)
      ? v.map((x, i): [string, unknown] => [String(i), x])
      : Object.entries(v)
    if (Array.isArray(v)) out[path ? `${path}.length` : 'length'] = String(v.length)
    for (const [k, x] of entries) flattenView(x, path ? `${path}.${k}` : k, out)
    return out
  }
  const leaf = path.split('.').at(-1) ?? ''
  const text = v === undefined || v === null ? 'null' : String(v)
  out[path] = PRIVATE_LEAF.test(leaf) && text !== 'null' ? '*' : text
  return out
}

/** `field ts rs` for every leaf that differs (a leaf only one side has reads `absent`). */
export function compareViews(
  prefix: string,
  ts: unknown,
  rs: unknown,
): { field: string; ts: string; rs: string }[] {
  const a = flattenView(ts)
  const b = flattenView(rs)
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
  return keys
    .filter((k) => a[k] !== b[k])
    .map((k) => ({ field: `${prefix}.${k}`, ts: a[k] ?? 'absent', rs: b[k] ?? 'absent' }))
}
