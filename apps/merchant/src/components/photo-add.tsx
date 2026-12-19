import { Text, View } from 'react-native'
import { photosHi } from '@/data/hi/photos'
import { photosCopy } from '@/data/photos'
import { useAddPhoto } from '@/hooks/use-add-photo'
import { fill, useCopy } from '@/lib/copy'
import { GALLERY_MAX } from '@/lib/photo-rules'
import PhotoAddSheet from './photo-add-sheet'
import PillButton from './pill-button'

type PhotoAddProps = {
  productId: string
  name: string
  /** On the store now, so shoppers see the photo at once. */
  live: boolean
  /** Photos and videos the product has. */
  held: number
}

/** Under the product's photos: take one or choose one. */
export default function PhotoAdd({ productId, name, live, held }: PhotoAddProps) {
  // Hooks
  const copy = useCopy(photosCopy, photosHi)
  const { pick, notice, sheet } = useAddPhoto(productId)

  return (
    <View className="gap-2.5">
      {held >= GALLERY_MAX ? (
        <Text className="px-1 font-body text-small text-muted">
          {fill(copy.full, { n: GALLERY_MAX })}
        </Text>
      ) : (
        <View className="flex-row flex-wrap gap-2">
          <PillButton label={copy.take} tone="light" size="small" onPress={() => pick('camera')} />
          <PillButton
            label={copy.choose}
            tone="light"
            size="small"
            onPress={() => pick('library')}
          />
        </View>
      )}
      {notice ? (
        <Text
          accessibilityLiveRegion="polite"
          className={`px-1 font-body-medium text-body ${notice.bad ? 'text-bad' : 'text-ink'}`}
        >
          {notice.text}
        </Text>
      ) : null}
      <PhotoAddSheet name={name} live={live} sheet={sheet} />
    </View>
  )
}
