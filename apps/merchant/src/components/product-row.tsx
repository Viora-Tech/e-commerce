import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { fill, useCopy } from '@/lib/copy'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { priceRange, stockWords } from '@/lib/product-words'
import type { ProductListItem } from '@/lib/types'
import LiveSwitch from './live-switch'
import PressScale from './press-scale'
import ProductThumb from './product-thumb'
import StatusChip from './status-chip'

type ProductRowProps = {
  product: ProductListItem
  /** Where "low" starts for this store. */
  lowThreshold: number
  /** Left out when the role may not edit products: the row has no switch then. */
  onSwitch?: (product: ProductListItem, live: boolean) => void
}

/** Grows to fill the row beside the switch. */
const GROW = { flex: 1, minWidth: 0 } as const

/** One product in the list (Figma V2): picture, price, variants, stock and its on/off switch. */
export default function ProductRow({ product, lowThreshold, onSwitch }: ProductRowProps) {
  // Hooks
  const copy = useCopy(productsCopy, productsHi)
  const router = useRouter()

  // Event handlers
  const handlePress = () => router.push({ pathname: '/product/[id]', params: { id: product.id } })

  // Render logic
  const { title, status, variantCount: n } = product
  const price = priceRange(product.minPricePaise, product.maxPricePaise, copy)
  const variants = n === 1 ? copy.variantOne : fill(copy.variants, { n })
  const stock = stockWords(product.available, lowThreshold, copy)

  return (
    <View className="flex-row items-center">
      <PressScale
        scale={CARD_PRESS_SCALE}
        boxStyle={GROW}
        accessibilityRole="button"
        onPress={handlePress}
        className="flex-row items-center gap-3 rounded-field p-2.5 active:bg-chip"
      >
        <ProductThumb uri={product.imageUrl} />
        <View className="min-w-0 flex-1 gap-1">
          <Text numberOfLines={1} className="font-body-semibold text-row tracking-name text-ink">
            {title}
          </Text>
          <Text numberOfLines={1} className="font-body text-small text-muted">
            {`${price} · ${variants}`}
          </Text>
          <View className="flex-row flex-wrap gap-1.5">
            <StatusChip tone={stock.tone} label={stock.label} />
            {status === 'active' ? null : (
              <StatusChip
                tone="idle"
                label={status === 'archived' ? copy.archived : copy.offStore}
              />
            )}
          </View>
        </View>
      </PressScale>
      {onSwitch && status !== 'archived' ? (
        <View className="pl-1 pr-2.5">
          <LiveSwitch
            label={fill(copy.live.switchLabel, { name: title })}
            value={status === 'active'}
            onChange={(live) => onSwitch(product, live)}
          />
        </View>
      ) : null}
    </View>
  )
}
