import { Text, View } from 'react-native'
import type { Tone } from '@/lib/order-status'
import { itemName } from '@/lib/product-words'
import ProductThumb from './product-thumb'
import StatusChip from './status-chip'

type SerialProductLineProps = {
  title: string
  variant?: string | null
  /** Under the name: a SKU, or the serial just scanned. */
  sub?: string | null
  imageUrl: string | null
  chip?: { tone: Tone; label: string }
  /** The chip under the name instead of at the end. */
  chipUnder?: boolean
}

/** Picture, product and a chip at the end: the top of every serial card (Figma 1376:9385). */
export default function SerialProductLine({
  title,
  variant,
  sub,
  imageUrl,
  chip,
  chipUnder = false,
}: SerialProductLineProps) {
  // Render logic
  const mark = chip ? <StatusChip tone={chip.tone} label={chip.label} /> : null

  return (
    <View className="flex-row items-center gap-3">
      <ProductThumb uri={imageUrl} />
      <View className="min-w-0 flex-1 gap-1">
        <Text numberOfLines={2} className="font-body-semibold text-row text-ink">
          {itemName(title, variant ?? '')}
        </Text>
        {sub ? (
          <Text numberOfLines={1} className="font-body text-small text-muted">
            {sub}
          </Text>
        ) : null}
        {chipUnder && mark ? <View className="flex-row pt-0.5">{mark}</View> : null}
      </View>
      {chipUnder ? null : mark}
    </View>
  )
}
