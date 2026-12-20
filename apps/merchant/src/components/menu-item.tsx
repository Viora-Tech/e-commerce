import type { LucideIcon } from 'lucide-react-native'
import { Text } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'

type MenuItemProps = {
  icon: LucideIcon
  label: string
  /** It undoes or stops something. */
  red?: boolean
  onPress: () => void
}

/** One choice in a "…" menu. */
export default function MenuItem({ icon: Icon, label, red = false, onPress }: MenuItemProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <PressScale
      accessibilityRole="button"
      onPress={onPress}
      className="min-h-[3.25rem] flex-row items-center gap-3 rounded-tile px-3.5 active:bg-chip"
    >
      <Icon size={19} color={red ? colors.bad : colors.ink} strokeWidth={ICON_STROKE} />
      <Text className={`min-w-0 flex-1 font-body-medium text-row ${red ? 'text-bad' : 'text-ink'}`}>
        {label}
      </Text>
    </PressScale>
  )
}
