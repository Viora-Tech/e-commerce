'use client'

import { ADMIN_APPS } from '@/apps/registry'
import CourierOrdersCard from './courier-orders-card'
import CustomerCard from './customer-card'
import DeliveryRouteCard from './delivery-route-card'
import type { OrderDetail } from './order-detail-types'
import OrderNotesCard from './order-notes-card'
import ProfitCard from './profit-card'
import SaleSourceCard from './sale-source-card'
import TagsCard from './tags-card'

type OrderSideColumnProps = {
  order: OrderDetail
  /** Installed apps that add a card to the order page, by plugin id. */
  appCards: string[]
  /** An imported order: no profit card. */
  readOnly: boolean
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

/**
 * The order page's side column (owner, 29 Nov 2026): one panel of flat sections split by
 * hairlines, in one fixed order on every order, as on Shopify: notes, customer, shipping
 * address, tags, where it came from, then invoices, couriers, route, profit and apps.
 */
export default function OrderSideColumn({
  order,
  appCards,
  readOnly,
  canRetry,
  showMargin,
  onChanged,
}: OrderSideColumnProps) {
  // Render logic
  return (
    // `data-layout="sections"` turns each DataCard into a flat section with a hairline under it;
    // the inner -mb-px tucks the last one's hairline under the panel's edge.
    <div className="overflow-hidden rounded-lg surface-card">
      <div data-layout="sections" className="-mb-px flex flex-col">
        <OrderNotesCard note={order.customerNote} />
        <CustomerCard order={order} />
        <TagsCard orderId={order.id} tags={order.tags} onChanged={onChanged} />
        <SaleSourceCard attribution={order.attribution} />
        {/* Invoices sit high in the column, where staff look for them (issue 920). */}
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
        <DeliveryRouteCard order={order} showMargin={showMargin} />
        {readOnly ? null : (
          <ProfitCard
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
        {appCards.filter((id) => id !== INVOICES_APP).map((id) => appCard(id, order.id))}
      </div>
    </div>
  )
}
