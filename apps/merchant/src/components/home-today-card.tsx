import { Text, View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useTodayNumbers } from '@/hooks/use-home'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import ErrorCard from './error-card'
import Sparkline from './sparkline'
import TrayCard from './tray-card'

/** Shown while the numbers load. */
const EMPTY = '·'

/** "+18%" against yesterday; null when yesterday had nothing to compare with. */
function change(value: number, previous: number | null): string | null {
  if (!previous) return null
  const pct = Math.round(((value - previous) / previous) * 100)
  return `${pct >= 0 ? '+' : ''}${pct}%`
}

/** Home's big card (Figma P1): today's sales, the change, the hourly line and three numbers. */
export default function HomeTodayCard() {
  // Hooks
  const copy = useCopy(homeCopy, homeHi)
  const today = useTodayNumbers()

  // Early returns
  if (today.isError) {
    const forbidden = (today.error as { code?: unknown }).code === 'FORBIDDEN'
    return (
      <ErrorCard
        message={forbidden ? copy.salesHidden : errorMessage(today.error)}
        onRetry={forbidden ? undefined : () => today.refetch()}
      />
    )
  }

  // Render logic
  const m = today.data?.metrics
  const sales = m?.sales.value ?? 0
  const delta = m ? change(m.sales.value, m.sales.previous) : null
  const up = delta ? !delta.startsWith('-') : true
  const stats = [
    { label: copy.orders, value: m ? count(m.orders.value) : EMPTY },
    { label: copy.visitors, value: m ? count(m.visitors.value) : EMPTY },
    { label: copy.conversion, value: m ? `${m.conversion.value}%` : EMPTY },
  ]

  return (
    <TrayCard inset="hero" gapClass="gap-1.5">
      <View className="flex-row items-center">
        <View className="rounded-full bg-chip px-[0.5625rem] py-1">
          <Text className="font-body-medium text-micro tracking-eyebrow text-muted">
            {copy.today}
          </Text>
        </View>
        <View className="flex-1" />
        <View className="flex-row items-center gap-1.5">
          <View className="size-1.5 rounded-full bg-dot-ok" />
          <Text className="font-body-medium text-small text-muted">{copy.live}</Text>
        </View>
      </View>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        className={`font-body-semibold text-hero tracking-hero text-ink ${today.isPending ? 'opacity-30' : ''}`}
      >
        {money(sales)}
      </Text>
      {delta ? (
        <View className="flex-row items-center gap-1.5">
          <Text className={`font-body-medium text-note ${up ? 'text-ok' : 'text-bad'}`}>
            {delta}
          </Text>
          <Text className="font-body text-note text-muted">{copy.vsYesterday}</Text>
        </View>
      ) : null}
      <Sparkline values={m?.sales.series ?? []} />
      <View className="flex-row pt-1.5">
        {stats.map((s) => (
          <View key={s.label} className="flex-1 gap-[0.1875rem]">
            <Text className="font-body text-tiny text-muted">{s.label}</Text>
            <Text className="font-body-semibold text-stat text-ink">{s.value}</Text>
          </View>
        ))}
      </View>
    </TrayCard>
  )
}
