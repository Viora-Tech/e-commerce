import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useCopy } from '@/lib/copy'
import { clock, money, shortDate } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { rowChip } from '@/lib/order-status'
import type { OrderListItem } from '@/lib/types'
import FreshFlash from './fresh-flash'
import OrderThumb from './order-thumb'
import PressScale from './press-scale'
import StatusDot from './status-dot'

type OrderRowProps = {
  order: OrderListItem
  /** Today's rows show the time; older groups the date. */
  showTime: boolean
  /** Just arrived at the top of the list: glows once. */
  fresh?: boolean
}

/** One order in the list (Figma P2): picture, customer, number, status word, total and time. */
export default function OrderRow({ order, showTime, fresh = false }: OrderRowProps) {
  // Hooks
  const copy = useCopy(ordersCopy, ordersHi)
  const router = useRouter()

  // Event handlers
  const handlePress = () => router.push({ pathname: '/order/[id]', params: { id: order.id } })

  // Render logic
  const chip = rowChip(order)
  const name = order.customerName ?? order.email ?? copy.guest
  const when = showTime ? clock(order.placedAt) : shortDate(order.placedAt)

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={handlePress}
      className="flex-row items-center gap-3.5 rounded-tile p-3 active:bg-chip"
    >
      {fresh ? <FreshFlash /> : null}
      <OrderThumb uri={order.firstLineImage} />
      <View className="min-w-0 flex-1 gap-1">
        <Text numberOfLines={1} className="font-body-medium text-row text-ink">
          {name}
        </Text>
        <View className="flex-row items-center gap-2">
          <Text className="font-body text-small text-muted">#{order.number}</Text>
          <StatusDot tone={chip.tone} label={copy.status[chip.key]} />
          {order.isTest ? (
            <Text className="font-body-medium text-small text-faint">{copy.status.test}</Text>
          ) : null}
        </View>
      </View>
      <View className="items-end gap-1">
        <Text className="font-body-semibold text-row text-ink">{money(order.totalPaise)}</Text>
        <Text className="font-body text-tiny text-faint">{when}</Text>
      </View>
    </PressScale>
  )
}
