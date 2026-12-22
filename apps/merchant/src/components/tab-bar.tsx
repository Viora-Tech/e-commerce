import { type Href, useRouter } from 'expo-router'
import { AppWindow, House, Inbox, type LucideIcon, Search, Tag } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { type LayoutChangeEvent, type LayoutRectangle, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useToShipCount } from '@/hooks/use-orders'
import { useTheme } from '@/hooks/use-theme'
import { useCopy } from '@/lib/copy'
import { LEAD_SPRING, selectHaptic, TRAIL_SPRING } from '@/lib/motion'
import { barShadow } from '@/lib/theme'
import BottomFade from './bottom-fade'
import TabBarItem from './tab-bar-item'

/** The part of the navigator's tab bar props this bar reads. */
type TabBarProps = {
  state: { index: number; routes: { key: string; name: string }[] }
}

type TabName = keyof typeof commonCopy.tabs

const TABS: Record<string, { tab: TabName; icon: LucideIcon; href: Href }> = {
  index: { tab: 'home', icon: House, href: '/' },
  orders: { tab: 'orders', icon: Inbox, href: '/orders' },
  products: { tab: 'products', icon: Tag, href: '/products' },
  search: { tab: 'search', icon: Search, href: '/search' },
  store: { tab: 'store', icon: AppWindow, href: '/store' },
}

/** Figma bar sits 1.75rem above the screen edge; on phones with a home bar, just above it. */
const BOTTOM_GAP = 28

const PILL = { position: 'absolute', left: 0, top: 0 } as const

/**
 * The floating dark pill tab bar (Figma V2): the open tab is a white pill with its name, and
 * a small dot on Orders says some wait to ship. The pill glides to the tapped tab, front edge first and back edge after (docs/conventions.md, "Tab
 * pill"); with reduced motion it jumps.
 */
export default function TabBar({ state }: TabBarProps) {
  // Hooks
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const copy = useCopy(commonCopy, commonHi)
  const { colors } = useTheme()
  const toShip = useToShipCount()
  const reduced = useReducedMotion()
  const [boxes, setBoxes] = useState<Record<string, LayoutRectangle>>({})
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
    const activeKey = state.routes[state.index]?.key
    const box = activeKey ? boxes[activeKey] : undefined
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
  }, [boxes, state.routes, state.index, placed, reduced, left, right, top, height])

  // Event handlers
  const handleOpen = (at: number, href: Href) => () => {
    if (at !== state.index) selectHaptic()
    router.navigate(href)
  }
  const handleLayout = (key: string) => (e: LayoutChangeEvent) => {
    const next = e.nativeEvent.layout
    setBoxes((prev) => {
      const was = prev[key]
      if (was && was.x === next.x && was.width === next.width && was.y === next.y) return prev
      return { ...prev, [key]: next }
    })
  }

  // Render logic
  const bottom = Math.max(insets.bottom, BOTTOM_GAP)
  const waiting = (toShip.data ?? 0) > 0

  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 bottom-0">
      <BottomFade />
      <View pointerEvents="box-none" className="items-center" style={{ paddingBottom: bottom }}>
        <View
          accessibilityRole="tablist"
          style={barShadow(colors)}
          className="flex-row gap-1 rounded-full bg-bar p-1.5"
        >
          {placed ? (
            <Animated.View
              pointerEvents="none"
              style={[PILL, { backgroundColor: colors['bar-pill'] }, pill]}
            />
          ) : null}
          {state.routes.map((route, i) => {
            const meta = TABS[route.name]
            if (!meta) return null
            return (
              <TabBarItem
                key={route.key}
                label={copy.tabs[meta.tab]}
                icon={meta.icon}
                dotLabel={meta.tab === 'orders' && waiting ? copy.ordersWaiting : undefined}
                on={i === state.index}
                solid={!placed}
                onPress={handleOpen(i, meta.href)}
                onLayout={handleLayout(route.key)}
              />
            )
          })}
        </View>
      </View>
    </View>
  )
}
