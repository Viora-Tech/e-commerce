import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import type { LiveNow } from '@/hooks/use-analytics'
import { useTheme } from '@/hooks/use-theme'
import { useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { visitBars } from '@/lib/home-rules'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { cardShadow } from '@/lib/theme'
import AnimatedNumber from './animated-number'
import PressScale from './press-scale'

type NowVisitorsProps = { visitors: LiveNow['visitors'] }

const BARS = 10
/** An empty stretch still shows a thin foot, in percent of the height. */
const FOOT = 10

/** The black half of "right now" (Figma V3): who is on the store, and the way to Live view. */
export default function NowVisitors({ visitors }: NowVisitorsProps) {
  // Hooks
  const { now: copy } = useCopy(homeCopy, homeHi)
  const { colors } = useTheme()
  const router = useRouter()

  // Render logic
  const bars = visitBars(visitors.perMinute, BARS)
  const most = Math.max(...bars, 1)

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      accessibilityLabel={`${copy.visitors}: ${count(visitors.last30)} ${copy.visitorsBody}`}
      onPress={() => router.push('/live')}
      style={cardShadow(colors)}
      className="h-[10.375rem] justify-between rounded-card bg-night p-4 active:opacity-90"
    >
      <Text numberOfLines={1} className="font-body-medium text-note text-night-muted">
        {copy.visitors}
      </Text>
      <AnimatedNumber
        value={visitors.last30}
        format={count}
        numberOfLines={1}
        adjustsFontSizeToFit
        className="font-body-semibold text-[2.5rem] leading-[3rem] tracking-title text-on-night"
      />
      <View className="h-[1.625rem] flex-row items-end gap-[0.1875rem]">
        {bars.map((n, i) => (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: a bar is its place in the half hour
            key={i}
            style={{ height: `${Math.max(FOOT, (n / most) * 100)}%` }}
            className={`flex-1 rounded-[0.1875rem] bg-night-accent ${i === bars.length - 1 ? '' : 'opacity-40'}`}
          />
        ))}
      </View>
      <Text numberOfLines={1} className="font-body text-small text-night-muted">
        {copy.visitorsBody}
      </Text>
    </PressScale>
  )
}
