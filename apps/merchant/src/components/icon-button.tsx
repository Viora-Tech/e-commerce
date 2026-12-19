import type { LucideIcon } from 'lucide-react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE, pillShadow } from '@/lib/theme'
import PressScale from './press-scale'

type IconButtonProps = {
  icon: LucideIcon
  label: string
  onPress?: () => void
  /** `page` floats on the page (headers); `card` is the quiet one inside a card. */
  tone?: 'page' | 'card'
}

/** The round 2.75rem button: back in page headers, call and WhatsApp on an order. */
export default function IconButton({ icon: Icon, label, onPress, tone = 'page' }: IconButtonProps) {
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
    </PressScale>
  )
}
