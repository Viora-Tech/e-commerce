import type { LucideIcon } from 'lucide-react-native'
import { View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE, pillShadow } from '@/lib/theme'
import PressScale from './press-scale'

type IconButtonProps = {
  icon: LucideIcon
  label: string
  onPress?: () => void
  /** `page` floats on the page (headers); `card` is the quiet one inside a card. */
  tone?: 'page' | 'card'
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
  const page = tone === 'page'

  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={page ? pillShadow(colors) : undefined}
      className={`size-11 items-center justify-center rounded-full active:opacity-70 ${page ? 'bg-surface' : 'bg-chip'}`}
    >
      <Icon size={19} color={colors.ink} strokeWidth={ICON_STROKE} />
      {dot ? (
        <View
          pointerEvents="none"
          className="absolute right-2.5 top-2.5 size-2.5 rounded-full border-2 border-surface bg-accent"
        />
      ) : null}
    </PressScale>
  )
}
