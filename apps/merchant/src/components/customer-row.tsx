import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { customersCopy } from '@/data/customers'
import { customersHi } from '@/data/hi/customers'
import { useCopy } from '@/lib/copy'
import { type CustomerMark, customerMarks, customerName, ordersWord } from '@/lib/customer-words'
import { money, shortDate } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import type { Tone } from '@/lib/order-status'
import type { CustomerListItem } from '@/lib/people-types'
import { TABULAR } from '@/lib/theme'
import AvatarInitial from './avatar-initial'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type CustomerRowProps = { customer: CustomerListItem }

const TONE: Record<CustomerMark, Tone> = { repeat: 'ok', new: 'info', business: 'idle' }

/** One customer in a list (Figma V2): name, what they spent, city, orders and their chips. */
export default function CustomerRow({ customer }: CustomerRowProps) {
  // Hooks
  const copy = useCopy(customersCopy, customersHi)
  const router = useRouter()

  // Event handlers
  const handlePress = () => router.push({ pathname: '/customer/[id]', params: { id: customer.id } })

  // Render logic
  const name = customerName(customer, copy)
  const marks = customerMarks(customer)
  const sub = [
    customer.city,
    ordersWord(customer.orderCount, copy),
    customer.lastOrderAt ? shortDate(customer.lastOrderAt) : null,
  ]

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
          {customer.orderCount > 0 ? (
            <Text style={TABULAR} className="font-body-semibold text-row tracking-name text-ink">
              {money(customer.spentPaise)}
            </Text>
          ) : null}
        </View>
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {sub.filter(Boolean).join(' · ')}
        </Text>
        {marks.length > 0 ? (
          <View className="flex-row flex-wrap gap-1.5 pt-1">
            {marks.map((m) => (
              <StatusChip key={m} tone={TONE[m]} label={copy[m]} />
            ))}
          </View>
        ) : null}
      </View>
    </PressScale>
  )
}
