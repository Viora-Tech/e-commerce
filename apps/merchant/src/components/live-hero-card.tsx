import { Text, View } from 'react-native'
import { analyticsCopy } from '@/data/analytics'
import { analyticsHi } from '@/data/hi/analytics'
import type { LiveNow } from '@/hooks/use-analytics'
import { useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import AnimatedNumber from './animated-number'
import BarChart from './bar-chart'
import StatStrip from './stat-strip'
import TrayCard from './tray-card'

type LiveHeroCardProps = { live: LiveNow }

/** The black card of Live view (Figma V2): visitors, minute by minute, and the last hour. */
export default function LiveHeroCard({ live }: LiveHeroCardProps) {
  // Hooks
  const { live: copy } = useCopy(analyticsCopy, analyticsHi)

  // Render logic
  const minutes = live.visitors.perMinute
  const stats = [
    { key: 'carts', value: count(live.activeCarts), label: copy.carts },
    { key: 'orders', value: count(live.ordersLastHour), label: copy.orders },
    { key: 'revenue', value: money(live.revenueLastHourPaise), label: copy.revenue },
  ]

  return (
    <TrayCard
      tone="night"
      inset="hero"
      gapClass="gap-2"
      edge={copy.badge}
      strip={<StatStrip stats={stats} />}
    >
      <Text className="font-body-medium text-body text-night-muted">{copy.visitors}</Text>
      <AnimatedNumber
        value={live.visitors.last30}
        format={count}
        className="font-body-semibold text-hero tracking-hero text-on-night"
      />
      <View accessible accessibilityRole="image" accessibilityLabel={copy.chart}>
        <BarChart
          onNight
          strong={minutes.length - 1}
          bars={minutes.map((value, i) => ({ key: String(i), value, label: '' }))}
        />
      </View>
      <View className="flex-row justify-between">
        <Text className="font-body text-small text-night-muted">{copy.from}</Text>
        <Text className="font-body text-small text-night-muted">{copy.to}</Text>
      </View>
    </TrayCard>
  )
}
