import { Image } from 'expo-image'
import { View } from 'react-native'

type OrderThumbProps = {
  uri: string | null | undefined
  /** Side in dp: 46 in lists, 64 on the order page. */
  size?: 46 | 64
}

/** The product picture of a row; a dark tile when the product has none (Figma P2/P3). */
export default function OrderThumb({ uri, size = 46 }: OrderThumbProps) {
  // Render logic
  const box = size === 64 ? 'size-16' : 'size-[2.875rem]'

  return (
    <View className={`${box} overflow-hidden rounded-tile bg-[#3f3f46]`}>
      {uri ? (
        <Image
          source={{ uri }}
          contentFit="cover"
          transition={150}
          style={{ width: '100%', height: '100%' }}
        />
      ) : null}
    </View>
  )
}
