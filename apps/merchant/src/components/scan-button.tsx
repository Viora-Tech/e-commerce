import type { LucideIcon } from 'lucide-react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'

type ScanButtonProps = {
  icon: LucideIcon
  label: string
  /** A switch (the torch): filled while on. Left out for a plain button. */
  on?: boolean
  onPress: () => void
}

/** The round see-through button over the camera (Figma V2 "Glass button"). */
export default function ScanButton({ icon: Icon, label, on, onPress }: ScanButtonProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <PressScale
      accessibilityRole={on === undefined ? 'button' : 'switch'}
      accessibilityLabel={label}
      accessibilityState={on === undefined ? undefined : { checked: on }}
      onPress={onPress}
      className={`size-11 items-center justify-center rounded-full ${on ? 'bg-on-night' : 'bg-night-line'}`}
    >
      <Icon
        size={20}
        color={on ? colors.night : colors['on-night']}
        fill={on ? colors.night : 'none'}
        strokeWidth={ICON_STROKE}
      />
    </PressScale>
  )
}
