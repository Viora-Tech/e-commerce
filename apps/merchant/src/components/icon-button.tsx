import type { LucideIcon } from 'lucide-react-native'
import { View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE, pillShadow } from '@/lib/theme'
import PressScale from './press-scale'

type IconButtonProps = {
  icon: LucideIcon
  label: string
  onPress?: () => void
  /** `page` floats on the page (headers); `card` is the quiet one inside a card;
   * `strong` is the dark one that starts something new. */
  tone?: 'page' | 'card' | 'strong'
  /** Something is waiting behind it, or is switched on. */
  dot?: boolean
}

/** The round 2.75rem button: back in page headers, call and WhatsApp on an order. */
export default function IconButton({
  icon: Icon,
  label,
  onPress,
  tone = 'page',
  dot = false,
}: IconButtonProps) {
  // Hooks
  const { colors } = useTheme()

  // Render logic
  const strong = tone === 'strong'
  const box = strong ? 'bg-strong' : tone === 'page' ? 'bg-surface' : 'bg-chip'

  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={tone === 'card' ? undefined : pillShadow(colors)}
      className={`size-11 items-center justify-center rounded-full active:opacity-70 ${box}`}
    >
      <Icon size={19} color={colors[strong ? 'on-strong' : 'ink']} strokeWidth={ICON_STROKE} />
      {dot ? (
        <View
          pointerEvents="none"
          className="absolute right-2.5 top-2.5 size-2.5 rounded-full border-2 border-surface bg-accent"
        />
      ) : null}
    </PressScale>
  )
}
