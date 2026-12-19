import { Image } from 'expo-image'
import { Package } from 'lucide-react-native'
import { View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { photoUrl } from '@/lib/photo-url'
import { ICON_STROKE } from '@/lib/theme'

type ProductThumbProps = {
  uri: string | null | undefined
  /** `row` in lists and the found card, `small` beside a variant. */
  size?: 'row' | 'small'
}

const BOX = { row: 'size-[3.375rem] rounded-photo', small: 'size-9 rounded-icon' } as const
const FILL = { width: '100%', height: '100%' } as const

/** A product or variant picture (Figma V2); a parcel icon when it has none. */
export default function ProductThumb({ uri, size = 'row' }: ProductThumbProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <View className={`items-center justify-center overflow-hidden bg-chip ${BOX[size]}`}>
      {uri ? (
        <Image source={{ uri: photoUrl(uri) }} contentFit="cover" transition={150} style={FILL} />
      ) : (
        <Package size={size === 'row' ? 20 : 16} color={colors.muted} strokeWidth={ICON_STROKE} />
      )}
    </View>
  )
}
