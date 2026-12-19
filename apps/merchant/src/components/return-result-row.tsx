import { useRouter } from 'expo-router'
import { Undo2 } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { searchHi } from '@/data/hi/search'
import { searchCopy } from '@/data/search'
import { fill, useCopy } from '@/lib/copy'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import type { Tone } from '@/lib/order-status'
import type { ReturnListItem } from '@/lib/people-types'
import IconTile from './icon-tile'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type ReturnResultRowProps = { item: ReturnListItem }

const TONE: Record<ReturnListItem['status'], Tone> = {
  requested: 'warn',
  approved: 'info',
  rejected: 'idle',
  in_transit: 'info',
  received: 'warn',
  resolved: 'ok',
  cancelled: 'idle',
}

/** A return in the search results (Figma V2): its number, whose it is and how far it is. */
export default function ReturnResultRow({ item }: ReturnResultRowProps) {
  // Hooks
  const copy = useCopy(searchCopy, searchHi)
  const router = useRouter()

  // Event handlers
  const handlePress = () => router.push({ pathname: '/order/[id]', params: { id: item.orderId } })

  // Render logic
  const who = item.customerName ?? item.email
  const sub = [fill(copy.returnOf, { n: item.orderNumber }), who].filter(Boolean).join(' · ')

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={handlePress}
      className="flex-row items-center gap-3 rounded-field p-3 active:bg-chip"
    >
      <IconTile icon={Undo2} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={1} className="font-body-semibold text-row tracking-name text-ink">
          {item.label}
        </Text>
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {sub}
        </Text>
      </View>
      <StatusChip tone={TONE[item.status]} label={copy.returnStatus[item.status]} />
    </PressScale>
  )
}
