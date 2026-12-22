import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { customersCopy } from '@/data/customers'
import { customersHi } from '@/data/hi/customers'
import { useCopy } from '@/lib/copy'
import { money, shortDate } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { isCod } from '@/lib/order-status'
import type { RiskOrder } from '@/lib/people-types'
import { TABULAR } from '@/lib/theme'
import AvatarInitial from './avatar-initial'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type RiskOrderRowProps = { order: RiskOrder }

/** A customer whose open order may come back undelivered: opens them, or the order for a guest. */
export default function RiskOrderRow({ order }: RiskOrderRowProps) {
  // Hooks
  const copy = useCopy(customersCopy, customersHi)
  const router = useRouter()

  // Event handlers
  const handlePress = () =>
    order.customerId
      ? router.push({ pathname: '/customer/[id]', params: { id: order.customerId } })
      : router.push({ pathname: '/order/[id]', params: { id: order.id } })

  // Render logic
  const name = order.customerName ?? order.email ?? copy.unnamed
  const sub = [`#${order.number}`, shortDate(order.placedAt), isCod(order) ? copy.risk.cod : null]

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={handlePress}
      className="flex-row gap-3 rounded-field p-3 active:bg-chip"
    >
      <AvatarInitial name={name} />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-baseline gap-3">
          <Text
            numberOfLines={1}
            className="min-w-0 flex-1 font-body-semibold text-row tracking-name text-ink"
          >
            {name}
          </Text>
          <Text style={TABULAR} className="font-body-semibold text-row tracking-name text-ink">
            {money(order.totalPaise)}
          </Text>
        </View>
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {sub.filter(Boolean).join(' · ')}
        </Text>
        <View className="flex-row flex-wrap gap-1.5 pt-1">
          <StatusChip tone="bad" label={copy.risk.high} />
          {order.verification === 'unconfirmed' ? (
            <StatusChip tone="warn" label={copy.risk.unconfirmed} />
          ) : null}
        </View>
      </View>
    </PressScale>
  )
}
