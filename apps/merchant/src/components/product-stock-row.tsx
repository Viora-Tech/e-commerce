import { Text, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { stockLock } from '@/lib/product-edit'
import { madeFromText } from '@/lib/product-words'
import type { ProductVariant } from '@/lib/types'
import CountInput from './count-input'
import ProductThumb from './product-thumb'
import StatusChip from './status-chip'
import StepButton from './step-button'

type ProductStockRowProps = {
  variant: ProductVariant
  name: string
  imageUrl: string | null
  /** Unsaved units to add or take away. */
  delta: number
  lowThreshold: number
  canEdit: boolean
  onDelta: (delta: number) => void
}

/** One variant's stock (Figma V2): picture, name, Low or Out, and the stepper or why there is none. */
export default function ProductStockRow({
  variant,
  name,
  imageUrl,
  delta,
  lowThreshold,
  canEdit,
  onDelta,
}: ProductStockRowProps) {
  // Hooks
  const words = useCopy(productsCopy, productsHi)

  // Event handlers
  const handleTyped = (target: number) => onDelta(target - onHand)

  // Render logic
  const { stock: copy } = words
  const onHand = variant.onHand ?? 0
  const held = variant.reserved ?? 0
  const available = onHand - held
  const lock = stockLock(variant)
  const target = onHand + delta
  const notes = [
    delta !== 0 ? fill(copy.willBe, { from: count(onHand) }) : null,
    held > 0 && lock !== 'notCounted' ? fill(copy.held, { n: count(held) }) : null,
    variant.hiddenOnStore ? copy.hidden : null,
    variant.usedIn.length > 0
      ? fill(copy.usedIn, { items: variant.usedIn.map((u) => u.label).join(', ') })
      : null,
    lock === 'madeFrom'
      ? fill(copy.madeFrom, { items: madeFromText(variant.components, words) })
      : null,
    lock === 'notCounted' ? copy.notCounted : null,
  ].filter((n): n is string => n !== null)

  return (
    <View className="gap-1.5">
      <View className="flex-row items-center gap-2.5">
        <ProductThumb uri={imageUrl} size="small" />
        <Text numberOfLines={2} className="min-w-0 flex-shrink font-body-medium text-row text-ink">
          {name}
        </Text>
        {lock === 'notCounted' ? null : available <= 0 ? (
          <StatusChip tone="bad" label={copy.out} />
        ) : available <= lowThreshold ? (
          <StatusChip tone="warn" label={copy.low} />
        ) : null}
        <View className="min-w-0 flex-1" />
        {canEdit && !lock ? (
          <View className="flex-row items-center rounded-full bg-chip p-[0.1875rem]">
            <StepButton
              kind="minus"
              label={fill(copy.remove, { name })}
              disabled={target <= 0}
              onPress={() => onDelta(delta - 1)}
            />
            <CountInput
              label={fill(copy.countOf, { name })}
              value={target}
              emptyValue={onHand}
              onChange={handleTyped}
              className={`min-w-11 p-0 text-center font-body-semibold text-lead ${delta === 0 ? 'text-ink' : 'text-info-ink'}`}
            />
            <StepButton
              kind="plus"
              label={fill(copy.add, { name })}
              onPress={() => onDelta(delta + 1)}
            />
          </View>
        ) : lock === 'notCounted' ? null : (
          <Text className="font-body-semibold text-lead text-ink">{count(onHand)}</Text>
        )}
      </View>
      {notes.length > 0 ? (
        <Text className="pl-[2.875rem] font-body text-small text-muted">{notes.join(' · ')}</Text>
      ) : null}
    </View>
  )
}
