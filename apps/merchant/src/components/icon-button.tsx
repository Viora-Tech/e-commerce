import type { LucideIcon } from 'lucide-react-native'
import { cardShadow, colors, ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'

type IconButtonProps = {
  icon: LucideIcon
  label: string
  onPress?: () => void
}

/** The white round 2.5rem button in page headers (back, search, more). */
export default function IconButton({ icon: Icon, label, onPress }: IconButtonProps) {
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={onPress}
      style={cardShadow}
      className="size-10 items-center justify-center rounded-full bg-white active:opacity-70"
    >
      <Icon size={18} color={colors.ink} strokeWidth={ICON_STROKE} />
    </PressScale>
  )
}
