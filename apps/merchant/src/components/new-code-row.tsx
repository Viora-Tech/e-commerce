import { ChevronRight } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import { useTheme } from '@/hooks/use-theme'
import { useCopy } from '@/lib/copy'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { itemStock, type NewCodeItem } from '@/lib/new-code'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'
import ProductThumb from './product-thumb'

type NewCodeRowProps = { item: NewCodeItem; onPress: () => void }

/** One variant to put the code on: the name, then the variant with its own stock. */
export default function NewCodeRow({ item, onPress }: NewCodeRowProps) {
  // Hooks
  const copy = useCopy(newCodeCopy, newCodeHi)
  const { colors } = useTheme()

  // Render logic
  const stock = itemStock(item, copy)

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      haptic
      accessibilityRole="button"
      accessibilityLabel={`${item.productTitle}, ${stock}`}
      onPress={onPress}
      className="min-h-[3.875rem] flex-row items-center gap-3 rounded-field px-1 py-2 active:bg-chip"
    >
      <ProductThumb uri={item.imageUrl} white />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={2} className="font-body-medium text-body text-ink">
          {item.productTitle}
        </Text>
        <Text className="font-body text-note text-muted">{stock}</Text>
      </View>
      <ChevronRight size={18} color={colors.muted} strokeWidth={ICON_STROKE} />
    </PressScale>
  )
}
