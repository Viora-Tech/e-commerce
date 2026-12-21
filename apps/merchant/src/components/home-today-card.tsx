import { useRouter } from 'expo-router'
import { IndianRupee } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useLastWeekNumbers, useTodayNumbers } from '@/hooks/use-home'
import { useMay } from '@/hooks/use-member'
import { isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, istHour, istWeekday, money } from '@/lib/format'
import { CARD_PRESS_SCALE, REVEAL } from '@/lib/motion'
import { changeByHour } from '@/lib/sales-change'
import AnimatedNumber from './animated-number'
import ErrorCard from './error-card'
import IconTile from './icon-tile'
import PressScale from './press-scale'
import SkeletonBlock from './skeleton-block'
import Sparkline from './sparkline'
import StatusChip from './status-chip'
import TodayFigure from './today-figure'
import TrayCard from './tray-card'

/** Conversion as the API gives it, e.g. "2.4%" (the count-up steps are whole numbers). */
function percent(value: number): string {
  return `${value}%`
}

type Line = 'sales' | 'orders' | 'sessions' | 'conversion'

/**
 * Home's hero card (Figma V3): today's sales, the change and the graph. A tap on orders, visits or
 * bought draws that line instead. Visits are sessions: the count of people has no hours, and
 * "bought" is worked out of sessions too.
 */
export default function HomeTodayCard() {
  // Hooks
  const copy = useCopy(homeCopy, homeHi)
  const allowed = useMay('analytics.read')
  const today = useTodayNumbers(allowed)
  const lastWeek = useLastWeekNumbers(allowed)
  const router = useRouter()
  const [line, setLine] = useState<Line>('sales')

  // Event handlers
  const handleLine = (next: Line) => () => setLine(next === line ? 'sales' : next)

  // Early returns
  if (!allowed) return null
  if (today.isError && !today.data) {
    return isUnsure(today.error) ? (
      <ErrorCard message={errorMessage(today.error)} onRetry={() => today.refetch()} />
    ) : null
  }

  // Render logic
  const { figures: words } = copy
  const m = today.data?.metrics
  const hour = istHour()
  const delta =
    m && lastWeek.data
      ? changeByHour(m.sales.series, lastWeek.data.metrics.sales.series, hour)
      : null
  const flat = delta === '+0%'
  const stats = [
    {
      key: 'orders' as const,
      label: m?.orders.value === 1 ? words.order : words.orders,
      format: count,
    },
    {
      key: 'sessions' as const,
      label: m?.sessions.value === 1 ? words.visit : words.visits,
      format: count,
    },
    { key: 'conversion' as const, label: words.bought, format: percent },
  ]
  const lineWords = {
    orders: words.ordersLine,
    sessions: words.visitsLine,
    conversion: words.boughtLine,
  }
  const strip = (
    // Past the strip's own padding, so the three pills line up with the card above.
    <View className="-mx-2.5 flex-1 flex-row gap-[0.3125rem]">
      {stats.map((s) => (
        <TodayFigure
          key={s.key}
          value={m?.[s.key].value}
          label={s.label}
          format={s.format}
          on={line === s.key}
          hint={words.show}
          onPress={handleLine(s.key)}
        />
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
          <PressScale
            scale={CARD_PRESS_SCALE}
            accessibilityRole="button"
            accessibilityLabel={`${copy.salesToday}, ${money(m.sales.value)}`}
            accessibilityHint={copy.openAnalytics}
            onPress={() => router.push('/analytics')}
          >
            <AnimatedNumber
              value={m.sales.value}
              format={money}
              numberOfLines={1}
              adjustsFontSizeToFit
              className="font-body-semibold text-hero tracking-hero text-ink"
            />
          </PressScale>
        </Animated.View>
      ) : (
        <View className="h-[3.9375rem] justify-center">
          <SkeletonBlock className="h-10 w-3/5 rounded-tile" />
        </View>
      )}
      <View className="min-h-6 flex-row flex-wrap items-center gap-2">
        {line !== 'sales' ? (
          <Text className="font-body text-note text-muted">{lineWords[line]}</Text>
        ) : delta ? (
          <>
            <StatusChip
              tone={flat ? 'idle' : delta.startsWith('-') ? 'bad' : 'ok'}
              label={flat ? copy.same : delta}
            />
            <Text className="font-body text-note text-muted">
              {fill(flat ? copy.asLastWeek : copy.vsLastWeek, {
                day: copy.weekdays[istWeekday()],
              })}
            </Text>
          </>
        ) : null}
      </View>
      {m ? (
        <Animated.View key={line} entering={REVEAL}>
          <Sparkline values={m[line].series.slice(0, hour + 1)} />
        </Animated.View>
      ) : (
        <SkeletonBlock className="h-[3.875rem] rounded-tile" />
      )}
    </TrayCard>
  )
}
