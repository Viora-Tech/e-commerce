import { useRouter } from 'expo-router'
import { ChevronRight } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { analyticsCopy } from '@/data/analytics'
import { analyticsHi } from '@/data/hi/analytics'
import { useLive } from '@/hooks/use-analytics'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'

/** The black pill on top of Analytics: how many are on the store, and the way to Live view. */
export default function LivePill() {
  // Hooks
  const { live: copy } = useCopy(analyticsCopy, analyticsHi)
  const { colors } = useTheme()
  const router = useRouter()
  const live = useLive()

  // Render logic
  const n = live.data?.visitors.last30
  const words =
    n === undefined
      ? copy.title
      : n === 0
        ? copy.pillNone
        : n === 1
          ? copy.pillOne
          : fill(copy.pill, { n: count(n) })

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      accessibilityLabel={`${words}. ${copy.open}`}
      onPress={() => router.push('/live')}
      className="min-h-[3.375rem] flex-row items-center gap-2.5 rounded-full bg-night px-5 py-3 active:opacity-90"
    >
      <View className={`size-2 rounded-full ${n ? 'bg-night-accent' : 'bg-night-line'}`} />
      <Text numberOfLines={1} className="min-w-0 flex-1 font-body-medium text-body text-on-night">
        {words}
      </Text>
      {n === undefined ? null : (
        <Text className="font-body text-note text-night-muted">{copy.open}</Text>
      )}
      <ChevronRight size={16} color={colors['night-muted']} strokeWidth={ICON_STROKE} />
    </PressScale>
  )
}
