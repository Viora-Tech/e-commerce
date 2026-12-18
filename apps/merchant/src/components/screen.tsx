import type { ReactNode } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { colors } from '@/lib/theme'

/* Styled by hand: NativeWind maps className only on React Native's own views. */
const SAFE_AREA = { flex: 1, backgroundColor: colors.canvas }
/** Android's pull-to-refresh spinner in our ink on a white disc (iOS uses tintColor). */
const ANDROID_SPINNER = [colors.ink]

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

/** A page on the warm canvas (Figma P1–P20): header, scrolling body of cards, optional footer. */
export default function Screen({
  header,
  children,
  refreshing = false,
  onRefresh,
  withTabBar = true,
  footer,
}: ScreenProps) {
  // Render logic
  const refresh = onRefresh ? (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={onRefresh}
      tintColor={colors.muted}
      colors={ANDROID_SPINNER}
      progressBackgroundColor={colors.white}
    />
  ) : undefined

  return (
    <SafeAreaView edges={['top']} style={SAFE_AREA}>
      {header}
      <ScrollView
        className="flex-1"
        contentContainerClassName={`gap-3.5 px-3.5 pt-2.5 ${withTabBar ? 'pb-28' : 'pb-8'}`}
        refreshControl={refresh}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
      {footer ? <View className="px-3.5 pb-8">{footer}</View> : null}
    </SafeAreaView>
  )
}
