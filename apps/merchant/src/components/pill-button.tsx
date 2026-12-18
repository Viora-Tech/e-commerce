import { ArrowUpRight } from 'lucide-react-native'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { cardShadow, colors, ICON_STROKE } from '@/lib/theme'

type PillButtonProps = {
  label: string
  onPress?: () => void
  /** `dark` is the main action; `light` the white second choice. */
  tone?: 'dark' | 'light'
  /** The arrow in a circle at the end (Figma P3 "Create shipment"). */
  arrow?: boolean
  busy?: boolean
  disabled?: boolean
}

/** The full-width pill button of the premium set. */
export default function PillButton({
  label,
  onPress,
  tone = 'dark',
  arrow = false,
  busy = false,
  disabled = false,
}: PillButtonProps) {
  // Render logic
  const dark = tone === 'dark'
  const off = disabled || busy

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={dark ? undefined : cardShadow}
      className={`min-h-[3.125rem] flex-row items-center rounded-full active:opacity-80 ${dark ? 'bg-night' : 'bg-white'} ${arrow ? 'justify-between py-1.5 pl-[1.375rem] pr-1.5' : 'justify-center px-[1.375rem] py-3.5'} ${off ? 'opacity-60' : ''}`}
    >
      <Text
        numberOfLines={1}
        className={`font-body-medium text-row ${dark ? 'text-white' : 'text-ink'}`}
      >
        {label}
      </Text>
      {busy ? (
        <ActivityIndicator color={dark ? colors.white : colors.ink} className="ml-2" />
      ) : arrow ? (
        <View className="size-[2.375rem] items-center justify-center rounded-full bg-white/10">
          <ArrowUpRight size={16} color={colors.white} strokeWidth={ICON_STROKE} />
        </View>
      ) : null}
    </Pressable>
  )
}
