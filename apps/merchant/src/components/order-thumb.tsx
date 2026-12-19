import { Image } from 'expo-image'
import { Package } from 'lucide-react-native'
import { View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { photoUrl } from '@/lib/photo-url'
import { ICON_STROKE } from '@/lib/theme'

type OrderThumbProps = { uri: string | null | undefined }

const FILL = { width: '100%', height: '100%' } as const

/** The product picture of an order line (Figma V2); a parcel icon when the product has none. */
export default function OrderThumb({ uri }: OrderThumbProps) {
  // Hooks
  const { colors } = useTheme()

  return (
    <View className="size-[3.25rem] items-center justify-center overflow-hidden rounded-photo bg-chip">
      {uri ? (
        <Image source={{ uri: photoUrl(uri) }} contentFit="cover" transition={150} style={FILL} />
      ) : (
        <Package size={20} color={colors.muted} strokeWidth={ICON_STROKE} />
      )}
    </View>
  )
}
