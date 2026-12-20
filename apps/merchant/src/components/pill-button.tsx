import { ArrowUpRight, type LucideIcon } from 'lucide-react-native'
import { ActivityIndicator, Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import type { Palette } from '@/lib/palette'
import { ICON_STROKE, pillShadow } from '@/lib/theme'
import PressScale from './press-scale'

type PillButtonProps = {
  label: string
  /** Said by a screen reader after the label, when the word alone promises too much. */
  hint?: string
  onPress?: () => void
  /** `accent` is the main action; `strong` the dark one; `light` the quiet second choice; `soft` the same without a shadow, inside a card; `danger` cannot be undone. */
  tone?: 'accent' | 'strong' | 'light' | 'soft' | 'danger'
  size?: 'large' | 'small'
  /** The arrow in a circle at the end (Figma V2 "Create shipment"). */
  arrow?: boolean
  /** Another icon in that circle (refund, WhatsApp); needs `arrow`. */
  icon?: LucideIcon
  busy?: boolean
  disabled?: boolean
  /** A light tap on the phone when pressed (send code, verify, order actions). */
  haptic?: boolean
}

type Tone = NonNullable<PillButtonProps['tone']>

const BOX: Record<Tone, string> = {
  accent: 'bg-accent',
  strong: 'bg-strong',
  light: 'bg-surface',
  soft: 'bg-chip',
  danger: 'bg-bad-soft',
}
const WORD: Record<Tone, string> = {
  accent: 'text-on-accent',
  strong: 'text-on-strong',
  light: 'text-ink',
  soft: 'text-ink',
  danger: 'text-bad-ink',
}
const CIRCLE: Record<Tone, string> = {
  accent: 'bg-on-accent',
  strong: 'bg-on-strong',
  light: 'bg-ink',
  soft: 'bg-ink',
  danger: 'bg-bad-ink',
}
/** The button's text colour and its own colour, for the spinner and the arrow. */
const INK: Record<Tone, keyof Palette> = {
  accent: 'on-accent',
  strong: 'on-strong',
  light: 'ink',
  soft: 'ink',
  danger: 'bad-ink',
}
const FILL: Record<Tone, keyof Palette> = {
  accent: 'accent',
  strong: 'strong',
  light: 'surface',
  soft: 'surface',
  danger: 'surface',
}

/** The pill button of the V2 set: full width when large, as wide as its words when small. */
export default function PillButton({
  label,
  hint,
  onPress,
  tone = 'accent',
  size = 'large',
  arrow = false,
  icon: Icon = ArrowUpRight,
  busy = false,
  disabled = false,
  haptic = false,
}: PillButtonProps) {
  // Hooks
  const { colors } = useTheme()

  // Render logic
  const off = disabled || busy
  const small = size === 'small'
  const shape = small
    ? 'min-h-11 justify-center px-4 py-2.5'
    : arrow
      ? 'min-h-[3.375rem] justify-between py-[0.4375rem] pl-[1.375rem] pr-[0.4375rem]'
      : 'min-h-[3.375rem] justify-center px-[1.375rem] py-3.5'

  return (
    <PressScale
      haptic={haptic}
      accessibilityRole="button"
      accessibilityHint={hint}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={tone === 'light' ? pillShadow(colors) : undefined}
      className={`flex-row items-center rounded-full active:opacity-80 ${BOX[tone]} ${shape} ${off ? 'opacity-60' : ''}`}
    >
      <Text
        numberOfLines={1}
        className={`flex-shrink font-body-semibold ${small ? 'text-note' : 'text-row'} ${WORD[tone]}`}
      >
        {label}
      </Text>
      {busy ? (
        <ActivityIndicator color={colors[INK[tone]]} className="ml-2" />
      ) : arrow ? (
        <View className={`size-10 items-center justify-center rounded-full ${CIRCLE[tone]}`}>
          <Icon size={18} color={colors[FILL[tone]]} strokeWidth={ICON_STROKE} />
        </View>
      ) : null}
    </PressScale>
  )
}
