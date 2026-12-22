import { useRouter } from 'expo-router'
import { Package } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useCopy } from '@/lib/copy'
import { clock, daysAgo, money, shortDate } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { rowChips } from '@/lib/order-status'
import type { CustomerOrder } from '@/lib/people-types'
import { TABULAR } from '@/lib/theme'
import IconTile from './icon-tile'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type CustomerOrderRowProps = { order: CustomerOrder }

/** One of this customer's orders (Figma V2): its number, total, day and status chips. */
export default function CustomerOrderRow({ order }: CustomerOrderRowProps) {
  // Hooks
  const copy = useCopy(ordersCopy, ordersHi)
  const router = useRouter()

  // Event handlers
  const handlePress = () => router.push({ pathname: '/order/[id]', params: { id: order.id } })

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={handlePress}
      className="flex-row gap-3 rounded-field p-3 active:bg-chip"
    >
      <IconTile icon={Package} />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-baseline gap-3">
          <Text
            numberOfLines={1}
            className="min-w-0 flex-1 font-body-semibold text-row tracking-name text-ink"
          >
            {`#${order.number}`}
          </Text>
          <Text style={TABULAR} className="font-body-semibold text-row tracking-name text-ink">
            {money(order.totalPaise)}
          </Text>
        </View>
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {daysAgo(order.placedAt) === 0 ? clock(order.placedAt) : shortDate(order.placedAt)}
        </Text>
        <View className="flex-row flex-wrap gap-1.5 pt-1">
          {rowChips(order).map((chip) => (
            <StatusChip key={chip.key} tone={chip.tone} label={copy.status[chip.key]} />
          ))}
        </View>
      </View>
    </PressScale>
  )
}
