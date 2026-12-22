import { type ReactNode, useRef } from 'react'
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useTheme } from '@/hooks/use-theme'
import { EASE_OUT } from '@/lib/motion'
import type { ScrollWatch } from '@/lib/scroll-watch'

type ScreenProps = {
  /** The page header, kept still above the scrolling body. */
  header?: ReactNode
  children: ReactNode
  /** Pull to refresh; shown only when given. */
  refreshing?: boolean
  onRefresh?: () => void
  /** Leaves room for the floating tab bar (tab pages) or not (pushed pages). */
  withTabBar?: boolean
  /** Pinned under the scrolling body, e.g. the order page's pill button. */
  footer?: ReactNode
  /** Told which part of the page is on screen, for cards that load when someone comes near. */
  watch?: ScrollWatch
  /** More air between the cards: Home has many kinds, and labels stand on their top edges. */
  roomy?: boolean
}

/** How often the watch hears about a scroll, in ms; often enough to load ahead of a thumb. */
const WATCH_MS = 80
/** Scrolled further than this, in dp, the body is under the header and a hairline shows. */
const LIFT_AT = 4
const LINE_FADE = { duration: 180, easing: EASE_OUT }

/**
 * A page on the canvas (Figma V2): header, scrolling body of cards, optional footer. Once the body
 * scrolls under the header a hairline fades in below it, so the header reads as its own layer.
 */
export default function Screen({
  header,
  children,
  refreshing = false,
  onRefresh,
  withTabBar = true,
  footer,
  watch,
  roomy = false,
}: ScreenProps) {
  // Hooks
  const { colors } = useTheme()
  const view = useRef({ top: 0, height: 0 })
  const lifted = useRef(false)
  const line = useSharedValue(0)
  const lineStyle = useAnimatedStyle(() => ({ opacity: line.get() }))

  // Event handlers
  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const top = e.nativeEvent.contentOffset.y
    view.current = { ...view.current, top }
    watch?.move(view.current)
    // Only a change of side touches the line, so scrolling itself costs nothing more.
    const next = top > LIFT_AT
    if (next !== lifted.current) {
      lifted.current = next
      line.set(withTiming(next ? 1 : 0, LINE_FADE))
    }
  }
  const handleLayout = (e: LayoutChangeEvent) => {
    view.current = { ...view.current, height: e.nativeEvent.layout.height }
    watch?.move(view.current)
  }

  // Render logic
  const refresh = onRefresh ? (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={onRefresh}
      tintColor={colors.muted}
      colors={[colors.ink]}
      progressBackgroundColor={colors.surface}
    />
  ) : undefined

  return (
    // Styled by hand: NativeWind maps className only on React Native's own views.
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.canvas }}>
      {header}
      {header ? (
        <Animated.View
          pointerEvents="none"
          style={[{ height: StyleSheet.hairlineWidth, backgroundColor: colors.faint }, lineStyle]}
        />
      ) : null}
      <ScrollView
        className="flex-1"
        contentContainerClassName={`px-4 pt-3 ${roomy ? 'gap-7' : 'gap-4'} ${withTabBar ? 'pb-32' : 'pb-8'}`}
        refreshControl={refresh}
        onScroll={watch || header ? handleScroll : undefined}
        onLayout={watch ? handleLayout : undefined}
        scrollEventThrottle={WATCH_MS}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
      >
        {children}
      </ScrollView>
      {footer ? <View className="px-4 pb-8">{footer}</View> : null}
    </SafeAreaView>
  )
}
