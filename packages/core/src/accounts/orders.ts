import { calendarDayOf } from '@commerce/dates'
import {
  address,
  media,
  order,
  orderLine,
  payment,
  product,
  productMedia,
  returnRequest,
  shipment,
  variant,
} from '@commerce/db'
import type { Tracking, TrackingEvent } from '@commerce/shipping'
import { and, asc, desc, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { StoreContext } from '../context'
import type {
  OrderFulfillmentStatus,
  OrderLifecycleStatus,
  OrderPaymentStatus,
} from '../order/aggregate-status'
import { orderParcelsView, type ParcelView } from '../order/parcel-view'
import { isSplitTender } from '../payments/split-tender'
import { balanceOwed } from '../preorder/balance'
import { OPEN_RETURN_STATUSES } from '../returns/policy'
import { carriesOrder } from '../shipping/carries-order'
import type { GstBreakdown } from '../tax/gst'
import { orderThumbnails } from './order-thumbnails'

/**
 * What a signed-in shopper can see of their own orders. Every query is filtered
 * by `customer_id` on top of RLS, so one customer never reads another's orders
 * even inside the same store. Drafts are the merchant's and never listed.
 */

/** `refunded`: all of it went back; `partly_refunded`: some of it did. */
export type ShopperPaymentState =
  | 'paid'
  | 'pending'
  | 'cod'
  | 'partly_refunded'
  | 'refunded'
  | 'failed'
export type ShopperShipmentState =
  | 'unfulfilled'
  | 'created'
  | 'picked_up'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'rto'
  | 'cancelled'

export type ShopperOrderSummary = {
  id: string
  number: number
  placedAt: Date
  /** Lifecycle: drafts are never listed. */
  status: Exclude<OrderLifecycleStatus, 'draft'>
  paymentStatus: OrderPaymentStatus
  fulfillmentStatus: OrderFulfillmentStatus
  totalPaise: number
  itemCount: number
  payment: ShopperPaymentState
  shipment: ShopperShipmentState
  firstImage: { url: string; alt: string | null } | null
  /** One picture per product, in the order's line order, at most `ORDER_THUMBNAILS` (Figma 705:114276). */
  thumbnails: { url: string; alt: string | null }[]
  /** The first line's title, for the card's heading ("Zero Drift Pro" and 2 more items). */
  firstTitle: string | null
  /** How many different products the order holds. */
  productCount: number
  /** A return, exchange or warranty request on it that staff still have to finish (not an RTO). */
  openRequest: boolean
}

type PaymentRow = { provider: string; status: string }

/** One word for the money side, as the shopper would put it. */
export function paymentState(
  p: PaymentRow | undefined,
  method: string | null,
  refunded: boolean,
): ShopperPaymentState {
  if (refunded || p?.status === 'refunded') return 'refunded'
  if (p?.status === 'captured') return 'paid'
  if (p?.status === 'failed') return 'failed'
  if ((p?.provider ?? method) === 'cod') return 'cod'
  return 'pending'
}

/** Without a courier shipment, the order's own fulfilment status says where the parcel is. */
const FROM_FULFILLMENT: Record<OrderFulfillmentStatus, ShopperShipmentState> = {
  unfulfilled: 'unfulfilled',
  partially_fulfilled: 'unfulfilled',
  fulfilled: 'created',
  shipped: 'in_transit',
  partially_delivered: 'delivered',
  delivered: 'delivered',
  returned: 'rto',
}

const shipmentState = (
  s: { status: string } | undefined,
  fulfillment: OrderFulfillmentStatus,
): ShopperShipmentState => {
  if (fulfillment === 'delivered') return 'delivered'
  // A parcel the courier lost is the merchant's to sort out (reship, claim); the shopper sees
  // it as on its way, then the new parcel's own steps once it is booked.
  if (s?.status === 'lost') return 'in_transit'
  return (s?.status as ShopperShipmentState | undefined) ?? FROM_FULFILLMENT[fulfillment]
}

type OrderMoney = Pick<
  typeof order.$inferSelect,
  'paymentStatus' | 'paymentMethod' | 'checkoutPaidAt'
>

/** The stored payment status first; the latest attempt only tells unpaid orders apart. */
export function shopperPayment(o: OrderMoney, latest: PaymentRow | undefined): ShopperPaymentState {
  if (o.paymentStatus === 'refunded') return 'refunded'
  if (o.paymentStatus === 'partially_refunded') return 'partly_refunded'
  if (o.paymentStatus === 'paid' || o.paymentStatus === 'refund_needed') return 'paid'
  // A deposit pre-order whose deposit is in reads as paid; the balance has its own panel.
  if (o.paymentStatus === 'partially_paid' && o.checkoutPaidAt) return 'paid'
  return paymentState(latest, o.paymentMethod, false)
}

export async function listCustomerOrders(
  ctx: StoreContext,
  customerId: string,
  opts: { limit?: number; offset?: number } = {},
): Promise<ShopperOrderSummary[]> {
  const rows = await ctx.tx
    .select()
    .from(order)
    .where(and(eq(order.customerId, customerId), ne(order.status, 'draft')))
    .orderBy(desc(order.placedAt))
    .limit(opts.limit ?? 50)
    .offset(opts.offset ?? 0)
  return summarise(ctx, rows)
}

async function summarise(
  ctx: StoreContext,
  rows: (typeof order.$inferSelect)[],
): Promise<ShopperOrderSummary[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const [lines, pays, ships, open] = await Promise.all([
    ctx.tx
      .select({
        id: orderLine.id,
        orderId: orderLine.orderId,
        title: orderLine.title,
        quantity: orderLine.quantity,
        productId: variant.productId,
        variantImage: media.url,
        variantAlt: media.alt,
      })
      .from(orderLine)
      .innerJoin(variant, eq(variant.id, orderLine.variantId))
      .leftJoin(media, eq(media.id, variant.mediaId))
      .where(inArray(orderLine.orderId, ids))
      .orderBy(asc(orderLine.id)),
    ctx.tx.select().from(payment).where(inArray(payment.orderId, ids)),
    ctx.tx.select().from(shipment).where(inArray(shipment.orderId, ids)),
    ctx.tx
      .selectDistinct({ orderId: returnRequest.orderId })
      .from(returnRequest)
      .where(
        and(
          inArray(returnRequest.orderId, ids),
          ne(returnRequest.kind, 'rto'),
          inArray(returnRequest.status, [...OPEN_RETURN_STATUSES]),
        ),
      ),
  ])
  const withOpen = new Set(open.map((r) => r.orderId))
  const productIds = [...new Set(lines.map((l) => l.productId))]
  const images = productIds.length
    ? await ctx.tx
        .select({ productId: productMedia.productId, url: media.url, alt: media.alt })
        .from(productMedia)
        .innerJoin(media, eq(media.id, productMedia.mediaId))
        // The lowest position first: imported products count from 1, ours from 0, so
        // `position = 0` left imported orders without a thumbnail (#163).
        .where(inArray(productMedia.productId, productIds))
        .orderBy(asc(productMedia.position))
    : []
  return rows.map((o) => {
    const mine = lines.filter((l) => l.orderId === o.id)
    // The bought variant's own picture first (owner, 21 Nov 2026: #2476 showed the product's
    // first picture, a PRX sleeve, for a Black one), else the product's first picture.
    const withOwn = mine.find((l) => l.variantImage)
    const img = withOwn
      ? { url: withOwn.variantImage as string, alt: withOwn.variantAlt }
      : images.find((i) => mine.some((l) => l.productId === i.productId))
    return {
      id: o.id,
      number: o.number,
      placedAt: o.placedAt,
      status: o.status as ShopperOrderSummary['status'],
      paymentStatus: o.paymentStatus,
      fulfillmentStatus: o.fulfillmentStatus,
      totalPaise: o.totalPaise,
      itemCount: mine.reduce((n, l) => n + l.quantity, 0),
      payment: shopperPayment(
        o,
        pays
          .filter((p) => p.orderId === o.id && !isSplitTender(p.provider))
          .sort((a, b) => b.attempt - a.attempt)[0],
      ),
      shipment: shipmentState(
        ships
          .filter((s) => s.orderId === o.id)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0],
        o.fulfillmentStatus,
      ),
      firstImage: img ? { url: img.url, alt: img.alt } : null,
      thumbnails: orderThumbnails(
        mine.map((l) => l.productId),
        images,
      ),
      firstTitle: mine[0]?.title ?? null,
      productCount: new Set(mine.map((l) => l.productId)).size,
      openRequest: withOpen.has(o.id),
    }
  })
}

