'use client'

import { ADMIN_APPS } from '@/apps/registry'
import ConversionCard from './conversion-card'
import CourierOrdersCard from './courier-orders-card'
import CourierPickCard from './courier-pick-card'
import CustomerCard from './customer-card'
import DeliveryRouteCard from './delivery-route-card'
import type { OrderDetail } from './order-detail-types'
import OrderNotesCard from './order-notes-card'
import ProfitCard from './profit-card'
import ReplacementCard from './replacement-card'
import ShippingAddressCard from './shipping-address-card'
import TagsCard from './tags-card'
import type { useOrderReplacement } from './use-order-replacement'

type OrderSideColumnProps = {
  order: OrderDetail
  /** Installed apps that add a card to the order page, by plugin id. */
  appCards: string[]
  /** An imported order: no profit card. */
  readOnly: boolean
  /** Its link to the order it replaces, or was replaced by: one card on both. */
  replacement: ReturnType<typeof useOrderReplacement>
  /** Orders: edit, and not imported: a failed courier order can be retried. */
  canRetry: boolean
  /** Analytics: read: the delivery route shows the shipping margin. */
  showMargin: boolean
  onChanged: () => void
}

/** The GST invoices app's card, drawn high in the side column and linked from "More actions". */
export const INVOICES_APP = 'gst-invoices'
export const INVOICES_ANCHOR = 'order-invoices'

function appCard(id: string, orderId: string) {
  const Card = ADMIN_APPS[id]?.OrderCard
  return Card ? <Card key={id} orderId={orderId} /> : null
}

/** The COD & RTO app: its risk level shows as the Conversion card's Fraud risk. */
const COD_RTO_APP = 'cod-rto'

/**
 * The order page's side column, separate cards as before (owner, 29 Nov 2026): notes, customer,
 * shipping address, conversion, delivery option, profit, invoices, couriers, apps, tags (Figma
 * "Order page · Right column review").
 */
export default function OrderSideColumn({
  order,
  appCards,
  readOnly,
  replacement,
  canRetry,
  showMargin,
  onChanged,
}: OrderSideColumnProps) {
  // Render logic
  return (
    <>
      <OrderNotesCard orderId={order.id} note={order.customerNote} onChanged={onChanged} />
      <CustomerCard order={order} />
      <ShippingAddressCard order={order} />
      <ConversionCard
        orderId={order.id}
        attribution={order.attribution}
        codRto={appCards.includes(COD_RTO_APP)}
        hasVisitor={Boolean(order.visitorId)}
      />
      <DeliveryRouteCard order={order} showMargin={showMargin} />
      <CourierPickCard order={order} />
      {replacement.view ? (
        <ReplacementCard orderId={order.id} view={replacement.view} actions={replacement.actions} />
      ) : null}
      {readOnly ? null : (
        <ProfitCard
          /* Linking, changing the credit or unlinking changes this order's own profit too. */
          key={`${replacement.view?.link.source}:${replacement.view?.link.supplierCreditPaise}`}
          orderId={order.id}
          shipment={
            order.shipment
              ? {
                  id: order.shipment.id,
                  courierChargePaise: order.shipment.courierChargePaise,
                }
              : null
          }
        />
      )}
      {/* Invoices sit under Profit, where staff look for them (issue 920). */}
      {appCards.includes(INVOICES_APP) ? (
        <div id={INVOICES_ANCHOR} className="scroll-mt-6">
          {appCard(INVOICES_APP, order.id)}
        </div>
      ) : null}
      <CourierOrdersCard
        orderId={order.id}
        rows={order.courierOrders}
        canRetry={canRetry}
        onChanged={onChanged}
      />
      {appCards.filter((id) => id !== INVOICES_APP).map((id) => appCard(id, order.id))}
      <TagsCard orderId={order.id} tags={order.tags} onChanged={onChanged} />
    </>
  )
}
