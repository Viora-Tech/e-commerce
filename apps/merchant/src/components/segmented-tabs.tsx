import { type ComponentRef, useEffect, useRef, useState } from 'react'
import { type LayoutChangeEvent, type LayoutRectangle, ScrollView, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { useTheme } from '@/hooks/use-theme'
import { LEAD_SPRING, selectHaptic, TRAIL_SPRING } from '@/lib/motion'
import { pillShadow } from '@/lib/theme'
import SegmentedTab from './segmented-tab'

type SegmentedTabsProps<T extends string> = {
  options: { value: T; label: string; count?: string }[]
  value: T
  onChange: (value: T) => void
}

const PILL = { position: 'absolute', left: 0, top: 0 } as const
/** Room kept left of the open tab when the row scrolls it into view, in dp. */
const PEEK = 48

/**
 * The filter pills above a list (Figma V2: All · To ship · COD · Unpaid). The dark pill glides to
 * the tapped tab, front edge first and back edge after (docs/conventions.md, "Tab pill"), the same
 * way as the tab bar; with reduced motion it jumps. On a narrow phone the row scrolls sideways.
 */
export default function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
}: SegmentedTabsProps<T>) {
  // Hooks
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const strip = useRef<ComponentRef<typeof ScrollView>>(null)
  const [boxes, setBoxes] = useState<Partial<Record<T, LayoutRectangle>>>({})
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
    const box = boxes[value]
    if (!box) return
    const nextLeft = box.x
    const nextRight = box.x + box.width
    top.set(box.y)
    height.set(box.height)
    strip.current?.scrollTo({ x: Math.max(0, nextLeft - PEEK), animated: placed && !reduced })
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
  }, [boxes, value, placed, reduced, left, right, top, height])

  // Event handlers
  const handlePick = (next: T) => () => {
    if (next !== value) selectHaptic()
    onChange(next)
  }
  const handleLayout = (key: T) => (e: LayoutChangeEvent) => {
    const next = e.nativeEvent.layout
    setBoxes((prev) => {
      const was = prev[key]
      if (was && was.x === next.x && was.width === next.width && was.y === next.y) return prev
      return { ...prev, [key]: next }
    })
  }

  // Render logic
  const backs = options.flatMap((o) => {
    const b = boxes[o.value]
    return b ? [{ key: o.value, x: b.x, y: b.y, width: b.width, height: b.height }] : []
  })

  return (
    // The negative margins let the pills' shadows and the scroll reach the screen edges.
    <View className="-mx-4 -my-2">
      <ScrollView
        ref={strip}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="px-4 py-2"
      >
        <View accessibilityRole="tablist" className="flex-row gap-1.5">
          {placed
            ? backs.map(({ key, x, y, width, height: tall }) => (
                <View
                  key={`back-${key}`}
                  pointerEvents="none"
                  style={[
                    PILL,
                    { left: x, top: y, width, height: tall, borderRadius: tall / 2 },
                    { backgroundColor: colors.surface },
                    pillShadow(colors),
                  ]}
                />
              ))
            : null}
          {placed ? (
            <Animated.View
              pointerEvents="none"
              style={[PILL, { backgroundColor: colors.strong }, pill]}
            />
          ) : null}
          {options.map((o) => (
            <SegmentedTab
              key={o.value}
              label={o.label}
              count={o.count}
              on={o.value === value}
              solid={!placed}
              onPress={handlePick(o.value)}
              onLayout={handleLayout(o.value)}
            />
          ))}
        </View>
      </ScrollView>
    </View>
  )
}
