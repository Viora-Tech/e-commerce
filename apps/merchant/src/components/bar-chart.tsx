import { Pressable, View } from 'react-native'
import Animated, { FadeInDown } from 'react-native-reanimated'
import { EASE_OUT, ENTER_MS } from '@/lib/motion'

type BarChartProps = {
  bars: { key: string; value: number; label: string }[]
  /** The bar drawn strongest: the tapped one, or the best. */
  strong: number
  /** Taps pick a bar; left out, the chart is only a picture. */
  onPick?: (index: number) => void
  /** On the black card. */
  onNight?: boolean
}

/** Each bar starts a touch after the one before it. */
const STEP_MS = 12
/** A bar with nothing in it still shows a thin foot, in percent of the height. */
const FOOT = 3

/** Plain bars (Figma V2 Analytics, Live view): the strongest one full, the others faint. */
export default function BarChart({ bars, strong, onPick, onNight = false }: BarChartProps) {
  // Render logic
  const most = Math.max(...bars.map((b) => b.value), 1)
  const colour = onNight ? 'bg-night-accent' : 'bg-graph'

  return (
    <View className="h-28 flex-row items-end gap-1">
      {bars.map((b, i) => (
        <Pressable
          key={b.key}
          accessibilityRole={onPick ? 'button' : undefined}
          accessibilityLabel={b.label}
          accessibilityState={onPick ? { selected: i === strong } : undefined}
          disabled={!onPick}
          onPress={() => onPick?.(i)}
          className="h-full min-w-0 flex-1 justify-end"
        >
          <Animated.View
            entering={FadeInDown.duration(ENTER_MS)
              .easing(EASE_OUT)
              .delay(i * STEP_MS)}
            style={{ height: `${Math.max(FOOT, (b.value / most) * 100)}%` }}
          >
            <View
              className={`flex-1 rounded-md ${colour} ${i === strong ? '' : b.value > 0 ? 'opacity-35' : 'opacity-15'}`}
            />
          </Animated.View>
        </Pressable>
      ))}
    </View>
  )
}
