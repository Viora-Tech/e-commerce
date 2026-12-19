import { Repeat } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { customersCopy } from '@/data/customers'
import { customersHi } from '@/data/hi/customers'
import { useCustomerOverview, useCustomerStats } from '@/hooks/use-customers'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import AnimatedNumber from './animated-number'
import ErrorCard from './error-card'
import IconTile from './icon-tile'
import SkeletonBlock from './skeleton-block'
import Sparkline from './sparkline'
import StatStrip from './stat-strip'
import TrayCard from './tray-card'

const percent = (n: number) => `${n}%`

/** The top of Customers (Figma V2): how many of the week's buyers came back, and the totals. */
export default function CustomersHeroCard() {
  // Hooks
  const copy = useCopy(customersCopy, customersHi)
  const overview = useCustomerOverview()
  const stats = useCustomerStats()

  // Early returns
  if (overview.isError) {
    return <ErrorCard message={errorMessage(overview.error)} onRetry={() => overview.refetch()} />
  }

  // Render logic
  const { hero } = copy
  const o = overview.data
  const s = stats.data
  const share = o && o.activeCustomers > 0 ? o.repeatCustomers / o.activeCustomers : 0
  const line =
    o && o.activeCustomers > 0
      ? fill(hero.body, { n: count(o.repeatCustomers), m: count(o.activeCustomers) })
      : hero.none
  const strip = s ? (
    <StatStrip
      stats={[
        { key: 'total', value: count(s.total), label: hero.total },
        { key: 'average', value: money(s.averageLifetimePaise), label: hero.average },
        { key: 'new', value: count(s.newThisMonth), label: hero.new },
      ]}
    />
  ) : undefined

  return (
    <TrayCard inset="hero" gapClass="gap-2" edge={hero.edge} strip={strip}>
      <View className="flex-row items-center gap-3 pt-1">
        <IconTile icon={Repeat} tone="raised" />
        <Text className="min-w-0 flex-1 font-body-medium text-body text-muted">{hero.title}</Text>
      </View>
      {o ? (
        <>
          <AnimatedNumber
            value={Math.round(share * 100)}
            format={percent}
            className="font-body-semibold text-hero tracking-hero text-ink"
          />
          <Text className="font-body text-small text-muted">{line}</Text>
          {o.repeatCustomers > 0 ? <Sparkline values={o.thisWeek.repeatCustomers} /> : null}
        </>
      ) : (
        <>
          <SkeletonBlock className="my-2.5 h-10 w-2/5 rounded-tile" />
          <SkeletonBlock className="h-3 w-3/5 rounded-full" />
        </>
      )}
    </TrayCard>
  )
}
