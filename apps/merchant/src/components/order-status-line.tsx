import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { fill, useCopy } from '@/lib/copy'
import { clock, daysAgo, shortDate } from '@/lib/format'
import { fulfilmentChip, paymentChip } from '@/lib/order-status'
import type { OrderDetail } from '@/lib/types'
import StatusDot from './status-dot'

type OrderStatusLineProps = { order: OrderDetail }

/** Under the order number (Figma P3): money status, parcel status and when it was placed. */
export default function OrderStatusLine({ order }: OrderStatusLineProps) {
  // Hooks
  const copy = useCopy(ordersCopy, ordersHi)

  // Render logic
  const pay = paymentChip(order)
  const parcel = fulfilmentChip(order)
  const placed =
    daysAgo(order.placedAt) === 0
      ? fill(copy.detail.todayAt, { time: clock(order.placedAt) })
      : `${shortDate(order.placedAt)}, ${clock(order.placedAt)}`

  return (
    <View className="flex-row flex-wrap items-center gap-x-2.5 gap-y-1 pl-1.5">
      <StatusDot tone={pay.tone} label={copy.status[pay.key]} />
      {order.status === 'cancelled' ? null : (
        <StatusDot tone={parcel.tone} label={copy.status[parcel.key]} />
      )}
      <Text className="font-body text-small text-faint">{placed}</Text>
    </View>
  )
}
