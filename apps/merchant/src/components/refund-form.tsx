import { Undo2 } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { refundHi } from '@/data/hi/refund'
import { returnsHi } from '@/data/hi/returns'
import { refundCopy } from '@/data/refund'
import { returnsCopy } from '@/data/returns'
import type { RefundAsk } from '@/hooks/use-refund'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import {
  type RefundPayment,
  type RefundWay,
  refundAmount,
  refundWays,
  tickedPaise,
} from '@/lib/refund-plan'
import { type RefundReason, reasonText } from '@/lib/refund-words'
import type { HandMethod } from '@/lib/return-types'
import { rupeesText, typedPaise } from '@/lib/rupees'
import type { OrderDetail } from '@/lib/types'
import ConfirmSheet from './confirm-sheet'
import PillButton from './pill-button'
import RefundAmountCard from './refund-amount-card'
import RefundItemsCard from './refund-items-card'
import RefundWayCard from './refund-way-card'
import Screen from './screen'
import StaggerItem from './stagger-item'

type RefundFormProps = {
  header: React.ReactNode
  order: OrderDetail
  name: string
  payments: RefundPayment[]
  /** The server says every gateway on the order can still take it back. */
  original: boolean
  busy: boolean
  error: string | null
  onSend: (ask: RefundAsk, onSettled: () => void) => void
}

/** The refund itself (Figma V2): how much, for what, where it goes, and a last look before it. */
export default function RefundForm({
  header,
  order,
  name,
  payments,
  original,
  busy,
  error,
  onSend,
}: RefundFormProps) {
  // Hooks
  const copy = useCopy(refundCopy, refundHi)
  const { act } = useCopy(returnsCopy, returnsHi)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [typed, setTyped] = useState<string | null>(null)
  const [paymentId, setPaymentId] = useState<string | null>(null)
  const [picked, setPicked] = useState<RefundWay | null>(null)
  const [method, setMethod] = useState<HandMethod>('upi')
  const [reason, setReason] = useState<RefundReason>('none')
  const [note, setNote] = useState('')
  const [asking, setAsking] = useState(false)

  // Event handlers
  const handleTick = (id: string) => {
    const next = new Set(ticked)
    if (!next.delete(id)) next.add(id)
    setTicked(next)
    setTyped(null)
  }
  const handlePayment = (id: string) => {
    setPaymentId(id)
    setPicked(null)
    setTyped(null)
  }
  const handleSend = () => {
    if (!payment || paise === null) return
    onSend(
      { payment, amountPaise: paise, way, method, reason: reasonText(reason, note, refundCopy) },
      () => setAsking(false),
    )
  }

  // Early returns
  const payment = payments.find((p) => p.id === paymentId) ?? payments[0]
  if (!payment) return null

  // Render logic
  const ways = refundWays(payment, order, original)
  const way = picked && ways.includes(picked) ? picked : (ways[0] ?? 'manual')
  const worth = tickedPaise(order, ticked)
  const suggested = Math.min(worth, payment.leftPaise)
  const paise = refundAmount(typed === null ? suggested : typedPaise(typed), payment)
  const invalid = typed !== null && typed !== '' && paise === null
  const words = {
    amount: money(paise ?? 0),
    name,
    gateway: payment.name,
    method: act.refundSheet.methods[method],
  }
  const action = fill(way === 'manual' ? copy.actionManual : copy.action, words)

  return (
    <Screen
      withTabBar={false}
      header={header}
      footer={
        <PillButton
          label={paise === null ? copy.actionNone : action}
          arrow
          icon={Undo2}
          disabled={paise === null || busy}
          onPress={() => setAsking(true)}
        />
      }
    >
      <StaggerItem index={0}>
        <RefundAmountCard
          payment={payment}
          suggestedPaise={suggested}
          capped={worth > payment.leftPaise}
          typed={typed}
          invalid={invalid}
          onType={setTyped}
          onEdit={() => setTyped(suggested > 0 ? rupeesText(suggested) : '')}
          onAll={() => setTyped(rupeesText(payment.leftPaise))}
        />
      </StaggerItem>
      {error && !asking ? (
        <View accessibilityRole="alert" className="rounded-tray bg-bad-soft p-4">
          <Text className="font-body-medium text-body text-bad-ink">{error}</Text>
        </View>
      ) : null}
      <StaggerItem index={1}>
        <RefundItemsCard order={order} ticked={ticked} onTick={handleTick} />
      </StaggerItem>
      <StaggerItem index={2}>
        <RefundWayCard
          payments={payments}
          payment={payment}
          ways={ways}
          way={way}
          method={method}
          reason={reason}
          note={note}
          onPayment={handlePayment}
          onWay={setPicked}
          onMethod={setMethod}
          onReason={setReason}
          onNote={setNote}
        />
      </StaggerItem>
      <ConfirmSheet
        open={asking}
        danger
        title={fill(copy.confirm.title, words)}
        body={`${fill(copy.confirm[way], words)} ${copy.confirm.foot}`}
        confirmLabel={action}
        disabled={paise === null}
        busy={busy}
        error={error}
        onConfirm={handleSend}
        onClose={() => setAsking(false)}
      />
    </Screen>
  )
}