export type ShopperOrderLine = {
  id: string
  variantId: string
  productHandle: string | null
  title: string
  variantTitle: string | null
  quantity: number
  unitPricePaise: number
  linePaise: number
  imageUrl: string | null
  /** False when the product was archived or the variant removed; reorder skips it. */
  purchasable: boolean
}

export type ShopperOrderDetail = ShopperOrderSummary & {
  subtotalPaise: number
  shippingPaise: number
  discountPaise: number
  discountLabel: string | null
  paymentAdjustmentPaise: number
  paymentAdjustmentLabel: string | null
  taxPaise: number
  gst: GstBreakdown | null
  paymentMethod: string | null
  /** A deposit pre-order's balance still owed (0 once paid, or on other orders). */
  balanceDuePaise: number
  /** Where each part ships from; more than one when the order left from several warehouses. */
  parcels: ParcelView[]
  email: string | null
  phone: string | null
  address: {
    name: string
    line1: string
    line2: string | null
    city: string
    stateCode: string
    pincode: string
    phone: string
  } | null
  lines: ShopperOrderLine[]
  tracking: {
    waybill: string
    provider: string
    trackingUrl: string | null
    expectedDate: string | null
    /** Newest first, for the timeline. */
    events: TrackingEvent[]
  } | null
}

