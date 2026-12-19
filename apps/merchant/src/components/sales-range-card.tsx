import { useState } from 'react'
import { Text, View } from 'react-native'
import { analyticsCopy } from '@/data/analytics'
import { analyticsHi } from '@/data/hi/analytics'
import { type AnalyticsRange, bestBar, changePercent, type SalesBar } from '@/lib/analytics-range'
import { fill, useCopy } from '@/lib/copy'
import { barWhen, money } from '@/lib/format'
import AnimatedNumber from './animated-number'
import BarChart from './bar-chart'
import ChangeChip from './change-chip'
import TrayCard from './tray-card'

type SalesRangeCardProps = {
  range: AnalyticsRange
  sales: { value: number; previous: number | null }
  bars: SalesBar[]
}

/** Total sales of the range with a bar for every hour, day or week; tap one for its amount. */
export default function SalesRangeCard({ range, sales, bars }: SalesRangeCardProps) {
  // Hooks
  const copy = useCopy(analyticsCopy, analyticsHi)
  const [picked, setPicked] = useState<number | null>(null)

  // Helpers
  const whenOf = (b: SalesBar) =>
    b.kind === 'week' ? fill(copy.week, { day: barWhen(b) }) : barWhen(b)

  // Render logic
  const best = bestBar(bars)
  const bestOne = bars[best]
  const shown = picked === null ? undefined : bars[picked]
  const edge = bestOne ? fill(copy.best[bestOne.kind], { when: barWhen(bestOne) }) : undefined
  const change = changePercent(sales.value, sales.previous)
  const strip = (
    <View className="flex-1 flex-row items-baseline justify-between gap-3">
      <Text className="font-body text-small text-muted">
        {shown ? whenOf(shown) : copy.tapHint}
      </Text>
      {shown ? (
        <Text className="font-body-semibold text-row text-ink">{money(shown.value)}</Text>
      ) : null}
    </View>
  )

  return (
    <TrayCard inset="hero" gapClass="gap-2" edge={edge} strip={bestOne ? strip : undefined}>
      <Text className="font-body-medium text-body text-muted">{copy.sales}</Text>
      <AnimatedNumber
        value={sales.value}
        format={money}
        numberOfLines={1}
        adjustsFontSizeToFit
        className="font-body-semibold text-hero tracking-hero text-ink"
      />
      {change === null ? null : (
        <View className="flex-row flex-wrap items-center gap-2">
          <ChangeChip change={change} />
          <Text className="font-body text-small text-muted">{copy.before[range]}</Text>
        </View>
      )}
      {bestOne ? (
        <View className="pt-2">
          <BarChart
            bars={bars.map((b) => ({
              key: b.key,
              value: b.value,
              label: fill(copy.barLabel, { when: whenOf(b), amount: money(b.value) }),
            }))}
            strong={picked ?? best}
            onPick={setPicked}
          />
        </View>
      ) : (
        <Text className="font-body text-note text-muted">{copy.noSales}</Text>
      )}
    </TrayCard>
  )
}
