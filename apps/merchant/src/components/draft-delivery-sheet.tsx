import { useState } from 'react'
import { Text, View } from 'react-native'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import type { DraftQuote } from '@/hooks/use-draft-quote'
import { useCopy } from '@/lib/copy'
import { type Delivery, ratesOf } from '@/lib/draft-delivery'
import { charge, rateDays } from '@/lib/draft-words'
import { rupeesText, typedPaise } from '@/lib/rupees'
import ConfirmSheet from './confirm-sheet'
import PillButton from './pill-button'
import PriceInput from './price-input'
import RateChoice from './rate-choice'
import SkeletonRows from './skeleton-rows'
import TrayCard from './tray-card'

type DraftDeliverySheetProps = {
  open: boolean
  quote: DraftQuote
  chosen: Delivery
  onChoose: (delivery: Delivery) => void
  onClose: () => void
}

const OWN = 'own'
const isTyped = (d: Delivery) => d.kind === 'typed' || (d.kind === 'saved' && !d.rateId)

/** The store's rates for this address, or a charge of the member's own. */
export default function DraftDeliverySheet({
  open,
  quote,
  chosen,
  onChoose,
  onClose,
}: DraftDeliverySheetProps) {
  // Hooks
  const { delivery: copy } = useCopy(newOrderCopy, newOrderHi)
  const [picked, setPicked] = useState<string | null>(isTyped(chosen) ? OWN : null)
  const [text, setText] = useState(isTyped(chosen) ? rupeesText(quote.delivery.paise) : '')
  const [error, setError] = useState<string | null>(null)

  // Event handlers
  const handlePick = (rateId: string) => () => {
    setError(null)
    setPicked(rateId)
  }
  const handleUse = () => {
    if (current === OWN) {
      const paise = typedPaise(text)
      if (paise === null || paise === undefined) {
        setError(copy.badAmount)
        return
      }
      onChoose({ kind: 'typed', paise })
    } else if (current && picked) onChoose({ kind: 'rate', rateId: current })
    onClose()
  }

  // Render logic
  const { delivery, quote: answer } = quote
  const rates = ratesOf(answer)
  const current =
    picked ??
    (rates.length === 0 && answer !== undefined
      ? OWN
      : (delivery.option?.rateId ?? (chosen.kind === 'saved' ? chosen.rateId : null)))

  return (
    <ConfirmSheet
      open={open}
      title={copy.title}
      body={copy.sheetBody}
      confirmLabel={copy.use}
      error={error}
      onConfirm={handleUse}
      onClose={onClose}
    >
      {answer === undefined && delivery.state === 'loading' ? <SkeletonRows rows={2} /> : null}
      {answer === 'failed' ? (
        <View className="items-start gap-2 px-1">
          <Text className="font-body text-body text-muted">{copy.failed}</Text>
          <PillButton label={copy.retry} tone="light" size="small" onPress={quote.retryRates} />
        </View>
      ) : null}
      <TrayCard inset="list">
        {rates.map((r) => (
          <RateChoice
            key={r.rateId}
            label={r.name}
            body={rateDays(r, copy)}
            price={charge(r.pricePaise, copy)}
            on={current === r.rateId}
            onPress={handlePick(r.rateId)}
          />
        ))}
        <RateChoice label={copy.typed} on={current === OWN} onPress={handlePick(OWN)} />
        {current === OWN ? (
          <View className="gap-2 p-3">
            <PriceInput
              label={copy.amount}
              text={text}
              placeholder="0"
              invalid={error !== null}
              onChange={(next) => {
                setError(null)
                setText(next)
              }}
            />
            <Text className="font-body text-note text-muted">{copy.amountHelp}</Text>
          </View>
        ) : null}
      </TrayCard>
    </ConfirmSheet>
  )
}
