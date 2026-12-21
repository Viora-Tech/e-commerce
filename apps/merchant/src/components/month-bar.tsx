import { useEffect, useState } from 'react'
import { type LayoutChangeEvent, Text, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { EASE_OUT, ENTER_MS } from '@/lib/motion'

type MonthBarProps = {
  label: string
  value: string
  /** How full the bar is, 0 to 1. */
  share: number
  /** Last month: thinner and paler. */
  quiet?: boolean
}

/** A month's sales as a line of words over a bar (Figma V3 "Month so far"). */
export default function MonthBar({ label, value, share, quiet = false }: MonthBarProps) {
  // Hooks
  const reduced = useReducedMotion()
  const [width, setWidth] = useState(0)
  // A full bar moved left by its empty part: it keeps its round end and never lays out again.
  const empty = useSharedValue(1)
  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: -empty.get() * width }] }))

  useEffect(() => {
    if (width === 0) return
    const to = 1 - share
    empty.set(reduced ? to : withTiming(to, { duration: ENTER_MS, easing: EASE_OUT }))
  }, [share, width, reduced, empty])

  // Event handlers
  const handleLayout = (e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width))

  return (
    <View className="gap-1.5">
      <View className="flex-row items-center justify-between gap-3">
        <Text
          numberOfLines={1}
          className={`min-w-0 flex-1 font-body-medium text-note ${quiet ? 'text-muted' : 'text-ink'}`}
        >
          {label}
        </Text>
        <Text
          className={`font-body-semibold tracking-name ${quiet ? 'text-row text-muted' : 'text-[1.375rem] text-ink'}`}
        >
          {value}
        </Text>
      </View>
      <View
        onLayout={handleLayout}
        className={`overflow-hidden rounded-full bg-chip ${quiet ? 'h-2' : 'h-3.5'}`}
      >
        {width > 0 ? (
          <Animated.View style={[{ width, height: '100%' }, moved]}>
            <View className={`flex-1 rounded-full bg-graph ${quiet ? 'opacity-35' : ''}`} />
          </Animated.View>
        ) : null}
      </View>
    </View>
  )
}
