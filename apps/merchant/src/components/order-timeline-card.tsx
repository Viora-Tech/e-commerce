import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useCopy } from '@/lib/copy'
import { clock, shortDate } from '@/lib/format'
import { orderEvents } from '@/lib/order-events'
import type { OrderDetail } from '@/lib/types'
import Eyebrow from './eyebrow'
import TrayCard from './tray-card'

type OrderTimelineCardProps = { order: OrderDetail }

/** "14 Dec, 2:14 pm". */
function when(at: Date | string): string {
  return `${shortDate(at)}, ${clock(at)}`
}

/** What happened to the order, oldest first: placed, paid, messages, booked, delivered, notes. */
export default function OrderTimelineCard({ order }: OrderTimelineCardProps) {
  // Hooks
  const { detail: copy } = useCopy(ordersCopy, ordersHi)

  // Render logic
  const entries = orderEvents(order, copy)

  return (
    <TrayCard gapClass="gap-3">
      <Eyebrow>{copy.timeline}</Eyebrow>
      {order.customerNote ? (
        <View className="gap-1 rounded-tile bg-chip p-3">
          <Eyebrow>{copy.customerNote}</Eyebrow>
          <Text className="font-body text-body text-ink">{order.customerNote}</Text>
        </View>
      ) : null}
      {entries.map((e, i) => (
        <View key={e.key} className="flex-row gap-3">
          <View className="items-center pt-1.5">
            <View
              className={`size-2 rounded-full ${e.bad ? 'bg-dot-bad' : i === entries.length - 1 ? 'bg-graph' : 'bg-dot-ok'}`}
            />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-baseline justify-between gap-3">
              <Text
                numberOfLines={2}
                className={`min-w-0 flex-1 font-body-medium text-body ${e.bad ? 'text-bad' : 'text-ink'}`}
              >
                {e.title}
              </Text>
              <Text className="font-body text-small text-muted">{when(e.at)}</Text>
            </View>
            {e.body ? <Text className="font-body text-note text-muted">{e.body}</Text> : null}
          </View>
        </View>
      ))}
    </TrayCard>
  )
}
