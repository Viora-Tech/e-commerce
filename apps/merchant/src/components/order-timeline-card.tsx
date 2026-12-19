import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useCopy } from '@/lib/copy'
import { clock, shortDate } from '@/lib/format'
import { serverDate } from '@/lib/server-date'
import type { OrderDetail } from '@/lib/types'
import Eyebrow from './eyebrow'
import TrayCard from './tray-card'

type OrderTimelineCardProps = { order: OrderDetail }

type Entry = { key: string; at: Date | string; title: string; body?: string }

/** "14 Dec, 2:14 pm". */
function when(at: Date | string): string {
  return `${shortDate(at)}, ${clock(at)}`
}

/** What happened to the order, oldest first: placed, paid, packed, booked, delivered, notes. */
export default function OrderTimelineCard({ order }: OrderTimelineCardProps) {
  // Hooks
  const { detail: copy } = useCopy(ordersCopy, ordersHi)

  // Render logic
  const entries: Entry[] = [
    { key: 'placed', at: order.placedAt, title: copy.placed },
    ...(order.checkoutPaidAt
      ? [{ key: 'paid', at: order.checkoutPaidAt, title: copy.paidEvent }]
      : []),
    ...(order.fulfilledAt ? [{ key: 'packed', at: order.fulfilledAt, title: copy.packed }] : []),
    ...(order.shipment
      ? [{ key: 'booked', at: order.shipment.createdAt, title: copy.booked }]
      : []),
    ...(order.deliveredAt
      ? [{ key: 'delivered', at: order.deliveredAt, title: copy.deliveredEvent }]
      : []),
    ...order.notes.map((n) => ({
      key: n.id,
      at: n.createdAt,
      title: n.author ? `${copy.note} · ${n.author}` : copy.note,
      body: n.body,
    })),
  ].sort((a, b) => serverDate(a.at).getTime() - serverDate(b.at).getTime())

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
              className={`size-2 rounded-full ${i === entries.length - 1 ? 'bg-graph' : 'bg-faint'}`}
            />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-baseline justify-between gap-3">
              <Text
                numberOfLines={1}
                className="min-w-0 flex-1 font-body-medium text-body text-ink"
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
