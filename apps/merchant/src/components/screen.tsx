import { type ReactNode, useRef } from 'react'
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  RefreshControl,
  ScrollView,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useTheme } from '@/hooks/use-theme'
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

/** A page on the canvas (Figma V2): header, scrolling body of cards, optional footer. */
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

  // Event handlers
  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    view.current = { ...view.current, top: e.nativeEvent.contentOffset.y }
    watch?.move(view.current)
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
      <ScrollView
        className="flex-1"
        contentContainerClassName={`px-4 pt-3 ${roomy ? 'gap-7' : 'gap-4'} ${withTabBar ? 'pb-32' : 'pb-8'}`}
        refreshControl={refresh}
        onScroll={watch ? handleScroll : undefined}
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
