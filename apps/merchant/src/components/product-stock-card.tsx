import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { fill, useCopy } from '@/lib/copy'
import type { ProductDraft } from '@/lib/product-edit'
import { variantLabel } from '@/lib/product-words'
import type { ProductDetail } from '@/lib/types'
import Eyebrow from './eyebrow'
import PressScale from './press-scale'
import ProductStockRow from './product-stock-row'
import TrayCard from './tray-card'

type ProductStockCardProps = {
  product: ProductDetail
  draft: ProductDraft
  lowThreshold: number
  canEdit: boolean
  onDelta: (variantId: string, delta: number) => void
}

/** Stock of every variant (Figma V2 "Stock by colour"), changed with plus, minus or by typing. */
export default function ProductStockCard({
  product,
  draft,
  lowThreshold,
  canEdit,
  onDelta,
}: ProductStockCardProps) {
  // Hooks
  const { stock: copy } = useCopy(productsCopy, productsHi)
  const router = useRouter()

  // Render logic
  const only = product.options.length === 1 ? product.options[0] : undefined
  const photo = new Map(product.images.map((i) => [i.id, i.url]))
  const cover = product.images[0]?.url ?? null

  return (
    <TrayCard inset="content" gapClass="gap-3.5">
      <View className="flex-row items-center justify-between gap-3">
        <Eyebrow>{only ? fill(copy.by, { option: only.name }) : copy.title}</Eyebrow>
        {canEdit ? (
          <PressScale accessibilityRole="button" hitSlop={14} onPress={() => router.push('/scan')}>
            <Text className="font-body-semibold text-small text-ink">{copy.scan}</Text>
          </PressScale>
        ) : null}
      </View>
      {product.variants.map((v) => (
        <ProductStockRow
          key={v.id}
          variant={v}
          name={variantLabel(v.title) ?? copy.onlyOne}
          imageUrl={photo.get(v.mediaIds[0] ?? '') ?? cover}
          delta={draft.stock[v.id] ?? 0}
          lowThreshold={lowThreshold}
          canEdit={canEdit}
          onDelta={(delta) => onDelta(v.id, delta)}
        />
      ))}
    </TrayCard>
  )
}
