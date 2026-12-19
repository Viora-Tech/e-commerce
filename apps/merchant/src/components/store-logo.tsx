import { Image } from 'expo-image'
import { Text, View } from 'react-native'
import { initials } from '@/lib/format'
import { photoUrl } from '@/lib/photo-url'

type StoreLogoProps = {
  name: string
  /** The store's own picture; its first letter stands in when there is none. */
  logo: string | null
  /** On the black store card: a white tile instead of a black one. */
  onNight?: boolean
}

const FILL = { width: '100%', height: '100%' } as const

/** A store's logo, or its first letter, in a rounded tile (Store tab and store switcher). */
export default function StoreLogo({ name, logo, onNight = false }: StoreLogoProps) {
  // Render logic
  const box = onNight ? 'size-12 rounded-photo bg-bar-pill' : 'size-10 rounded-icon bg-tile'

  return (
    <View className={`items-center justify-center overflow-hidden ${box}`}>
      {logo ? (
        <Image source={{ uri: photoUrl(logo) }} contentFit="cover" transition={150} style={FILL} />
      ) : (
        <Text
          className={`font-body-bold ${onNight ? 'text-page text-on-bar-pill' : 'text-lead text-on-tile'}`}
        >
          {initials(name).slice(0, 1) || 'K'}
        </Text>
      )}
    </View>
  )
}
