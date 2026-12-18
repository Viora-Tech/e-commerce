import { Fragment } from 'react'
import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import type { OrderDetail } from '@/lib/types'
import Divider from './divider'
import MoneyLine from './money-line'
import OrderThumb from './order-thumb'
import TrayCard from './tray-card'

type OrderItemsCardProps = { order: OrderDetail }

/** The lines and the money (Figma P3 first card): items, subtotal, shipping, total. */
export default function OrderItemsCard({ order }: OrderItemsCardProps) {
  // Hooks
  const { detail: copy } = useCopy(ordersCopy, ordersHi)

  // Render logic
  const shippingLabel = order.shippingRateName ?? copy.shipping
  const shipping = order.shippingPaise > 0 ? money(order.shippingPaise) : copy.free
  const due = order.balance.balancePaise

  return (
    <TrayCard gapClass="gap-3.5">
      {order.lines.map((line, i) => (
        <Fragment key={line.id}>
          {i > 0 ? <Divider /> : null}
          <View className="flex-row items-center gap-3.5">
            <OrderThumb uri={line.imageUrl} size={64} />
            <View className="min-w-0 flex-1 gap-1">
              <Text numberOfLines={2} className="font-body-medium text-lead text-ink">
                {line.title}
              </Text>
              <Text numberOfLines={1} className="font-body text-note text-muted">
                {[line.variantTitle, fill(copy.qty, { n: line.quantity })]
                  .filter(Boolean)
                  .join('  ·  ')}
              </Text>
            </View>
            <Text className="font-body-semibold text-lead text-ink">
              {money(line.unitPricePaise * line.quantity)}
            </Text>
          </View>
        </Fragment>
      ))}
      <Divider />
      <MoneyLine label={copy.subtotal} value={money(order.subtotalPaise)} />
      {order.discountPaise > 0 ? (
        <MoneyLine
          label={order.discountCode ? `${copy.discount} (${order.discountCode})` : copy.discount}
          value={`-${money(order.discountPaise)}`}
        />
      ) : null}
      <MoneyLine label={shippingLabel} value={shipping} />
      <MoneyLine label={copy.total} value={money(order.totalPaise)} strong />
      {due > 0 && order.status !== 'cancelled' ? (
        <MoneyLine label={copy.balanceDue} value={money(due)} />
      ) : null}
    </TrayCard>
  )
}
