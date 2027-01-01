'use client'

import { ShoppingBag } from '@commerce/ui/icons'
import type { ReactNode } from 'react'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import StatusLabel from '@/components/status/status-label'
import { orderDetailContent } from '@/data/order-detail'
import { orderHoldContent } from '@/data/order-hold'
import { ordersContent } from '@/data/orders'
import { salesChannelsContent } from '@/data/sales-channels'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { orderChannel } from '@/lib/order-channel'
import { shownPaymentStatus } from '@/lib/order-next-move'
import { routes } from '@/lib/routes'
import {
  importedGatewayLabel,
  methodLabel,
  type OrderDetail,
  paidMethod,
  sentFree,
} from './order-detail-types'

type Neighbours = Awaited<ReturnType<typeof api.orders.neighbours>>

type OrderHeaderProps = {
  order: OrderDetail
  /** The header actions, given the previous and next orders once they load. */
  actions: (neighbours: Neighbours | null) => ReactNode
  /** It replaces another order: a free one says so instead of a payment method. */
  isReplacement?: boolean | undefined
  /** Where Back goes; the orders list unless the order was opened from somewhere else. */
  back?: { label: string; href: string } | undefined
}

/**
 * The order page header (Figma "Orders / Order detail"): a back link, the order glyph, "Order #n"
 * with its status chips, a plain-words line under it, and Print and the ⋯ menu on the right.
 */
export default function OrderHeader({ order, actions, back, isReplacement }: OrderHeaderProps) {
  // Hooks
  const salesChannelsCopy = useCopy(salesChannelsContent)
  const copy = useCopy(orderDetailContent)
  const listCopy = useCopy(ordersContent)
  const holdCopy = useCopy(orderHoldContent)
  const fmt = useFormat()
  // A failed read leaves the arrows off: the page works without them.
  const { data: neighbours } = useLoad(() => api.orders.neighbours({ id: order.id }), [order.id])

  // Render logic
  // An imported order names Shopify's gateways (its own method reads 'manual'), cleaned (#13).
  const imported = order.importMeta?.paymentMethod
  const paid = paidMethod(order)
  const paidVia = imported
    ? importedGatewayLabel(imported, copy)
    : paid
      ? methodLabel(paid, copy)
      : isReplacement && sentFree(order)
        ? copy.freeReplacement
        : null
  const soldThrough = orderChannel(order.attribution)
  // Markets: what a shopper paying in another currency paid, as they paid it.
  const foreignPaid = order.payments.find(
    (p) => p.received !== null && p.amountMinor !== null && p.currency !== 'INR',
  )
  /* Open is the everyday state; only a closed order earns its own lifecycle chip. */
  const closed = order.status !== 'open'
  /* Figma: a paid order nobody has shipped yet reads "To ship" (blue), as in the list. */
  const toShip =
    !closed && order.fulfillmentStatus === 'unfulfilled' && order.paymentStatus === 'paid'

  return (
    <div className="print:hidden">
      <PageHeader
        title={copy.title(order.number)}
        size="sm"
        back={back ?? { label: copy.back, href: routes.orders.list() }}
        lead={{ kind: 'tile', node: <ShoppingBag /> }}
        badges={
          <>
            {closed ? <StatusLabel kind="order" value={order.status} variant="soft" /> : null}
            <StatusLabel kind="orderPayment" value={shownPaymentStatus(order)} variant="soft" />
            {/* "Unfulfilled" on a cancelled order is noise: nothing will be shipped (audit #22). */}
            {toShip ? (
              <StatusChip tone="info">{listCopy.toShip}</StatusChip>
            ) : order.status === 'cancelled' && order.fulfillmentStatus === 'unfulfilled' ? null : (
              <StatusLabel kind="fulfilment" value={order.fulfillmentStatus} variant="soft" />
            )}
            {order.hold ? <StatusChip tone="attention">{holdCopy.chip}</StatusChip> : null}
            {order.isTest ? (
              <span title={listCopy.testChipHint}>
                <StatusChip tone="attention">{listCopy.testChip}</StatusChip>
              </span>
            ) : null}
            {order.marketName ? (
              <StatusChip tone="neutral" variant="outline">
                {copy.payment.foreign.market(order.marketName)}
              </StatusChip>
            ) : null}
            {soldThrough ? (
              <StatusChip tone="neutral" variant="outline">
                {salesChannelsCopy.orderCard.via(soldThrough.name)}
              </StatusChip>
            ) : null}
          </>
        }
        summary={
          <>
            {copy.placed(fmt.dateTime(order.placedAt), fmt.ago(order.placedAt))}
            {paidVia ? (
              <>
                {' · '}
                {copy.paidVia}: {paidVia}
              </>
            ) : null}
            {foreignPaid?.amountMinor != null ? (
              <>
                {' · '}
                {copy.payment.foreign.paid(
                  fmt.moneyIn(foreignPaid.amountMinor, foreignPaid.currency),
                )}
              </>
            ) : null}
          </>
        }
        actions={actions(neighbours)}
      />
    </div>
  )
}
