import { useEffect, useState } from 'react'
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { useTheme } from '@/hooks/use-theme'

type SkeletonBlockProps = {
  /** Size and corner classes, e.g. `h-2.5 w-3/4 rounded-full`. */
  className?: string
}

/** One sweep across the block. */
const SWEEP_MS = 1300

/**
 * A grey stand-in shape with a light shimmer sweeping across it while data loads (Figma V2
 * "Loading"). With reduced motion it stays a still grey shape.
 */
export default function SkeletonBlock({ className = '' }: SkeletonBlockProps) {
  // Hooks
  const reduced = useReducedMotion()
  const [width, setWidth] = useState(0)
  const sweep = useSharedValue(0)
  const band = useAnimatedStyle(() => ({
    transform: [{ translateX: (sweep.get() * 2 - 1) * width }],
  }))

  useEffect(() => {
    if (reduced || width === 0) return
    sweep.set(0)
    sweep.set(
      withRepeat(withTiming(1, { duration: SWEEP_MS, easing: Easing.inOut(Easing.quad) }), -1),
    )
    return () => cancelAnimation(sweep)
  }, [reduced, width, sweep])

  // Event handlers
  const handleLayout = (e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width))

  return (
    <View onLayout={handleLayout} className={`overflow-hidden bg-skeleton ${className}`}>
      {reduced || width === 0 ? null : (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, band]}>
          <Band />
        </Animated.View>
      )}
    </View>
  )
}

/** The soft light band that sweeps across (react-native-svg, no extra package). */
function Band() {
  // Hooks
  const { colors } = useTheme()

  return (
    <Svg width="100%" height="100%">
      <Defs>
        <LinearGradient id="shine" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={colors.shine} stopOpacity="0" />
          <Stop offset="0.5" stopColor={colors.shine} stopOpacity="0.7" />
          <Stop offset="1" stopColor={colors.shine} stopOpacity="0" />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#shine)" />
    </Svg>
  )
}
