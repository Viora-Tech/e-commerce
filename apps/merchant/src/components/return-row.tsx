import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import type { ReturnListItem } from '@/lib/return-types'
import { RETURN_TONE, reasonWords } from '@/lib/return-words'
import { TABULAR } from '@/lib/theme'
import AvatarInitial from './avatar-initial'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type ReturnRowProps = { item: ReturnListItem }

/** One return in the list (Figma V2): who, what it is worth, why, and how far it is. */
export default function ReturnRow({ item }: ReturnRowProps) {
  // Hooks
  const copy = useCopy(returnsCopy, returnsHi)
  const router = useRouter()

  // Event handlers
  const handlePress = () => router.push({ pathname: '/return/[id]', params: { id: item.id } })

  // Render logic
  const name = item.customerName ?? item.email ?? copy.guest
  const sub = [item.label, fill(copy.orderNo, { n: item.orderNumber }), reasonWords(item, copy)]
    .filter(Boolean)
    .join(' · ')

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={handlePress}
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
          <Text style={TABULAR} className="font-body-semibold text-row tracking-name text-ink">
            {money(item.valuePaise)}
          </Text>
        </View>
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {sub}
        </Text>
        <View className="flex-row flex-wrap gap-1.5 pt-1">
          {item.waitingFor ? (
            <StatusChip tone="warn" label={copy.waitingFor[item.waitingFor]} />
          ) : (
            <StatusChip tone={RETURN_TONE[item.status]} label={copy.status[item.status]} />
          )}
          {item.kind === 'return' ? null : (
            <StatusChip tone="idle" dot={false} label={copy.kind[item.kind]} />
          )}
        </View>
      </View>
    </PressScale>
  )
}
