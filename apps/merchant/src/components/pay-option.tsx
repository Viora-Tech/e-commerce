import { Check, type LucideIcon } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import IconTile from './icon-tile'
import PressScale from './press-scale'

type PayOptionProps = {
  icon: LucideIcon
  label: string
  body: string
  on: boolean
  /** The picked one in the accent colour (Figma "Is it new stock?"). */
  accent?: boolean
  disabled?: boolean
  onPress: () => void
}

/** One of a few answers (Figma V2 Take payment): the picked one has an outline and a tick. */
export default function PayOption({
  icon,
  label,
  body,
  on,
  accent = false,
  disabled = false,
  onPress,
}: PayOptionProps) {
  // Hooks
  const { colors } = useTheme()

  // Render logic
  const edge = accent ? 'border-accent' : 'border-ink'
  const tick = accent ? 'bg-accent' : 'bg-strong'

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      haptic
      accessibilityRole="radio"
      accessibilityState={{ selected: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`flex-row items-center gap-3 rounded-field border-[0.09375rem] p-2.5 ${on ? `${edge} bg-chip` : 'border-transparent'} ${disabled ? 'opacity-50' : ''}`}
    >
      <IconTile icon={icon} tone={on ? (accent ? 'accent' : 'raised') : 'quiet'} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-body-medium text-row text-ink">{label}</Text>
        <Text className="font-body text-note text-muted">{body}</Text>
      </View>
      <View
        className={`size-6 items-center justify-center rounded-full ${on ? tick : `border-2 ${accent ? 'border-faint' : 'border-line'}`}`}
      >
        {on ? (
          <Check
            size={14}
            color={colors[accent ? 'on-accent' : 'on-strong']}
            strokeWidth={ICON_STROKE}
          />
        ) : null}
      </View>
    </PressScale>
  )
}
