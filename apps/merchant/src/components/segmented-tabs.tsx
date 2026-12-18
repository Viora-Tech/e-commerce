import { useEffect, useState } from 'react'
import { type LayoutChangeEvent, type LayoutRectangle, Text, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { LEAD_SPRING, TRAIL_SPRING } from '@/lib/motion'
import { cardShadow, colors } from '@/lib/theme'
import PressScale from './press-scale'

type SegmentedTabsProps<T extends string> = {
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
}

/** Each tab takes an equal share of the row. */
const SHARE = { flex: 1 }

const PILL = { position: 'absolute', left: 0, top: 0, backgroundColor: colors.white } as const

/**
 * The pill switch above a list (Figma P2: To ship · COD · Unpaid · All). The white pill glides to
 * the tapped tab, front edge first and back edge after (docs/conventions.md, "Tab pill"), the same
 * way as the tab bar; with reduced motion it jumps.
 */
export default function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
}: SegmentedTabsProps<T>) {
  // Hooks
  const reduced = useReducedMotion()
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
  const handleLayout = (key: T) => (e: LayoutChangeEvent) => {
    const next = e.nativeEvent.layout
    setBoxes((prev) => {
      const was = prev[key]
      if (was && was.x === next.x && was.width === next.width && was.y === next.y) return prev
      return { ...prev, [key]: next }
    })
  }

  return (
    <View accessibilityRole="tablist" className="flex-row gap-0.5 rounded-full bg-chip p-1">
      {placed ? <Animated.View pointerEvents="none" style={[PILL, cardShadow, pill]} /> : null}
      {options.map((o) => {
        const on = o.value === value
        return (
          <View key={o.value} style={SHARE} onLayout={handleLayout(o.value)}>
            <PressScale
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => onChange(o.value)}
              style={on && !placed ? cardShadow : undefined}
              className={`items-center rounded-full py-2 ${on && !placed ? 'bg-white' : ''}`}
            >
              <Text
                numberOfLines={1}
                className={`text-note ${on ? 'font-body-medium text-ink' : 'font-body text-muted'}`}
              >
                {o.label}
              </Text>
            </PressScale>
          </View>
        )
      })}
    </View>
  )
}
