import { ChevronRight, type LucideIcon } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import IconTile from './icon-tile'
import PressScale from './press-scale'

type WaitingRowProps = {
  icon: LucideIcon
  title: string
  body: string
  /** Something went wrong: the icon is red. */
  bad?: boolean
  onPress: () => void
}

/** An icon, two lines and a chevron (Figma V3 "Waiting for you", "units due"). */
export default function WaitingRow({ icon, title, body, bad = false, onPress }: WaitingRowProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${body}`}
      onPress={onPress}
      className="min-h-[3.625rem] flex-row items-center gap-3 rounded-field px-2.5 py-2 active:bg-chip"
    >
      <IconTile icon={icon} tone={bad ? 'bad' : 'quiet'} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={1} className="font-body-medium text-row tracking-name text-ink">
          {title}
        </Text>
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {body}
        </Text>
      </View>
      <ChevronRight size={18} color={colors.faint} strokeWidth={ICON_STROKE} />
    </PressScale>
  )
}
