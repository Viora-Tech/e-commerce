import { ArrowUpRight, type LucideIcon } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { count } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { cardShadow, ICON_STROKE } from '@/lib/theme'
import AnimatedNumber from './animated-number'
import IconTile from './icon-tile'
import PressScale from './press-scale'

type TodoTileProps = {
  icon: LucideIcon
  value: number
  label: string
  /** Left out when the list behind it is not in the app yet: no arrow, not pressable. */
  onPress?: () => void
}

/** As tall as the tallest tile beside it. */
const GROW = { flexGrow: 1 } as const

/** One of Home's three counts (Figma V2): icon, number, what it counts. */
export default function TodoTile({ icon, value, label, onPress }: TodoTileProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      boxStyle={GROW}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${count(value)} ${label}`}
      disabled={!onPress}
      onPress={onPress}
      style={cardShadow(colors)}
      className="min-h-[9.25rem] grow justify-between gap-3 rounded-card bg-surface p-3.5 active:opacity-90"
    >
      <View className="flex-row items-start justify-between">
        <IconTile icon={icon} size="small" />
        {onPress ? <ArrowUpRight size={16} color={colors.muted} strokeWidth={ICON_STROKE} /> : null}
      </View>
      <View className="gap-0.5">
        <AnimatedNumber
          value={value}
          format={count}
          numberOfLines={1}
          adjustsFontSizeToFit
          className="font-body-semibold text-figure tracking-title text-ink"
        />
        {/* Room for two lines in every tile, so the three numbers stand on one line. */}
        <Text numberOfLines={2} className="min-h-[2.125rem] font-body-medium text-small text-muted">
          {label}
        </Text>
      </View>
    </PressScale>
  )
}
