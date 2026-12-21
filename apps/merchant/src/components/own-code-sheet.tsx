import { useState } from 'react'
import { Share, Text, View } from 'react-native'
import { discountsCopy } from '@/data/discounts'
import { discountsHi } from '@/data/hi/discounts'
import { useMakeCode } from '@/hooks/use-make-code'
import { fill, useCopy } from '@/lib/copy'
import { discountValue } from '@/lib/discount-words'
import { shortDate } from '@/lib/format'
import { ENDS, GIVES, type OwnCode, ownDiscount } from '@/lib/own-code'
import BottomSheet from './bottom-sheet'
import ChoiceChips from './choice-chips'
import ConfirmPanel from './confirm-panel'
import SwitchRow from './switch-row'
import TextField from './text-field'
import TrayCard from './tray-card'

type OwnCodeSheetProps = { open: boolean; onClose: () => void }

const START: OwnCode = {
  code: '',
  gives: 'percent',
  amount: '10',
  ends: 'never',
  oncePerCustomer: true,
}
const CODE_MAX = 40

/** The "+" of Discounts (Figma V2): a code of the member's own words, for everyone. */
export default function OwnCodeSheet({ open, onClose }: OwnCodeSheetProps) {
  // Hooks
  const copy = useCopy(discountsCopy, discountsHi)
  const { busy, step, error, setError, make } = useMakeCode(onClose)
  const [form, setForm] = useState(START)
  const [now] = useState(() => new Date())

  // Event handlers
  const handleChange = (change: Partial<OwnCode>) => {
    setError(null)
    setForm({ ...form, ...change })
  }
  const handleGives = (gives: OwnCode['gives']) =>
    handleChange({ gives, amount: gives === 'fixed' ? '200' : '10' })
  const handleMake = () => {
    if ('problem' in asked) setError(own.problems[asked.problem])
    else make(asked.input)
  }
  const handleShare = () => {
    Share.share({ message: fill(endsAt ? own.messageUntil : own.message, words) }).catch(
      () => undefined,
    )
  }

  // Render logic
  const { own, quick } = copy
  const asked = ownDiscount(form, now)
  const endsAt = 'input' in asked ? asked.input.endsAt : null
  const words = {
    code: form.code.trim().toUpperCase(),
    value: 'input' in asked ? discountValue(asked.input, copy.value) : '',
    when: endsAt ? shortDate(endsAt) : '',
  }
  const ready = step === 'ready'

  return (
    <BottomSheet open={open} busy={busy} onClose={onClose}>
      <ConfirmPanel
        title={ready ? fill(quick.readyTitle, words) : own.title}
        body={ready ? fill(endsAt ? own.readyUntil : own.ready, words) : own.body}
        confirmLabel={ready ? quick.share : quick.confirm}
        cancelLabel={ready ? quick.done : undefined}
        disabled={step === 'lost'}
        busy={busy}
        error={error}
        onConfirm={ready ? handleShare : handleMake}
        onClose={onClose}
      >
        {ready ? null : (
          <TrayCard gapClass="gap-5">
            <TextField
              label={own.code}
              value={form.code}
              placeholder={own.codePlaceholder}
              maxLength={CODE_MAX}
              onChangeText={(code) => handleChange({ code: code.toUpperCase() })}
            />
            <ChoiceChips
              label={quick.label}
              options={GIVES.map((value) => ({ value, label: own.gives[value] }))}
              value={form.gives}
              onChange={handleGives}
            />
            {form.gives === 'free_shipping' ? null : (
              <TextField
                label={own.amounts[form.gives]}
                value={form.amount}
                keyboardType="decimal-pad"
                maxLength={9}
                onChangeText={(amount) => handleChange({ amount })}
              />
            )}
            <ChoiceChips
              label={own.ends}
              options={ENDS.map((value) => ({ value, label: own.endings[value] }))}
              value={form.ends}
              onChange={(ends) => handleChange({ ends })}
            />
            <SwitchRow
              label={own.once}
              body={own.onceBody}
              value={form.oncePerCustomer}
              onChange={(oncePerCustomer) => handleChange({ oncePerCustomer })}
            />
            {words.value ? (
              <View className="rounded-tile bg-chip p-3">
                <Text className="font-body-medium text-note text-ink">
                  {fill(own.says, { value: words.value })}
                </Text>
              </View>
            ) : null}
          </TrayCard>
        )}
      </ConfirmPanel>
    </BottomSheet>
  )
}
