import { useState } from 'react'
import { Text, View } from 'react-native'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { type ReturnActProps, useReturnAct } from '@/hooks/use-return-act'
import { api } from '@/lib/api'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { refundGateways } from '@/lib/return-steps'
import type { HandMethod, ReturnDetail } from '@/lib/return-types'
import { rupeesText, typedPaise } from '@/lib/rupees'
import ChoiceChips from './choice-chips'
import ConfirmSheet from './confirm-sheet'
import PriceInput from './price-input'

type ReturnRefundSheetProps = ReturnActProps & { detail: ReturnDetail; name: string }

const METHODS: HandMethod[] = ['upi', 'bank_transfer', 'cash', 'cheque', 'other']

const suggestedOf = (r: ReturnDetail) => Math.min(r.suggestedRefundPaise ?? 0, r.refundablePaise)

/** What is typed, in paise; null while it is empty, zero or more than can be refunded. */
function amountOf(text: string, r: ReturnDetail): number | null {
  const typed = typedPaise(text)
  return typed && typed > 0 && typed <= r.refundablePaise ? typed : null
}

/**
 * Pay a return back. Through the gateway it moves real money; by hand it only writes down what was
 * paid. The words name the amount, the way and who is told before anything is sent.
 */
export default function ReturnRefundSheet({
  detail: r,
  name,
  open,
  onClose,
  onUnsure,
}: ReturnRefundSheetProps) {
  // Hooks
  const { act } = useCopy(returnsCopy, returnsHi)
  const { busy, error, close, send } = useReturnAct({ onClose, onUnsure })
  const [text, setText] = useState(() => (suggestedOf(r) > 0 ? rupeesText(suggestedOf(r)) : ''))
  const [way, setWay] = useState<'original' | 'manual'>(
    refundGateways(r.refundable).length > 0 ? 'original' : 'manual',
  )
  const [method, setMethod] = useState<HandMethod>('upi')

  // Event handlers
  const handleConfirm = () => {
    const paise = amountOf(text, r)
    if (paise === null) return
    send(() =>
      api.returns.refund({ id: r.id, amountPaise: paise, ...(way === 'manual' ? { method } : {}) }),
    )
  }

  // Render logic
  const paise = amountOf(text, r)
  const byHand = way === 'manual'
  const suggested = suggestedOf(r)
  const gateways = refundGateways(r.refundable)
  const copy = act.refundSheet
  const gateway = gateways.join(' + ')
  const words = {
    amount: money(paise ?? 0),
    gateway,
    method: copy.methods[method],
    name,
  }
  const told = r.kind === 'rto' ? copy.notTold : copy.told
  const body = [byHand ? copy.manualBody : copy.originalBody, told, copy.settles]
    .map((s) => fill(s, words))
    .join(' ')

  return (
    <ConfirmSheet
      open={open}
      danger
      title={paise === null ? copy.noAmount : fill(copy.title, words)}
      body={paise === null ? undefined : body}
      confirmLabel={
        paise === null ? copy.noAmount : fill(byHand ? copy.confirmManual : copy.confirm, words)
      }
      disabled={paise === null}
      busy={busy}
      error={error}
      onConfirm={handleConfirm}
      onClose={close}
    >
      {/* The amount cannot change while the refund is on its way. */}
      <View pointerEvents={busy ? 'none' : 'auto'} className="gap-4">
        <View className="gap-2">
          <PriceInput
            label={act.amount}
            text={text}
            placeholder="0"
            invalid={paise === null && text !== ''}
            onChange={setText}
            size="hero"
          />
          <Text className="px-1 font-body text-small text-muted">
            {fill(copy.suggested, { amount: money(suggested), max: money(r.refundablePaise) })}
          </Text>
        </View>
        {gateways.length > 0 ? (
          <ChoiceChips
            label={copy.way}
            options={[
              { value: 'original', label: fill(copy.original, { gateway }) },
              { value: 'manual', label: copy.manual },
            ]}
            value={way}
            disabled={busy}
            onChange={setWay}
          />
        ) : null}
        {byHand ? (
          <ChoiceChips
            label={copy.method}
            options={METHODS.map((value) => ({ value, label: copy.methods[value] }))}
            value={method}
            disabled={busy}
            onChange={setMethod}
          />
        ) : null}
      </View>
    </ConfirmSheet>
  )
}
