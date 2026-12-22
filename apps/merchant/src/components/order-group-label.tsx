import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { ordersCopy } from '@/data/orders'
import { fill, useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import { TABULAR } from '@/lib/theme'

type OrderGroupLabelProps = {
  label: string
  /** The day's money and orders; left out while part of the day is still to load. */
  totals?: { paise: number; orders: number }
}

/** The line above a day's orders (Figma V2): the day, and what came in on it. */
export default function OrderGroupLabel({ label, totals }: OrderGroupLabelProps) {
  // Hooks
  const copy = useCopy(ordersCopy, ordersHi)

  return (
    <View className="flex-row items-baseline justify-between gap-3 px-2 pt-1">
      <Text className="font-body-medium text-eyebrow uppercase tracking-eyebrow text-muted">
        {label}
      </Text>
      {totals && totals.orders > 0 ? (
        <Text numberOfLines={1} style={TABULAR} className="font-body-medium text-small text-muted">
          {money(totals.paise)}
          {' · '}
          {totals.orders === 1 ? copy.orderOne : fill(copy.orders, { n: count(totals.orders) })}
        </Text>
      ) : null}
    </View>
  )
}
