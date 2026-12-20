import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { isCod, paymentChip, waitsForYes } from '@/lib/order-status'
import type { OrderDetail } from '@/lib/types'
import Eyebrow from './eyebrow'
import MoneyLine from './money-line'
import StatusChip from './status-chip'
import TrayCard from './tray-card'

type OrderPaymentCardProps = { order: OrderDetail }

/** How the money stands (read only): status, the way they paid and what has come in. */
export default function OrderPaymentCard({ order }: OrderPaymentCardProps) {
  // Hooks
  const copy = useCopy(ordersCopy, ordersHi)

  // Render logic
  const chip = paymentChip({ ...order, toConfirm: waitsForYes(order.codVerification) })
  const method = isCod(order) ? copy.detail.codMethod : copy.detail.onlineMethod

  return (
    <TrayCard gapClass="gap-2.5">
      <Eyebrow>{copy.detail.payment}</Eyebrow>
      <View className="flex-row items-center justify-between gap-3">
        <Text className="min-w-0 flex-1 font-body-medium text-row text-ink">{method}</Text>
        <StatusChip tone={chip.tone} label={copy.status[chip.key]} />
      </View>
      <MoneyLine label={copy.detail.received} value={money(order.balance.capturedPaise)} />
    </TrayCard>
  )
}
