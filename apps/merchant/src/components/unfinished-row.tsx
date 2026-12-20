import { Text, View } from 'react-native'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import type { Tone } from '@/lib/order-status'
import AvatarInitial from './avatar-initial'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type UnfinishedRowProps = {
  name: string
  amount: string
  /** "Dareu Cool 68 HE +1 · 25 min ago". */
  sub: string
  chip: { tone: Tone; label: string }
  /** Where they came from, when it was recorded. */
  source: string | null
  onPress: () => void
}

/** One basket, unpaid checkout or draft in the Unfinished list (Figma V2), like an order's row. */
export default function UnfinishedRow({
  name,
  amount,
  sub,
  chip,
  source,
  onPress,
}: UnfinishedRowProps) {
  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row gap-3 rounded-field p-3 active:bg-chip"
    >
      <AvatarInitial name={name} />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-baseline gap-3">
          <Text
            numberOfLines={1}
            className="min-w-0 flex-1 font-body-semibold text-row tracking-name text-ink"
          >
            {name}
          </Text>
          <Text className="font-body-semibold text-row tracking-name text-ink">{amount}</Text>
        </View>
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {sub}
        </Text>
        <View className="flex-row flex-wrap gap-1.5 pt-1">
          <StatusChip tone={chip.tone} label={chip.label} />
          {source ? <StatusChip tone="idle" label={source} /> : null}
        </View>
      </View>
    </PressScale>
  )
}
