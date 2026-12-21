import { Plus } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import type { ItemFact } from '@/hooks/use-item-facts'
import { useTheme } from '@/hooks/use-theme'
import type { VariantHit } from '@/hooks/use-variant-search'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import OrderThumb from './order-thumb'
import PressScale from './press-scale'

type VariantHitRowProps = { hit: VariantHit; fact?: ItemFact | undefined; onPick: () => void }

/** A product found by name, SKU or barcode; a tap puts one on the order. */
export default function VariantHitRow({ hit, fact, onPick }: VariantHitRowProps) {
  // Hooks
  const { items: copy } = useCopy(newOrderCopy, newOrderHi)
  const { colors } = useTheme()

  // Render logic
  const price = hit.pricePaise === null ? copy.noPrice : money(hit.pricePaise)
  const line =
    !fact || hit.giftCard
      ? price
      : fact.stock > 0
        ? fill(copy.line, { price, n: fact.stock })
        : fill(copy.lineNone, { price })

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      haptic
      accessibilityRole="button"
      accessibilityLabel={`${fill(copy.add, { name: hit.name })}, ${line}`}
      onPress={onPick}
      className="flex-row items-center gap-3 rounded-tile px-2.5 py-2 active:bg-chip"
    >
      <OrderThumb uri={hit.imageUrl} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={2} className="font-body-medium text-body text-ink">
          {hit.name}
        </Text>
        <Text numberOfLines={1} className="font-body text-note text-muted">
          {line}
        </Text>
      </View>
      <View className="size-8 items-center justify-center rounded-full bg-strong">
        <Plus size={16} color={colors['on-strong']} strokeWidth={ICON_STROKE} />
      </View>
    </PressScale>
  )
}
