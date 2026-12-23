import { Image } from 'expo-image'
import { ImageOff } from 'lucide-react-native'
import { useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { photoUrl } from '@/lib/photo-url'
import { ICON_STROKE } from '@/lib/theme'
import type { ProductDetail } from '@/lib/types'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type ProductPhotosProps = { images: ProductDetail['images'] }

const FILL = { width: '100%', height: '100%' } as const

/** The product's photos (Figma V2): one large, the rest as small ones to tap. */
export default function ProductPhotos({ images }: ProductPhotosProps) {
  // Hooks
  const copy = useCopy(productsCopy, productsHi)
  const { colors } = useTheme()
  const [picked, setPicked] = useState(0)

  // Early returns
  // A video in the gallery has no still picture to show here.
  const photos = images.filter((i) => !i.contentType?.startsWith('video/'))
  const at = Math.min(picked, photos.length - 1)
  const open = photos[at]
  if (!open) {
    return (
      <View className="h-32 items-center justify-center gap-2 rounded-tray bg-surface">
        <ImageOff size={22} color={colors.muted} strokeWidth={ICON_STROKE} />
        <Text className="font-body text-small text-muted">{copy.page.noPhoto}</Text>
      </View>
    )
  }

  // Render logic
  const place = fill(copy.page.photoOf, { n: at + 1, total: photos.length })

  return (
    <View className="gap-2.5">
      <View className="h-64 overflow-hidden rounded-tray bg-surface">
        <Image
          source={{ uri: photoUrl(open.url) }}
          accessibilityLabel={open.alt || place}
          contentFit="contain"
          transition={150}
          style={FILL}
        />
        {photos.length > 1 ? (
          <View className="absolute left-4 top-4 rounded-full bg-surface">
            <StatusChip tone="idle" label={`${at + 1} / ${photos.length}`} />
          </View>
        ) : null}
      </View>
      {photos.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-2"
        >
          {photos.map((photo, i) => (
            <PressScale
              key={photo.id}
              accessibilityRole="button"
              accessibilityState={{ selected: i === at }}
              accessibilityLabel={fill(copy.page.photoOf, { n: i + 1, total: photos.length })}
              onPress={() => setPicked(i)}
              className={`size-12 overflow-hidden rounded-photo border-2 bg-surface ${i === at ? 'border-ink' : 'border-transparent'}`}
            >
              <Image
                source={{ uri: photoUrl(photo.url) }}
                contentFit="cover"
                transition={150}
                style={FILL}
              />
            </PressScale>
          ))}
        </ScrollView>
      ) : null}
    </View>
  )
}
