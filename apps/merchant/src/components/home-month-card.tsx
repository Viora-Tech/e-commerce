import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useMonthSoFar } from '@/hooks/use-home-extras'
import { useInView } from '@/hooks/use-in-view'
import { useMay } from '@/hooks/use-member'
import { signed } from '@/lib/analytics-range'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { monthTone } from '@/lib/month-so-far'
import { CARD_PRESS_SCALE, REVEAL } from '@/lib/motion'
import type { ScrollWatch } from '@/lib/scroll-watch'
import MonthBar from './month-bar'
import PressScale from './press-scale'
import SkeletonCard from './skeleton-card'
import StatusChip from './status-chip'
import TrayCard from './tray-card'

type HomeMonthCardProps = { watch: ScrollWatch }

/** This month until now beside last month until the same time (Figma V3); opens Analytics. */
export default function HomeMonthCard({ watch }: HomeMonthCardProps) {
  // Hooks
  const copy = useCopy(homeCopy, homeHi)
  const router = useRouter()
  const allowed = useMay('analytics.read')
  const { inView, onLayout } = useInView(watch)
  const { spans, figures, failed } = useMonthSoFar(allowed && inView)

  // Early returns
  if (!allowed || (failed && !figures)) return null
  if (!figures) {
    return (
      <View onLayout={onLayout}>
        <SkeletonCard heightClass="h-[10.625rem]" busy={inView} />
      </View>
    )
  }

  // Render logic
  const { now, previous, change } = figures
  if (now === 0 && previous === 0) return null
  const most = Math.max(now, previous, 1)
  const month = copy.months[spans.previousMonth] ?? ''
  const label = fill(spans.sameDay ? copy.month.sameTime : copy.month.whole, { month })
  const spoken = [
    `${copy.month.title}, ${money(now)}`,
    `${label}, ${money(previous)}`,
    change === null ? null : fill(copy.month.change, { n: signed(change), month }),
  ]

  return (
    <View onLayout={onLayout}>
      <Animated.View entering={REVEAL}>
        <PressScale
          scale={CARD_PRESS_SCALE}
          accessibilityRole="button"
          accessibilityLabel={spoken.filter(Boolean).join('. ')}
          accessibilityHint={copy.openAnalytics}
          onPress={() => router.push('/analytics')}
        >
          <TrayCard gapClass="gap-3.5">
            <View className="min-h-6 flex-row items-center justify-between gap-3">
              <Text className="font-body-semibold text-row tracking-name text-ink">
                {copy.month.title}
              </Text>
              {change === null ? null : (
                <StatusChip tone={monthTone(change)} label={`${signed(change)}%`} />
              )}
            </View>
            <MonthBar
              label={copy.months[spans.month] ?? ''}
              value={money(now)}
              share={now / most}
            />
            <MonthBar quiet label={label} value={money(previous)} share={previous / most} />
          </TrayCard>
        </PressScale>
      </Animated.View>
    </View>
  )
}
