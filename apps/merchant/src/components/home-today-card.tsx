import { Text, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useTodayNumbers } from '@/hooks/use-home'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import { EASE_OUT } from '@/lib/motion'
import AnimatedNumber from './animated-number'
import ErrorCard from './error-card'
import SkeletonBlock from './skeleton-block'
import Sparkline from './sparkline'
import TrayCard from './tray-card'

/** Skeleton to content: the numbers fade in where the grey shapes were. */
const REVEAL = FadeIn.duration(240).easing(EASE_OUT)

/** "+18%" against yesterday; null when yesterday had nothing to compare with. */
function change(value: number, previous: number | null): string | null {
  if (!previous) return null
  const pct = Math.round(((value - previous) / previous) * 100)
  return `${pct >= 0 ? '+' : ''}${pct}%`
}

/** Conversion as the API gives it, e.g. "2.4%" (the count-up steps are whole numbers). */
function percent(value: number): string {
  return `${value}%`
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
  const stats = m
    ? [
        { label: copy.orders, value: m.orders.value, format: count },
        { label: copy.visitors, value: m.visitors.value, format: count },
        { label: copy.conversion, value: m.conversion.value, format: percent },
      ]
    : [
        { label: copy.orders, value: null, format: count },
        { label: copy.visitors, value: null, format: count },
        { label: copy.conversion, value: null, format: percent },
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
      {m ? (
        <Animated.View entering={REVEAL}>
          <AnimatedNumber
            value={sales}
            format={money}
            numberOfLines={1}
            adjustsFontSizeToFit
            className="font-body-semibold text-hero tracking-hero text-ink"
          />
        </Animated.View>
      ) : (
        <View className="h-[3.4375rem] justify-center">
          <SkeletonBlock className="h-9 w-3/5 rounded-tile" />
        </View>
      )}
      {delta ? (
        <View className="flex-row items-center gap-1.5">
          <Text className={`font-body-medium text-note ${up ? 'text-ok' : 'text-bad'}`}>
            {delta}
          </Text>
          <Text className="font-body text-note text-muted">{copy.vsYesterday}</Text>
        </View>
      ) : null}
      {m ? (
        <Animated.View entering={REVEAL}>
          <Sparkline values={m.sales.series} />
        </Animated.View>
      ) : (
        <SkeletonBlock className="h-[2.875rem] rounded-tile" />
      )}
      <View className="flex-row pt-1.5">
        {stats.map((s) => (
          <View key={s.label} className="flex-1 gap-[0.1875rem]">
            <Text className="font-body text-tiny text-muted">{s.label}</Text>
            {s.value === null ? (
              <View className="h-[1.6875rem] justify-center">
                <SkeletonBlock className="h-3.5 w-12 rounded-full" />
              </View>
            ) : (
              <Animated.View entering={REVEAL}>
                <AnimatedNumber
                  value={s.value}
                  format={s.format}
                  className="font-body-semibold text-stat text-ink"
                />
              </Animated.View>
            )}
          </View>
        ))}
      </View>
    </TrayCard>
  )
}
