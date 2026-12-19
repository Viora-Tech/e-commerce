import { Text, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { fill, useCopy } from '@/lib/copy'
import PillButton from './pill-button'
import PressScale from './press-scale'

type ProductSaveBarProps = {
  changes: number
  /** An amount cannot be saved as typed. */
  blocked: boolean
  onDiscard: () => void
  onSave: () => void
}

/** The foot of the product page while something is unsaved: how many changes, Discard and Save. */
export default function ProductSaveBar({
  changes,
  blocked,
  onDiscard,
  onSave,
}: ProductSaveBarProps) {
  // Hooks
  const { page } = useCopy(productsCopy, productsHi)

  return (
    <View className="gap-1 pt-1">
      <View className="flex-row items-center justify-between pl-2">
        <View accessibilityLiveRegion="polite" className="flex-row items-center gap-2">
          <View className="size-2 rounded-full bg-dot-warn" />
          <Text className="font-body-medium text-note text-ink">
            {changes === 1 ? page.unsavedOne : fill(page.unsaved, { n: changes })}
          </Text>
        </View>
        <PressScale
          accessibilityRole="button"
          onPress={onDiscard}
          className="min-h-11 items-center justify-center rounded-full px-3 active:bg-chip"
        >
          <Text className="font-body-medium text-note text-muted">{page.discard}</Text>
        </PressScale>
      </View>
      <PillButton label={page.save} arrow haptic disabled={blocked} onPress={onSave} />
    </View>
  )
}
