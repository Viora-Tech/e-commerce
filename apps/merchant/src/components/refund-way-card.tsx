import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { refundHi } from '@/data/hi/refund'
import { returnsHi } from '@/data/hi/returns'
import { ordersCopy } from '@/data/orders'
import { refundCopy } from '@/data/refund'
import { returnsCopy } from '@/data/returns'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import type { RefundPayment, RefundWay } from '@/lib/refund-plan'
import { type RefundReason, wayHint, wayLabel } from '@/lib/refund-words'
import type { HandMethod } from '@/lib/return-types'
import ChoiceChips from './choice-chips'
import Divider from './divider'
import NoteField from './note-field'
import TrayCard from './tray-card'

type RefundWayCardProps = {
  payments: RefundPayment[]
  payment: RefundPayment
  ways: RefundWay[]
  way: RefundWay
  method: HandMethod
  reason: RefundReason
  note: string
  onPayment: (id: string) => void
  onWay: (way: RefundWay) => void
  onMethod: (method: HandMethod) => void
  onReason: (reason: RefundReason) => void
  onNote: (note: string) => void
}

const METHODS: HandMethod[] = ['upi', 'bank_transfer', 'cash', 'cheque', 'other']
const REASONS = ['damaged', 'wrong', 'other'] as const

/** Where the money goes and why (Figma V2): only the ways the server allows for this payment. */
export default function RefundWayCard({
  payments,
  payment,
  ways,
  way,
  method,
  reason,
  note,
  onPayment,
  onWay,
  onMethod,
  onReason,
  onNote,
}: RefundWayCardProps) {
  // Hooks
  const copy = useCopy(refundCopy, refundHi)
  const { detail } = useCopy(ordersCopy, ordersHi)
  const { act } = useCopy(returnsCopy, returnsHi)

  return (
    <TrayCard gapClass="gap-3.5">
      {payments.length > 1 ? (
        <>
          <ChoiceChips
            label={copy.payments}
            options={payments.map((p) => ({
              value: p.id,
              label: fill(copy.payment, { name: p.name, amount: money(p.leftPaise) }),
            }))}
            value={payment.id}
            onChange={onPayment}
          />
          <Text className="font-body text-small text-muted">{copy.paymentsNote}</Text>
          <Divider />
        </>
      ) : null}
      <View className="gap-2.5">
        <ChoiceChips
          label={copy.way}
          options={ways.map((w) => ({
            value: w,
            label: wayLabel(w, payment, copy, detail.methods),
          }))}
          value={way}
          onChange={onWay}
        />
        <Text accessibilityLiveRegion="polite" className="font-body text-small text-muted">
          {wayHint(way, payment, copy, detail.methods)}
        </Text>
      </View>
      {way === 'manual' ? (
        <ChoiceChips
          label={copy.method}
          options={METHODS.map((value) => ({ value, label: act.refundSheet.methods[value] }))}
          value={method}
          onChange={onMethod}
        />
      ) : null}
      <Divider />
      <ChoiceChips<RefundReason>
        label={copy.reason}
        options={REASONS.map((value) => ({ value, label: copy.reasons[value] }))}
        value={reason}
        // A second tap takes the answer back: a reason is not asked for.
        onChange={(next) => onReason(next === reason ? 'none' : next)}
      />
      {reason === 'other' ? (
        <NoteField
          label={copy.reasonNote}
          value={note}
          placeholder={copy.reasonPlaceholder}
          maxLength={500}
          onChange={onNote}
        />
      ) : null}
    </TrayCard>
  )
}
