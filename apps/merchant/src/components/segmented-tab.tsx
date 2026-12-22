import { useEffect } from 'react'
import { type LayoutChangeEvent, Text, View } from 'react-native'
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { useTheme } from '@/hooks/use-theme'
import { EASE_OUT } from '@/lib/motion'
import { TABULAR } from '@/lib/theme'
import PressScale from './press-scale'

type SegmentedTabProps = {
  label: string
  /** How many are in the tab; left out when not known. */
  count?: string
  on: boolean
  /** The pills behind are drawn by the row; until they are placed the tab paints its own. */
  solid: boolean
  onPress: () => void
  onLayout: (e: LayoutChangeEvent) => void
}

/** The words change colour while the dark pill is on its way. */
const FADE = { duration: 180, easing: EASE_OUT }

/* Reanimated text takes plain styles: text-note (13 dp) in the medium cut. */
const FONT = { fontFamily: 'Geist_500Medium', fontSize: 13 }

/** One filter pill with its count (Figma V2 "To ship 6"). */
export default function SegmentedTab({
  label,
  count,
  on,
  solid,
  onPress,
  onLayout,
}: SegmentedTabProps) {
  // Hooks
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const lit = useSharedValue(on ? 1 : 0)
  const word = useAnimatedStyle(() => ({
    color: interpolateColor(lit.get(), [0, 1], [colors.ink, colors['on-strong']]),
  }))

  useEffect(() => {
    const next = on ? 1 : 0
    lit.set(reduced ? next : withTiming(next, FADE))
  }, [on, reduced, lit])

  // Render logic
  const own = solid ? (on ? 'bg-strong' : 'bg-surface') : ''

  return (
    <View onLayout={onLayout}>
      <PressScale
        accessibilityRole="tab"
        accessibilityLabel={count ? `${label}, ${count}` : label}
        accessibilityState={{ selected: on }}
        onPress={onPress}
        className={`min-h-11 flex-row items-center gap-1.5 rounded-full px-3.5 ${own}`}
      >
        <Animated.Text numberOfLines={1} style={[FONT, word]}>
          {label}
        </Animated.Text>
        {count ? (
          <View
            className={`rounded-full px-[0.4375rem] py-0.5 ${on ? 'bg-strong-accent' : 'bg-chip'}`}
          >
            <Text
              style={TABULAR}
              className={`font-body-semibold text-mini ${on ? 'text-on-strong-accent' : 'text-muted'}`}
            >
              {count}
            </Text>
          </View>
        ) : null}
      </PressScale>
    </View>
  )
}
