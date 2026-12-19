import { useState } from 'react'
import { View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { type StockReason, stockReasons } from '@/lib/product-edit'
import ChoiceChips from './choice-chips'
import ConfirmSheet from './confirm-sheet'

/** What "Add n to stock" would do, frozen when the button was tapped. */
export type StockAsk = { variantId: string; name: string; units: number; from: number }

type StockAddSheetProps = {
  ask: StockAsk | null
  open: boolean
  busy: boolean
  error: string | null
  locationName: string
  onConfirm: (reason: StockReason) => void
  onClose: () => void
}

const REASONS = stockReasons([1])

/** Add stock, step 3: the product, the old and new count, the place and the reason. */
export default function StockAddSheet({
  ask,
  open,
  busy,
  error,
  locationName,
  onConfirm,
  onClose,
}: StockAddSheetProps) {
  // Hooks
  const { addPage: copy, saveSheet } = useCopy(productsCopy, productsHi)
  const [reason, setReason] = useState<StockReason>('received')

  // Event handlers
  const handleConfirm = () => onConfirm(reason)

  // Render logic
  const n = count(ask?.units ?? 0)

  return (
    <ConfirmSheet
      open={open}
      title={fill(copy.confirmTitle, { n })}
      body={fill(copy.confirmBody, {
        name: ask?.name ?? '',
        from: count(ask?.from ?? 0),
        to: count((ask?.from ?? 0) + (ask?.units ?? 0)),
        location: locationName,
      })}
      confirmLabel={fill(copy.button, { n })}
      busy={busy}
      error={error}
      onConfirm={handleConfirm}
      onClose={onClose}
    >
      <View className="px-1">
        <ChoiceChips
          label={saveSheet.why}
          options={REASONS.map((value) => ({ value, label: saveSheet.reasons[value] }))}
          value={reason}
          disabled={busy}
          onChange={setReason}
        />
      </View>
    </ConfirmSheet>
  )
}
