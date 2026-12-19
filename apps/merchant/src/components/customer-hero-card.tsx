import { IndianRupee } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { customersCopy } from '@/data/customers'
import { customersHi } from '@/data/hi/customers'
import { useCustomerCredit } from '@/hooks/use-customers'
import { fill, useCopy } from '@/lib/copy'
import { customerFacts } from '@/lib/customer-words'
import { count, money } from '@/lib/format'
import type { CustomerDetail } from '@/lib/people-types'
import AnimatedNumber from './animated-number'
import IconTile from './icon-tile'
import StatStrip from './stat-strip'
import StatusChip from './status-chip'
import TrayCard from './tray-card'

type CustomerHeroCardProps = { customer: CustomerDetail }

/** The customer page's hero (Figma V2): what they spent in all, and how their orders went. */
export default function CustomerHeroCard({ customer }: CustomerHeroCardProps) {
  // Hooks
  const copy = useCopy(customersCopy, customersHi)
  const credit = useCustomerCredit(customer.id)

  // Render logic
  const { detail } = copy
  const { orderCount, spentPaise, averagePaise } = customer.totals
  const facts = customerFacts(customer)
  const stats = [
    {
      key: 'orders',
      value: count(orderCount),
      label: orderCount === 1 ? detail.orderOne : detail.orders,
    },
  ]
  if (facts.returns > 0) {
    stats.push({
      key: 'returns',
      value: count(facts.returns),
      label: facts.returns === 1 ? detail.returnOne : detail.returns,
    })
  }
  if (credit.data) stats.push({ key: 'credit', value: money(credit.data), label: detail.credit })

  return (
    <TrayCard
      inset="hero"
      gapClass="gap-2"
      edge={detail.lifetime}
      strip={<StatStrip stats={stats} />}
    >
      <View className="flex-row items-center gap-3 pt-1">
        <IconTile icon={IndianRupee} tone="raised" />
        <Text className="min-w-0 flex-1 font-body-medium text-body text-muted">
          {detail.totalSpent}
        </Text>
        {facts.withMethod > 0 ? (
          <StatusChip
            tone={facts.prepaid === 0 ? 'idle' : 'ok'}
            label={fill(detail.prepaid, { n: facts.prepaid, m: facts.withMethod })}
          />
        ) : null}
      </View>
      <AnimatedNumber
        value={spentPaise}
        format={money}
        numberOfLines={1}
        adjustsFontSizeToFit
        className="font-body-semibold text-hero tracking-hero text-ink"
      />
      <View className="flex-row flex-wrap items-center gap-2">
        {averagePaise > 0 ? (
          <Text className="font-body text-small text-muted">
            {fill(detail.average, { amount: money(averagePaise) })}
          </Text>
        ) : null}
        {facts.undelivered > 0 ? (
          <StatusChip tone="bad" label={fill(detail.undelivered, { n: facts.undelivered })} />
        ) : null}
      </View>
    </TrayCard>
  )
}
