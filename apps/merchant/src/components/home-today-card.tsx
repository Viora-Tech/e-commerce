import { useRouter } from 'expo-router'
import { IndianRupee } from 'lucide-react-native'
import { Text, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useLastWeekSales, useTodayNumbers } from '@/hooks/use-home'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, istHour, istWeekday, money } from '@/lib/format'
import { EASE_OUT } from '@/lib/motion'
import { changeByHour } from '@/lib/sales-change'
import AnimatedNumber from './animated-number'
import ErrorCard from './error-card'
import IconTile from './icon-tile'
import PressScale from './press-scale'
import SkeletonBlock from './skeleton-block'
import Sparkline from './sparkline'
import StatusChip from './status-chip'
import TrayCard from './tray-card'

/** Skeleton to content: the numbers fade in where the grey shapes were. */
const REVEAL = FadeIn.duration(240).easing(EASE_OUT)

/** Conversion as the API gives it, e.g. "2.4%" (the count-up steps are whole numbers). */
function percent(value: number): string {
  return `${value}%`
}

/** Home's hero card (Figma V2): today's sales, the change, the graph and three numbers. */
export default function HomeTodayCard() {
  // Hooks
  const copy = useCopy(homeCopy, homeHi)
  const today = useTodayNumbers()
  const lastWeek = useLastWeekSales()
  const router = useRouter()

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
  const hour = istHour()
  const delta =
    m && lastWeek.data
      ? changeByHour(m.sales.series, lastWeek.data.metrics.sales.series, hour)
      : null
  const stats = [
    { key: 'orders', label: copy.orders, value: m?.orders.value, format: count },
    { key: 'visitors', label: copy.visitors, value: m?.visitors.value, format: count },
    { key: 'conversion', label: copy.conversion, value: m?.conversion.value, format: percent },
  ]
  const strip = (
    <View className="flex-1 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
      {stats.map((s) => (
        <View key={s.key} className="flex-row items-baseline gap-1.5">
          {s.value === undefined ? (
            <SkeletonBlock className="h-3.5 w-20 rounded-full" />
          ) : (
            <>
              <AnimatedNumber
                value={s.value}
                format={s.format}
                className="font-body-semibold text-row text-ink"
              />
              <Text className="font-body text-small text-muted">{s.label}</Text>
            </>
          )}
        </View>
      ))}
    </View>
  )

  return (
    <TrayCard inset="hero" gapClass="gap-2" edge={copy.today} strip={strip}>
      <View className="flex-row items-center gap-3">
        <IconTile icon={IndianRupee} tone="raised" />
        <Text className="min-w-0 flex-1 font-body-medium text-body text-muted">
          {copy.salesToday}
        </Text>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel={copy.openLive}
          hitSlop={12}
          onPress={() => router.push('/live')}
          className="flex-row items-center gap-1.5 rounded-full bg-tile px-2.5 py-1"
        >
          <View className="size-1.5 rounded-full bg-night-accent" />
          <Text className="font-body-medium text-mini text-on-tile">{copy.live}</Text>
        </PressScale>
      </View>
      {m ? (
        <Animated.View entering={REVEAL}>
          <AnimatedNumber
            value={m.sales.value}
            format={money}
            numberOfLines={1}
            adjustsFontSizeToFit
            className="font-body-semibold text-hero tracking-hero text-ink"
          />
        </Animated.View>
      ) : (
        <View className="h-[3.9375rem] justify-center">
          <SkeletonBlock className="h-10 w-3/5 rounded-tile" />
        </View>
      )}
      {delta ? (
        <View className="flex-row flex-wrap items-center gap-2">
          <StatusChip tone={delta.startsWith('-') ? 'bad' : 'ok'} label={delta} dot={false} />
          <Text className="font-body text-small text-muted">
            {fill(copy.vsLastWeek, { day: copy.weekdays[istWeekday()] })}
          </Text>
        </View>
      ) : null}
      {m ? (
        <Animated.View entering={REVEAL}>
          <Sparkline values={m.sales.series.slice(0, hour + 1)} />
        </Animated.View>
      ) : (
        <SkeletonBlock className="h-[3.875rem] rounded-tile" />
      )}
    </TrayCard>
  )
}
