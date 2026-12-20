import { Image } from 'expo-image'
import { Package } from 'lucide-react-native'
import { View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { photoUrl } from '@/lib/photo-url'
import { ICON_STROKE } from '@/lib/theme'

type ProductThumbProps = {
  uri: string | null | undefined
  /** `row` in lists and the found card, `small` beside a variant, `card` and `tile` on Home. */
  size?: 'row' | 'small' | 'card' | 'tile'
  /** The whole photo on white with a thin edge, in light and dark (Figma V3). */
  white?: boolean
}

const BOX = {
  row: 'size-[3.375rem] rounded-photo',
  small: 'size-9 rounded-icon',
  card: 'size-[4.75rem] rounded-tile',
  tile: 'h-28 w-full rounded-[1.1875rem]',
} as const
const FILL = { width: '100%', height: '100%' } as const

/** A product or variant picture (Figma V2); a parcel icon when it has none. */
export default function ProductThumb({ uri, size = 'row', white = false }: ProductThumbProps) {
  // Hooks
  const { colors } = useTheme()

  // Render logic
  const framed = white && !!uri

  return (
    <View
      className={`items-center justify-center overflow-hidden ${framed ? 'border border-line' : 'bg-chip'} ${BOX[size]}`}
      style={framed ? { backgroundColor: colors.photo } : undefined}
    >
      {uri ? (
        <Image
          source={{ uri: photoUrl(uri) }}
          contentFit={white ? 'contain' : 'cover'}
          transition={150}
          style={FILL}
        />
      ) : (
        <Package size={size === 'small' ? 16 : 20} color={colors.muted} strokeWidth={ICON_STROKE} />
      )}
    </View>
  )
}
