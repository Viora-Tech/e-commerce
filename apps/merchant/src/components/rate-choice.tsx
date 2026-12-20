import { Check } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'

type RateChoiceProps = {
  label: string
  body?: string | undefined
  price?: string
  on: boolean
  onPress: () => void
}

/** One delivery rate to pick, with its days and price. */
export default function RateChoice({ label, body, price, on, onPress }: RateChoiceProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      className={`min-h-[3.5rem] flex-row items-center gap-3 rounded-tile px-3 py-2.5 ${on ? 'bg-chip' : ''}`}
    >
      <View
        className={`size-6 items-center justify-center rounded-full ${on ? 'bg-strong' : 'border-2 border-line'}`}
      >
        {on ? <Check size={14} color={colors['on-strong']} strokeWidth={ICON_STROKE} /> : null}
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-body-medium text-row text-ink">{label}</Text>
        {body ? <Text className="font-body text-note text-muted">{body}</Text> : null}
      </View>
      {price ? <Text className="font-body-semibold text-row text-ink">{price}</Text> : null}
    </PressScale>
  )
}
