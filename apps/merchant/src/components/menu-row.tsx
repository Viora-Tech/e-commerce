import { ChevronRight, type LucideIcon } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { colors, ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'

type MenuRowProps = {
  icon: LucideIcon
  /** Big number before the label (Home: "6 to ship"); leave out for a plain row. */
  count?: string
  label: string
  /** Quiet figure on the right (Store: "2,140"). */
  meta?: string
  onPress?: () => void
}

/** A row with an icon tile, words and a chevron (Figma P1 to-dos, P6 Store list). */
export default function MenuRow({ icon: Icon, count, label, meta, onPress }: MenuRowProps) {
  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-center gap-3.5 rounded-tile p-3 active:bg-chip"
    >
      <View className="size-10 items-center justify-center rounded-icon bg-canvas">
        <Icon size={19} color={colors.ink} strokeWidth={ICON_STROKE} />
      </View>
      <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">
        {count ? <Text className="font-body-semibold text-count text-ink">{count}</Text> : null}
        <Text
          numberOfLines={1}
          className={`flex-shrink ${count ? 'font-body text-row text-muted' : 'font-body-medium text-row text-ink'}`}
        >
          {label}
        </Text>
      </View>
      {meta ? <Text className="font-body text-note text-faint">{meta}</Text> : null}
      <ChevronRight size={16} color={colors.faint} strokeWidth={ICON_STROKE} />
    </PressScale>
  )
}
