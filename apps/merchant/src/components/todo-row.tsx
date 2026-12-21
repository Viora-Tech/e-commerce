import { ChevronRight, type LucideIcon } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { count } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import AnimatedNumber from './animated-number'
import IconTile from './icon-tile'
import PressScale from './press-scale'

type TodoRowProps = {
  icon: LucideIcon
  value: number
  label: string
  onPress: () => void
}

/** One of Home's counts: icon, what it counts, the number and a chevron, spaced as `WaitingRow`. */
export default function TodoRow({ icon, value, label, onPress }: TodoRowProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      accessibilityLabel={`${count(value)} ${label}`}
      onPress={onPress}
      className="min-h-16 flex-row items-center gap-4 rounded-field px-3 py-2.5 active:bg-chip"
    >
      <IconTile icon={icon} />
      <Text
        numberOfLines={1}
        className="min-w-0 flex-1 font-body-medium text-row tracking-name text-ink"
      >
        {label.charAt(0).toUpperCase() + label.slice(1)}
      </Text>
      <View className="flex-row items-center gap-2">
        <AnimatedNumber
          value={value}
          format={count}
          numberOfLines={1}
          className="font-body-semibold text-page tracking-name text-ink"
        />
        <ChevronRight size={18} color={colors.faint} strokeWidth={ICON_STROKE} />
      </View>
    </PressScale>
  )
}
