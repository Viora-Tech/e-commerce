import { ChevronRight, type LucideIcon } from 'lucide-react-native'
import { Text } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE, TABULAR } from '@/lib/theme'
import IconTile from './icon-tile'
import PressScale from './press-scale'

type MenuRowProps = {
  icon: LucideIcon
  label: string
  /** Quiet words on the right (Store: "2,140"). */
  meta?: string
  onPress?: () => void
}

/** A row with an icon tile, words and a chevron (Figma V2 Store list). */
export default function MenuRow({ icon, label, meta, onPress }: MenuRowProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-center gap-3 rounded-tile px-3 py-2.5 active:bg-chip"
    >
      <IconTile icon={icon} />
      <Text numberOfLines={1} className="min-w-0 flex-1 font-body-medium text-row text-ink">
        {label}
      </Text>
      {meta ? (
        <Text style={TABULAR} className="font-body text-note text-muted">
          {meta}
        </Text>
      ) : null}
      <ChevronRight size={18} color={colors.faint} strokeWidth={ICON_STROKE} />
    </PressScale>
  )
}
