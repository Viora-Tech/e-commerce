import { Text, View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { fill, useCopy } from '@/lib/copy'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { itemName } from '@/lib/product-words'
import type { SerialRow } from '@/lib/serial-types'
import { STATUS_TONE } from '@/lib/serial-words'
import PressScale from './press-scale'
import ProductThumb from './product-thumb'
import StatusChip from './status-chip'

type SerialUnitRowProps = { unit: SerialRow; onPress: () => void }

/** One unit in a list: its number, the product and who has it. Two brands can share a number. */
export default function SerialUnitRow({ unit, onPress }: SerialUnitRowProps) {
  // Hooks
  const copy = useCopy(serialsCopy, serialsHi)

  // Render logic
  const { order, product } = unit
  const where = order
    ? [order.customerName, fill(copy.orderNumber, { n: order.number })].filter(Boolean).join(' · ')
    : unit.location?.name

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-center gap-3 rounded-field p-2.5 active:bg-chip"
    >
      <ProductThumb uri={product.imageUrl} />
      <View className="min-w-0 flex-1 gap-1">
        <Text numberOfLines={1} className="font-body-semibold text-row text-ink">
          {unit.serial}
        </Text>
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {itemName(product.title, product.variantTitle ?? '')}
        </Text>
        {where ? (
          <Text numberOfLines={1} className="font-body text-small text-muted">
            {where}
          </Text>
        ) : null}
      </View>
      <StatusChip tone={STATUS_TONE[unit.status]} label={copy.status[unit.status]} />
    </PressScale>
  )
}
