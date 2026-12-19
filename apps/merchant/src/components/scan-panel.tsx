import type { ReactNode } from 'react'
import { KeyboardAvoidingView, ScrollView, View } from 'react-native'
import Animated, { SlideInDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { EASE_OUT } from '@/lib/motion'

type ScanPanelProps = { children: ReactNode }

/** Leaves the scanner's header (close, torch) free above a tall panel. */
const HEADER_DP = 80
const STAGE = { flex: 1, justifyContent: 'flex-end' } as const
const SHRINK = { flexShrink: 1 } as const
const BODY = { flexGrow: 0, flexShrink: 1 } as const
const RISE = SlideInDown.duration(300).easing(EASE_OUT)

/** The result over the camera (Figma V2 "Result sheet"). Not a modal: close and torch stay usable. */
export default function ScanPanel({ children }: ScanPanelProps) {
  // Hooks
  const insets = useSafeAreaInsets()

  return (
    <KeyboardAvoidingView
      behavior="padding"
      pointerEvents="box-none"
      style={[STAGE, { paddingTop: insets.top + HEADER_DP }]}
    >
      <Animated.View entering={RISE} style={SHRINK}>
        <View style={SHRINK} className="rounded-t-[2.125rem] bg-canvas pt-2.5">
          <View className="mb-1 h-[0.3125rem] w-10 self-center rounded-full bg-switch-off" />
          <ScrollView
            style={BODY}
            bounces={false}
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="gap-4 px-4 pb-9 pt-3"
          >
            {children}
          </ScrollView>
        </View>
      </Animated.View>
    </KeyboardAvoidingView>
  )
}