const isGst = (v: unknown): v is GstBreakdown =>
  typeof v === 'object' && v !== null && typeof (v as GstBreakdown).taxPaise === 'number'

/** One order by its number, only if it belongs to this customer. */
export async function getCustomerOrder(
  ctx: StoreContext,
  customerId: string,
  number: number,
): Promise<ShopperOrderDetail | null> {
  if (!Number.isInteger(number) || number < 1) return null
  const [o] = await ctx.tx
    .select()
    .from(order)
    .where(
      and(eq(order.number, number), eq(order.customerId, customerId), ne(order.status, 'draft')),
    )
  if (!o) return null
  const [summary] = await summarise(ctx, [o])
  const lines = await ctx.tx
    .select({
      id: orderLine.id,
      variantId: orderLine.variantId,
      title: orderLine.title,
      variantTitle: orderLine.variantTitle,
      quantity: orderLine.quantity,
      unitPricePaise: orderLine.unitPricePaise,
      productId: variant.productId,
      productHandle: product.handle,
      productStatus: product.status,
      archivedAt: variant.archivedAt,
      variantImage: media.url,
    })
    .from(orderLine)
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .innerJoin(product, eq(product.id, variant.productId))
    .leftJoin(media, eq(media.id, variant.mediaId))
    .where(eq(orderLine.orderId, o.id))
    .orderBy(asc(orderLine.id))
  const productIds = [...new Set(lines.map((l) => l.productId))]
  const images = productIds.length
    ? await ctx.tx
        .select({ productId: productMedia.productId, url: media.url })
        .from(productMedia)
        .innerJoin(media, eq(media.id, productMedia.mediaId))
        // The lowest position first: imported products count from 1, ours from 0, so
        // `position = 0` left imported orders without a thumbnail (#163).
        .where(inArray(productMedia.productId, productIds))
        .orderBy(asc(productMedia.position))
    : []
  const [addr] = o.shippingAddressId
    ? await ctx.tx.select().from(address).where(eq(address.id, o.shippingAddressId))
    : []
  // Its own parcel, or the box it went in with another of the shopper's orders.
  const [ship] = await ctx.tx
    .select()
    .from(shipment)
    .where(carriesOrder(o.id))
    .orderBy(desc(shipment.createdAt))
  const tracking = ship?.tracking as Tracking | null | undefined

  return {
    ...(summary as ShopperOrderSummary),
    subtotalPaise: o.subtotalPaise,
    shippingPaise: o.shippingPaise,
    discountPaise: o.discountPaise,
    // The shopper sees the code they typed, not the merchant's own name for the discount.
    discountLabel: o.discountCode ?? o.discountLabel,
    paymentAdjustmentPaise: o.paymentAdjustmentPaise,
    paymentAdjustmentLabel: o.paymentAdjustmentLabel,
    taxPaise: o.taxPaise,
    gst: isGst(o.taxBreakdown) ? o.taxBreakdown : null,
    paymentMethod: o.paymentMethod,
    balanceDuePaise: o.checkoutPaidAt ? balanceOwed(o) : 0,
    parcels: await orderParcelsView(ctx.tx, o.id),
    email: o.email,
    phone: o.phone,
    address: addr
      ? {
          name: addr.name,
          line1: addr.line1,
          line2: addr.line2,
          city: addr.city,
          stateCode: addr.stateCode,
          pincode: addr.pincode,
          phone: addr.phone,
        }
      : null,
    lines: lines.map((l) => ({
      id: l.id,
      variantId: l.variantId,
      productHandle: l.productStatus === 'active' ? l.productHandle : null,
      title: l.title ?? '',
      variantTitle: l.variantTitle,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      linePaise: l.unitPricePaise * l.quantity,
      imageUrl: l.variantImage ?? images.find((i) => i.productId === l.productId)?.url ?? null,
      purchasable: l.productStatus === 'active' && l.archivedAt === null,
    })),
    tracking: ship
      ? {
          waybill: ship.waybill,
          provider: ship.provider,
          trackingUrl: ship.trackingUrl ?? tracking?.trackingUrl ?? null,
          // Rows stored before 28 Nov can hold RapidShyp's raw "30-11-2026"; only a real day goes out.
          expectedDate: calendarDayOf(tracking?.expectedDate),
          events: [...(tracking?.events ?? [])].reverse(),
        }
      : null,
  }
}

/** Variant ids and quantities to put back in the cart for "Buy again". */
export async function reorderLines(
  ctx: StoreContext,
  customerId: string,
  number: number,
): Promise<{ variantId: string; quantity: number }[]> {
  const detail = await getCustomerOrder(ctx, customerId, number)
  if (!detail) return []
  const live = await ctx.tx
    .select({ id: variant.id })
    .from(variant)
    .where(
      and(
        inArray(
          variant.id,
          detail.lines.map((l) => l.variantId),
        ),
        isNull(variant.archivedAt),
      ),
    )
  return detail.lines
    .filter((l) => l.purchasable && live.some((v) => v.id === l.variantId))
    .map((l) => ({ variantId: l.variantId, quantity: l.quantity }))
}
