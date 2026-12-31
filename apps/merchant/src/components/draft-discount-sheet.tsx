import { useState } from 'react'
import { Text, View } from 'react-native'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { useOnce } from '@/hooks/use-once'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { codeState, type DraftDiscount, type DraftForm, lineInputs } from '@/lib/draft-form'
import { rupeesText, typedPaise } from '@/lib/rupees'
import ConfirmSheet from './confirm-sheet'
import PillButton from './pill-button'
import PriceInput from './price-input'
import SegmentedTabs from './segmented-tabs'
import StaggerItem from './stagger-item'
import TextField from './text-field'
import TrayCard from './tray-card'

type DraftDiscountSheetProps = {
  open: boolean
  form: DraftForm
  itemsPaise: number
  deliveryPaise: number
  onSave: (discount: DraftDiscount) => void
  onClose: () => void
}

/** Take something off: an amount, or one of the store's codes, which the store checks first. */
export default function DraftDiscountSheet({
  open,
  form,
  itemsPaise,
  deliveryPaise,
  onSave,
  onClose,
}: DraftDiscountSheetProps) {
  // Hooks
  const { discount: copy } = useCopy(newOrderCopy, newOrderHi)
  const { busy, run } = useOnce()
  const [now] = useState(form.discount)
  const [kind, setKind] = useState<'amount' | 'code'>(now.kind === 'code' ? 'code' : 'amount')
  const [amount, setAmount] = useState(now.kind === 'amount' ? rupeesText(now.paise) : '')
  const [label, setLabel] = useState(now.kind === 'amount' ? now.label : '')
  const [code, setCode] = useState(now.kind === 'code' ? now.code : '')
  const [error, setError] = useState<string | null>(null)

  // Helpers
  const finish = (discount: DraftDiscount) => {
    onSave(discount)
    onClose()
  }
  const typing = (set: (text: string) => void) => (text: string) => {
    setError(null)
    set(text)
  }

  // Event handlers
  const handleAmount = () => {
    const paise = typedPaise(amount)
    if (!paise) setError(copy.badAmount)
    else if (paise > itemsPaise) setError(copy.tooMuch)
    else finish({ kind: 'amount', paise, label: label.trim() })
  }
  const handleCode = () =>
    run(async () => {
      const typed = code.trim()
      if (!typed) {
        setError(copy.refused.invalid)
        return
      }
      try {
        const answer = await api.orders.checkDraftDiscount({
          code: typed,
          lines: lineInputs(form.items),
          email: form.customer?.email || null,
          stateCode: codeState(form),
          shippingPaise: deliveryPaise,
        })
        if (answer.ok) finish({ kind: 'code', code: answer.code })
        else setError(copy.refused[answer.reason])
      } catch (err) {
        setError(errorMessage(err) ?? copy.failed)
      }
    })

  return (
    <ConfirmSheet
      open={open}
      title={copy.title}
      body={copy.body}
      confirmLabel={copy.use}
      busy={busy}
      error={error}
      onConfirm={kind === 'amount' ? handleAmount : handleCode}
      onClose={onClose}
    >
      <SegmentedTabs
        value={kind}
        options={[
          { value: 'amount', label: copy.amount },
          { value: 'code', label: copy.code },
        ]}
        onChange={(next) => {
          setError(null)
          setKind(next)
        }}
      />
      {/* Keyed by the tab, so the fields of the one just picked come in again. */}
      <StaggerItem key={kind} index={0}>
        <TrayCard gapClass="gap-4">
          {kind === 'amount' ? (
            <>
              <View className="gap-2">
                <Text className="font-body-medium text-note text-ink">{copy.amount}</Text>
                <PriceInput
                  label={copy.amount}
                  text={amount}
                  placeholder="0"
                  invalid={error !== null}
                  onChange={typing(setAmount)}
                />
              </View>
              <TextField
                label={copy.reason}
                value={label}
                placeholder={copy.reasonPlaceholder}
                maxLength={120}
                onChangeText={setLabel}
              />
            </>
          ) : (
            <TextField
              label={copy.code}
              value={code}
              placeholder={copy.codePlaceholder}
              maxLength={60}
              onChangeText={(text) => typing(setCode)(text.toUpperCase())}
            />
          )}
        </TrayCard>
      </StaggerItem>
      {now.kind === 'none' ? null : (
        <PillButton
          label={copy.remove}
          tone="danger"
          disabled={busy}
          onPress={() => finish({ kind: 'none' })}
        />
      )}
    </ConfirmSheet>
  )
}
