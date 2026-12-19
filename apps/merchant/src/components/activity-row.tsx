import { ChevronRight, type LucideIcon } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import IconTile from './icon-tile'
import PressScale from './press-scale'

type ActivityRowProps = {
  icon: LucideIcon
  title: string
  body?: string
  /** Quiet words on the right: the time, or where it is done. */
  meta?: string
  /** The amount, above the time. */
  value?: string
  /** Left out when the app has no page for it. */
  onPress?: () => void
}

/** One notification: what happened or what waits, and the way to it when the app has a page. */
export default function ActivityRow({ icon, title, body, meta, value, onPress }: ActivityRowProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      className="flex-row items-center gap-3 rounded-field p-3 active:bg-chip"
    >
      <IconTile icon={icon} tone="quiet" />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={2} className="font-body-medium text-row text-ink">
          {title}
        </Text>
        {body ? <Text className="font-body text-small text-muted">{body}</Text> : null}
      </View>
      {value || meta ? (
        <View className="items-end gap-0.5">
          {value ? <Text className="font-body-semibold text-body text-ink">{value}</Text> : null}
          {meta ? <Text className="font-body text-small text-muted">{meta}</Text> : null}
        </View>
      ) : null}
      {onPress ? <ChevronRight size={18} color={colors.faint} strokeWidth={ICON_STROKE} /> : null}
    </PressScale>
  )
}
