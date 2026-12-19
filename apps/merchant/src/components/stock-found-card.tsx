import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { stockLock } from '@/lib/product-edit'
import { itemName, madeFromText, stockWords } from '@/lib/product-words'
import type { CodeMatch } from '@/lib/types'
import CountInput from './count-input'
import PillButton from './pill-button'
import ProductThumb from './product-thumb'
import StatusChip from './status-chip'
import StepButton from './step-button'
import TrayCard from './tray-card'

type StockFoundCardProps = {
  match: CodeMatch
  lowThreshold: number
  onAdd: (units: number) => void
}

/** Add stock, step 2 (Figma V2 "Found"): the product, how many to add and what it comes to. */
export default function StockFoundCard({ match, lowThreshold, onAdd }: StockFoundCardProps) {
  // Hooks
  const words = useCopy(productsCopy, productsHi)
  const router = useRouter()
  const [units, setUnits] = useState(1)

  // Event handlers
  const handleOpen = () =>
    router.push({ pathname: '/product/[id]', params: { id: match.productId } })

  // Render logic
  const copy = words.addPage
  const lock = stockLock({ trackInventory: match.trackInventory, components: match.madeFrom })
  const chip = stockWords(match.onHand - match.reserved, lowThreshold, words)
  const code = match.sku
    ? fill(copy.sku, { sku: match.sku })
    : fill(copy.barcode, { barcode: match.barcode ?? '' })
  const held = match.reserved > 0 ? fill(words.stock.held, { n: count(match.reserved) }) : null

  return (
    <TrayCard edge={copy.found} gapClass="gap-3.5">
      <View className="flex-row items-center gap-3 pt-1">
        <ProductThumb uri={match.imageUrl} />
        <View className="min-w-0 flex-1 gap-1">
          <Text numberOfLines={2} className="font-body-semibold text-row text-ink">
            {itemName(match.productTitle, match.variantTitle)}
          </Text>
          <Text numberOfLines={1} className="font-body-medium text-small text-muted">
            {code}
          </Text>
        </View>
        {lock === 'notCounted' ? null : <StatusChip tone={chip.tone} label={chip.label} />}
      </View>
      {lock ? (
        <>
          <Text className="font-body text-body text-muted">
            {lock === 'notCounted'
              ? words.stock.notCounted
              : fill(words.stock.madeFrom, { items: madeFromText(match.madeFrom, words) })}
          </Text>
          <PillButton label={copy.openProduct} tone="strong" size="small" onPress={handleOpen} />
        </>
      ) : (
        <>
          <View className="flex-row items-center justify-between rounded-full bg-chip p-1.5">
            <StepButton
              kind="minus"
              size="large"
              label={copy.less}
              disabled={units <= 1}
              onPress={() => setUnits(units - 1)}
            />
            <View className="min-w-0 flex-1 items-center">
              <View className="flex-row items-center">
                <Text className="font-body-semibold text-title tracking-title text-ink">+</Text>
                <CountInput
                  label={copy.count}
                  value={units}
                  emptyValue={0}
                  onChange={setUnits}
                  className="min-w-8 p-0 font-body-semibold text-title tracking-title text-ink"
                />
              </View>
              <Text className="font-body-medium text-small text-muted">
                {[
                  fill(copy.after, {
                    from: count(match.onHand),
                    to: count(match.onHand + units),
                  }),
                  held,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
            <StepButton
              kind="plus"
              size="large"
              label={copy.more}
              onPress={() => setUnits(units + 1)}
            />
          </View>
          <PillButton
            label={fill(copy.button, { n: count(units) })}
            arrow
            haptic
            disabled={units < 1}
            onPress={() => onAdd(units)}
          />
        </>
      )}
    </TrayCard>
  )
}
