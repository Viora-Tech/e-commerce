import { useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { fill, useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import { type ProductChanges, type StockReason, samePrice, stockReasons } from '@/lib/product-edit'
import { variantLabel } from '@/lib/product-words'
import type { ProductDetail } from '@/lib/types'
import ChangeLine from './change-line'
import ChoiceChips from './choice-chips'
import ConfirmSheet from './confirm-sheet'
import TrayCard from './tray-card'

type ProductSaveSheetProps = {
  product: ProductDetail
  changes: ProductChanges
  open: boolean
  busy: boolean
  error: string | null
  locationName: string
  onSave: (reason: StockReason) => void
  onClose: () => void
}

/** "Save these changes?": every change as before → after, and why when stock moves. */
export default function ProductSaveSheet({
  product,
  changes,
  open,
  busy,
  error,
  locationName,
  onSave,
  onClose,
}: ProductSaveSheetProps) {
  // Hooks
  const words = useCopy(productsCopy, productsHi)
  const [picked, setPicked] = useState<StockReason | null>(null)

  // Helpers
  const amount = (paise: number | null) => (paise === null ? words.saveSheet.none : money(paise))

  // Event handlers
  const handleConfirm = () => onSave(reason)

  // Render logic
  const copy = words.saveSheet
  const reasons = stockReasons(changes.stock.map((s) => s.delta))
  const reason = picked && reasons.includes(picked) ? picked : (reasons[0] ?? 'correction')
  const names = new Map(
    product.variants.map((v) => [v.id, variantLabel(v.title) ?? copy.product] as const),
  )
  // One price for all variants is one change to read, not one line per variant.
  const together = samePrice(product.variants)
  const first = product.variants[0]?.id
  const prices = together ? changes.prices.filter((p) => p.variantId === first) : changes.prices
  const whole = product.variants.length > 1 ? copy.allVariants : copy.product

  return (
    <ConfirmSheet
      open={open}
      title={copy.title}
      body={changes.live ? copy.liveNote : undefined}
      confirmLabel={copy.confirm}
      busy={busy}
      error={error}
      onConfirm={handleConfirm}
      onClose={onClose}
    >
      <TrayCard>
        <ScrollView className="max-h-60" contentContainerClassName="gap-3">
          {changes.title ? (
            // A name is too long for "before → after" on one line: the new one leads.
            <ChangeLine
              name={changes.title.to}
              what={fill(copy.was, { name: changes.title.from })}
              change={copy.name}
            />
          ) : null}
          {changes.live === null ? null : (
            <ChangeLine
              name={product.title}
              what={words.page.switchLabel}
              change={fill(copy.change, {
                from: changes.live ? words.offStore : words.onStore,
                to: changes.live ? words.onStore : words.offStore,
              })}
            />
          )}
          {prices.map((p) => (
            <ChangeLine
              key={`${p.variantId}-${p.field}`}
              name={together ? whole : (names.get(p.variantId) ?? '')}
              what={copy[p.field]}
              change={fill(copy.change, { from: amount(p.from), to: amount(p.to) })}
            />
          ))}
          {changes.stock.map((s) => (
            <ChangeLine
              key={s.variantId}
              name={names.get(s.variantId) ?? ''}
              what={copy.stock}
              change={fill(copy.stockChange, {
                delta: s.delta > 0 ? `+${count(s.delta)}` : count(s.delta),
                from: count(s.from),
                to: count(s.from + s.delta),
              })}
            />
          ))}
        </ScrollView>
      </TrayCard>
      {changes.stock.length > 0 ? (
        <View className="gap-3 px-1">
          <ChoiceChips
            label={copy.why}
            options={reasons.map((value) => ({ value, label: copy.reasons[value] }))}
            value={reason}
            disabled={busy}
            onChange={setPicked}
          />
          <Text className="font-body text-note text-muted">
            {fill(copy.where, { location: locationName })}
          </Text>
        </View>
      ) : null}
    </ConfirmSheet>
  )
}
