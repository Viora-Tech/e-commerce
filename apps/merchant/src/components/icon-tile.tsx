import type { LucideIcon } from 'lucide-react-native'
import { View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE, pillShadow } from '@/lib/theme'

type IconTileProps = {
  icon: LucideIcon
  size?: 'small' | 'row' | 'large'
  /** `raised` is the black tile with an accent icon; `quiet` the pale one in rows. */
  tone?: 'raised' | 'quiet'
}

const BOX = {
  small: 'size-8 rounded-[0.6875rem]',
  row: 'size-10 rounded-icon',
  large: 'size-[4.25rem] rounded-[1.375rem]',
} as const
const ICON = { small: 16, row: 19, large: 30 } as const

/** The rounded square an icon sits in (Figma V2 to-do tiles, Store rows, empty states). */
export default function IconTile({ icon: Icon, size = 'row', tone = 'quiet' }: IconTileProps) {
  // Hooks
  const { colors } = useTheme()

  // Render logic
  const raised = tone === 'raised'

  return (
    <View
      style={raised ? pillShadow(colors) : undefined}
      className={`items-center justify-center ${BOX[size]} ${raised ? 'bg-tile' : 'bg-chip'}`}
    >
      <Icon
        size={ICON[size]}
        color={raised ? colors['night-accent'] : colors.ink}
        strokeWidth={ICON_STROKE}
      />
    </View>
  )
}
