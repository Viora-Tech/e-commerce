import { Minus, Plus } from 'lucide-react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE, pillShadow } from '@/lib/theme'
import PressScale from './press-scale'

type StepButtonProps = {
  kind: 'plus' | 'minus'
  label: string
  size?: 'small' | 'large'
  disabled?: boolean
  onPress: () => void
}

const BOX = { small: 'size-8', large: 'size-[2.875rem]' } as const
/** Dp around the small button, so it is as easy to hit as a 2.75rem one. */
const REACH = { small: 6, large: 0 } as const

/** The round plus or minus of a stock stepper (Figma V2 Product and Stock). */
export default function StepButton({
  kind,
  label,
  size = 'small',
  disabled = false,
  onPress,
}: StepButtonProps) {
  // Hooks
  const { colors } = useTheme()

  // Render logic
  const Icon = kind === 'plus' ? Plus : Minus

  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={REACH[size]}
      onPress={onPress}
      style={pillShadow(colors)}
      className={`items-center justify-center rounded-full bg-surface ${BOX[size]} ${disabled ? 'opacity-50' : ''}`}
    >
      <Icon size={size === 'small' ? 16 : 20} color={colors.ink} strokeWidth={ICON_STROKE} />
    </PressScale>
  )
}
