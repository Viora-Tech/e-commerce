import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { fill, useCopy } from '@/lib/copy'
import { clock, money, shortDate } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { rowChips } from '@/lib/order-status'
import { TABULAR } from '@/lib/theme'
import type { OrderListItem } from '@/lib/types'
import AvatarInitial from './avatar-initial'
import FreshFlash from './fresh-flash'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type OrderRowProps = {
  order: OrderListItem
  /** Today's rows show the time; older groups the date. */
  showTime: boolean
  /** COD the customer has not said yes to. */
  toConfirm?: boolean
  /** Just arrived at the top of the list: glows once. */
  fresh?: boolean
}

/** One order in the list (Figma V2): customer, total, number, time, items and its status chips. */
export default function OrderRow({
  order,
  showTime,
  toConfirm = false,
  fresh = false,
}: OrderRowProps) {
  // Hooks
  const copy = useCopy(ordersCopy, ordersHi)
  const router = useRouter()

  // Event handlers
  const handlePress = () => router.push({ pathname: '/order/[id]', params: { id: order.id } })

  // Render logic
  const name = order.customerName ?? order.email ?? copy.guest
  const when = showTime ? clock(order.placedAt) : shortDate(order.placedAt)
  const items = order.itemCount === 1 ? copy.itemOne : fill(copy.items, { n: order.itemCount })

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={handlePress}
      className="flex-row gap-3 rounded-field p-3 active:bg-chip"
    >
      {fresh ? <FreshFlash /> : null}
      <AvatarInitial name={name} />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-baseline gap-3">
          <Text
            numberOfLines={1}
            className="min-w-0 flex-1 font-body-semibold text-row tracking-name text-ink"
          >
            {name}
          </Text>
          <Text style={TABULAR} className="font-body-semibold text-row tracking-name text-ink">
            {money(order.totalPaise)}
          </Text>
        </View>
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {[`#${order.number}`, when, items].join(' · ')}
        </Text>
        <View className="flex-row flex-wrap gap-1.5 pt-1">
          {rowChips({ ...order, toConfirm }).map((chip) => (
            <StatusChip key={chip.key} tone={chip.tone} label={copy.status[chip.key]} />
          ))}
        </View>
      </View>
    </PressScale>
  )
}
