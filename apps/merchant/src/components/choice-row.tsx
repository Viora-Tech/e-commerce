import { ChevronRight, type LucideIcon } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import IconTile from './icon-tile'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type ChoiceRowProps = {
  icon: LucideIcon
  label: string
  body: string
  /** A grey row, for choices that stand in one card. */
  grey?: boolean
  /** A green chip on the likely one. */
  likely?: string
  /** Not for this member; `body` says why. */
  disabled?: boolean
  onPress: () => void
}

/** One choice that opens the next step (Figma "What is it?"). */
export default function ChoiceRow({
  icon,
  label,
  body,
  grey = false,
  likely,
  disabled = false,
  onPress,
}: ChoiceRowProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      haptic
      accessibilityRole="button"
      accessibilityLabel={[label, body, likely].filter(Boolean).join('. ')}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`flex-row items-center gap-3 rounded-field py-3 pl-3 pr-2.5 active:bg-chip ${grey ? 'bg-chip' : ''}`}
    >
      <IconTile icon={icon} tone={grey ? 'plain' : 'quiet'} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className={`font-body-semibold text-row ${disabled ? 'text-muted' : 'text-ink'}`}>
          {label}
        </Text>
        <Text className="font-body text-note text-muted">{body}</Text>
        {likely ? (
          <View className="flex-row pt-1">
            <StatusChip tone="ok" label={likely} />
          </View>
        ) : null}
      </View>
      {disabled ? null : <ChevronRight size={18} color={colors.muted} strokeWidth={ICON_STROKE} />}
    </PressScale>
  )
}
