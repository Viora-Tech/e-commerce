import { useRouter } from 'expo-router'
import { ChevronRight, Package } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { inboxHi } from '@/data/hi/inbox'
import { ordersHi } from '@/data/hi/orders'
import { inboxCopy } from '@/data/inbox'
import { ordersCopy } from '@/data/orders'
import { usePickupPhotos } from '@/hooks/use-shipments'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { rowChips } from '@/lib/order-status'
import type { ChatOrder } from '@/lib/people-types'
import { ICON_STROKE } from '@/lib/theme'
import ChatReturnRow from './chat-return-row'
import IconTile from './icon-tile'
import OrderThumb from './order-thumb'
import PressScale from './press-scale'
import StatusChip from './status-chip'
import TrayCard from './tray-card'

type ChatOrderCardProps = { order: ChatOrder }

/** The customer's latest order above the chat (Figma V2); opens the order. */
export default function ChatOrderCard({ order }: ChatOrderCardProps) {
  // Hooks
  const copy = useCopy(inboxCopy, inboxHi)
  const orders = useCopy(ordersCopy, ordersHi)
  const { colors } = useTheme()
  const router = useRouter()
  const photos = usePickupPhotos([order.id])

  // Event handlers
  const handlePress = () => router.push({ pathname: '/order/[id]', params: { id: order.id } })

  // Render logic
  const photo = photos.data?.[0]?.image

  return (
    <TrayCard inset="list">
      <PressScale
        scale={CARD_PRESS_SCALE}
        accessibilityRole="button"
        onPress={handlePress}
        className="flex-row items-center gap-3 rounded-field p-2 active:bg-chip"
      >
        {photo ? <OrderThumb uri={photo} /> : <IconTile icon={Package} />}
        <View className="min-w-0 flex-1 gap-1">
          <Text numberOfLines={1} className="font-body-semibold text-body text-ink">
            {fill(copy.chat.order, { n: order.number, amount: money(order.totalPaise) })}
          </Text>
          <View className="flex-row flex-wrap gap-1.5">
            {rowChips(order).map((chip) => (
              <StatusChip key={chip.key} tone={chip.tone} label={orders.status[chip.key]} />
            ))}
          </View>
        </View>
        <ChevronRight size={18} color={colors.faint} strokeWidth={ICON_STROKE} />
      </PressScale>
      <ChatReturnRow orderId={order.id} />
    </TrayCard>
  )
}
