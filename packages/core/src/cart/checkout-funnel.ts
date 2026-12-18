/** SOURCE OF TRUTH: checkout drop-off — WHAT: the last address field a shopper left (`markAddressField`, `addressStepStops`: where they stopped on the address step), the two checkout moments the storefront stamps on a cart (`markCheckoutOpened` when the checkout page opens, `markShippingQuoted` when it gets shipping choices for an address), and the five-step count the Abandoned checkouts page shows for the last 7 and 30 days and the Analytics page's "Checkout drop-off" card shows for its date range (`checkoutFunnel`: opened, contact entered, shipping chosen, payment started, paid) / WHY: the owner sees where shoppers leave checkout, not only who left a contact (owner, 12 Dec 2026) */
import { cart, order } from '@commerce/db'
import { and, eq, gte, isNull, lt, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { paymentFinished } from '../order/test-orders'
import { notTestCartContact } from './test-contact'

/** The steps, in order; each counts carts that reached it. */
export const CHECKOUT_FUNNEL_STEPS = [
  'opened',
  'contact',
  'shipping',
  'paymentStarted',
  'paid',
] as const
export type CheckoutFunnelStep = (typeof CHECKOUT_FUNNEL_STEPS)[number]
export type CheckoutFunnel = Record<CheckoutFunnelStep, number>

/**
 * The checkout page opened for this cart: the first time only, and never `updatedAt` (the
 * abandoned window is measured from it). Open carts only.
 */
export async function markCheckoutOpened(ctx: StoreContext, cartId: string, at = new Date()) {
  await ctx.tx
    .update(cart)
    .set({ checkoutOpenedAt: at })
    .where(and(eq(cart.id, cartId), isNull(cart.checkoutOpenedAt)))
}

/** Checkout got shipping choices for the shopper's address: the first time only. */
export async function markShippingQuoted(ctx: StoreContext, cartId: string, at = new Date()) {
  await ctx.tx
    .update(cart)
    .set({ shippingQuotedAt: at })
    .where(and(eq(cart.id, cartId), isNull(cart.shippingQuotedAt)))
}

/**
 * The address step's fields, in form order, whose name `markAddressField` keeps when the shopper
 * leaves one (the phone sits in Contact but is asked with the address on mobile checkouts).
 */
export const ADDRESS_STEP_FIELDS = [
  'pincode',
  'name',
  'lastName',
  'businessName',
  'line1',
  'line2',
  'city',
  'stateCode',
  'phone',
] as const
export type AddressStepField = (typeof ADDRESS_STEP_FIELDS)[number]

export const isAddressStepField = (v: unknown): v is AddressStepField =>
  typeof v === 'string' && (ADDRESS_STEP_FIELDS as readonly string[]).includes(v)

/**
 * The shopper left an address field: its name is kept as the cart's last address field, and a
 * PIN code lookup that filled the city and state stays recorded. Open carts only; never
 * `updatedAt` (the abandoned window). Only field names: nothing typed is stored.
 */
export async function markAddressField(
  ctx: StoreContext,
  cartId: string,
  field: AddressStepField,
  pinFilled: boolean,
) {
  await ctx.tx
    .update(cart)
    .set({
      checkoutAddressField: field,
      checkoutPinFilled: sql`coalesce(${cart.checkoutPinFilled}, false) or ${pinFilled}`,
    })
    .where(and(eq(cart.id, cartId), eq(cart.status, 'open')))
}

/** Where shoppers who did not place an order stopped on the address step. */
export type AddressStepStops = {
  /** Checkouts opened in the range, no order placed, at least one address field left. */
  total: number
  /** Of those, how many had the city and state filled from the PIN code. */
  pinFilled: number
  /** Per last field left, most first. */
  fields: { field: AddressStepField; count: number }[]
}

function rangeOf(opts: { days: number; now?: Date | undefined } | { from: Date; to: Date }) {
  if ('days' in opts) {
    const now = opts.now ?? new Date()
    return { since: new Date(now.getTime() - opts.days * 24 * 60 * 60 * 1000), until: null }
  }
  return { since: opts.from, until: opts.to }
}

/**
 * For checkouts opened in the range that never became an order (drafts left out), the last
 * address field each shopper left, counted per field, and how many had the PIN code fill the
 * city and state. Counting starts with the 0309 release; earlier carts have no field.
 */
export async function addressStepStops(
  ctx: StoreContext,
  opts: { days: number; now?: Date | undefined } | { from: Date; to: Date },
): Promise<AddressStepStops> {
  const { since, until } = rangeOf(opts)
  const rows = await ctx.tx
    .select({
      field: cart.checkoutAddressField,
      count: sql<number>`count(*)::int`,
      pinFilled: sql<number>`count(*) filter (where ${cart.checkoutPinFilled})::int`,
    })
    .from(cart)
    .where(
      and(
        gte(cart.checkoutOpenedAt, since),
        until ? lt(cart.checkoutOpenedAt, until) : undefined,
        sql`${cart.checkoutAddressField} is not null`,
        sql`not exists (select 1 from ${order} o where o.cart_id = ${cart.id} and o.status <> 'draft')`,
        notTestCartContact,
      ),
    )
    .groupBy(cart.checkoutAddressField)
  const fields = rows
    .filter((r): r is typeof r & { field: AddressStepField } => isAddressStepField(r.field))
    .map((r) => ({ field: r.field, count: r.count }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        ADDRESS_STEP_FIELDS.indexOf(a.field) - ADDRESS_STEP_FIELDS.indexOf(b.field),
    )
  return {
    total: fields.reduce((n, f) => n + f.count, 0),
    pinFilled: rows.filter((r) => isAddressStepField(r.field)).reduce((n, r) => n + r.pinFilled, 0),
    fields,
  }
}

/**
 * Carts whose checkout opened in the last `days` days, or between `from` and `to` (the
 * Analytics page's date range; `to` not included), test contacts left out, and how many
 * of them reached each later step: a contact typed (email or phone kept on the cart), shipping
 * choices shown for an address, an order placed from the cart (payment started; drafts left
 * out), and that order's payment finished (paid, or placed by cash on delivery or a manual
 * method, as `notTestOrder` counts sales). Each step only counts carts that opened checkout,
 * so the steps never grow.
 */
export async function checkoutFunnel(
  ctx: StoreContext,
  opts: { days: number; now?: Date | undefined } | { from: Date; to: Date },
): Promise<CheckoutFunnel> {
  const { since, until } = rangeOf(opts)
  const placed = ctx.tx
    .select({
      cartId: order.cartId,
      paid: sql<boolean>`bool_or(${paymentFinished})`.as('paid'),
    })
    .from(order)
    .where(and(sql`${order.cartId} is not null`, sql`${order.status} <> 'draft'`))
    .groupBy(order.cartId)
    .as('placed')
  const [row] = await ctx.tx
    .select({
      opened: sql<number>`count(*)::int`,
      contact: sql<number>`count(*) filter (where ${cart.email} is not null or ${cart.phone} is not null or ${placed.cartId} is not null)::int`,
      shipping: sql<number>`count(*) filter (where ${cart.shippingQuotedAt} is not null or ${placed.cartId} is not null)::int`,
      paymentStarted: sql<number>`count(${placed.cartId})::int`,
      paid: sql<number>`count(*) filter (where ${placed.paid})::int`,
    })
    .from(cart)
    .leftJoin(placed, eq(placed.cartId, cart.id))
    .where(
      and(
        gte(cart.checkoutOpenedAt, since),
        until ? lt(cart.checkoutOpenedAt, until) : undefined,
        notTestCartContact,
      ),
    )
  return {
    opened: row?.opened ?? 0,
    contact: row?.contact ?? 0,
    shipping: row?.shipping ?? 0,
    paymentStarted: row?.paymentStarted ?? 0,
    paid: row?.paid ?? 0,
  }
}
