import { useEffect, useState } from 'react'
import { type LayoutChangeEvent, type LayoutRectangle, Text, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { storeHi } from '@/data/hi/store'
import { storeCopy } from '@/data/store'
import { useTheme } from '@/hooks/use-theme'
import { setThemeMode, type ThemeMode, useAppearanceState } from '@/lib/appearance-store'
import { useCopy } from '@/lib/copy'
import { LEAD_SPRING, TRAIL_SPRING } from '@/lib/motion'
import AppearanceChoice from './appearance-choice'
import Eyebrow from './eyebrow'
import TrayCard from './tray-card'

const MODES: ThemeMode[] = ['light', 'dark', 'system']

const PILL = { position: 'absolute', left: 0, top: 0 } as const

/**
 * Store tab › Appearance: light, dark or the phone's own setting, saved on this phone. The dark
 * pill glides to the tapped choice, front edge first and back edge after (docs/conventions.md,
 * "Tab pill"); with reduced motion it jumps.
 */
export default function AppearanceCard() {
  // Hooks
  const { appearance: copy } = useCopy(storeCopy, storeHi)
  const { mode } = useAppearanceState()
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const [boxes, setBoxes] = useState<Partial<Record<ThemeMode, LayoutRectangle>>>({})
  const [placed, setPlaced] = useState(false)
  const left = useSharedValue(0)
  const right = useSharedValue(0)
  const top = useSharedValue(0)
  const height = useSharedValue(0)
  const pill = useAnimatedStyle(() => ({
    width: right.get() - left.get(),
    height: height.get(),
    borderRadius: height.get() / 2,
    transform: [{ translateX: left.get() }, { translateY: top.get() }],
  }))

  useEffect(() => {
    const box = boxes[mode]
    if (!box) return
    const nextLeft = box.x
    const nextRight = box.x + box.width
    top.set(box.y)
    height.set(box.height)
    if (!placed || reduced) {
      left.set(nextLeft)
      right.set(nextRight)
      setPlaced(true)
      return
    }
    // The edge in the direction of travel leads; the other follows a little behind.
    const goingRight = nextLeft > left.get()
    left.set(withSpring(nextLeft, goingRight ? TRAIL_SPRING : LEAD_SPRING))
    right.set(withSpring(nextRight, goingRight ? LEAD_SPRING : TRAIL_SPRING))
  }, [boxes, mode, placed, reduced, left, right, top, height])

  // Event handlers
  const handlePick = (next: ThemeMode) => () => {
    setThemeMode(next).catch(() => undefined)
  }
  const handleLayout = (key: ThemeMode) => (e: LayoutChangeEvent) => {
    const next = e.nativeEvent.layout
    setBoxes((prev) => {
      const was = prev[key]
      if (was && was.x === next.x && was.width === next.width && was.y === next.y) return prev
      return { ...prev, [key]: next }
    })
  }

  return (
    <TrayCard gapClass="gap-3">
      <View className="gap-0.5">
        <Eyebrow>{copy.eyebrow}</Eyebrow>
        <Text className="font-body-medium text-row text-ink">{copy.heading}</Text>
        <Text className="font-body text-note text-muted">{copy.body}</Text>
      </View>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={copy.label}
        className="flex-row gap-1 rounded-full bg-chip p-1"
      >
        {placed ? (
          <Animated.View
            pointerEvents="none"
            style={[PILL, { backgroundColor: colors.strong }, pill]}
          />
        ) : null}
        {MODES.map((m) => (
          <AppearanceChoice
            key={m}
            label={copy[m]}
            on={m === mode}
            solid={!placed}
            onPress={handlePick(m)}
            onLayout={handleLayout(m)}
          />
        ))}
      </View>
      <Text className="font-body text-note text-muted">{copy.accentNote}</Text>
    </TrayCard>
  )
}
