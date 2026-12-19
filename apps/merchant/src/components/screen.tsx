import type { ReactNode } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useTheme } from '@/hooks/use-theme'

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
}

/** A page on the canvas (Figma V2): header, scrolling body of cards, optional footer. */
export default function Screen({
  header,
  children,
  refreshing = false,
  onRefresh,
  withTabBar = true,
  footer,
}: ScreenProps) {
  // Hooks
  const { colors } = useTheme()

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
        contentContainerClassName={`gap-4 px-4 pt-3 ${withTabBar ? 'pb-32' : 'pb-8'}`}
        refreshControl={refresh}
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
